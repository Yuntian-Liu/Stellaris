import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeLatex } from './latex.js'

test('归一化 LaTeX 行内与独立公式分隔符', () => {
  assert.equal(normalizeLatex(String.raw`\(F=ma\)`), '$F=ma$')
  assert.equal(normalizeLatex(String.raw`\[\frac{a}{b}\]`), String.raw`$$\frac{a}{b}$$`)
})

test('仅在数学片段内将模型误写的 \\x 兼容为 \\times', () => {
  assert.equal(normalizeLatex(String.raw`$a \x b$`), String.raw`$a \times b$`)
  assert.equal(normalizeLatex(String.raw`$$\frac{a \x b}{c}$$`), String.raw`$$\frac{a \times b}{c}$$`)
  assert.equal(normalizeLatex(String.raw`普通文本 \x 与 ` + '`code \\x`' + String.raw` 不改`), String.raw`普通文本 \x 与 ` + '`code \\x`' + String.raw` 不改`)
})

test('不改写标准命令与嵌套分式', () => {
  assert.equal(normalizeLatex(String.raw`$a \times b$`), String.raw`$a \times b$`)
  assert.equal(normalizeLatex(String.raw`$\vec{x}$`), String.raw`$\vec{x}$`)
  assert.equal(
    normalizeLatex(String.raw`$\frac{\frac{a}{b}}{c+d}$`),
    String.raw`$\frac{\frac{a}{b}}{c+d}$`,
  )
})

test('无法解析的公式显示友好提示与源码', () => {
  assert.equal(
    normalizeLatex(String.raw`$a \notacommand b$`),
    '**公式渲染失败：** ``a \\notacommand b``',
  )
})

test('保留空值与普通文本', () => {
  assert.equal(normalizeLatex(''), '')
  assert.equal(normalizeLatex(null), null)
  assert.equal(normalizeLatex('没有公式的正文'), '没有公式的正文')
})
