import { useState } from 'react'
import { Button, Tooltip, message } from 'antd'
import {
  LikeFilled, LikeOutlined, DislikeFilled, DislikeOutlined,
} from '@ant-design/icons'
import { useAuth } from '../contexts/AuthContext'
import AIFeedbackModal, { reasonLabels } from './AIFeedbackModal'
import TicketSubmitModal from './TicketSubmitModal'

const ICON_BUTTON_STYLE = {
  width: 32, height: 32, minWidth: 32, padding: 0,
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  color: 'var(--mute)', borderRadius: 8,
}

export default function AIFeedbackControls({
  targetType, taskId, chatMessageId = null,
  feedback, onSave, onDelete, onNeedAuth,
}) {
  const { user } = useAuth()
  const [modal, setModal] = useState(null)   // 'up' | 'down' | null
  const [ticketFeedback, setTicketFeedback] = useState(null)

  const requireLogin = () => {
    if (user) return false
    onNeedAuth?.()
    return true
  }

  const save = async (payload) => {
    const saved = await onSave({
      ...payload,
      target_type: targetType,
      chat_message_id: chatMessageId,
    })
    return saved
  }

  const like = async () => {
    if (requireLogin()) return
    if (feedback?.vote === 'up') { setModal('up'); return }
    try {
      await save({ vote: 'up', reasons: [], comment: null, include_original: false })
      message.success('已赞，感谢你的认可')
    } catch (e) {
      message.error(e.message || '提交失败，请稍后重试')
    }
  }

  const currentVote = feedback?.vote
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 0 }}>
      <Tooltip title={currentVote === 'up' ? '补充正向反馈' : '有帮助'} mouseEnterDelay={0.35}>
        <Button
          type="text"
          aria-label={currentVote === 'up' ? '补充正向反馈' : '有帮助'}
          icon={currentVote === 'up' ? <LikeFilled /> : <LikeOutlined />}
          onClick={like}
          style={{ ...ICON_BUTTON_STYLE, color: currentVote === 'up' ? 'var(--accent)' : 'var(--mute)' }}
        />
      </Tooltip>
      <Tooltip title={currentVote === 'down' ? '修改问题反馈' : '需改进'} mouseEnterDelay={0.35}>
        <Button
          type="text"
          aria-label={currentVote === 'down' ? '修改问题反馈' : '需改进'}
          icon={currentVote === 'down' ? <DislikeFilled /> : <DislikeOutlined />}
          onClick={() => { if (!requireLogin()) setModal('down') }}
          style={{ ...ICON_BUTTON_STYLE, color: currentVote === 'down' ? 'var(--accent)' : 'var(--mute)' }}
        />
      </Tooltip>

      <AIFeedbackModal
        open={Boolean(modal)}
        vote={modal || 'up'}
        existing={feedback}
        onClose={() => setModal(null)}
        onSubmit={save}
        onDelete={onDelete}
        onTicket={() => {
          setTicketFeedback(feedback)
          setModal(null)
        }}
      />
      {ticketFeedback && (
        <TicketSubmitModal
          open={Boolean(ticketFeedback)}
          initialCategory="ai_feedback"
          initialTitle="AI 内容反馈"
          initialDescription={`${reasonLabels('down', ticketFeedback.reasons || []).join('、')}${ticketFeedback.comment ? `：${ticketFeedback.comment}` : ''}\n任务：${ticketFeedback.task_id}${ticketFeedback.chat_message_id ? ` · 消息 ${ticketFeedback.chat_message_id}` : ''}`}
          aiFeedbackId={ticketFeedback.id}
          onClose={() => setTicketFeedback(null)}
        />
      )}
    </span>
  )
}
