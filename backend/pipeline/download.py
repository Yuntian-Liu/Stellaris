"""
管线第 1 步：下载视频 / 接收文件 → 提取音频

B站链接走 pipeline.bilibili_api 纯 API 直连（绕开 yt-dlp 网页抓取被
412 风控的问题，数据中心 IP 可用）；其他站点走 yt-dlp。
"""
import ipaddress
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

from config import FFMPEG_PATH, BILIBILI_FORMAT, DOWNLOAD_TIMEOUT_SEC
from pipeline.bilibili_api import (
    is_bilibili_url, resolve_bvid, fetch_video_info, fetch_audio_url,
    download_to_file,
)
from pipeline.xhs_api import is_xhs_url, fetch_xhs_info, download_xhs_video
from utils import get_task_dir

# yt-dlp 对部分站点（如小红书）只给 "XiaoHongShu video #id" 这类通用标题
_GENERIC_TITLE_RE = re.compile(r" video #[0-9a-f]+\s*$", re.I)

# P0-3 SSRF 防护：私有/内网网段黑名单（169.254.x 含云元数据 169.254.169.254）
_PRIVATE_NETWORKS = [
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
]

# 从用户粘贴的文本中提取纯 URL（B站转发格式常带【标题】等前后缀）
_URL_EXTRACT_RE = re.compile(r'https?://[^\s<>"\'【-】　-〿]+')


def _extract_url(text: str) -> str:
    """从可能含前后缀文字的粘贴文本中提取第一条纯 URL，找不到返回原文本"""
    m = _URL_EXTRACT_RE.search(text or "")
    return m.group(0).rstrip(".,;:!?)】》〉") if m else (text or "")


# 安全面板动态计数 + 事件记录（进程内存，重启清零）
import time as _dt
from collections import deque as _dq

_ssrf_blocked_count: int = 0
_ssrf_events: _dq = _dq(maxlen=50)


def get_ssrf_blocked_count() -> int:
    return _ssrf_blocked_count


def get_ssrf_events() -> list:
    return list(reversed(_ssrf_events))


def _is_safe_url(url: str) -> bool:
    """SSRF 防护：URL 的 host 不能指向内网/私有地址（挡字面 IP，如 http://169.254.169.254/）"""
    global _ssrf_blocked_count
    try:
        host = urlparse(url).hostname
        if not host:
            _ssrf_blocked_count += 1; _ssrf_events.append({"time": _dt.strftime("%m-%d %H:%M:%S"), "type": "ssrf_blocked", "detail": f"SSRF 拦截：无法解析 host"})
            return False
        if host.lower() == "localhost":
            # V1.3.0 脱敏（Codex 02 棒）：事件只记 host，不记 path/query（源链接可能含私密参数）
            _ssrf_blocked_count += 1; _ssrf_events.append({"time": _dt.strftime("%m-%d %H:%M:%S"), "type": "ssrf_blocked", "detail": "SSRF 拦截：localhost"})
            return False
        try:
            ip = ipaddress.ip_address(host)
        except ValueError:
            return True
        # IPv4-mapped IPv6（::ffff:X 形式）还原成 IPv4 再走黑名单——否则黑名单形同虚设
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if any(ip in net for net in _PRIVATE_NETWORKS):
            _ssrf_blocked_count += 1; _ssrf_events.append({"time": _dt.strftime("%m-%d %H:%M:%S"), "type": "ssrf_blocked", "detail": f"SSRF 拦截：私网地址 host {host}"})
            return False
        return True
    except Exception:
        _ssrf_blocked_count += 1; _ssrf_events.append({"time": _dt.strftime("%m-%d %H:%M:%S"), "type": "ssrf_blocked", "detail": "SSRF 拦截：URL 解析异常"})
        return False


def _fetch_page_title(url: str) -> str | None:
    """抓页面 <title> 作标题兜底（读前 1MB；小红书 head 很大，title 位置靠后；失败返回 None）"""
    import urllib.request

    if not _is_safe_url(url):   # 二次请求同样过 SSRF 黑名单（主流程之外的独立请求路径）
        return None

    req = urllib.request.Request(url, headers={
        "User-Agent": ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                       "AppleWebKit/537.36 (KHTML, like Gecko) "
                       "Chrome/128.0.0.0 Safari/537.36"),
    })
    try:
        resp = urllib.request.urlopen(req, timeout=30)
        try:
            html = resp.read(1024 * 1024).decode("utf-8", "replace")
        finally:
            resp.close()
    except Exception:
        return None
    m = re.search(r"<title[^>]*>(.*?)</title>", html, re.S | re.I)
    if not m:
        return None
    # 去掉站点后缀（如 " - 小红书"），只留视频标题
    title = re.sub(r"\s*-\s*小红书\s*$", "", m.group(1).strip())
    return title or None


def download_bilibili(url: str, task_id: str, sessdata: str | None = None) -> dict:
    """
    下载视频音频。B站走 API 直连，小红书走 App UA 直连（V1.4.1），其他站点走 yt-dlp。
    返回: {"audio_path": Path, "video_title": str}
    """
    url = _extract_url(url)
    if not _is_safe_url(url):
        raise ValueError("不支持的链接地址（SSRF 防护）")
    if is_bilibili_url(url):
        return _download_bilibili_via_api(url, task_id, sessdata)
    if is_xhs_url(url):
        return _download_xhs(url, task_id)
    return _download_via_ytdlp(url, task_id, sessdata)


def _download_xhs(url: str, task_id: str) -> dict:
    """小红书（V1.4.1 起替代 yt-dlp）：App UA 直连抓页 → CDN 下载 mp4 → ffmpeg 抽音轨。
    背景：2026-09-16 起网页 UA 吃登录墙，yt-dlp 的 XHS extractor 全线失效"""
    task_dir = get_task_dir(task_id)
    video_path = task_dir / "video.mp4"
    info = download_xhs_video(url, video_path, timeout=DOWNLOAD_TIMEOUT_SEC)
    result = extract_audio_from_file(video_path, task_id)   # 复用本地上传的 ffmpeg 抽音轨
    video_path.unlink(missing_ok=True)                      # mp4 用完即删，只留 mp3
    return {"audio_path": result["audio_path"], "video_title": info["title"]}


def _download_bilibili_via_api(
    url: str, task_id: str, sessdata: str | None
) -> dict:
    """B站 API 直连：view 拿 cid → playurl 拿音频直链 → 下载 m4s → ffmpeg 转 mp3"""
    task_dir = get_task_dir(task_id)
    bvid = resolve_bvid(url, sessdata)
    info = fetch_video_info(bvid, sessdata)
    audio_url = fetch_audio_url(bvid, info["cid"], sessdata)

    m4s_path = task_dir / "audio.m4s"
    download_to_file(audio_url, m4s_path, sessdata,
                     timeout=DOWNLOAD_TIMEOUT_SEC, task_id=task_id)

    # m4s → mp3（与 extract_audio_from_file 同款参数）
    audio_path = task_dir / "audio.mp3"
    cmd = [
        FFMPEG_PATH,
        "-i", str(m4s_path),
        "-vn",
        "-acodec", "libmp3lame",
        "-ab", "192k",
        "-y",
        str(audio_path),
    ]
    result = subprocess.run(
        cmd, capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=300,
    )
    m4s_path.unlink(missing_ok=True)     # 原始流用完即删，只留 mp3
    if result.returncode != 0:
        raise RuntimeError(f"FFmpeg 转码失败: {result.stderr[-500:]}")

    return {"audio_path": audio_path, "video_title": info["title"]}


def _download_via_ytdlp(
    url: str, task_id: str, sessdata: str | None
) -> dict:
    """yt-dlp 通用路径（非 B站站点；B站网页抓取在数据中心 IP 会被 412）"""
    task_dir = get_task_dir(task_id)
    audio_path = task_dir / "audio.mp3"

    # yt-dlp 命令：只下载最佳音频，转码为 mp3
    # --write-info-json 顺手落一份元数据，用于取真实视频标题
    # （注意：--print 会让 yt-dlp 跳过下载，不能用于此处）
    # 注意：不要在此加任何站点专属请求头（Referer/Origin/Cookie）——
    # 此路径服务所有非 B站站点，B站反爬头会被其他平台 CDN 当盗链拒绝(403)。
    cmd = [
        sys.executable, "-m", "yt_dlp",   # 用当前解释器跑 yt_dlp 模块（venv 隔离，不依赖系统 PATH）
        "-x",                          # 只提取音频
        "--audio-format", "mp3",
        "--audio-quality", "0",        # 最佳音质
        "-o", str(audio_path.with_suffix(".%(ext)s")),
        "--ffmpeg-location", FFMPEG_PATH,
        "--no-playlist",                # 不下载播放列表
        "--write-info-json",            # 写元数据 JSON（取标题用）
        "--user-agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
        "--add-header", "Accept-Language:zh-CN,zh;q=0.9,en;q=0.8",
    ]
    # sessdata 是 B站凭证,绝不透传到其他站点（隐私）；B站走 bilibili_api 不经此处
    cmd.append(url)

    result = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",          # 显式 UTF-8，避免 Windows GBK 崩溃
        errors="replace",           # 替换无法解码的字符
        timeout=DOWNLOAD_TIMEOUT_SEC,
    )

    if result.returncode != 0:
        raise RuntimeError(f"yt-dlp 下载失败: {result.stderr[-500:]}")

    # 找到实际输出的文件（扩展名可能不同）
    actual_audio = audio_path if audio_path.exists() else next(
        (p for p in task_dir.glob("audio.*") if p.suffix != ".json"), None
    )
    if not actual_audio:
        raise RuntimeError("下载完成但未找到音频文件")

    # yt-dlp 通用标题（"xxx video #id"）时抓页面 <title> 兜底
    title = _read_title_from_info_json(task_dir)
    if _GENERIC_TITLE_RE.search(title):
        title = _fetch_page_title(url) or title

    return {
        "audio_path": actual_audio,
        "video_title": title,
    }


def probe_bilibili_info(url: str, sessdata: str | None = None) -> dict:
    """预估用：探测视频标题与时长（不下载音频）。
    B站走 API 直连，小红书走 App UA 直连（V1.4.1），其他站点走 yt-dlp。
    返回: {"title": str, "duration_sec": float}
    """
    url = _extract_url(url)
    if not _is_safe_url(url):
        raise ValueError("不支持的链接地址（SSRF 防护）")
    if is_bilibili_url(url):
        info = fetch_video_info(resolve_bvid(url, sessdata), sessdata)
        return {"title": info["title"], "duration_sec": info["duration_sec"]}
    if is_xhs_url(url):
        info = fetch_xhs_info(url)
        if info["duration_sec"] is None:
            raise RuntimeError("未能获取视频时长")
        return {"title": info["title"], "duration_sec": info["duration_sec"]}
    return _probe_via_ytdlp(url, sessdata)


def _probe_via_ytdlp(url: str, sessdata: str | None = None) -> dict:
    """yt-dlp 通用元数据探测（非 B站站点）。同下载路径，禁加站点专属头"""
    import json

    cmd = [
        sys.executable, "-m", "yt_dlp",   # 用当前解释器跑 yt_dlp 模块（venv 隔离，不依赖系统 PATH）
        "--dump-single-json",      # 输出完整 JSON 元数据
        "--no-playlist",
        "--skip-download",         # 不下载任何内容
        "--ffmpeg-location", FFMPEG_PATH,
        "--user-agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
        "--add-header", "Accept-Language:zh-CN,zh;q=0.9,en;q=0.8",
    ]
    # sessdata 是 B站凭证,不透传到其他站点
    cmd.append(url)

    result = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=60,                 # 元数据探测不应太久
    )

    if result.returncode != 0:
        raise RuntimeError(f"无法解析视频信息: {result.stderr[-300:]}")

    try:
        info = json.loads(result.stdout)
    except json.JSONDecodeError:
        raise RuntimeError("视频信息解析失败（返回格式异常）")

    duration = info.get("duration")
    if duration is None:
        raise RuntimeError("未能获取视频时长")

    title = info.get("title") or "Unknown Title"
    # yt-dlp 对部分站点（如小红书）只给 "xxx video #id" 通用标题，抓页面 <title> 兜底
    if _GENERIC_TITLE_RE.search(title):
        title = _fetch_page_title(url) or title

    return {
        "title": title,
        "duration_sec": float(duration),
    }


def extract_audio_from_file(file_path: Path, task_id: str) -> dict:
    """
    从上传的视频文件中提取音频（FFmpeg）
    返回: {"audio_path": Path, "video_title": str}
    """
    task_dir = get_task_dir(task_id)
    audio_path = task_dir / "audio.mp3"

    cmd = [
        FFMPEG_PATH,
        "-i", str(file_path),
        "-vn",                    # 不要画面
        "-acodec", "libmp3lame",
        "-ab", "192k",            # 192kbps 足够语音识别
        "-y",                     # 覆盖已存在文件
        str(audio_path),
    ]

    result = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=300,
    )

    if result.returncode != 0:
        raise RuntimeError(f"FFmpeg 抽音轨失败: {result.stderr[-500:]}")

    return {
        "audio_path": audio_path,
        "video_title": file_path.stem,
    }


def _read_title_from_info_json(task_dir: Path) -> str:
    """读取 yt-dlp --write-info-json 落盘的元数据取真实标题，读完即删"""
    import json

    info_files = list(task_dir.glob("*.info.json"))
    if not info_files:
        return "Unknown Title"

    title = "Unknown Title"
    for info_file in info_files:
        try:
            data = json.loads(info_file.read_text(encoding="utf-8"))
            if data.get("title"):
                title = data["title"][:200]  # 截断过长标题
        except (json.JSONDecodeError, OSError):
            pass
        finally:
            info_file.unlink(missing_ok=True)  # 元数据文件用完即删
    return title
