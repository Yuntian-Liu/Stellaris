/**
 * 页面 1：输入页 — Starlight 设计系统
 *
 * 两段式提交流程（成本透明化）：
 *   A. 输入链接 → 点击「查看视频信息」先调 /api/estimate 拉取元数据
 *   B. 展示预估确认卡（时长 / 预计字数 / 预计 tokens）→ 用户点「确认并开始提取」才真正提交
 *
 * 视觉方向：Apple 式克制留白 + OpenAI 式简洁层级，零装饰渐变
 */
import { useEffect, useState } from 'react'
import {
  Button, Typography,
  Collapse, Tag, Tooltip, Modal, Popover,
} from 'antd'
import {
  RocketOutlined,
  InfoCircleOutlined, ClockCircleOutlined,
  FileTextOutlined, ThunderboltOutlined,
  LoadingOutlined, TeamOutlined,
} from '@ant-design/icons'
import { ArrowRight } from 'lucide-react'
import BrandEntityFooter from '../components/BrandEntityFooter'
import api from '../hooks/api'
import { clientLog } from '../utils/clientLog'
import useClipboardLink from '../hooks/useClipboardLink'
import { useAuth } from '../contexts/AuthContext'
import { GroupQrCard, GroupQrModal } from '../components/GroupQrModal'
import LabelInput from '../components/bencho/LabelInput'
import UploadDropzone from '../components/bencho/UploadDropzone'

const { Text } = Typography

/** 秒 → "mm:ss" 或 "hh:mm:ss" */
function formatDuration(sec) {
  const s = Math.round(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  const rr = String(r).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${rr}` : `${mm}:${rr}`
}

/** 千分位格式化 */
function formatNumber(n) {
  return n.toLocaleString('en-US')
}

/** 链接中间省略：保头尾（头看平台、尾看 BV 号/参数），完整链接由 Tooltip 兜底 */
function middleEllipsis(u, max = 44) {
  if (!u || u.length <= max) return u
  const head = Math.ceil(max * 0.6)
  const tail = max - head - 1
  return `${u.slice(0, head)}…${u.slice(-tail)}`
}

/** 观星小诗（与结果页同款，每次访问随机一句） */
const STAR_POEMS = [
  '今夜星空清澈，适合聆听',
  '每段声音，都值得被读懂',
  '星光落在字里行间',
  '宇宙很大，慢慢读',
  '把声音，点亮成文字',
]

export default function HomePage({ onSubmit, onNeedAuth }) {
  const { user, loading: authLoading } = useAuth()
  const [url, setUrl] = useState('')
  const [sessdata, setSessdata] = useState('')
  const [linkFocus, setLinkFocus] = useState(false)   // 链接框聚焦态（驱动分化按钮划出）
  const [estimating, setEstimating] = useState(false)   // 正在拉取预估
  const [submitting, setSubmitting] = useState(false)   // 正在提交任务
  const [estimateData, setEstimateData] = useState(null) // 预估结果（非 null 即确认态）
  const [uploadEstimate, setUploadEstimate] = useState(null) // 上传预估（选文件后填充，确认后清空）
  const [skipSegment, setSkipSegment] = useState(false)  // 降级：跳过智能分段（量子波不足时可选）
  const [error, setError] = useState(null)
  // 彩蛋诗按天轮换（同一天所有人看到同一句，与设置页星语同款机制；原为随机抽取，不会"每日更新"）
  const [poem] = useState(() => STAR_POEMS[Math.floor(Date.now() / 86400000) % STAR_POEMS.length])
  const [groupOpen, setGroupOpen] = useState(false)   // 页脚用户交流群二维码弹层

  // ── V1.6.8：Babel 正式默认模型 + 首月优惠说明 ──
  const [asrCatalog, setAsrCatalog] = useState(null)    // { default, models[] }，拉取失败=无选择卡
  const [asrModelKey, setAsrModelKey] = useState(null)
  const [betaConfirmFor, setBetaConfirmFor] = useState(null)  // 'link' | 'upload' | 'info'（正式版说明）
  const [betaChecked, setBetaChecked] = useState(false)

  useEffect(() => {
    api.getAsrModels()
      .then(d => { setAsrCatalog(d); setAsrModelKey(d.default) })
      .catch(() => { /* 清单拉取失败不阻断主流程：不出选择卡，后端按默认模型处理 */ })
  }, [])

  const selectedAsr = asrCatalog?.models?.find(m => m.key === asrModelKey) || null
  const asrMult = selectedAsr?.multiplier || 1
  // 正式版说明仅首次展示一次；ⓘ 随时重看
  const needBetaConfirm = selectedAsr?.key === 'qwen3.1' && !localStorage.getItem('asr_babel_official_v1')
  // ⓘ 说明弹窗展示对象：始终取当前 Babel 模型（V1.6.8 已去掉 beta）
  const betaModalModel = selectedAsr
  const chargePreview = (() => {
    if (!estimateData) return 0
    const raw = estimateData.est_minutes * asrMult
    return asrMult < 1 ? Math.max(1, Math.floor(raw)) : Math.max(1, Math.ceil(raw))
  })()

  // ── V1.5.0 Step2：说话人分离开关（仅支持该能力的模型显示；首开弹确认，localStorage 记住）──
  const [diarizeOn, setDiarizeOn] = useState(false)
  const [diarizeModal, setDiarizeModal] = useState(null)   // 'enable' | 'info'
  const [diarizeChecked, setDiarizeChecked] = useState(false)

  const handleAsrChange = (key) => {
    setAsrModelKey(key)
    const m = asrCatalog?.models?.find(x => x.key === key)
    clientLog.add('ui', `选择识别模型: ${key} · ${m?.multiplier || 1}x${m?.promo_active ? ' · 首月优惠' : ''}`)
    if (!m?.supports_diarization) setDiarizeOn(false)   // 切到不支持的模型时自动收起
  }
  const handleDiarizeToggle = () => {
    if (diarizeOn) { setDiarizeOn(false); clientLog.add('ui', '关闭说话人分离'); return }
    if (!localStorage.getItem('asr_diarize_accepted_v1')) {
      setDiarizeChecked(false); setDiarizeModal('enable')
      clientLog.add('ui', '开启说话人分离 → 弹首次确认')
      return
    }
    setDiarizeOn(true)
    clientLog.add('ui', '开启说话人分离')
  }

  // ── 剪贴板链接自动检测（V1.2.0；定稿 tmp/collab/clipboard-autofill/05_kimi.md）──
  // 切回页面时若剪贴板里有新的视频链接 → 弹窗（询问 + 预估）。候选人出现即探测，
  // 12s 硬超时；失败就地换一行小字。任何表态（提取/不了/×/遮罩/失败关闭）都记名单。
  const [clipProbe, setClipProbe] = useState(null)   // { status: 'loading'|'ready'|'failed', data }
  const { candidate, resolveCandidate } = useClipboardLink(
    () => !url.trim() && !estimating && !submitting
  )

  // 弹窗打开即探测（sessdata 不进弹窗；探测零成本只读元数据）
  useEffect(() => {
    if (!candidate) { setClipProbe(null); return }
    let cancelled = false
    setClipProbe({ status: 'loading', data: null })
    let rejectTimeout
    const timeout = new Promise((_, reject) => { rejectTimeout = reject })
    const timer = setTimeout(() => rejectTimeout(new Error('clip probe timeout')), 12000)
    Promise.race([api.estimate(candidate.url, ''), timeout])
      .then((data) => { if (!cancelled) setClipProbe({ status: 'ready', data }) })
      .catch(() => { if (!cancelled) setClipProbe({ status: 'failed', data: null }) })
    return () => { cancelled = true; clearTimeout(timer) }   // 清理 timer 残留（小克 09 棒 nit）
  }, [candidate])

  // 弹窗内「开始提取」：已拿到预估，直接提交（不重复探测）
  const handleClipConfirm = async () => {
    const link = candidate?.url
    if (!link || clipProbe?.status !== 'ready') return
    resolveCandidate()                // 记名单（提取过不再弹）
    setUrl(link)                      // 输入框同步显示，保持流程可见
    setEstimateData(clipProbe.data)   // 预估卡同步呈现（后台流程一致）
    setSubmitting(true)
    setError(null)
    try {
      const res = await api.submit({
        source: 'bilibili_url',
        url: link,
        sessdata: null,
        est_minutes: clipProbe.data?.est_minutes ?? null,
        skip_segment: false,
      })
      onSubmit(res)
    } catch (e) {
      setError(e.message || '提交失败，请稍后重试')
      setSubmitting(false)
    }
  }

  // 第一步：拉取成本预估
  const handleEstimate = async () => {
    if (!url.trim()) return
    setEstimating(true)
    setError(null)
    clientLog.add('ui', '解析视频信息（分化按钮/回车）')
    try {
      const data = await api.estimate(url.trim(), sessdata.trim())
      setEstimateData(data)
      clientLog.add('ui', `解析成功: ${data.duration_sec}s · 预估 ${data.est_minutes} 分钟`)
    } catch (e) {
      clientLog.add('ui', `解析失败: ${e.message}`)
      setError(e.message || '无法解析视频信息，请检查链接是否正确')
    } finally {
      setEstimating(false)
    }
  }

  // 第二步：确认后真正提交任务（Babel 正式版首次使用先展示优惠说明）
  const handleConfirmSubmit = () => {
    if (needBetaConfirm) {
      setBetaChecked(false); setBetaConfirmFor('link')
      clientLog.add('ui', `Babel 正式版首次使用 → 弹优惠说明`)
      return
    }
    doSubmitLink()
  }
  const doSubmitLink = async () => {
    setSubmitting(true)
    setError(null)
    clientLog.add('ui', `确认提交链接提取（模型=${asrModelKey || '默认'}${diarizeOn ? ' + 说话人分离' : ''}${skipSegment ? ' + 跳过分段' : ''}）`)
    try {
      const res = await api.submit({
        source: 'bilibili_url',
        url: url.trim(),
        sessdata: sessdata.trim() || null,
        est_minutes: estimateData?.est_minutes ?? null,
        skip_segment: skipSegment || diarizeOn,   // 说话人分离开启 = 跳过智能整理（后端亦强制）
        asr_model: asrModelKey || undefined,
        diarize: diarizeOn || undefined,
      })
      onSubmit(res)
    } catch (e) {
      setError(e.message || '提交失败，请稍后重试')
      setSubmitting(false)
    }
  }

  // 取消确认，回到输入态（顺带清空链接框——取消=放弃这条链接，不留残值）
  const handleCancelEstimate = () => {
    setEstimateData(null)
    setUrl('')
    if (skipSegment) setSkipSegment(false)
    if (asrCatalog) setAsrModelKey(asrCatalog.default)   // 模型选择一并重置回默认
    setDiarizeOn(false)
    setError(null)
  }

  // 链接变化时清除已展示的预估（避免拿旧预估提交新链接）
  // LabelInput 直传值，包一层适配原事件形参
  const handleUrlValue = (v) => {
    setUrl(v)
    if (estimateData) setEstimateData(null)
    if (uploadEstimate) { setUploadEstimate(null); setUplPhase('idle') }
    if (skipSegment) setSkipSegment(false)
    if (asrCatalog) setAsrModelKey(asrCatalog.default)
    setDiarizeOn(false)
  }

  // 前端用 <video>/<audio>.duration 估时长，复刻后端 estimate 公式，给 upload 也做预估卡。
  // 后端仍以 ffprobe 探到的时长为准扣费（防绕过），前端预估仅作 UX 参考。
  const getMediaDuration = (file) => new Promise((resolve) => {
    const el = document.createElement('video')
    el.preload = 'metadata'
    el.onloadedmetadata = () => {
      URL.revokeObjectURL(el.src)
      resolve(el.duration || 0)
    }
    el.onerror = () => {
      // <video> 对纯音频可能不触发 loadedmetadata，fallback 到 <audio>
      const audio = document.createElement('audio')
      audio.preload = 'metadata'
      audio.onloadedmetadata = () => {
        URL.revokeObjectURL(audio.src)
        resolve(audio.duration || 0)
      }
      audio.onerror = () => resolve(0)
      audio.src = URL.createObjectURL(file)
    }
    el.src = URL.createObjectURL(file)
  })
  const estimateUploadCost = (durationSec) => {
    // 常量与 backend/config.py 对齐：SPEECH_CHARS_PER_MIN=240, CHARS_PER_TOKEN=1.5, LLM_TOKEN_ROUNDTRIP_FACTOR=2.0
    const durationMin = durationSec / 60
    const estChars = Math.floor(durationMin * 240)
    const estTokens = Math.floor(estChars / 1.5 * 2.0)
    const estMinutes = Math.max(1, Math.ceil(durationMin))
    const estQuantum = Math.floor(estTokens / 100) + (estTokens % 100 > 40 ? 1 : 0)  // round_tokens 四成让利
    return { durationSec, estChars, estTokens, estMinutes, estQuantum }
  }

  // ── 上传区状态机（Bencho UploadDropzone 受控驱动）──
  // idle（待选）→ picked（预估卡展示中）→ uploading（真实 XHR 进度）→ done（对勾停一拍跳转）
  // refuse 为本地校验/探时长失败的抖动瞬态，1.8s 后回 idle
  const [uplPhase, setUplPhase] = useState('idle')
  const [uploadPct, setUploadPct] = useState(0)
  const [uplRefuse, setUplRefuse] = useState(null)

  const refuseDropzone = (msg) => {
    setUplPhase('refuse')
    setUplRefuse(msg)
    clientLog.add('ui', `上传被拒: ${msg}`)   // 诊断打点：拒绝原因（不含文件名，保护隐私）
    setTimeout(() => { setUplPhase('idle'); setUplRefuse(null) }, 1800)
  }

  // UploadDropzone onFile：file 为 null 表示本地校验失败（err 为红字文案）
  const handleDropzoneFile = async (file, err) => {
    if (err) { refuseDropzone(err); return }
    if (!file) return
    setError(null)
    const durationSec = await getMediaDuration(file)
    if (!durationSec || durationSec <= 0) {
      refuseDropzone('无法识别媒体时长，请检查文件是否损坏或格式不受支持')
      return
    }
    setEstimateData(null)   // 互斥：拖文件后只走上传预估态
    setUploadEstimate({ file, ...estimateUploadCost(durationSec) })
    setUplPhase('picked')
    // 诊断打点：扩展名 + 大小 + 时长（不记文件名，保护隐私）
    clientLog.add('ui', `上传文件已选: ${(file.name.split('.').pop() || '?').toLowerCase()} · ${(file.size / 1048576).toFixed(1)}MB · ${Math.round(durationSec)}s`)
  }

  // 第二步：确认后才真正上传（Babel 正式版首次使用先展示优惠说明）
  const handleConfirmUpload = () => {
    if (!uploadEstimate?.file) return
    if (needBetaConfirm) { setBetaChecked(false); setBetaConfirmFor('upload'); return }
    doConfirmUpload()
  }
  const doConfirmUpload = async () => {
    const file = uploadEstimate?.file
    if (!file) return
    setSubmitting(true)
    setError(null)
    setUploadPct(0)
    setUplPhase('uploading')
    clientLog.add('ui', '开始上传文件（XHR 进度可视化）')
    try {
      const formData = new FormData()
      formData.append('file', file)
      if (sessdata.trim()) formData.append('sessdata', sessdata.trim())
      if (asrModelKey) formData.append('asr_model', asrModelKey)
      if (diarizeOn) formData.append('diarize', 'true')
      const res = await api.uploadWithProgress(formData, setUploadPct)
      clientLog.add('ui', `上传完成: task=${res.task_id}`)
      setUplPhase('done')   // 对勾停一拍再跳详情页（动画可见性）
      setTimeout(() => {
        setUploadEstimate(null)
        setUplPhase('idle')
        onSubmit(res)
      }, 600)
    } catch (e) {
      clientLog.add('ui', `上传失败: ${e.message}${e.status ? ` (${e.status})` : ''}`)
      setUplPhase('picked')   // 上传失败回到待确认（文件还在，可重试）
      setError(e.message || '上传失败，请重试')
      setSubmitting(false)
    }
  }

  const busy = estimating || submitting

  return (
    <div className="page-enter">
      {/* ── Hero 区域（微光星点氛围）── */}
      <div className="hero-glow-container" style={{ textAlign: 'center', marginBottom: 44, position: 'relative' }}>
        {/* 星点：极克制的闪烁（藏星主题） */}
        <span className="star-dot" style={{ top: -18, left: '12%', fontSize: 13, animationDelay: '0s' }}>✦</span>
        <span className="star-dot" style={{ top: 8, right: '15%', fontSize: 10, animationDelay: '0.9s' }}>✦</span>
        <span className="star-dot" style={{ top: 64, left: '6%', fontSize: 9, animationDelay: '1.7s' }}>✦</span>
        <span className="star-dot" style={{ top: 96, right: '8%', fontSize: 12, animationDelay: '2.4s' }}>✦</span>
        <span className="star-dot" style={{ top: 122, left: '20%', fontSize: 8, animationDelay: '3s' }}>✦</span>
        {/* 标题后的柔和光晕 */}
        <div style={{
          position: 'absolute',
          top: '40%', left: '50%',
          transform: 'translate(-50%, -50%)',
          width: 480, height: 220,
          background: 'radial-gradient(ellipse at center, rgba(99,102,241,0.07) 0%, transparent 70%)',
          pointerEvents: 'none',
        }} />
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '5px 14px',
          background: 'var(--accent-light)',
          borderRadius: '9999px',
          marginBottom: 20,
          position: 'relative',
        }}>
          <span style={{ color: 'var(--accent)', fontSize: 13, lineHeight: 1, fontFamily: "'Cormorant Garamond', serif" }}>✦</span>
          <span className="font-caption" style={{
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'var(--accent)',
          }}>
            Subtitle Extractor
          </span>
          <span style={{ color: 'var(--accent)', fontSize: 13, lineHeight: 1, fontFamily: "'Cormorant Garamond', serif" }}>✦</span>
        </div>

        <h1 className="font-display font-display-lg" style={{ marginBottom: 12 }}>
          听见，然后读懂。
        </h1>
        <Text className="font-body" style={{ fontSize: 16, color: 'var(--mute)' }}>
          贴上视频链接，<span className="hero-subtitle-line2">把视频里说的话变成可以阅读的文字</span>
        </Text>
      </div>

      {/* ── 主输入卡片 ── */}
      <div className="card card--elevated" style={{ padding: '28px 28px 24px' }}>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

          {/* 视频链接输入（Bencho LabelInput + 分化按钮：静息一只胶囊框，
              聚焦/有值时圆形按钮从右缘划出；空值灰底待填、有值品牌紫）。
              入口互斥：上传预估卡展开时链接入口隐去 */}
          {!uploadEstimate && (
          <div>
            <div
              className="query-split"
              data-has={linkFocus || !!url.trim() || undefined}
              data-armed={!!url.trim() || undefined}
            >
              <LabelInput
                label="粘贴视频链接"
                corner={26}
                clearable
                value={url}
                onChange={handleUrlValue}
                onEnter={estimateData ? handleConfirmSubmit : handleEstimate}
                disabled={busy}
                autoComplete="off"
                onFocusChange={setLinkFocus}
              />
              <button
                type="button"
                className="query-go"
                onClick={estimateData ? handleConfirmSubmit : handleEstimate}
                disabled={busy || !url.trim()}
                tabIndex={linkFocus || url.trim() ? 0 : -1}
                aria-label="查看视频信息"
              >
                {estimating ? <LoadingOutlined style={{ fontSize: 17 }} /> : <ArrowRight size={18} strokeWidth={2.2} />}
              </button>
            </div>
            {/* 平台说明太长不进标签，挪框下小字（碳碳定稿） */}
            <div className="font-caption" style={{ fontSize: 12, marginTop: 6 }}>
              支持 B站 / 小红书 / YouTube；抖音暂不支持
            </div>
          </div>
          )}

          {/* ── 成本预估确认卡（estimate 成功后滑入）── */}
          {estimateData && (
            <div className="estimate-enter" style={{
              background: 'var(--surface-2)',
              border: '1px solid var(--hairline)',
              borderRadius: 'var(--r-card)',
              padding: '16px 18px 14px',
            }}>
              {/* 视频标题 */}
              <div style={{
                fontSize: 14,
                fontWeight: 500,
                color: 'var(--ink)',
                lineHeight: 1.5,
                marginBottom: 12,
                overflow: 'hidden',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
              }}>
                {estimateData.title}
              </div>

              {/* 计量行：时长 / 字数 / tokens */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <EstimateRow
                  icon={<ClockCircleOutlined />}
                  label="视频时长"
                  value={formatDuration(estimateData.duration_sec)}
                />
                <EstimateRow
                  icon={<FileTextOutlined />}
                  label="预计转写字数"
                  value={`约 ${formatNumber(estimateData.est_char_count)} 字`}
                />
                <EstimateRow
                  icon={<ThunderboltOutlined />}
                  label="智能整理预计消耗"
                  value={`约 ${formatNumber(estimateData.est_llm_tokens)} tokens`}
                  tooltip="语义分段由 LLM 完成，按输入 + 输出 tokens 计量"
                />
                {/* 计费消耗行：倍率与取整结果由当前 Babel 配置决定（V1.6.8） */}
                <EstimateRow
                  icon={<ClockCircleOutlined />}
                  label="本次消耗"
                  value={asrMult !== 1
                    ? `${estimateData.est_minutes} × ${asrMult} = ${chargePreview} 分钟 + ${diarizeOn ? 0 : estimateData.est_quantum} 量子波`
                    : `${estimateData.est_minutes} 分钟 + ${diarizeOn ? 0 : estimateData.est_quantum} 量子波`}
                  tooltip={`分钟用于语音转写，量子波用于智能分段；结算按实际用量，零头不到四成免单${asrMult !== 1 ? `；当前按 ${asrMult} 倍分钟计` : ''}${diarizeOn ? '；已开启区分说话人，不进行智能整理，量子波不消耗' : ''}`}
                />
                {estimateData.minutes_left && (() => {
                  // 周期值为 null = 该周期不限（如 Stella 日/周），只在有上限的周期里取最小
                  const vals = Object.values(estimateData.minutes_left).filter(v => v !== null)
                  if (!vals.length) return null
                  return (
                    <EstimateRow
                      icon={<FileTextOutlined />}
                      label="当前余量"
                      value={`${Math.min(...vals)} 分钟 · ${estimateData.quantum_left} 量子波`}
                    />
                  )
                })()}
                {/* 积分系统上线后，在此处追加「预计消耗积分」行 */}
              </div>

              {/* V1.6.8：Babel 正式默认模型与优惠信息 */}
              <AsrModelPicker
                catalog={asrCatalog}
                value={asrModelKey}
                onChange={handleAsrChange}
                isLoggedIn={!!user}
                onNeedAuth={onNeedAuth}
                onBetaInfo={() => setBetaConfirmFor('info')}
                diarizeOn={diarizeOn}
                onDiarizeToggle={handleDiarizeToggle}
                onDiarizeInfo={() => setDiarizeModal('info')}
              />

              <div className="font-caption" style={{
                marginTop: 12,
                paddingTop: 10,
                borderTop: '1px dashed var(--hairline-strong)',
                fontSize: 12,
              }}>
                以上为预估，实际消耗以转写结果为准
              </div>
            </div>
          )}

          {/* 分割线（仅双入口都在时出现）+ 上传区（Bencho UploadDropzone 视觉，
              真实文件链路：选中→预估卡；确认→盒内真实上传进度→对勾跳详情页）。
              入口互斥：链接预估卡展开时上传入口隐去 */}
          {!estimateData && (
          <>
          {!uploadEstimate && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            color: 'var(--hairline-strong)',
            fontSize: 13,
          }}>
            <div style={{ flex: 1, height: 1, background: 'var(--hairline)' }} />
            <span className="font-caption">或</span>
            <div style={{ flex: 1, height: 1, background: 'var(--hairline)' }} />
          </div>
          )}

          <UploadDropzone
            phase={uplPhase}
            fileInfo={uploadEstimate ? { name: uploadEstimate.file.name, size: uploadEstimate.file.size } : null}
            progress={uploadPct}
            refuseMsg={uplRefuse}
            onFile={handleDropzoneFile}
            disabled={estimating}
          />
          </>
          )}

          {/* ── 上传成本预估确认卡（选文件后滑入，与链接预估卡同款样式）── */}
          {uploadEstimate && (
            <div className="estimate-enter" style={{
              background: 'var(--surface-2)',
              border: '1px solid var(--hairline)',
              borderRadius: 'var(--r-card)',
              padding: '16px 18px 14px',
            }}>
              <div style={{
                fontSize: 14, fontWeight: 500, color: 'var(--ink)',
                lineHeight: 1.5, marginBottom: 12,
                overflow: 'hidden', display: '-webkit-box',
                WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
              }}>
                {uploadEstimate.file.name}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <EstimateRow icon={<ClockCircleOutlined />} label="时长" value={formatDuration(uploadEstimate.durationSec)} />
                <EstimateRow icon={<FileTextOutlined />} label="预计转写字数" value={`约 ${formatNumber(uploadEstimate.estChars)} 字`} />
                <EstimateRow icon={<ThunderboltOutlined />} label="智能整理预计消耗" value={`约 ${formatNumber(uploadEstimate.estTokens)} tokens`} tooltip="语义分段由 LLM 完成，按输入 + 输出 tokens 计量" />
                <EstimateRow icon={<ClockCircleOutlined />} label="本次消耗" value={asrMult > 1 ? `${uploadEstimate.estMinutes} × ${asrMult} = ${uploadEstimate.estMinutes * asrMult} 分钟 + ${diarizeOn ? 0 : uploadEstimate.estQuantum} 量子波` : `${uploadEstimate.estMinutes} 分钟 + ${diarizeOn ? 0 : uploadEstimate.estQuantum} 量子波`} tooltip={`分钟用于语音转写，量子波用于智能分段；结算按实际用量，零头不到四成免单${asrMult > 1 ? `；当前所选模型按 ${asrMult} 倍分钟计` : ''}${diarizeOn ? '；已开启区分说话人，不进行智能整理，量子波不消耗' : ''}`} />
              </div>
              {/* V1.5.0：识别模型选择（与链接预估卡同款） */}
              <AsrModelPicker
                catalog={asrCatalog}
                value={asrModelKey}
                onChange={handleAsrChange}
                isLoggedIn={!!user}
                onNeedAuth={onNeedAuth}
                onBetaInfo={() => setBetaConfirmFor('info')}
                diarizeOn={diarizeOn}
                onDiarizeToggle={handleDiarizeToggle}
                onDiarizeInfo={() => setDiarizeModal('info')}
              />
              <div className="font-caption" style={{
                marginTop: 10, paddingTop: 10,
                borderTop: '1px dashed var(--hairline-strong)', fontSize: 12,
              }}>
                以上为预估，实际消耗以转写结果为准
              </div>
            </div>
          )}

          {/* 可选 SESSDATA（仅链接流；上传预估卡展开时隐去——标注就是"仅 B 站链接"） */}
          {!uploadEstimate && (
          <Collapse
            ghost
            expandIconPlacement="end"
            items={[{
              key: 'sessdata',
              label: (
                <span className="font-caption">
                  <InfoCircleOutlined style={{ marginRight: 6 }} />
                  可选：B 站登录令牌（仅 B 站链接，更快提取 CC 字幕）
                </span>
              ),
              children: (
                <div style={{ paddingTop: 2 }}>
                  <Text className="font-body" style={{ fontSize: 13, color: 'var(--mute)', lineHeight: 1.65, display: 'block', marginBottom: 12 }}>
                    填写后 Stellaris 会尝试直接获取视频的 CC 字幕（更快、更准）。
                    不填也能正常使用，会走语音识别。
                  </Text>
                  <LabelInput
                    label="SESSDATA"
                    secret
                    value={sessdata}
                    onChange={setSessdata}
                    autoComplete="off"
                  />
                </div>
              ),
            }]}
          />
          )}

          {/* 错误提示 */}
          {error && (
            <div style={{
              padding: '10px 14px',
              background: 'var(--error-bg)',
              border: '1px solid #fecaca',
              borderRadius: 'var(--r-input)',
              color: 'var(--error)',
              fontSize: 13,
              lineHeight: 1.5,
            }}>
              {error}
            </div>
          )}

          {/* CTA 区：确认态 = 确认+取消；输入态 = 开始提取 */}
          {estimateData ? (
            (() => {
              const minutesOk = !estimateData.minutes_left ||
                Object.values(estimateData.minutes_left).every(
                  v => v === null || estimateData.est_minutes * asrMult <= v)
              const quantumOk = estimateData.quantum_left == null ||
                estimateData.est_quantum <= estimateData.quantum_left
              const canSubmit = minutesOk && (diarizeOn || quantumOk || skipSegment)
              return (
                <div>
                  {/* 降级选项：分钟够但量子波不够时才出现（说话人分离开启时本就不整理，无需降级） */}
                  {minutesOk && !quantumOk && !diarizeOn && (
                    <div style={{
                      marginBottom: 12, padding: '10px 14px',
                      background: 'var(--accent-light)', borderRadius: 'var(--r-input)',
                      fontSize: 13, color: 'var(--body)', lineHeight: 1.6,
                    }}>
                      量子波不足以支付智能分段（需 {estimateData.est_quantum}，剩 {estimateData.quantum_left}）。
                      <label style={{ marginLeft: 6, cursor: 'pointer', color: 'var(--accent)', fontWeight: 500 }}>
                        <input
                          type="checkbox"
                          checked={skipSegment}
                          onChange={e => setSkipSegment(e.target.checked)}
                          style={{ marginRight: 5 }}
                        />
                        跳过分段继续转写（输出原始切分文本）
                      </label>
                    </div>
                  )}
                  {!minutesOk && (
                    <div style={{
                      marginBottom: 12, padding: '10px 14px',
                      background: 'var(--error-bg)', borderRadius: 'var(--r-input)',
                      fontSize: 13, color: 'var(--error)', lineHeight: 1.6,
                    }}>
                      分钟额度不足，本视频约需 {estimateData.est_minutes * asrMult} 分钟{asrMult > 1 ? `（${estimateData.est_minutes} 分钟 × ${asrMult} 倍率）` : ''}。额度每日 04:00 重置。
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 12 }}>
                    <Button
                      size="large"
                      onClick={handleCancelEstimate}
                      disabled={submitting}
                      style={{ flex: '0 0 112px', borderRadius: 'var(--r-btn)', height: 44 }}
                    >
                      取消
                    </Button>
                    <Button
                      type="primary"
                      size="large"
                      icon={<RocketOutlined />}
                      loading={submitting}
                      onClick={handleConfirmSubmit}
                      disabled={!canSubmit}
                      block
                    >
                      {skipSegment ? '确认（跳过分段）' : '确认并开始提取'}
                    </Button>
                  </div>
                </div>
              )
            })()
          ) : uploadEstimate ? (
            <div style={{ display: 'flex', gap: 12 }}>
              <Button
                size="large"
                onClick={() => { setUploadEstimate(null); setUplPhase('idle'); setError(null) }}
                disabled={submitting}
                style={{ flex: '0 0 112px', borderRadius: 'var(--r-btn)', height: 44 }}
              >
                取消
              </Button>
              <Button
                type="primary"
                size="large"
                icon={<RocketOutlined />}
                loading={submitting}
                onClick={handleConfirmUpload}
                block
              >
                确认并开始提取
              </Button>
            </div>
          ) : null}
          {/* 输入态无独立 CTA：胶囊框右缘的分化按钮（query-go）接管「查看视频信息」 */}

        </div>
      </div>

      {/* ── 匿名权益提示条（仅未登录显示；「了解权益」事件总线开计费引导，同 open-exchange 先例）── */}
      {!user && !authLoading && (
        <div style={{
          marginTop: 16,
          textAlign: 'center',
          fontSize: 12,
          color: 'var(--mute)',
          lineHeight: 1.8,
        }}>
          游客体验中 · 每日 10 分钟免费转写 · 注册解锁 内容总结 / MD 笔记 / AI 解读 / 云端历史，即送 30 引力波
          <span style={{ marginLeft: 8, whiteSpace: 'nowrap' }}>
            <a
              onClick={() => window.dispatchEvent(new CustomEvent('stellaris:open-guide'))}
              style={{ color: 'var(--accent)', cursor: 'pointer' }}
            >
              了解权益
            </a>
            <span style={{ margin: '0 4px', color: 'var(--hairline-strong)' }}>/</span>
            <a onClick={onNeedAuth} style={{ color: 'var(--accent)', cursor: 'pointer', fontWeight: 500 }}>
              立即注册
            </a>
          </span>
        </div>
      )}

      {/* ── 页脚彩蛋（观星小诗）── */}
      <div className="footer-sig" style={{ textAlign: 'center', marginTop: 32 }}>
        <div className="footer-poem" style={{
          fontSize: 12,
          color: 'var(--accent)',
          fontFamily: "'Cormorant Garamond', serif",
          letterSpacing: '0.08em',
        }}>
          {poem}
        </div>
      </div>

      {/* ── 底部版本标签（含用户交流群入口：仅该段可交互，PC 悬浮出码/移动端点开）── */}
      <div style={{ textAlign: 'center', marginTop: 14 }}>
        <Tag style={{
          background: 'transparent',
          color: 'var(--mute)',
          border: '1px solid var(--hairline)',
          borderRadius: '9999px',
          fontSize: 11,
          padding: '3px 12px',
          fontWeight: 500,
        }}>
          Stellaris · 多平台视频字幕提取
          <span style={{ margin: '0 2px', color: 'var(--hairline-strong)' }}>·</span>
          <Popover
            content={<GroupQrCard />}
            trigger="hover"
            placement="top"
            styles={{ body: { padding: 12 } }}
          >
            <span
              onClick={() => setGroupOpen(true)}
              style={{ color: 'var(--accent)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <TeamOutlined style={{ fontSize: 11 }} />
              用户交流群
            </span>
          </Popover>
        </Tag>
      </div>

      {/* 首页页脚企业落款 */}
      <BrandEntityFooter />
      <GroupQrModal open={groupOpen} onClose={() => setGroupOpen(false)} />

      {/* ── Babel 正式版与首月优惠说明（V1.6.8）：首次使用提示一次，ⓘ 随时重看 ── */}
      <Modal
        open={!!betaConfirmFor}
        onCancel={() => setBetaConfirmFor(null)}
        width={420}
        centered
        title={<span className="font-display">Babel 正式版与首月优惠</span>}
        footer={null}
      >
        <div className="font-body" style={{ fontSize: 13, color: 'var(--body)', lineHeight: 1.8, marginBottom: 14 }}>
          <div className="babel-modal-hero">
            <div className="babel-modal-eyebrow">BABEL · OFFICIAL</div>
            <b>{betaModalModel?.label}</b>
            <div className="babel-modal-subtitle">正式默认模型</div>
          </div>
          <ul style={{ paddingLeft: 18, margin: '8px 0' }}>
            <li>支持中 / 英 / 日 / 韩等 31 种语言自动识别</li>
            <li>正常按 {betaModalModel?.multiplier || 1} 倍分钟额度计费</li>
          </ul>
          <div className="babel-promo-card">
            <div className="babel-promo-card__title"><span className="babel-promo-card__badge">0.8×</span> 首月限时优惠</div>
            <div className="babel-promo-card__dates">
              <div><span>开始</span><strong>2026-12-24 04:00</strong></div>
              <div><span>结束</span><strong>2027-01-24 04:00</strong></div>
              <div className="babel-promo-card__note">之后恢复 1 倍分钟额度</div>
            </div>
          </div>
          {betaConfirmFor !== 'info' && (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 6, cursor: 'pointer', userSelect: 'none' }}>
              <input
                type="checkbox"
                checked={betaChecked}
                onChange={e => setBetaChecked(e.target.checked)}
                style={{ marginTop: 4 }}
              />
              <span style={{ color: 'var(--accent)', fontWeight: 500 }}>我已了解正式版与首月优惠信息</span>
            </label>
          )}
        </div>
        {betaConfirmFor === 'info' ? (
          <Button block onClick={() => setBetaConfirmFor(null)} style={{ borderRadius: 'var(--r-btn)' }}>知道了</Button>
        ) : (
          <div style={{ display: 'flex', gap: 10 }}>
            <Button block onClick={() => setBetaConfirmFor(null)}>再想想</Button>
            <Button
              block
              type="primary"
              disabled={!betaChecked}
              onClick={() => {
                localStorage.setItem('asr_babel_official_v1', '1')
                clientLog.add('ui', `Babel 正式版与优惠说明已确认`)
                const act = betaConfirmFor
                setBetaConfirmFor(null)
                if (act === 'link') doSubmitLink()
                else if (act === 'upload') doConfirmUpload()
              }}
              style={{ borderRadius: 'var(--r-btn)' }}
            >
              确认并开始提取
            </Button>
          </div>
        )}
      </Modal>

      {/* ── 说话人分离说明弹窗（V1.5.0 Step2）：enable 模式=首次开启必确认（勾选放行，
          localStorage 记住）；info 模式=开关旁 ⓘ 随时重看（只读）── */}
      <Modal
        open={!!diarizeModal}
        onCancel={() => setDiarizeModal(null)}
        width={420}
        centered
        title={<span className="font-display">{diarizeModal === 'info' ? '「区分说话人」说明' : '开启「区分说话人」前，请确认'}</span>}
        footer={null}
      >
        <div className="font-body" style={{ fontSize: 13, color: 'var(--body)', lineHeight: 1.8, marginBottom: 14 }}>
          开启后，每段内容会标注说话人（说话人 1、说话人 2……）：
          <ul style={{ paddingLeft: 18, margin: '8px 0' }}>
            <li>字幕按说话人轮换排版：文本按回合分节，SRT 每条带 [说话人N] 标签</li>
            <li>不再进行 AI 智能整理（语义分段），也<strong>不消耗量子波</strong></li>
            <li>说话人较多、抢话重叠或背景嘈杂时，分离可能不准确</li>
            <li>建议用于 2 小时以内的音视频</li>
          </ul>
          {diarizeModal === 'enable' && (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 6, cursor: 'pointer', userSelect: 'none' }}>
              <input
                type="checkbox"
                checked={diarizeChecked}
                onChange={e => setDiarizeChecked(e.target.checked)}
                style={{ marginTop: 4 }}
              />
              <span style={{ color: 'var(--error)', fontWeight: 500 }}>我已理解开启后的上述变化，仍要开启</span>
            </label>
          )}
        </div>
        {diarizeModal === 'info' ? (
          <Button block onClick={() => setDiarizeModal(null)} style={{ borderRadius: 'var(--r-btn)' }}>知道了</Button>
        ) : (
          <div style={{ display: 'flex', gap: 10 }}>
            <Button block onClick={() => setDiarizeModal(null)}>再想想</Button>
            <Button
              block
              type="primary"
              disabled={!diarizeChecked}
              onClick={() => {
                localStorage.setItem('asr_diarize_accepted_v1', '1')
                clientLog.add('ui', '说话人分离首次确认已通过')
                setDiarizeModal(null)
                setDiarizeOn(true)
              }}
              style={{ borderRadius: 'var(--r-btn)' }}
            >
              确认并开启
            </Button>
          </div>
        )}
      </Modal>

      {/* ── 剪贴板链接检测弹窗（信息层级：弹窗负责"问"，预估区负责"帮你决定"）── */}
      <Modal
        open={!!candidate}
        onCancel={resolveCandidate}
        footer={null}
        width={400}
        centered
        title={<span className="font-display">提取刚复制的视频链接？</span>}
      >
        {candidate && (
          <>
            {/* 识别到的链接（中间省略保头尾；悬停/点按 Tooltip 看完整链接） */}
            <Tooltip title={candidate.url} placement="bottom">
              <div className="font-mono" style={{
                fontSize: 12,
                color: 'var(--mute)',
                background: 'var(--surface-2)',
                borderRadius: 6,
                padding: '6px 10px',
                marginBottom: 14,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}>
                {middleEllipsis(candidate.url)}
              </div>
            </Tooltip>

            {/* 内容区三态：loading / ready / failed */}
            {clipProbe?.status === 'loading' && (
              <div className="font-caption" style={{
                fontSize: 13, padding: '18px 0', textAlign: 'center', color: 'var(--mute)',
              }}>
                <LoadingOutlined style={{ marginRight: 8, color: 'var(--accent)' }} />
                正在读取视频信息…
              </div>
            )}

            {clipProbe?.status === 'failed' && (
              <div className="font-caption" style={{
                fontSize: 13, padding: '12px 0 16px', color: 'var(--mute)', lineHeight: 1.7,
              }}>
                读取视频信息失败，可关闭后手动粘贴重试。
              </div>
            )}

            {clipProbe?.status === 'ready' && clipProbe.data && (
              <div style={{
                background: 'var(--surface-2)',
                border: '1px solid var(--hairline)',
                borderRadius: 'var(--r-card)',
                padding: '14px 16px 12px',
                marginBottom: 4,
              }}>
                <div style={{
                  fontSize: 14, fontWeight: 500, color: 'var(--ink)', lineHeight: 1.5,
                  marginBottom: 10, overflow: 'hidden', display: '-webkit-box',
                  WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                }}>
                  {clipProbe.data.title}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <EstimateRow
                    icon={<ClockCircleOutlined />}
                    label="视频时长"
                    value={formatDuration(clipProbe.data.duration_sec)}
                  />
                  <EstimateRow
                    icon={<FileTextOutlined />}
                    label="预计转写字数"
                    value={`约 ${formatNumber(clipProbe.data.est_char_count)} 字`}
                  />
                  <EstimateRow
                    icon={<ThunderboltOutlined />}
                    label="智能整理预计消耗"
                    value={`约 ${formatNumber(clipProbe.data.est_llm_tokens)} tokens`}
                    tooltip="语义分段由 LLM 完成，按输入 + 输出 tokens 计量"
                  />
                  <EstimateRow
                    icon={<ClockCircleOutlined />}
                    label="本次消耗"
                    value={`${clipProbe.data.est_minutes} 分钟 + ${clipProbe.data.est_quantum} 量子波`}
                    tooltip="分钟用于语音转写，量子波用于智能分段；结算按实际用量，零头不到四成免单"
                  />
                </div>
              </div>
            )}

            {/* 快捷路径固定默认模型（V1.5.0 标注，防"不知道能选模型"的误导） */}
            <div className="font-caption" style={{
              fontSize: 11, color: 'var(--mute)', lineHeight: 1.6, marginTop: 12,
            }}>
              快捷提取使用默认识别模型{asrCatalog?.models?.find(m => m.key === asrCatalog?.default)?.label
                ? `（${asrCatalog.models.find(m => m.key === asrCatalog.default).label}）` : ''}；
              多语言内容可前往主页选择其他模型后提交
            </div>

            {/* 按钮行：failed 态只留关闭 */}
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <Button block onClick={resolveCandidate}>
                {clipProbe?.status === 'failed' ? '关闭' : '不了'}
              </Button>
              {clipProbe?.status !== 'failed' && (
                <Button
                  block
                  type="primary"
                  disabled={clipProbe?.status !== 'ready'}
                  onClick={handleClipConfirm}
                  style={{ borderRadius: 'var(--r-btn)' }}
                >
                  确认并开始提取
                </Button>
              )}
            </div>
          </>
        )}
      </Modal>
    </div>
  )
}

/* ── 子组件：识别模型选择卡（V1.6.8，正式默认模型与优惠信息）── */
function AsrModelPicker({ catalog, value, onChange, isLoggedIn, onNeedAuth, onBetaInfo,
                          diarizeOn, onDiarizeToggle, onDiarizeInfo }) {
  if (!catalog?.models?.length) return null
  const selected = catalog.models.find(m => m.key === value)
  return (
    <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px dashed var(--hairline-strong)' }}>
      <div className="font-caption" style={{ fontSize: 12, color: 'var(--mute)', marginBottom: 8 }}>
        语音识别模型
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {catalog.models.map(m => {
          const active = value === m.key
          return (
            <div
              key={m.key}
              onClick={() => onChange(m.key)}
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--r-input)',
                border: `1px solid ${active ? 'var(--accent)' : 'var(--hairline)'}`,
                background: active ? 'var(--accent-light)' : 'transparent',
                cursor: 'pointer',
                transition: 'border-color 0.15s, background 0.15s',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                <span className="babel-model-label">{m.label}</span>
                {m.promo_active && <Tag color="purple" style={{ marginInlineEnd: 0, fontSize: 10, lineHeight: '16px' }}>首月优惠</Tag>}
                <Tooltip title="查看模型与优惠信息">
                  <InfoCircleOutlined
                    onClick={(e) => { e.stopPropagation(); onBetaInfo?.() }}
                    style={{ fontSize: 12, color: 'var(--mute)', cursor: 'pointer' }}
                  />
                </Tooltip>
                <span className="babel-model-mult">
                  {`${m.multiplier}x 消耗`}
                </span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--mute)', lineHeight: 1.5 }}>
                {m.languages} · {m.desc}
              </div>
            </div>
          )
        })}
      </div>
      {/* V1.5.0 Step2：说话人分离开关（仅支持该能力的模型被选中时显示） */}
      {selected?.supports_diarization && (
        <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12, color: 'var(--body)' }}>
            <input type="checkbox" checked={diarizeOn} onChange={onDiarizeToggle} />
            区分说话人（标出每段内容是谁说的）
          </label>
          <Tooltip title="查看功能说明">
            <InfoCircleOutlined
              onClick={onDiarizeInfo}
              style={{ fontSize: 12, color: 'var(--mute)', cursor: 'pointer' }}
            />
          </Tooltip>
        </div>
      )}
    </div>
  )
}

/* ── 子组件：预估计量行 ── */
function EstimateRow({ icon, label, value, tooltip }) {
  const labelEl = (
    <span className="font-caption" style={{ fontSize: 13 }}>
      {label}
      {tooltip && (
        <Tooltip title={tooltip}>
          <InfoCircleOutlined style={{ marginLeft: 5, fontSize: 11, color: 'var(--hairline-strong)' }} />
        </Tooltip>
      )}
    </span>
  )
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <span style={{ color: 'var(--mute)', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
        <span style={{ color: 'var(--accent)', fontSize: 13 }}>{icon}</span>
        {labelEl}
      </span>
      <span className="font-mono" style={{ fontWeight: 500, color: 'var(--ink)', fontSize: 13 }}>
        {value}
      </span>
    </div>
  )
}
