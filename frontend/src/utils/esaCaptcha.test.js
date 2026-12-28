import test from 'node:test'
import assert from 'node:assert/strict'
import { ESA_SCENES } from './esaCaptcha.js'

test('ESA 四个业务场景均有独立且有效的场景 ID', () => {
  assert.deepEqual(Object.keys(ESA_SCENES).sort(), ['bind', 'code', 'password', 'sms'].sort())
  for (const [name, id] of Object.entries(ESA_SCENES)) {
    assert.ok(id.length >= 8, `${name} 场景 ID 无效`)
  }
  assert.equal(new Set(Object.values(ESA_SCENES)).size, 4)
})
