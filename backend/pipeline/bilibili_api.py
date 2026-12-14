"""
B站官方 API 直连层（纯标准库，无新增依赖）

背景：yt-dlp 的 BiliBili extractor 第一步必抓视频 HTML 页面，
B站对数据中心 IP 的网页抓取一律 412。V1.3.x 走 api.bilibili.com
JSON 接口绕过；2026-09-16 起 view 接口也被 412（V1.4.1），
playurl/CDN 仍通 → 元数据改从 m.bilibili.com 移动站页面解析
（__INITIAL_STATE__ 内嵌完整 viewInfo），playurl 照旧。

V1.6.6（2026-11-29）：风控再升级为 cookie 闸——数据中心 IP
裸请求（无 cookie）在 view/移动站/www 全线 412 或验证码页，
住宅 IP 裸请求 view 也返回 -400；但经 x/frontend/finger/spi
领取匿名设备指纹（buvid3+buvid4）后全部接口恢复正常
（生产机实测：view code:0 + playurl fnval=16 三路音频 + CDN 200）。
→ 所有请求统一携带 spi 匿名 cookie（进程内缓存），
用户的 SESSDATA 追加在同一 Cookie 头里（登录态优先级更高）。
"""
import json
import logging
import re
import urllib.request
from pathlib import Path

# 浏览器 UA，B站 API 要求带 UA + Referer，否则 403
_UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
       "AppleWebKit/537.36 (KHTML, like Gecko) "
       "Chrome/128.0.0.0 Safari/537.36")

_BV_RE = re.compile(r"(BV[0-9A-Za-z]{10})")

# 移动浏览器 UA（V1.4.1：web-interface/view 接口已被数据中心 IP 412，
# m.bilibili.com 移动站未被风控，__INITIAL_STATE__ 内嵌完整元数据）
_MUA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 "
        "Mobile/15E148 Safari/604.1")

# 不跟随 302 的 opener：b23.tv 短链只取 Location 头，
# 不能跟跳——跳转目标是视频 HTML 页，正是被 412 风控的那步
_no_redirect_opener = urllib.request.build_opener(
    type("_NoRedirect", (urllib.request.HTTPRedirectHandler,), {
        "redirect_request": lambda self, req, fp, code, msg, h, newurl: None,
    })()
)

# spi 匿名设备指纹缓存（V1.6.6；buvid3 官方有效期约一年，进程内缓存即可）
_ANON_COOKIE: str | None = None


def _anon_cookie() -> str:
    """领 B站匿名设备指纹（buvid3+buvid4）。失败返回空串（按旧行为降级）。"""
    global _ANON_COOKIE
    if _ANON_COOKIE is not None:
        return _ANON_COOKIE
    try:
        req = urllib.request.Request(
            "https://api.bilibili.com/x/frontend/finger/spi",
            headers={"User-Agent": _UA, "Referer": "https://www.bilibili.com"},
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            d = json.loads(resp.read())
        _ANON_COOKIE = f"buvid3={d['data']['b_3']}; buvid4={d['data']['b_4']}"
        # V1.6.6 诊断埋点：领证成功/失败都进日志（随 LOG_BUFFER 导出，排查反爬第一眼）
        logging.getLogger(__name__).info("[BiliBili] spi 匿名设备指纹已获取")
    except Exception as e:
        logging.getLogger(__name__).warning("[BiliBili] spi 匿名设备指纹获取失败: %s", str(e)[:120])
        _ANON_COOKIE = ""   # 缓存失败结果，避免每个请求都重试 spi
    return _ANON_COOKIE


def is_bilibili_url(url: str) -> bool:
    """是否 B站链接（含 b23.tv 短链）——是则走本模块，否则走 yt-dlp"""
    return "bilibili.com" in url or "b23.tv" in url


def _open(url: str, sessdata: str | None = None, timeout: int = 30,
          ua: str = _UA, range_header: str | None = None):
    """带浏览器 UA + Referer + spi 匿名 cookie 发请求（V1.6.6 cookie 闸）；
    有 SESSDATA 时追加在同一 Cookie 头（会员视频/更松风控）"""
    headers = {"User-Agent": ua, "Referer": "https://www.bilibili.com"}
    if range_header:
        headers["Range"] = range_header
    cookie = _anon_cookie()
    if sessdata:
        cookie = f"{cookie}; SESSDATA={sessdata}" if cookie else f"SESSDATA={sessdata}"
    if cookie:
        headers["Cookie"] = cookie
    req = urllib.request.Request(url, headers=headers)
    return urllib.request.urlopen(req, timeout=timeout)


def _extract_initial_state(html: str) -> dict:
    """花括号配平截取 window.__INITIAL_STATE__（跳过字符串内部）后 JSON 解析"""
    i = html.find("window.__INITIAL_STATE__=")
    if i < 0:
        raise RuntimeError("移动站页面结构异常（无 __INITIAL_STATE__）")
    i += len("window.__INITIAL_STATE__=")
    depth, j, in_str, esc = 0, i, False, False
    while j < len(html):
        c = html[j]
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
        else:
            if c == '"':
                in_str = True
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    return json.loads(html[i:j + 1])
        j += 1
    raise RuntimeError("移动站页面结构异常（__INITIAL_STATE__ 不完整）")


def resolve_bvid(url: str, sessdata: str | None = None) -> str:
    """从链接提取 BV 号；b23.tv 短链只读 302 的 Location 头（不跟跳 HTML 页）"""
    if "b23.tv" in url:
        headers = {"User-Agent": _UA, "Referer": "https://www.bilibili.com"}
        cookie = _anon_cookie()
        if sessdata:
            cookie = f"{cookie}; SESSDATA={sessdata}" if cookie else f"SESSDATA={sessdata}"
        if cookie:
            headers["Cookie"] = cookie
        req = urllib.request.Request(url, headers=headers)
        try:
            resp = _no_redirect_opener.open(req, timeout=30)
            try:
                url = resp.headers.get("Location", "")
            finally:
                resp.close()
        except urllib.error.HTTPError as e:
            # 不跟跳时 302 会以异常形式抛出，Location 就在异常头里
            if e.code in (301, 302, 303, 307, 308):
                url = e.headers.get("Location", "")
            else:
                raise
    m = _BV_RE.search(url)
    if not m:
        raise RuntimeError(f"无法从链接解析 BV 号: {url}")
    return m.group(1)


def fetch_video_info(bvid: str, sessdata: str | None = None) -> dict:
    """拿元数据。返回 {bvid, cid, title, duration_sec}
    主路 view API（住宅 IP 正常）；V1.4.1：2026-09-16 起数据中心 IP 被 412
    → 回落 m.bilibili.com 移动站页面解析（线上实测未被风控）"""
    try:
        resp = _open(
            f"https://api.bilibili.com/x/web-interface/view?bvid={bvid}",
            sessdata,
        )
        try:
            d = json.loads(resp.read())
        finally:
            resp.close()
        if d.get("code") != 0:
            raise RuntimeError(f"B站接口错误: {d.get('message', d.get('code'))}")
        v = d["data"]
        return {
            "bvid": bvid,
            "cid": v["cid"],
            "title": (v.get("title") or "Unknown Title")[:200],
            "duration_sec": float(v["duration"]),
        }
    except Exception:
        pass
    # 回落：移动站页面（__INITIAL_STATE__.video.viewInfo）
    resp = _open(f"https://m.bilibili.com/video/{bvid}", sessdata, ua=_MUA)
    try:
        html = resp.read().decode("utf-8", "replace")
    finally:
        resp.close()
    v = _extract_initial_state(html)["video"]["viewInfo"]
    return {
        "bvid": bvid,
        "cid": v["cid"],
        "title": (v.get("title") or "Unknown Title")[:200],
        "duration_sec": float(v["duration"]),
    }


def fetch_audio_url(bvid: str, cid: int, sessdata: str | None = None) -> str:
    """playurl API 拿 DASH 音频直链（fnval=16），取码率最高的一路"""
    resp = _open(
        f"https://api.bilibili.com/x/player/playurl"
        f"?bvid={bvid}&cid={cid}&fnval=16&fnver=0",
        sessdata,
    )
    try:
        d = json.loads(resp.read())
    finally:
        resp.close()
    if d.get("code") != 0:
        raise RuntimeError(f"B站接口错误: {d.get('message', d.get('code'))}")
    audios = d["data"].get("dash", {}).get("audio") or []
    if not audios:
        raise RuntimeError("未获取到音频流（视频可能受限或需登录，可尝试填写 SESSDATA）")
    best = max(audios, key=lambda a: a.get("bandwidth", 0))
    return best["baseUrl"]


_DOWNLOAD_CHUNK_SIZE = 8 << 20   # 8 MiB：生产实测有限 Range 返回 206，普通/开放范围 GET 403
_CONTENT_RANGE_RE = re.compile(r"bytes (\d+)-(\d+)/(\d+)")


def download_to_file(
    url: str,
    dest: Path,
    sessdata: str | None = None,
    timeout: int = 300,
    task_id: str | None = None,
) -> None:
    """按有限 Range 分段流式下载 CDN 音频，校验 Content-Range 防残损文件。"""
    logger = logging.getLogger(__name__)
    task = task_id or dest.parent.name
    offset, total, segment = 0, None, 0
    try:
        with open(dest, "wb") as f:
            while total is None or offset < total:
                segment += 1
                requested_end = offset + _DOWNLOAD_CHUNK_SIZE - 1
                if total is not None:
                    requested_end = min(requested_end, total - 1)
                try:
                    resp = _open(
                        url, sessdata, timeout=timeout,
                        range_header=f"bytes={offset}-{requested_end}",
                    )
                except urllib.error.HTTPError as e:
                    # 异常原文可能带签名 URL，日志与任务错误只保留状态码
                    raise RuntimeError(f"B站 CDN 分段请求失败: HTTP {e.code}") from None
                try:
                    status = resp.status
                    content_range = resp.headers.get("Content-Range", "")
                    match = _CONTENT_RANGE_RE.fullmatch(content_range)
                    if status != 206 or not match:
                        raise RuntimeError(
                            f"B站 CDN 分段响应异常: HTTP {status}，Content-Range "
                            f"{'缺失' if not content_range else '格式异常'}"
                        )
                    start, end, response_total = map(int, match.groups())
                    if (start != offset or end < start or end > requested_end
                            or end >= response_total
                            or (total is not None and response_total != total)):
                        raise RuntimeError("B站 CDN 分段范围异常")
                    if total is None:
                        total = response_total

                    remaining = end - start + 1
                    while remaining:
                        chunk = resp.read(min(1 << 20, remaining))
                        if not chunk:
                            raise RuntimeError("B站 CDN 分段内容不完整")
                        f.write(chunk)
                        remaining -= len(chunk)
                    offset = end + 1
                    logger.info(
                        "[BiliBili] CDN 分段 %d：%d-%d/%d，HTTP %d (task=%s)",
                        segment, start, end, total, status, task,
                    )
                finally:
                    resp.close()
        if total is None or offset != total or dest.stat().st_size != total:
            raise RuntimeError("B站 CDN 下载大小校验失败")
        logger.info("[BiliBili] CDN 下载完成：%d 字节，%d 段 (task=%s)",
                    total, segment, task)
    except Exception as e:
        dest.unlink(missing_ok=True)
        logger.warning("[BiliBili] CDN 分段下载失败：%s (task=%s)",
                       str(e)[:160], task)
        raise
