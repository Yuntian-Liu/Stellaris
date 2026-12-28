/**
 * 设置页 — 对标 Datelife 信息架构的 Starlight 实现
 *
 * 分区：用户信息行 / 数据统计卡 / 个人资料 / 会员权益(占位) /
 *       账号安全(修改密码双通道) / 关于(版本+协议+版本日志) / 退出登录
 */
import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useMatch, useSearchParams } from 'react-router'
import { Button, Input, Modal, Tabs, Tag, message } from 'antd'
import {
  ArrowLeftOutlined, RightOutlined, UserOutlined, MailOutlined, MobileOutlined,
  IdcardOutlined, CrownOutlined, LockOutlined, FileTextOutlined,
  SafetyCertificateOutlined, HistoryOutlined, LogoutOutlined,
  EditOutlined, GithubOutlined, DownOutlined, DotChartOutlined,
  GiftOutlined, CreditCardOutlined, MessageOutlined,
  ExperimentOutlined, FolderOpenOutlined, TeamOutlined,
  QuestionCircleOutlined, StarOutlined,
} from '@ant-design/icons'
import api, { authApi, getToken, ticketApi, vaultApi } from '../hooks/api'
import { useAuth } from '../contexts/AuthContext'
import AgreementModal from '../components/AgreementModal'
import CaptchaField from '../components/auth/CaptchaField'
import PhoneBindModal from '../components/auth/PhoneBindModal'
import OtpInput from '../components/bencho/OtpInput'
import LabelInput from '../components/bencho/LabelInput'
import ExchangeModal from '../components/ExchangeModal'
import MembershipCards from '../components/MembershipCards'
import RedeemModal from '../components/RedeemModal'
import MembershipHistoryModal from '../components/MembershipHistoryModal'
import FeedbackView from '../components/FeedbackView'
import TierBadge from '../components/TierBadge'
import UserVaultPanel from '../components/UserVaultPanel'
import VaultGuideModal from '../components/VaultGuideModal'
import { clientLog } from '../utils/clientLog'
import LedgerView from '../components/LedgerView'
import { GroupQrModal } from '../components/GroupQrModal'
import { HelpCenterView } from '../components/HelpCenter'
import StarMapView from '../components/StarMapView'
import { tierMeta } from '../utils/tier'
import { avatarUrl } from '../utils/avatar'
import { APP_VERSION, CHANGELOG } from '../utils/changelog'
import BrandEntityFooter from '../components/BrandEntityFooter'


/** 每日星语（按日期轮换，同一天所有人看到同一句） */
const STAR_LINES = [
  '今夜星空清澈，适合聆听。',
  '每一段声音，都是一颗星。',
  '星光不问赶路人。',
  '你的每一次提取，都在点亮星图。',
  '听见，然后读懂。',
  '宇宙的回声，落在文字里。',
  '慢慢读，星光不散。',
]
function dailyStarLine() {
  const day = Math.floor(Date.now() / 86400000)
  return STAR_LINES[day % STAR_LINES.length]
}

/** 千分位缩写 */
function fmt(n) {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

export default function SettingsView({ onBack, onOpenHistory }) {
  const { user, logout, refresh } = useAuth()
  // ── Phase 2 二级界面 URL 镜像 ──
  // 渲染真源仍是内部 state（保住 SubviewShell 两段退出动画）；URL 只做两件事：
  //   ① 栈管理：打开 push /settings/:sub → 浏览器后退可逐级退；② 深链：刷新直达对应二级界面。
  // 三个方向的全在这一个 sync effect（下方 [urlSub] effect）：
  //   URL 出现 sub → 打开（深链/前进/下钻）；URL sub 消失但 state 开着 → 走 closeWith 两段动画（后退）；
  //   按钮关闭走原路（动画 → onAnimDone 里回根导航），URL 已回根时 sync 自然跳过。
  const navigate = useNavigate()
  const settingsSubMatch = useMatch('/settings/:sub')
  const [searchParams] = useSearchParams()
  const SUBVIEW_KEYS = ['member', 'ledger', 'feedback', 'lab', 'help', 'stars']
  const urlSub = SUBVIEW_KEYS.includes(settingsSubMatch?.params.sub)
    ? settingsSubMatch.params.sub : null
  const pushSub = (key) => {
    // 打开 = 自己 setState（openX 里）+ 推 URL（栈管理/深链）。禁止在这里 scrollTo：
    // 底层 scrollY 全程不动是 V1.3.1 特性（关闭二级界面落回原滚动位置），且整页跳动重绘
    // 叠加毛玻璃/宽度动画同帧合成是 Edge 渲染进程崩溃（错误码5）的最大嫌疑人
    if (urlSub === key) return
    navigate(`/settings/${key}`)
  }
  const goSettingsRoot = () => { if (urlSub) navigate('/settings', { replace: true }) }

  const [stats, setStats] = useState(null)
  const [billing, setBilling] = useState(null)
  const [agreementOpen, setAgreementOpen] = useState(false)
  const [agreementType, setAgreementType] = useState('agreement')
  const [changelogOpen, setChangelogOpen] = useState(false)
  const [ossOpen, setOssOpen] = useState(false)
  const [nicknameOpen, setNicknameOpen] = useState(false)
  const [avatarOpen, setAvatarOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [exchangeOpen, setExchangeOpen] = useState(false)
  const [redeemOpen, setRedeemOpen] = useState(false)     // 兑换码弹窗
  const [memHistoryOpen, setMemHistoryOpen] = useState(false) // 开通记录弹窗
  const [ledgerView, setLedgerView] = useState(false)   // 消耗记录二级界面
  const [ledgerTab, setLedgerTab] = useState('minute')  // 消耗记录初始页签
  const [memberView, setMemberView] = useState(false)   // 会员权益二级界面（Phase 2 起内部 state，原 App 传入）
  const [feedbackOpen, setFeedbackOpen] = useState(false)   // 反馈与建议二级界面
  const [ticketUnread, setTicketUnread] = useState(false)   // 工单未读红点
  const [labOpen, setLabOpen] = useState(false)             // 星轨实验室二级界面
  const [groupOpen, setGroupOpen] = useState(false)         // 用户交流群二维码弹层
  const [helpOpen, setHelpOpen] = useState(false)           // 帮助中心二级界面

  // 检查工单未读（反馈入口红点）
  useEffect(() => {
    ticketApi.listMine().then((r) =>
      setTicketUnread((r.items || []).some((t) => t.unread))
    ).catch(() => {})
  }, [])

  useEffect(() => {
    api.getStats().then(setStats).catch(() => setStats(null))
    const loadBilling = () => api.getBilling().then(setBilling).catch(() => {})
    loadBilling()
    window.addEventListener('stellaris:billing-changed', loadBilling)
    return () => window.removeEventListener('stellaris:billing-changed', loadBilling)
  }, [])

  const openAgreement = (type) => { setAgreementType(type); setAgreementOpen(true) }

  // 会员信息速览（头像区 + 入口行共用）；trial 也显示到期时间
  const paidTiers = ['trial', 'stargazer', 'voyager', 'odyssey']
  const isPaid = paidTiers.includes(billing?.tier)
  const isStella = billing?.tier === 'stella'
  const expireDate = billing?.expire_at ? new Date(billing.expire_at) : null
  const expireLine = isPaid && expireDate
    ? `有效期至 ${expireDate.getFullYear()} 年 ${expireDate.getMonth() + 1} 月 ${expireDate.getDate()} 日`
    : isStella ? '会员永久有效' : null
  const memberShort = isPaid && expireDate
    ? `${billing.tier_name} · ${expireDate.getMonth() + 1} 月 ${expireDate.getDate()} 日到期`
    : isStella ? 'Stella · 永久' : (billing?.tier_name || '免费版')

  // 导出诊断日志（带 token 的 fetch 下载，脱敏 JSON；V0.10.1 注入前端操作日志）
  const downloadDiagnostics = async () => {
    try {
      const res = await fetch('/api/diagnostics/export', {
        headers: { Authorization: `Bearer ${getToken()}` },
      })
      if (!res.ok) throw new Error(`导出失败 (${res.status})`)
      const data = await res.json()
      // 注入前端操作日志；V1.3.0（Codex 04/05 棒）：导出前递归 URL 脱敏——
      // 嵌套对象/数组全形态，这份包会发给开发者（工单附件）
      const maskUrls = (s) => String(s ?? '').replace(/https?:\/\/\S+/gi, '[链接已脱敏]')
      const wash = (o) => {
        if (Array.isArray(o)) return o.map(wash)
        if (o && typeof o === 'object') {
          return Object.fromEntries(Object.entries(o).map(([k, v]) => [maskUrls(k), wash(v)]))
        }
        return typeof o === 'string' ? maskUrls(o) : o
      }
      data.client_events = wash(clientLog.dump())
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `stellaris-diagnostics-${Date.now()}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      message.success('诊断日志已导出，可发给开发者排查问题')
    } catch (e) {
      message.error(e.message)
    }
  }

  const handleLogout = () => {
    Modal.confirm({
      title: '退出登录？',
      content: '退出后需要重新验证邮箱或输入密码才能登录。',
      centered: true,
      okText: '退出登录',
      okButtonProps: { danger: true },
      cancelText: '再想想',
      onOk: () => { logout(); onBack() },
    })
  }

  // ── 二级界面关闭（V1.3.0 新架构：SubviewShell 固定不透明外壳 + 两段退出；
  // 底层 window.scrollY 全程不动，不再需要保存/恢复滚动）──
  // closeWith 触发关闭：reduced-motion 立即完成；closing 中防重入
  const _isReducedMotion = () =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const closeWith = (closing, setOpen, setClosing) => {
    if (closing) return   // 防重入：关闭动画进行中忽略重复点击
    if (_isReducedMotion()) { setOpen(false); return }
    setClosing(true)
  }

  const [memberClosing, setMemberClosing] = useState(false)
  const [ledgerClosing, setLedgerClosing] = useState(false)
  const closeMember = () => closeWith(memberClosing, setMemberView, setMemberClosing)
  const closeLedger = () => closeWith(ledgerClosing, setLedgerView, setLedgerClosing)
  // 打开动作 = 立即 setState + pushSub 推 URL；互斥关闭保留立即 set（原本就开着的其他 subview 无动画直关）。
  // setState 与 navigate 同帧无害（sync effect 带 !xxxView 判断，不会重复打开）
  const openMember = () => {
    setFeedbackOpen(false)
    setLedgerView(false)
    setStarsOpen(false)
    setMemberView(true)
    pushSub('member')
  }
  const openLedger = (tab) => {
    setFeedbackOpen(false)
    setMemberView(false)
    setStarsOpen(false)
    if (tab) setLedgerTab(tab)
    setLedgerView(true)
    pushSub('ledger')
  }
  const openFeedback = () => {
    setMemberView(false)
    setLedgerView(false)
    setHelpOpen(false)
    setStarsOpen(false)
    setTicketUnread(false)
    setFeedbackOpen(true)
    pushSub('feedback')
  }
  const [feedbackClosing, setFeedbackClosing] = useState(false)
  const closeFeedback = () => {
    closeWith(feedbackClosing, setFeedbackOpen, setFeedbackClosing)
    // 返回后刷新红点（用户可能在反馈页读了工单）
    ticketApi.listMine().then((r) =>
      setTicketUnread((r.items || []).some((t) => t.unread))
    ).catch(() => {})
  }
  // ── 星轨实验室二级界面（同款固定 shell；结果页「去申请」经 /settings/lab 深链直达）──
  const [labClosing, setLabClosing] = useState(false)
  const openLab = () => {
    setMemberView(false)
    setLedgerView(false)
    setFeedbackOpen(false)
    setHelpOpen(false)
    setStarsOpen(false)
    setLabOpen(true)
    pushSub('lab')
  }
  const closeLab = () => closeWith(labClosing, setLabOpen, setLabClosing)
  // ── 帮助中心二级界面（同款固定 shell；overlay 互斥同上）──
  const [helpClosing, setHelpClosing] = useState(false)
  const openHelp = () => {
    setMemberView(false)
    setLedgerView(false)
    setFeedbackOpen(false)
    setLabOpen(false)
    setStarsOpen(false)
    setHelpOpen(true)
    pushSub('help')
  }
  const closeHelp = () => closeWith(helpClosing, setHelpOpen, setHelpClosing)
  // ── 版本星图二级界面（V1.4.0 · 第 60 版纪念；同款宽版 shell）──
  const [starsOpen, setStarsOpen] = useState(false)
  const [starsClosing, setStarsClosing] = useState(false)
  const openStars = () => {
    setMemberView(false)
    setLedgerView(false)
    setFeedbackOpen(false)
    setLabOpen(false)
    setHelpOpen(false)
    setStarsOpen(true)
    pushSub('stars')
  }
  const closeStars = () => closeWith(starsClosing, setStarsOpen, setStarsClosing)
  // （帮助中心宽版联动：Phase 2 起 App 从 URL 派生宽窄，onWideSubview 回调废止）

  // ── URL ⇄ state 同步（Phase 2 核心，三个方向一个 effect）──
  // 打开方向：URL 出现 sub（深链刷新/浏览器前进/下钻事件）且对应 state 还没开 → 打开
  // 关闭方向：URL sub 消失/换人（浏览器后退、设置根导航）但 state 还开着 → 走 closeWith 两段动画
  // 按钮关闭不经过这里：closeWith 动画 → onAnimDone 里回根导航，届时 state 已关、sync 自然跳过
  useEffect(() => {
    if (urlSub === 'member' && !memberView) setMemberView(true)
    if (urlSub === 'lab' && !labOpen) openLab()
    if (urlSub === 'feedback' && !feedbackOpen) openFeedback()
    if (urlSub === 'help' && !helpOpen) openHelp()
    if (urlSub === 'stars' && !starsOpen) openStars()
    if (urlSub === 'ledger' && !ledgerView) openLedger(searchParams.get('tab'))
    else if (urlSub === 'ledger' && ledgerView && searchParams.get('tab')) setLedgerTab(searchParams.get('tab'))   // 已开着时下钻换页签
    if (urlSub !== 'member' && memberView && !memberClosing) closeWith(memberClosing, setMemberView, setMemberClosing)
    if (urlSub !== 'ledger' && ledgerView && !ledgerClosing) closeWith(ledgerClosing, setLedgerView, setLedgerClosing)
    if (urlSub !== 'feedback' && feedbackOpen && !feedbackClosing) closeWith(feedbackClosing, setFeedbackOpen, setFeedbackClosing)
    if (urlSub !== 'lab' && labOpen && !labClosing) closeWith(labClosing, setLabOpen, setLabClosing)
    if (urlSub !== 'help' && helpOpen && !helpClosing) closeWith(helpClosing, setHelpOpen, setHelpClosing)
    if (urlSub !== 'stars' && starsOpen && !starsClosing) closeWith(starsClosing, setStarsOpen, setStarsClosing)
  }, [urlSub, searchParams])   // eslint-disable-line react-hooks/exhaustive-deps

  // 头像菜单「设置」= 回到设置根（App 现直接 navigate('/settings')，sub 消失由上方 sync 走动画关闭 + 回顶在 App 侧）
  // 结果页「去申请」→ /settings/lab 深链直达（原 initLab 机制废止，sync effect 接管）

  // V1.3.0：二级界面打开期间锁死底层 body 滚动——否则 shell 内容不满屏时
  // 滚轮会穿透滚动底层设置页（碳碳实测）
  const anySubviewOpen = memberView || ledgerView || feedbackOpen || labOpen || helpOpen
  useEffect(() => {
    if (anySubviewOpen) {
      document.body.style.overflow = 'hidden'
      return () => { document.body.style.overflow = '' }
    }
  }, [anySubviewOpen])

  return (
    <div style={{ position: 'relative' }}>
      <div className="page-enter" style={{ maxWidth: 560, margin: '-14px auto 0' }}>
        {/* 顶部：返回 + 标题 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack} />
          <h1 className="font-display font-display-sm" style={{ margin: 0 }}>设置</h1>
        </div>

        {/* 工单未读通知条（顶端可见，无需下滑） */}
        {ticketUnread && (
          <div onClick={() => { openFeedback() }}
            style={{
              display: 'flex', alignItems: 'center', gap: 8,
              padding: '10px 14px', marginBottom: 16,
              background: 'var(--accent-light)',
              borderRadius: 'var(--r-input)',
              cursor: 'pointer', fontSize: 13, color: 'var(--accent)', fontWeight: 500,
            }}>
            <MessageOutlined style={{ fontSize: 14 }} />
            您的工单有新回复
            <span style={{ marginLeft: 'auto', fontSize: 11, opacity: 0.7 }}>查看</span>
          </div>
        )}

      {/* ── 用户信息行 ── */}
      <div className="card" style={{
        padding: '16px 18px', display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16,
      }}>
        <img
          src={avatarUrl(user.avatar_seed)} alt="头像"
          style={{
            width: 56, height: 56, borderRadius: '50%', border: '1px solid var(--hairline)',
            boxShadow: tierMeta(billing?.tier).ring
              ? `0 0 0 2.5px ${tierMeta(billing?.tier).ring}` : 'none',
          }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 16, color: 'var(--ink)', display: 'flex', alignItems: 'center', gap: 8 }}>
            {user.nickname}
            <TierBadge tier={billing?.tier} />
          </div>
          <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 3 }}>{user.email}</div>
          {expireLine && (
            <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 2 }}>{expireLine}</div>
          )}
        </div>
      </div>

      {/* ── 数据统计卡（星光品牌横幅）── */}
      <div style={{
        position: 'relative',
        borderRadius: 'var(--r-card)',
        padding: '20px 22px 16px',
        marginBottom: 24,
        background: 'linear-gradient(135deg, #4f46e5 0%, #6d28d9 100%)',
        color: '#fff',
        overflow: 'hidden',
      }}>
        {/* 角落装饰 */}
        <div style={{
          position: 'absolute', top: -30, right: -20, width: 120, height: 120,
          borderRadius: '50%', background: 'rgba(255,255,255,0.08)',
        }} />
        <span style={{
          position: 'absolute', top: 16, right: 20, fontSize: 18,
          fontFamily: "'Cormorant Garamond', serif", opacity: 0.9,
        }}>✦</span>
        <div style={{ position: 'relative' }}>
          <div style={{ fontSize: 13, opacity: 0.85, marginBottom: 6 }}>在 Stellaris 的星轨上</div>
          <div style={{ fontSize: 15, lineHeight: 1.7 }}>
            已提取 <b style={{ fontSize: 22 }}>{stats ? stats.videos_extracted : '-'}</b> 个视频
            · 转写 <b style={{ fontSize: 22 }}>{stats ? fmt(stats.chars_transcribed) : '-'}</b> 字
          </div>
          <div style={{
            display: 'flex', gap: 10, marginTop: 14, paddingTop: 12,
            borderTop: '1px solid rgba(255,255,255,0.18)',
          }}>
            <MiniStat label="MD 笔记" value={stats ? fmt(stats.md_notes) : '-'} />
            <MiniStat label="AI 解读" value={stats ? fmt(stats.chat_rounds) : '-'} />
            <MiniStat label="累计 tokens" value={stats ? fmt(stats.tokens_used) : '-'} />
          </div>
          <div style={{ fontSize: 11, opacity: 0.7, marginTop: 12 }}>{dailyStarLine()}</div>
        </div>
      </div>

      {/* ── 个人资料 ── */}
      <SectionTitle>个人资料</SectionTitle>
      <SectionCard>
        <RowItem icon={<UserOutlined />} tint="#ec4899" label="头像"
          value={<img src={avatarUrl(user.avatar_seed)} alt="" style={{ width: 28, height: 28, borderRadius: '50%' }} />}
          onClick={() => setAvatarOpen(true)} />
        <Divider />
        <RowItem icon={<EditOutlined />} tint="#3b82f6" label="昵称"
          value={user.nickname} onClick={() => setNicknameOpen(true)} />
        <Divider />
        <RowItem icon={<MailOutlined />} tint="#10b981" label="邮箱" value={user.email} />
        <Divider />
        <RowItem
          icon={<MobileOutlined />} tint="#0ea5e9" label="手机号"
          value={user.phone ? `${user.phone.slice(0, 3)}****${user.phone.slice(-4)}` : '未绑定'}
          onClick={() => setPhoneOpen(true)}
        />
        <Divider />
        <RowItem icon={<IdcardOutlined />} tint="#8b5cf6" label="UID"
          value={<span className="font-mono">{user.uid}</span>} />
        <Divider />
        <RowItem icon={<LockOutlined />} tint="#6366f1" label="修改密码"
          value="旧密码 / 验证码" onClick={() => setPasswordOpen(true)} />
      </SectionCard>

      {/* ── 会员权益（入口 → 二级界面会员卡）── */}
      <SectionTitle>会员权益</SectionTitle>
      <SectionCard>
        <RowItem icon={<CrownOutlined />} tint="#f59e0b" label="会员权益"
          value={memberShort}
          onClick={openMember} />
        <Divider />
        <RowItem icon={<DotChartOutlined />} tint="#6366f1" label="货币兑换"
          value={billing
            ? (billing.exchange_month_cap == null
              ? '量子波⇄引力波 · 不限次'
              : `量子波⇄引力波 · 本月还可兑 ${billing.exchange_month_cap - billing.exchange_month_used} 次`)
            : '量子波⇄引力波'}
          onClick={() => setExchangeOpen(true)} />
        <Divider />
        <RowItem icon={<HistoryOutlined />} tint="#0ea5e9" label="消耗记录"
          value="分钟 / 量子波 / 引力波流水"
          onClick={() => openLedger()} />
        <Divider />
        <RowItem icon={<FileTextOutlined />} tint="#10b981" label="提取历史"
          value="回到任意一次结果页"
          onClick={onOpenHistory} />
        <Divider />
        <RowItem icon={<GiftOutlined />} tint="#ec4899" label="兑换码"
          value="会员 / 邀请码激活"
          onClick={() => setRedeemOpen(true)} />
        <Divider />
        <RowItem icon={<CreditCardOutlined />} tint="#f59e0b" label="开通记录"
          value="爱发电 / 兑换码"
          onClick={() => setMemHistoryOpen(true)} />
      </SectionCard>

      {/* ── 账号安全 已并入「个人资料」── */}

      {/* ── 关于 ── */}
      <SectionTitle>关于</SectionTitle>
      <SectionCard>
        <RowItem icon={<FileTextOutlined />} tint="#0ea5e9" label="当前版本" value={APP_VERSION} />
        <Divider />
        <RowItem icon={<HistoryOutlined />} tint="#f97316" label="版本日志"
          onClick={() => setChangelogOpen(true)} />
        <Divider />
        <RowItem icon={<StarOutlined />} tint="#f59e0b" label={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            版本星图
            {/* 限定徽章：第 60 版纪念产物，后续保留视运营情况 */}
            <span style={{
              fontSize: 10, fontWeight: 600, letterSpacing: '0.06em',
              color: '#b45309', background: '#fef3c7',
              border: '1px solid #fde68a', borderRadius: 9999,
              padding: '1px 7px', lineHeight: 1.5,
            }}>限定</span>
          </span>
        }
          value="60 个版本 · 一条星轨"
          onClick={openStars} />
        <Divider />
        <RowItem icon={<QuestionCircleOutlined />} tint="#f43f5e" label="帮助中心"
          value="使用教程 · 功能文档 · 常见问题"
          onClick={openHelp} />
        <Divider />
        <RowItem icon={<ExperimentOutlined />} tint="#8b5cf6" label="星轨实验室"
          value="文件柜 · 内测"
          onClick={openLab} />
        <Divider />
        <RowItem icon={<SafetyCertificateOutlined />} tint="#10b981" label="用户协议"
          onClick={() => openAgreement('agreement')} />
        <Divider />
        <RowItem icon={<SafetyCertificateOutlined />} tint="#14b8a6" label="隐私政策"
          onClick={() => openAgreement('privacy')} />
        <Divider />
        <RowItem icon={<SafetyCertificateOutlined />} tint="#b45309" label="会员协议"
          onClick={() => openAgreement('membership')} />
        <Divider />
        <RowItem icon={<MessageOutlined />} tint="#4f46e5" label="反馈与建议"
          value={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            提交工单 · 追踪进度
            {ticketUnread && (
              <span style={{
                width: 7, height: 7, borderRadius: '50%',
                background: 'var(--accent)', flexShrink: 0,
              }} />
            )}
          </span>}
          onClick={() => { openFeedback() }} />
        <Divider />
        <RowItem icon={<TeamOutlined />} tint="#3370ff" label="用户交流群"
          value="飞书扫码加入"
          onClick={() => setGroupOpen(true)} />
        <Divider />
        <RowItem icon={<FileTextOutlined />} tint="#64748b" label="导出诊断日志"
          value="排查问题用"
          onClick={downloadDiagnostics} />
        <Divider />
        {/* 数据自助导出（V1.6.1 迁移保障·临时功能；迁移已完成，入口于 V1.6.4 下线。
            代码保留：组件与后端 /api/export/mydata 均在，恢复此行即重新开门。
        <RowItem icon={<CloudDownloadOutlined />} tint="#4f46e5" label="导出我的数据"
          value="迁移保障 · 限时"
          onClick={() => { clientLog.add('ui', '设置页 → 打开数据自助导出'); window.dispatchEvent(new CustomEvent('stellaris:open-export')) }} /> */}
        <RowItem icon={<GithubOutlined />} tint="#334155" label="开源声明"
          value="MIT" onClick={() => setOssOpen(true)} />
      </SectionCard>

      {/* ── 退出登录 ── */}
      <SectionCard style={{ marginTop: 24 }}>
        <div
          onClick={handleLogout}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '13px 16px', cursor: 'pointer', color: 'var(--error)',
            fontSize: 14, fontWeight: 500,
          }}
        >
          <LogoutOutlined />退出登录
        </div>
      </SectionCard>

      {/* 设置页底部企业落款 */}
      <BrandEntityFooter />

      {/* ── 弹窗群 ── */}
      <AgreementModal open={agreementOpen} type={agreementType} onClose={() => setAgreementOpen(false)} />
      <ChangelogModal open={changelogOpen} onClose={() => setChangelogOpen(false)} />
      <OpenSourceModal open={ossOpen} onClose={() => setOssOpen(false)} />
      <NicknameModal
        open={nicknameOpen} current={user.nickname}
        onClose={() => setNicknameOpen(false)} onSaved={refresh}
      />
      <AvatarModal
        open={avatarOpen} current={user.avatar_seed}
        onClose={() => setAvatarOpen(false)} onSaved={refresh}
      />
      <PasswordModal open={passwordOpen} email={user.email} onClose={() => setPasswordOpen(false)} />
      <PhoneBindModal
        open={phoneOpen} currentPhone={user.phone}
        onClose={() => setPhoneOpen(false)} onSaved={refresh}
      />
      <ExchangeModal
        open={exchangeOpen}
        billing={billing}
        onClose={() => setExchangeOpen(false)}
        onDone={() => api.getBilling().then(setBilling).catch(() => {})}
      />
      <RedeemModal
        open={redeemOpen}
        onClose={() => setRedeemOpen(false)}
        onDone={() => api.getBilling().then(setBilling).catch(() => {})}
      />
      <MembershipHistoryModal open={memHistoryOpen} onClose={() => setMemHistoryOpen(false)} />
      <GroupQrModal open={groupOpen} onClose={() => setGroupOpen(false)} />
      </div>

      {/* ── 会员权益二级界面（固定不透明 shell + 两段退出，V1.3.0）── */}
      <SubviewShell
        open={memberView}
        closing={memberClosing}
        wide
        onAnimDone={() => { setMemberView(false); setMemberClosing(false); goSettingsRoot() }}
      >
        <div style={{ width: '100%', marginTop: 0 }}>
            {/* 返回 + 标题：贴界面左上角 */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Button type="text" icon={<ArrowLeftOutlined />} onClick={closeMember} />
              <h1 className="font-display font-display-sm" style={{ margin: 0 }}>会员权益</h1>
            </div>

            {/* 诗意头部（星空主题） */}
            <div style={{ textAlign: 'center', margin: '26px 0 30px', position: 'relative' }}>
              <span className="star-dot" style={{ left: '18%', top: 6, fontSize: 13 }}>✦</span>
              <span className="star-dot" style={{ right: '20%', top: 26, fontSize: 10 }}>✦</span>
              <span className="star-dot" style={{ left: '30%', bottom: 0, fontSize: 9 }}>✦</span>
              <div style={{
                fontSize: 11, letterSpacing: 5, color: 'var(--accent)',
                marginBottom: 10, fontWeight: 500,
              }}>MEMBERSHIP</div>
              <h2 className="font-display font-display-md" style={{ margin: 0, color: 'var(--ink)' }}>
                逐星计划，由此启程
              </h2>
              <div style={{ marginTop: 10, fontSize: 13, color: 'var(--mute)' }}>
                选择属于你的航线，去更远的星海聆听
              </div>
            </div>

            <MembershipCards billing={billing} />

            {/* 第二行入口（第一行赞赏支持在 MembershipCards 内）：纯文字链接 + 图标，与设置页对应项同款 */}
            <div style={{
              display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 16,
              marginTop: 6, marginBottom: 8,
            }}>
              <span
                onClick={() => openAgreement('membership')}
                style={{
                  fontSize: 12, color: 'var(--accent)', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                }}
              >
                <SafetyCertificateOutlined style={{ fontSize: 12 }} />会员协议
              </span>
              <span style={{ color: 'var(--hairline-strong)', fontSize: 11 }}>·</span>
              <span
                onClick={() => setRedeemOpen(true)}
                style={{
                  fontSize: 12, color: 'var(--accent)', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                }}
              >
                <GiftOutlined style={{ fontSize: 12 }} />兑换码开通
              </span>
            </div>

            <div style={{ fontSize: 12, color: 'var(--mute)', textAlign: 'center', lineHeight: 1.8, marginTop: 4 }}>
              会员周期自开通时刻起 30 天 · 支付由爱发电提供支持<br />
              引力波永不过期 · 分钟与量子波按自然周期重置
            </div>
          </div>
      </SubviewShell>

      {/* ── 消耗记录二级界面（同款 shell）── */}
      <SubviewShell
        open={ledgerView}
        closing={ledgerClosing}
        onAnimDone={() => { setLedgerView(false); setLedgerClosing(false); goSettingsRoot() }}
      >
        {/* onTabChange：切 tab 用 replace 同步 URL（语义 b）——URL 始终反映当前页签，
            且不 push 新历史（后退键不会在三个页签间爬行） */}
        <LedgerView onBack={closeLedger} initialTab={ledgerTab}
          onTabChange={(k) => { if (urlSub === 'ledger') navigate(`/settings/ledger?tab=${k}`, { replace: true }) }} />
      </SubviewShell>

      {/* ── 反馈与建议二级界面（同款 shell）── */}
      <SubviewShell
        open={feedbackOpen}
        closing={feedbackClosing}
        onAnimDone={() => { setFeedbackOpen(false); setFeedbackClosing(false); goSettingsRoot() }}
      >
        <FeedbackView onBack={closeFeedback} onOpenHistory={onOpenHistory} />
      </SubviewShell>

      {/* ── 星轨实验室二级界面（同款 shell；含用户版文件柜）── */}
      <SubviewShell
        open={labOpen}
        closing={labClosing}
        onAnimDone={() => { setLabOpen(false); setLabClosing(false); goSettingsRoot() }}
      >
        <LabView onBack={closeLab} />
      </SubviewShell>

      {/* ── 帮助中心二级界面（同款宽版 shell；内容与 App 弹窗壳共用 HelpCenterView）── */}
      <SubviewShell
        open={helpOpen}
        closing={helpClosing}
        wide
        onAnimDone={() => { setHelpOpen(false); setHelpClosing(false); goSettingsRoot() }}
      >
        <div style={{ width: '100%', marginTop: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Button type="text" icon={<ArrowLeftOutlined />} onClick={closeHelp} />
            <h1 className="font-display font-display-sm" style={{ margin: 0 }}>帮助中心</h1>
          </div>
          <div style={{ marginTop: 16 }}>
            <HelpCenterView height="calc(100vh - 190px)" />
          </div>
        </div>
      </SubviewShell>

      {/* ── 版本星图二级界面（V1.4.0 · 第 60 版纪念；同款宽版 shell，暗夜星空面板）── */}
      <SubviewShell
        open={starsOpen}
        closing={starsClosing}
        wide
        onAnimDone={() => { setStarsOpen(false); setStarsClosing(false); goSettingsRoot() }}
      >
        <div style={{ width: '100%', marginTop: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
            <Button type="text" icon={<ArrowLeftOutlined />} onClick={closeStars} />
            <h1 className="font-display font-display-sm" style={{ margin: 0 }}>版本星图</h1>
          </div>
          <StarMapView />
        </div>
      </SubviewShell>
    </div>
  )
}

/* ── 二级界面外壳（V1.3.0）：固定不透明 shell 管遮挡与滚动，frame 管进出动画；
   两段退出——frame 滑出(0.32s) → shell 淡出(0.15s) → 卸载（停滞藏在淡出里）── */

function SubviewShell({ open, closing, wide = false, onAnimDone, children }) {
  const [fading, setFading] = useState(false)
  if (!open && !closing) return null
  return (
    <div
      className={`settings-subview-shell${fading ? ' settings-subview-shell--fade' : ''}`}
      onAnimationEnd={(e) => {
        // fade 结束 → 重置 fading（组件常驻不卸载，不重置会导致下次打开全透明）+ 通知父级卸载
        if (e.target === e.currentTarget && fading) {
          setFading(false)
          onAnimDone()
        }
      }}
    >
      <div
        className={`settings-subview-frame${wide ? ' settings-subview-frame--wide' : ''} ${closing ? 'subview-exit' : 'subview-enter'}`}
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget && closing && !fading) setFading(true)
        }}
      >
        {children}
      </div>
    </div>
  )
}

/* ── 星轨实验室二级界面（内测功能集合；第一张卡 = 文件柜）── */

/** 申请被拒后的冷却天数（与后端一致） */
const LAB_COOLDOWN_DAYS = 7

function LabView({ onBack }) {
  const [status, setStatus] = useState(undefined)   // undefined=加载中，null=查询失败
  const [vaultOpen, setVaultOpen] = useState(false) // 已开通 → 进用户版文件柜
  const [guideOpen, setGuideOpen] = useState(false) // 功能介绍引导页（未开通也能先看）

  const loadStatus = useCallback(() => {
    vaultApi.status().then(setStatus).catch(() => setStatus(null))
  }, [])
  useEffect(() => { loadStatus() }, [loadStatus])

  const apply = () => {
    Modal.confirm({
      centered: true,
      title: '申请文件柜内测？',
      content: '文件柜：把你的提取结果存在云端，随时在线查看渲染版。申请由开发者人工开通，先到先得。',
      okText: '提交申请',
      cancelText: '再想想',
      onOk: async () => {
        try {
          const r = await vaultApi.apply({})
          message.success(r.msg || '已提交申请，等待开通')
          loadStatus()
        } catch (e) {
          message.error(e.message)   // 409 已申请 / 429 冷却中
        }
      },
    })
  }

  // 被拒冷却剩余天数（>0 期间不可重复申请）
  const cooldownDays = (() => {
    if (status?.apply_status !== 'rejected' || !status?.apply_updated_at) return 0
    const remain = LAB_COOLDOWN_DAYS * 86400000 - (Date.now() - new Date(status.apply_updated_at).getTime())
    return remain > 0 ? Math.ceil(remain / 86400000) : 0
  })()

  const opened = status?.apply_status === 'approved' && !!status?.enabled
  const closed = status?.apply_status === 'approved' && !!status && !status.enabled

  /* 状态徽章 + 卡片行为 */
  let badge = null
  let cardClick = null
  if (status === undefined) {
    badge = <Tag>加载中…</Tag>
  } else if (opened) {
    badge = <Tag color="success">已开通</Tag>
    cardClick = () => setVaultOpen(true)
  } else if (closed) {
    badge = <Tag>已关闭</Tag>
    cardClick = () => Modal.info({
      centered: true,
      title: '文件柜已关闭',
      content: '你的文件柜已被关闭，文件仍保留在服务器上。如需恢复或取回文件，请联系开发者。',
      okText: '知道了',
    })
  } else if (status?.apply_status === 'pending') {
    badge = <Tag color="warning">审核中</Tag>
  } else if (status?.apply_status === 'rejected') {
    badge = <Tag>未通过</Tag>
  }

  /* 右侧 CTA（按状态） */
  let cta = null
  if (status === null) {
    cta = <Button size="small" onClick={loadStatus}>重试</Button>
  } else if (status?.apply_status === 'none') {
    cta = (
      <Button
        size="small"
        style={{ color: 'var(--accent)', borderColor: 'var(--accent)', borderRadius: 'var(--r-btn)' }}
        onClick={apply}
      >申请内测</Button>
    )
  } else if (status?.apply_status === 'rejected' && cooldownDays === 0) {
    cta = (
      <Button
        size="small"
        style={{ color: 'var(--accent)', borderColor: 'var(--accent)', borderRadius: 'var(--r-btn)' }}
        onClick={apply}
      >重新申请</Button>
    )
  }

  return (
    <div style={{ width: '100%', marginTop: 0 }}>
      {/* 返回 + 标题：贴界面左上角（进文件柜后标题跟随，返回键回实验室） */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <Button
          type="text" icon={<ArrowLeftOutlined />}
          onClick={vaultOpen ? () => { setVaultOpen(false); loadStatus() } : onBack}
        />
        <h1 className="font-display font-display-sm" style={{ margin: 0 }}>
          {vaultOpen ? '文件柜' : '星轨实验室'}
        </h1>
      </div>

      {vaultOpen ? (
        <div style={{ marginTop: 16 }}>
          <UserVaultPanel />
        </div>
      ) : (
        <>
          <div style={{ fontSize: 12, color: 'var(--mute)', margin: '10px 2px 16px', lineHeight: 1.7 }}>
            还在打磨的新功能，先到先得。
          </div>

          {/* 功能卡片：文件柜 */}
          <div
            className="card"
            onClick={cardClick || undefined}
            style={{
              padding: '16px 18px',
              display: 'flex', alignItems: 'center', gap: 14,
              cursor: cardClick ? 'pointer' : 'default',
            }}
          >
            <div style={{
              width: 40, height: 40, borderRadius: 12, flexShrink: 0,
              background: '#8b5cf614', color: '#8b5cf6',
              display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17,
            }}>
              <FolderOpenOutlined />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink)' }}>文件柜</span>
                {badge}
              </div>
              <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 3, lineHeight: 1.6 }}>
                把提取结果存进云端，随时在线查看渲染版
                {status?.apply_status === 'rejected' && cooldownDays > 0 && (
                  <span> · {cooldownDays} 天后可再次申请</span>
                )}
              </div>
            </div>
            {cta}
            {!opened && (
              <Button
                size="small" type="text"
                style={{ color: 'var(--accent)' }}
                onClick={(e) => { e.stopPropagation(); setGuideOpen(true) }}
              >功能介绍</Button>
            )}
            {opened && <RightOutlined style={{ fontSize: 11, color: 'var(--hairline-strong)', flexShrink: 0 }} />}
          </div>

          {/* 功能介绍引导页（申请前也能看；看过即记标记，正式进柜不重复弹） */}
          <VaultGuideModal
            open={guideOpen}
            onClose={() => {
              setGuideOpen(false)
              try { localStorage.setItem('stellaris_vault_guide_seen', '1') } catch { /* 静默 */ }
            }}
          />
        </>
      )}
    </div>
  )
}

/* ── 小组件 ── */

function MiniStat({ label, value }) {
  return (
    <div style={{ flex: 1 }}>
      <div style={{ fontSize: 16, fontWeight: 700 }}>{value}</div>
      <div style={{ fontSize: 11, opacity: 0.75, marginTop: 2 }}>{label}</div>
    </div>
  )
}

function SectionTitle({ children }) {
  return (
    <div className="font-caption" style={{
      fontSize: 13, fontWeight: 600, color: 'var(--mute)', margin: '18px 4px 8px',
    }}>
      {children}
    </div>
  )
}

function SectionCard({ children, style }) {
  return (
    <div className="card" style={{ overflow: 'hidden', ...style }}>{children}</div>
  )
}

function Divider() {
  return <div style={{ borderTop: '1px solid var(--hairline)', margin: '0 16px' }} />
}

/** 行条目：图标 chip + 标签 + 值 + chevron（可点） */
function RowItem({ icon, tint, label, value, onClick }) {
  return (
    <div
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '12px 16px',
        cursor: onClick ? 'pointer' : 'default',
      }}
    >
      <div style={{
        width: 34, height: 34, borderRadius: 10, flexShrink: 0,
        background: `${tint}14`, color: tint,
        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15,
      }}>
        {icon}
      </div>
      <span style={{ flex: 1, fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>{label}</span>
      {value && <span style={{ fontSize: 13, color: 'var(--mute)', maxWidth: '50%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</span>}
      {onClick && <RightOutlined style={{ fontSize: 11, color: 'var(--hairline-strong)' }} />}
    </div>
  )
}

/* ── 版本日志弹窗（折叠卡片：最新版默认展开）── */
function ChangelogModal({ open, onClose }) {
  const [expanded, setExpanded] = useState(0)   // 默认展开最新版本
  useEffect(() => { if (open) setExpanded(0) }, [open])

  return (
    <Modal open={open} onCancel={onClose} footer={null} title="版本日志" width={520} centered>
      <div style={{ maxHeight: '60vh', overflowY: 'auto', paddingRight: 4 }}>
        {CHANGELOG.map((v, idx) => {
          const isOpen = expanded === idx
          return (
            <div
              key={v.version}
              style={{
                marginBottom: 10,
                border: `1px solid ${isOpen ? 'var(--accent)' : 'var(--hairline)'}`,
                borderRadius: 'var(--r-input)',
                overflow: 'hidden',
                transition: 'border-color 0.2s',
              }}
            >
              {/* 版本头部（点击折叠/展开） */}
              <div
                onClick={() => setExpanded(isOpen ? -1 : idx)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '10px 14px', cursor: 'pointer',
                  background: isOpen ? 'var(--accent-light)' : 'var(--surface-1)',
                  transition: 'background 0.2s',
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink)' }}>{v.version}</span>
                <span style={{
                  fontSize: 12, color: 'var(--accent)',
                  fontFamily: "'Cormorant Garamond', serif",
                }}>{v.codename}</span>
                <span style={{ flex: 1 }} />
                <span style={{ fontSize: 11, color: 'var(--mute)' }}>{v.date}</span>
                <DownOutlined style={{
                  fontSize: 10, color: 'var(--mute)',
                  transform: isOpen ? 'rotate(180deg)' : 'none',
                  transition: 'transform 0.2s',
                }} />
              </div>
              {/* 更新内容（展开态）：minor 整体亮点 + 嵌套 patch */}
              {isOpen && (
                <div style={{
                  padding: '10px 14px 12px',
                  borderTop: '1px solid var(--hairline)',
                  background: 'var(--surface-1)',
                }}>
                  {v.intro && (
                    <div style={{
                      fontSize: 12.5, color: 'var(--mute)', lineHeight: 1.9,
                      padding: '10px 14px', marginBottom: 10,
                      borderLeft: '3px solid var(--accent)',
                      background: 'var(--surface-2)',
                      borderRadius: '0 8px 8px 0',
                    }}>
                      {v.intro}
                    </div>
                  )}
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {v.items.map((item, i) => (
                      <li key={i} style={{ fontSize: 13, color: 'var(--body)', lineHeight: 1.9 }}>{item}</li>
                    ))}
                  </ul>
                  {v.patches?.length > 0 && (
                    <div style={{ marginTop: 10 }}>
                      <div style={{
                        fontSize: 11, fontWeight: 600, color: 'var(--mute)',
                        letterSpacing: '0.05em', marginBottom: 6,
                      }}>
                        补丁更新
                      </div>
                      {v.patches.map((p, pi) => {
                        const isLatest = idx === 0 && pi === 0   // 最新 minor 的首个 patch = 全站最新
                        return (
                          <div
                            key={p.version}
                            style={{
                              padding: '6px 10px',
                              marginBottom: 6,
                              borderRadius: 8,
                              background: 'var(--surface-2)',
                              borderLeft: isLatest
                                ? '2px solid var(--accent)'
                                : '2px solid var(--hairline)',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                              <span style={{
                                fontSize: 12, fontWeight: 600,
                                color: isLatest ? 'var(--accent)' : 'var(--body)',
                              }}>
                                {p.version}
                              </span>
                              <span style={{ fontSize: 11, color: 'var(--mute)' }}>{p.date}</span>
                            </div>
                            <ul style={{ margin: '2px 0 0', paddingLeft: 16 }}>
                              {p.items.map((item, i) => (
                                <li key={i} style={{ fontSize: 12, color: 'var(--mute)', lineHeight: 1.8 }}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </Modal>
  )
}

/* ── 开源声明弹窗（项目卡 + 开发者 + MIT + 致谢）── */
function OpenSourceModal({ open, onClose }) {
  return (
    <Modal open={open} onCancel={onClose} footer={null} title="开源声明" width={480} centered>
      <div style={{ maxHeight: '62vh', overflowY: 'auto', paddingRight: 4 }}>

        {/* 项目仓库卡（高亮） */}
        <a
          href="https://github.com/Yuntian-Liu/stellaris" target="_blank" rel="noreferrer"
          style={{ textDecoration: 'none', display: 'block' }}
        >
          <div style={{
            display: 'flex', alignItems: 'center', gap: 14,
            padding: '14px 16px',
            background: 'linear-gradient(135deg, #4f46e5 0%, #6d28d9 100%)',
            borderRadius: 'var(--r-card)',
            color: '#fff',
            marginBottom: 14,
          }}>
            <span style={{ fontSize: 26, fontFamily: "'Cormorant Garamond', serif", lineHeight: 1 }}>✦</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 16, letterSpacing: '0.02em' }}>Stellaris</div>
              <div style={{ fontSize: 12, opacity: 0.85, marginTop: 2 }}>把视频里说的话，变成可以阅读的文字</div>
            </div>
            <div style={{
              fontSize: 12, fontWeight: 500,
              background: 'rgba(255,255,255,0.18)', borderRadius: 9999,
              padding: '5px 12px', flexShrink: 0,
            }}>
              GitHub →
            </div>
          </div>
        </a>

        {/* 开发者（居中：保留独立创作署名） */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '12px 16px',
          background: 'var(--surface-2)',
          borderRadius: 'var(--r-card)',
          marginBottom: 14,
        }}>
          <img
            src="https://github.com/Yuntian-Liu.png" alt="开发者"
            style={{ width: 40, height: 40, borderRadius: '50%', border: '1px solid var(--hairline)' }}
          />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink)' }}>Yuntian-Liu</div>
            <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 2 }}>独立开发者 · 设计与实现</div>
          </div>
          <a
            href="https://github.com/Yuntian-Liu" target="_blank" rel="noreferrer"
            style={{ fontSize: 12, color: 'var(--accent)', flexShrink: 0 }}
          >
            主页 →
          </a>
        </div>

        {/* 企业主体（置底：小 Logo + 出品运营；认证样式仅表达企业归属） */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 11,
          padding: '12px 16px',
          background: '#f4f7ff',
          border: '1px solid #dce4ff',
          borderRadius: 'var(--r-card)',
          marginBottom: 14,
        }}>
          <img
            src="/brand/ytunx-horizontal.svg"
            alt="YTUNX 优云星"
            style={{ width: 128, height: 'auto', display: 'block', flexShrink: 0 }}
          />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 650, fontSize: 13, color: '#172a88', lineHeight: 1.5 }}>北京优云星互联网科技中心</div>
            <div style={{ fontSize: 11.5, color: 'var(--mute)', marginTop: 2 }}>出品与运营</div>
          </div>
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 3,
            flexShrink: 0,
            padding: '3px 8px', borderRadius: 999,
            background: '#172a88', color: '#fff',
            fontSize: 10.5, fontWeight: 600,
          }}>
            <SafetyCertificateOutlined style={{ fontSize: 11 }} /> 企业主体
          </span>
        </div>

        {/* MIT 许可 */}
        <div style={{
          padding: '12px 16px',
          border: '1px solid var(--hairline)',
          borderRadius: 'var(--r-card)',
          marginBottom: 14,
          fontSize: 12.5, color: 'var(--body)', lineHeight: 1.8,
        }}>
          本项目基于 <b>MIT 许可证</b> 开源——任何人都可以自由使用、修改和分发源代码，
          只需保留版权声明。欢迎通过 GitHub 参与共建。
        </div>

        {/* 开源致谢（整齐行） */}
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)', margin: '4px 2px 8px' }}>
          开源致谢
        </div>
        <div style={{
          border: '1px solid var(--hairline)',
          borderRadius: 'var(--r-card)',
          overflow: 'hidden',
        }}>
          {[
            ['React', '前端框架'],
            ['Vite', '构建工具'],
            ['Ant Design', 'UI 组件库'],
            ['React Router', '前端路由'],
            ['FastAPI', '后端框架'],
            ['SQLAlchemy', '数据库 ORM'],
            ['PyJWT / bcrypt', '身份认证'],
            ['yt-dlp', '视频解析'],
            ['FFmpeg', '音视频处理'],
            ['react-markdown / KaTeX', 'Markdown 与公式渲染'],
            ['Pillow', '图形验证码'],
            ['Alibaba Cloud Dysmsapi SDK', '阿里云短信服务'],
            ['DiceBear', '头像生成（MIT）'],
          ].map(([name, desc], i, arr) => (
            <div key={name} style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '9px 16px',
              borderTop: i === 0 ? 'none' : '1px solid var(--hairline)',
              fontSize: 12.5,
            }}>
              <span style={{
                width: 6, height: 6, borderRadius: '50%',
                background: 'var(--accent)', flexShrink: 0, opacity: 0.6,
              }} />
              <span style={{ fontWeight: 500, color: 'var(--ink)', width: 150, flexShrink: 0 }}>{name}</span>
              <span style={{ color: 'var(--mute)' }}>{desc}</span>
            </div>
          ))}
        </div>

        {/* 页面底部企业落款：小 Logo + 出品运营（不抢主体内容） */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8,
          marginTop: 16, paddingTop: 12,
          borderTop: '1px solid var(--hairline)',
          color: 'var(--mute)', fontSize: 11,
        }}>
          <img
            src="/brand/ytunx-horizontal.svg"
            alt="YTUNX 优云星"
            style={{ width: 72, height: 'auto', flexShrink: 0 }}
          />
          <span>北京优云星互联网科技中心 · 出品与运营</span>
        </div>
      </div>
    </Modal>
  )
}

/* ── 昵称编辑弹窗 ── */
function NicknameModal({ open, current, onClose, onSaved }) {
  const [value, setValue] = useState(current)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) setValue(current) }, [open, current])

  const save = async () => {
    const nickname = value.trim()
    if (!nickname) return
    setSaving(true)
    try {
      await authApi.updateProfile({ nickname })
      message.success('昵称已更新')
      onSaved()
      onClose()
    } catch (e) {
      message.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onCancel={onClose} title="修改昵称" footer={null} width={360} centered>
      <Input
        value={value} onChange={e => setValue(e.target.value)}
        maxLength={24} showCount onPressEnter={save}
        style={{ marginBottom: 16 }}
      />
      <Button type="primary" block loading={saving} disabled={!value.trim()} onClick={save}>
        保存
      </Button>
    </Modal>
  )
}

/* ── 头像编辑弹窗（DiceBear 九宫格）── */
function randomSeed() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let s = ''
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

function AvatarModal({ open, current, onClose, onSaved }) {
  const [pool, setPool] = useState(() => Array.from({ length: 9 }, () => randomSeed()))
  const [selected, setSelected] = useState(current)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) setSelected(current) }, [open, current])

  const save = async () => {
    setSaving(true)
    try {
      await authApi.updateProfile({ avatar_seed: selected })
      message.success('头像已更新')
      onSaved()
      onClose()
    } catch (e) {
      message.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onCancel={onClose} title="更换头像" footer={null} width={400} centered>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 14 }}>
        {pool.map((seed, i) => (
          <div
            key={seed + i}
            onClick={() => setSelected(seed)}
            style={{
              cursor: 'pointer', borderRadius: 12, padding: 4,
              border: selected === seed ? '2px solid var(--accent)' : '2px solid var(--hairline)',
              background: selected === seed ? 'var(--accent-light)' : 'var(--surface-1)',
            }}
          >
            <img src={avatarUrl(seed)} alt="" style={{ width: '100%', display: 'block', borderRadius: 8 }} />
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
        <Button style={{ flex: 1 }} onClick={() => setPool(Array.from({ length: 9 }, () => randomSeed()))}>
          换一批
        </Button>
      </div>
      <Button type="primary" block loading={saving} onClick={save}>
        保存
      </Button>
    </Modal>
  )
}

/* ── 修改密码弹窗（旧密码 / 验证码双通道）── */
function PasswordModal({ open, email, onClose }) {
  const [tab, setTab] = useState('old')
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [code, setCode] = useState('')
  const [captcha, setCaptcha] = useState(null)         // 图形验证码（V1.2.2）
  const [captchaKey, setCaptchaKey] = useState(0)
  const [codeSent, setCodeSent] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setTab('old'); setOldPwd(''); setNewPwd(''); setCode('')
      setCodeSent(false); setCountdown(0)
      setCaptcha(null); setCaptchaKey(k => k + 1)   // 重开弹窗换新题（票据一次性+5 分钟过期）
    }
  }, [open])

  useEffect(() => {
    if (countdown <= 0) return
    const t = setTimeout(() => setCountdown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [countdown])

  const sendCode = async () => {
    if (!captcha) { message.warning('请完成人机验证'); return }
    try {
      await authApi.sendCode(email, captcha)
      setCodeSent(true)
      setCountdown(60)
      setCaptchaKey(k => k + 1)   // 票据已消耗（一次性），立即换新题供下次重发（Codex 06）
      message.success('验证码已发送到你的邮箱')
    } catch (e) {
      message.error(e.message)
      setCaptchaKey(k => k + 1)   // 票据一次性，失败后换新题
    }
  }

  const submit = async () => {
    if (newPwd.length < 8) { message.warning('新密码至少 8 位'); return }
    setSaving(true)
    try {
      if (tab === 'old') {
        await authApi.changePassword(oldPwd, newPwd)
      } else {
        await authApi.resetPassword(email, code, newPwd)
      }
      message.success('密码已更新，下次登录请使用新密码')
      onClose()
    } catch (e) {
      message.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onCancel={onClose} title="修改密码" footer={null} width={400} centered>
      <Tabs
        activeKey={tab} onChange={setTab}
        items={[
          { key: 'old', label: '旧密码验证' },
          { key: 'code', label: '邮箱验证码' },
        ]}
        style={{ marginBottom: 4 }}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {tab === 'old' && (
          <LabelInput
            label="当前密码" secret value={oldPwd}
            onChange={setOldPwd} autoComplete="current-password"
          />
        )}
        {tab === 'code' && (
          <>
            <CaptchaField onChange={setCaptcha} refreshKey={captchaKey} />
            <div>
              {/* 标签行：左标签右发码按钮，OtpInput 居中收集（与忘记密码弹窗同款） */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span className="font-caption">邮箱验证码</span>
                <Button size="small" type="link" onClick={sendCode} disabled={countdown > 0} style={{ padding: 0 }}>
                  {countdown > 0 ? `重新发送（${countdown}s）` : codeSent ? '重发验证码' : '发送验证码'}
                </Button>
              </div>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <OtpInput length={6} onChange={setCode} />
              </div>
            </div>
          </>
        )}
        <div>
          <LabelInput
            label="新密码" secret value={newPwd}
            onChange={setNewPwd} autoComplete="new-password"
          />
          {/* 密码规则不进标签，挪框下小字（与忘记密码弹窗同款） */}
          <div className="font-caption" style={{ fontSize: 11, marginTop: 4 }}>至少 8 位，含字母 + 数字 + 符号</div>
        </div>
        <Button
          type="primary" block loading={saving} onClick={submit}
          disabled={tab === 'old' ? !oldPwd || !newPwd : !code || !newPwd}
        >
          确认修改
        </Button>
      </div>
    </Modal>
  )
}
