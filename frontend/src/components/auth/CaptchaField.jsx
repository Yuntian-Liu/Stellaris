/**
 * 人机验证通道选择：默认自托管图形码；配置完整时切换 ESA。
 * refreshKey 变化时重新生成/刷新，业务提交失败后父组件负责递增。
 */
import { useState, useEffect, useCallback, useRef } from 'react'
import { ReloadOutlined } from '@ant-design/icons'
import LabelInput from '../bencho/LabelInput'
import EsaCaptchaField from './EsaCaptchaField'

export default function CaptchaField(props) {
  const [config, setConfig] = useState(null)

  useEffect(() => {
    let active = true
    fetch('/api/config')
      .then(async (response) => {
        if (!response.ok) throw new Error(`config ${response.status}`)
        const data = await response.json()
        if (active) setConfig(data)
      })
      .catch(() => {
        if (active) setConfig({ captcha: 'self', is_prod: true })
      })
    return () => { active = false }
  }, [])

  if (!config) return null
  if (config.captcha === 'esa') {
    return (
      <EsaCaptchaField
        prefix={config.aliyun_captcha_prefix}
        scene={props.esaScene || 'code'}
        onChange={props.onChange}
        refreshKey={props.refreshKey}
      />
    )
  }
  return <SelfCaptchaField {...props} />
}

function SelfCaptchaField({ onChange, refreshKey = 0 }) {
  const [captcha, setCaptcha] = useState(null)  // {captcha_id, image}
  const [answer, setAnswer] = useState('')
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const genRef = useRef(0)
  const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(window.location.hostname)

  const load = useCallback(async () => {
    const gen = ++genRef.current
    setLoading(true)
    setFailed(false)
    setAnswer('')
    onChange?.(null)
    try {
      const cfgRes = await fetch('/api/config')
      if (!cfgRes.ok) throw new Error(`config ${cfgRes.status}`)
      const cfg = await cfgRes.json()
      if (cfg.is_prod === false) {
        setCaptcha(null)
        onChange?.({ captchaId: null, answer: 'dev-bypass' })
        return
      }
      const r = await fetch('/api/captcha')
      if (!r.ok) throw new Error(`captcha ${r.status}`)
      const data = await r.json()
      if (gen !== genRef.current) return
      setCaptcha(data)
    } catch {
      if (gen !== genRef.current) return
      setCaptcha(null)
      setFailed(true)
    } finally {
      if (gen === genRef.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { load() }, [load, refreshKey])

  const handleAnswer = (v) => {
    setAnswer(v)
    if (!captcha) return
    const a = v.trim()
    onChange?.(a ? { captchaId: captcha.captcha_id, answer: a } : null)
  }

  if (!loading && !captcha && !failed) {
    return (
      <div style={{ marginBottom: 12, fontSize: 12, color: 'var(--mute)', textAlign: 'center' }}>
        开发模式：已跳过人机验证
      </div>
    )
  }

  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <LabelInput
            label="图形验证码"
            value={answer}
            onChange={handleAnswer}
            maxLength={6}
            disabled={!captcha}
            autoComplete="off"
          />
        </div>
        {captcha && (
          <img
            src={captcha.image}
            alt="验证码"
            title="看不清？点击刷新"
            onClick={load}
            style={{
              height: 52, marginTop: 10, borderRadius: 14, cursor: 'pointer', flexShrink: 0,
              border: '1px solid var(--hairline)',
            }}
          />
        )}
        <button
          type="button"
          onClick={load}
          title="刷新验证码"
          style={{
            width: 52, height: 52, marginTop: 10, flexShrink: 0,
            display: 'grid', placeItems: 'center',
            border: '1px solid var(--hairline)', borderRadius: 14,
            background: 'transparent', color: 'var(--mute)', cursor: 'pointer',
          }}
        >
          <ReloadOutlined spin={loading} style={{ fontSize: 16 }} />
        </button>
      </div>
      {failed && (
        <div style={{ fontSize: 12, color: 'var(--error)', marginTop: 6 }}>
          验证码加载失败，点击右侧刷新重试
        </div>
      )}
      {isLocal && (
        <div style={{ textAlign: 'center', marginTop: 4 }}>
          <a
            style={{ fontSize: 12, color: 'var(--mute)' }}
            onClick={() => onChange?.({ captchaId: null, answer: 'dev-bypass' })}
          >
            开发模式：跳过验证
          </a>
        </div>
      )}
    </div>
  )
}
