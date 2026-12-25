import { useEffect, useState } from 'react'
import { Button, Checkbox, Input, Modal, Radio, message } from 'antd'
import { CheckCircleOutlined } from '@ant-design/icons'

const { TextArea } = Input

export const FEEDBACK_REASONS = {
  up: [
    { value: 'accurate', label: '内容准确' },
    { value: 'clear', label: '表达清晰' },
    { value: 'format', label: '排版舒适' },
    { value: 'speed', label: '速度符合预期' },
    { value: 'other', label: '其他' },
  ],
  down: [
    { value: 'understanding', label: '内容理解有误' },
    { value: 'transcription', label: '转写原文不准' },
    { value: 'format', label: '公式或排版异常' },
    { value: 'other', label: '其他' },
  ],
}

export function reasonLabels(vote, reasons = []) {
  const all = FEEDBACK_REASONS[vote] || []
  return reasons.map(reason => all.find(item => item.value === reason)?.label || reason)
}

export default function AIFeedbackModal({
  open, vote, existing, onClose, onSubmit, onDelete, onTicket,
}) {
  const [reasons, setReasons] = useState([])
  const [comment, setComment] = useState('')
  const [includeOriginal, setIncludeOriginal] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [success, setSuccess] = useState(false)

  useEffect(() => {
    if (!open) return
    setReasons(existing?.reasons || [])
    setComment(existing?.comment || '')
    setIncludeOriginal(Boolean(existing?.include_original))
    setSuccess(false)
  }, [open, existing?.id])

  const positive = vote === 'up'
  const submit = async () => {
    if (!positive && reasons.length !== 1) {
      message.warning('请选择一个主要问题')
      return
    }
    setSubmitting(true)
    try {
      const saved = await onSubmit({
        vote,
        reasons,
        comment: comment.trim() || null,
        include_original: includeOriginal,
      })
      if (positive) {
        message.success('感谢你的认可')
        onClose()
      } else if (!comment.trim()) {
        // 仅点踩和选原因：轻量 toast 完成；填写说明后才进入完成页与可选工单流程。
        message.success('感谢反馈，已记录')
        onClose()
      } else {
        setSuccess(true)
      }
      return saved
    } catch (e) {
      message.error(e.message || '提交失败，请稍后重试')
      return null
    } finally {
      setSubmitting(false)
    }
  }

  const remove = async () => {
    try {
      await onDelete(existing.id)
      message.success('已撤销反馈')
      onClose()
    } catch (e) {
      message.error(e.message || '撤销失败')
    }
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={440}
      centered
      destroyOnClose
      title={success ? '反馈已记录' : positive ? '哪些地方做得好？' : '哪里需要改进？'}
    >
      {success ? (
        <div style={{ padding: '8px 0' }}>
          <CheckCircleOutlined style={{ fontSize: 34, color: 'var(--success)', display: 'block', marginBottom: 12 }} />
          <div style={{ fontSize: 14, color: 'var(--ink)', lineHeight: 1.8, marginBottom: 10 }}>
            感谢你的帮助。如果你希望开发者回复，可以继续提交工单。
          </div>
          <div style={{ fontSize: 12, color: 'var(--mute)', lineHeight: 1.7, marginBottom: 18 }}>
            我们会填入刚才的反馈内容，你确认后才会正式发送。
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button onClick={onClose}>完成</Button>
            <Button type="primary" onClick={onTicket}>继续提交工单</Button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 8 }}>
              {positive ? '可多选（选填）' : '主要问题（必选）'}
            </div>
            {positive ? (
              <Checkbox.Group
                value={reasons}
                onChange={setReasons}
                options={FEEDBACK_REASONS.up}
                style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}
              />
            ) : (
              <Radio.Group
                value={reasons[0]}
                onChange={event => setReasons([event.target.value])}
                options={FEEDBACK_REASONS.down}
                style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}
              />
            )}
          </div>

          <div>
            <div style={{ fontSize: 13, color: 'var(--ink)', marginBottom: 6 }}>补充说明（选填）</div>
            <TextArea
              rows={3}
              value={comment}
              maxLength={2000}
              onChange={event => setComment(event.target.value)}
              placeholder="请简单描述。请勿填写视频链接、联系方式或其他不必要的个人信息。"
            />
          </div>

          <div style={{
            padding: '10px 12px', borderRadius: 'var(--r-input)',
            background: 'var(--surface-2)', border: '1px solid var(--hairline)',
          }}>
            <Checkbox checked={includeOriginal} onChange={event => setIncludeOriginal(event.target.checked)}>
              附上这条内容的原文，供开发者核查
            </Checkbox>
            <div style={{ fontSize: 12, color: 'var(--mute)', lineHeight: 1.7, marginTop: 6 }}>
              未勾选时，本次反馈不会额外保存原文副本。原文独立保留，不随原任务清理而删除。
            </div>
          </div>

          <div style={{ fontSize: 12, color: 'var(--mute)', lineHeight: 1.8 }}>
            反馈仅用于改进产品体验，不用于训练模型。默认仅记录投票类型、产品版本和必要的定位信息；只有你主动选择提供时，原文才会用于核查。
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span>
              {existing && (
                <Button type="text" danger onClick={remove} style={{ paddingLeft: 0 }}>
                  撤销反馈
                </Button>
              )}
            </span>
            <Button type="primary" loading={submitting} onClick={submit}>
              {positive ? '保存补充反馈' : '提交反馈'}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
