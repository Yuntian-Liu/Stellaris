import katex from 'katex'
import { clientLog } from './clientLog.js'

const reportedErrors = new Set()

/** 公式原文只用于当前页面展示；日志与上报仅保留错误类型、长度和展示模式。 */
function reportLatexError(source, error, displayMode) {
  if (typeof window === 'undefined') return
  const message = String(error?.message || error || 'KaTeX 解析失败')
    .split(' at position')[0].slice(0, 180)
  const key = `${displayMode}|${source}|${message}`
  if (reportedErrors.has(key)) return
  if (reportedErrors.size >= 100) reportedErrors.delete(reportedErrors.values().next().value)
  reportedErrors.add(key)

  clientLog.add('latex', `${message} · ${displayMode ? '独立' : '行内'}公式 · ${source.length}字符（原文不记录）`)
  const token = window.localStorage.getItem('stellaris_token')
  fetch('/api/diagnostics/latex-error', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      error: message,
      formula_length: source.length,
      display_mode: displayMode,
    }),
    keepalive: true,
  }).catch(() => {})   // 诊断上报失败不影响公式展示与用户操作
}

/**
 * LaTeX 分隔符与高频模型误写归一化。
 * 只在数学片段内兼容 `\x` → `\times`，避免改动普通文本或代码示例。
 * 无法解析的公式直接转成友好的 Markdown 提示，避免 rehype-katex 只显示红色源码。
 */
export function normalizeLatex(text) {
  if (!text) return text
  return text
    .replace(/\\\[/g, () => '$$')
    .replace(/\\\]/g, () => '$$')
    .replace(/\\\(/g, '$')
    .replace(/\\\)/g, '$')
    .replace(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g, (segment) => {
      const normalized = segment.replace(/\\x(?![A-Za-z])/g, '\\times')
      const displayMode = normalized.startsWith('$$')
      const source = normalized.slice(displayMode ? 2 : 1, displayMode ? -2 : -1)
      try {
        katex.renderToString(source, { displayMode, throwOnError: true })
        return normalized
      } catch (error) {
        reportLatexError(source, error, displayMode)
        return `**公式渲染失败：** \`\`${source}\`\``
      }
    })
}
