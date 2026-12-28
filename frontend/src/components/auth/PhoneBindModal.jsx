import { useEffect, useState } from 'react'
import { Button, Modal, message } from 'antd'
import { authApi } from '../../hooks/api'
import CaptchaField from './CaptchaField'
import OtpInput from '../bencho/OtpInput'
import LabelInput from '../bencho/LabelInput'

export default function PhoneBindModal({ open, currentPhone, onClose, onSaved }) {
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [captcha, setCaptcha] = useState(null)
  const [captchaKey, setCaptchaKey] = useState(0)
  const [codeSent, setCodeSent] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setPhone('')
      setCode('')
      setCodeSent(false)
      setCountdown(0)
      setCaptcha(null)
      setCaptchaKey(k => k + 1)
    }
  }, [open])

  useEffect(() => {
    if (countdown <= 0) return
    const timer = setTimeout(() => setCountdown(c => c - 1), 1000)
    return () => clearTimeout(timer)
  }, [countdown])

  const sendCode = async () => {
    const value = phone.trim()
    if (!/^1[3-9]\d{9}$/.test(value)) { message.warning('请输入正确的 11 位手机号'); return }
    if (!captcha) { message.warning('请完成人机验证'); return }
    try {
      await authApi.sendBindSmsCode(value, captcha)
      setCodeSent(true)
      setCountdown(60)
      setCaptchaKey(k => k + 1)
      message.success(`验证码已发送至 ${value.slice(0, 3)}****${value.slice(-4)}`)
    } catch (e) {
      message.error(e.message)
      setCaptchaKey(k => k + 1)
    }
  }

  const submit = async () => {
    const value = phone.trim()
    if (!code) { message.warning('请输入短信验证码'); return }
    setSaving(true)
    try {
      await authApi.bindPhone(value, code)
      message.success(currentPhone ? '手机号已更换' : '手机号绑定成功')
      onSaved?.()
      onClose()
    } catch (e) {
      message.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={currentPhone ? '更换手机号' : '绑定手机号'}
      footer={null}
      width={400}
      centered
    >
      <p style={{ fontSize: 13, color: 'var(--mute)', marginTop: 0 }}>
        验证后即可使用该手机号登录 Stellaris{currentPhone ? '；当前绑定手机号将被替换' : ''}
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <LabelInput label="手机号" value={phone} onChange={setPhone} autoComplete="tel" />
        <CaptchaField onChange={setCaptcha} refreshKey={captchaKey} esaScene="bind" />
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span className="font-caption">短信验证码</span>
            <Button size="small" type="link" onClick={sendCode} disabled={countdown > 0} style={{ padding: 0 }}>
              {countdown > 0 ? `重新发送（${countdown}s）` : codeSent ? '重发验证码' : '发送验证码'}
            </Button>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <OtpInput length={6} onChange={setCode} />
          </div>
        </div>
        <Button type="primary" block loading={saving} disabled={!code || !phone.trim()} onClick={submit}>
          {currentPhone ? '确认更换' : '确认绑定'}
        </Button>
      </div>
    </Modal>
  )
}
