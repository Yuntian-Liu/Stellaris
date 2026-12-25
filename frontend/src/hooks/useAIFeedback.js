import { useCallback, useEffect, useState } from 'react'
import api from './api'
import { useAuth } from '../contexts/AuthContext'

/** 同一任务只拉取一次投票，四类产物与多条 AI 回答共享状态。 */
export default function useAIFeedback(taskId) {
  const { user } = useAuth()
  const [items, setItems] = useState([])

  const load = useCallback(async () => {
    if (!user || !taskId) { setItems([]); return }
    try {
      const data = await api.listAIFeedback(taskId)
      setItems(data.items || [])
    } catch {
      setItems([])
    }
  }, [taskId, user])

  useEffect(() => { load() }, [load])

  const saveFeedback = useCallback(async (payload) => {
    const saved = await api.putAIFeedback({ ...payload, task_id: taskId })
    setItems(prev => [
      ...prev.filter(item => !(
        item.target_type === saved.target_type
        && item.task_id === saved.task_id
        && (item.chat_message_id || null) === (saved.chat_message_id || null)
      )),
      saved,
    ])
    return saved
  }, [taskId])

  const deleteFeedback = useCallback(async (fid) => {
    await api.deleteAIFeedback(fid)
    setItems(prev => prev.filter(item => item.id !== fid))
  }, [])

  const getFeedback = useCallback((targetType, chatMessageId = null) => (
    items.find(item => item.target_type === targetType
      && (item.chat_message_id || null) === (chatMessageId || null)) || null
  ), [items])

  return { items, saveFeedback, deleteFeedback, getFeedback, reload: load }
}
