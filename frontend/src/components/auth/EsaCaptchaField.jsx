import { useEffect, useId, useRef, useState } from 'react'
import { Button } from 'antd'
import { ESA_SCENES, loadEsaCaptchaScript } from '../../utils/esaCaptcha'

export default function EsaCaptchaField({ prefix, scene = 'code', onChange, refreshKey = 0 }) {
  const uid = useId().replace(/:/g, '')
  const elementId = `esa-captcha-${uid}`
  const buttonId = `esa-captcha-button-${uid}`
  const instanceRef = useRef(null)
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setReady(false)
    setError('')
    onChange?.(null)
    loadEsaCaptchaScript(prefix).then(() => {
      if (cancelled) return
      window.initAliyunCaptcha({
        SceneId: ESA_SCENES[scene],
        mode: 'popup',
        element: `#${elementId}`,
        button: `#${buttonId}`,
        language: 'cn',
        slideStyle: { width: 320, height: 40 },
        success: (param) => {
          const raw = typeof param === 'string' ? param : param?.captchaVerifyParam ?? param
          const verifyParam = typeof raw === 'string' ? raw : JSON.stringify(raw)
          setReady(true)
          setLoading(false)
          setError('')
          onChange?.({ provider: 'esa', verifyParam })
        },
        fail: () => {
          setReady(false)
          onChange?.(null)
          setError('验证未通过，请重试')
        },
        getInstance: (instance) => {
          instanceRef.current = instance
          setLoading(false)
        },
        onError: () => {
          setLoading(false)
          setError('ESA 验证码初始化失败，请稍后重试')
        },
        server: ['captcha-esa-open.aliyuncs.com', 'captcha-esa-open-b.aliyuncs.com'],
      })
    }).catch((e) => {
      if (!cancelled) {
        setLoading(false)
        setError(e.message || 'ESA 验证码加载失败')
      }
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefix, scene])

  useEffect(() => {
    if (!refreshKey) return
    instanceRef.current?.refresh?.()
    setReady(false)
    onChange?.(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey])

  return (
    <div style={{ marginBottom: 12 }}>
      <div id={elementId} />
      <Button id={buttonId} block loading={loading}>
        {ready ? '验证通过，点击重新验证' : '点击完成人机验证'}
      </Button>
      {error && <div style={{ color: 'var(--error)', fontSize: 12, marginTop: 6 }}>{error}</div>}
    </div>
  )
}
