export const ESA_SCENES = {
  code: '1nfxo6ai',
  password: 'c9c43xn9',
  sms: '1pl3vygs',
  bind: '1fo2u3hg',
}

let scriptPromise = null

export function loadEsaCaptchaScript(prefix) {
  if (window.initAliyunCaptcha) return Promise.resolve()
  if (scriptPromise) return scriptPromise
  window.AliyunCaptchaConfig = { region: 'cn', prefix }
  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js'
    script.async = true
    script.onload = resolve
    script.onerror = () => {
      scriptPromise = null
      reject(new Error('ESA 验证码脚本加载失败'))
    }
    document.head.appendChild(script)
  })
  return scriptPromise
}
