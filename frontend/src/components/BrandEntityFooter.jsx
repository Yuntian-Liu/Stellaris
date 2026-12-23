export default function BrandEntityFooter({ className = '' }) {
  return (
    <div className={className} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
      marginTop: 16,
      color: 'var(--mute)', fontSize: 10.5,
    }}>
      <img
        src="/brand/ytunx-horizontal.svg"
        alt="YTUNX 优云星"
        style={{ width: 68, height: 'auto', flexShrink: 0 }}
      />
      <span>北京优云星互联网科技中心 · 出品与运营</span>
    </div>
  )
}
