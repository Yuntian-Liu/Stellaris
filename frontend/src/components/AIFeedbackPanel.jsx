import { useCallback, useEffect, useState } from 'react'
import { Button, Empty, Modal, Select, Table, Tag } from 'antd'
import {
  DislikeFilled, LikeFilled, ReloadOutlined,
} from '@ant-design/icons'
import { adminApi } from '../hooks/api'
import { FEEDBACK_REASONS, reasonLabels } from './AIFeedbackModal'

const TARGET_META = {
  transcript: { label: '转写字幕' },
  summary: { label: 'AI 概要' },
  md: { label: 'MD 笔记' },
  chat: { label: 'AI 解读' },
}

const REASON_OPTIONS = Array.from(
  new Map([...FEEDBACK_REASONS.up, ...FEEDBACK_REASONS.down].map(item => [item.value, item])).values(),
)
const fmtTime = (iso) => {
  if (!iso) return '—'
  const d = new Date(iso)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`
}

function StatBlock({ label, value, note }) {
  return (
    <div style={{
      flex: '1 1 150px', minWidth: 130, padding: '12px 16px',
      background: 'var(--surface-1)', border: '1px solid var(--hairline)',
      borderRadius: 'var(--r-card)',
    }}>
      <div style={{ fontSize: 11, color: 'var(--mute)', marginBottom: 4 }}>{label}</div>
      <div className="font-display" style={{ fontSize: 24, color: 'var(--ink)', lineHeight: 1.2 }}>{value}</div>
      {note && <div style={{ fontSize: 11, color: 'var(--mute)', marginTop: 4 }}>{note}</div>}
    </div>
  )
}

export default function AIFeedbackPanel({ onGoTickets }) {
  const [data, setData] = useState(null)
  const [targetType, setTargetType] = useState('')
  const [vote, setVote] = useState('')
  const [reason, setReason] = useState('')
  const [days, setDays] = useState(30)
  const [page, setPage] = useState(1)
  const [detail, setDetail] = useState(null)

  const load = useCallback(async () => {
    try {
      setData(await adminApi.listAIFeedback({
        target_type: targetType, vote, reason, days, page, size: 20,
      }))
    } catch (e) {
      setData({ items: [], total: 0, stats: { up: 0, down: 0, reasons: {} } })
    }
  }, [targetType, vote, reason, days, page])

  useEffect(() => { load() }, [load])

  const changeFilter = (setter) => (value) => {
    setter(value)
    setPage(1)
  }

  const stats = data?.stats || { up: 0, down: 0, reasons: {} }
  const total = data?.total || 0

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <StatBlock label="有帮助率" value={stats.helpful_rate == null ? '—' : `${stats.helpful_rate}%`} note={`${total} 条有效反馈`} />
        <StatBlock label="有帮助" value={stats.up} note="用户明确认可的回答" />
        <StatBlock label="需改进" value={stats.down} note="优先用于定位体验问题" />
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <Select
          value={targetType} onChange={changeFilter(setTargetType)}
          style={{ width: 140 }} size="small"
          options={[{ value: '', label: '全部产物' }, ...Object.entries(TARGET_META).map(([value, meta]) => ({ value, label: meta.label }))]}
        />
        <Select
          value={vote} onChange={changeFilter(setVote)}
          style={{ width: 120 }} size="small"
          options={[
            { value: '', label: '全部投票' },
            { value: 'up', label: '有帮助' },
            { value: 'down', label: '需改进' },
          ]}
        />
        <Select
          value={reason} onChange={changeFilter(setReason)}
          style={{ width: 160 }} size="small"
          options={[{ value: '', label: '全部原因' }, ...REASON_OPTIONS.map(item => ({ value: item.value, label: item.label }))]}
        />
        <Select
          value={days} onChange={changeFilter(setDays)}
          style={{ width: 120 }} size="small"
          options={[
            { value: 7, label: '近 7 天' },
            { value: 30, label: '近 30 天' },
            { value: 90, label: '近 90 天' },
            { value: 0, label: '全部时间' },
          ]}
        />
        <Button size="small" icon={<ReloadOutlined />} onClick={load}>刷新</Button>
      </div>

      <Table
        size="small"
        rowKey="id"
        loading={data === null}
        dataSource={data?.items || []}
        locale={{ emptyText: <Empty description="当前筛选下暂无反馈" /> }}
        pagination={{ current: page, pageSize: 20, total, showSizeChanger: false }}
        onChange={(pagination) => setPage(pagination.current)}
        columns={[
          {
            title: '投票', dataIndex: 'vote', width: 64,
            render: (value) => value === 'up'
              ? <LikeFilled style={{ color: 'var(--accent)' }} />
              : <DislikeFilled style={{ color: 'var(--error)' }} />,
          },
          {
            title: '产物', dataIndex: 'target_type', width: 100,
            render: (value) => TARGET_META[value]?.label || value,
          },
          {
            title: '原因', dataIndex: 'reasons', width: 170, ellipsis: true,
            render: (_, record) => reasonLabels(record.vote, record.reasons || []).join('、') || '—',
          },
          { title: '备注', dataIndex: 'comment', ellipsis: true, render: (value) => value || '—' },
          { title: '版本', dataIndex: 'app_version', width: 100, render: (value) => value?.split(' ')[0] || '—' },
          { title: 'UID', dataIndex: 'user_uid', width: 80, className: 'font-mono' },
          { title: '时间', dataIndex: 'updated_at', width: 130, render: fmtTime },
          {
            title: '', width: 70,
            render: (_, record) => (
              <Button size="small" type="link" onClick={async () => {
                setDetail(await adminApi.getAIFeedback(record.id))
              }}>查看</Button>
            ),
          },
        ]}
      />

      <Modal
        open={Boolean(detail)}
        onCancel={() => setDetail(null)}
        width={680}
        centered
        footer={null}
        destroyOnClose
        styles={{ body: { maxHeight: '68vh', overflowY: 'auto' } }}
        title={<span className="font-display">AI 反馈详情</span>}
      >
        {detail && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {detail.vote === 'up'
                ? <LikeFilled style={{ color: 'var(--accent)', fontSize: 20 }} />
                : <DislikeFilled style={{ color: 'var(--error)', fontSize: 20 }} />}
              <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)' }}>
                {TARGET_META[detail.target_type]?.label || detail.target_type}
              </span>
              {reasonLabels(detail.vote, detail.reasons || []).map(label => (
                <Tag key={label} style={{ marginInlineEnd: 0 }}>{label}</Tag>
              ))}
            </div>

            <div style={{
              display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 8, fontSize: 12, color: 'var(--mute)', lineHeight: 1.7,
            }}>
              <span>UID：{detail.user_uid}</span>
              <span>版本：{detail.app_version}</span>
              <span>模型：{detail.model_key || '—'}</span>
              <span>任务：{detail.task_id}</span>
              {detail.chat_message_id && <span>消息：{detail.chat_message_id}</span>}
              <span>时间：{fmtTime(detail.updated_at)}</span>
              {detail.ticket_id && (
                <span>关联工单：
                  <Button type="link" size="small" style={{ padding: 0, height: 'auto' }}
                    onClick={() => onGoTickets?.(detail.ticket_id)}>
                    #{detail.ticket_id}
                  </Button>
                </span>
              )}
            </div>

            {detail.comment && (
              <div>
                <div style={{ fontSize: 12, color: 'var(--mute)', marginBottom: 6 }}>补充说明</div>
                <div style={{
                  padding: '10px 12px', borderRadius: 'var(--r-input)',
                  background: 'var(--surface-2)', color: 'var(--body)',
                  fontSize: 13, lineHeight: 1.8, whiteSpace: 'pre-wrap',
                }}>{detail.comment}</div>
              </div>
            )}

            <div>
              <div style={{ fontSize: 12, color: 'var(--mute)', marginBottom: 6 }}>内容上下文</div>
              {detail.original_content ? (
                <pre style={{
                  margin: 0, padding: '12px 14px', maxHeight: 280, overflowY: 'auto',
                  borderRadius: 'var(--r-input)', background: 'var(--surface-2)',
                  color: 'var(--body)', fontSize: 13, lineHeight: 1.8,
                  whiteSpace: 'pre-wrap', fontFamily: 'inherit',
                }}>{detail.original_content}</pre>
              ) : (
                <div style={{ fontSize: 13, color: 'var(--mute)', lineHeight: 1.8 }}>
                  {detail.context_available
                    ? '未附原文副本，可在对应任务中查看。'
                    : '未附原文副本，原任务已清理，无法进一步核查具体内容。'}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
