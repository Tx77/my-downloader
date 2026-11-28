import { useState, useEffect, type JSX } from 'react'
import { X, AlertTriangle, FileMinus, FileX, ListX } from 'lucide-react'
import './index.css'

export type DeleteMode = 'record-only' | 'record-and-file' | 'file-only'

interface ConfirmDeleteModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (mode: DeleteMode) => void

  taskTitle?: string
  count?: number
  isBatch?: boolean
  activeCount?: number
  allowFileOnly?: boolean
}

export function ConfirmDeleteModal({
  isOpen,
  onClose,
  onConfirm,
  taskTitle,
  count = 0,
  isBatch = false,
  activeCount = 0,
  allowFileOnly = true
}: ConfirmDeleteModalProps): JSX.Element | null {
  const [mode, setMode] = useState<DeleteMode>('record-only')

  useEffect(() => {
    if (isOpen) setMode('record-only')
  }, [isOpen, taskTitle, count, isBatch])

  if (!isOpen) return null

  const handleConfirm = () => onConfirm(mode)
  const handleClose = () => onClose()

  const titleText = isBatch ? '清空下载记录' : '确认删除任务'
  const mainLine = isBatch
    ? `确定要清空这 ${count} 条历史记录吗？（已完成 / 失败 / 已取消）`
    : `确定要处理任务：${taskTitle || '未知任务'} 吗？`

  const options: Array<{
    value: DeleteMode
    label: string
    hint: string
    icon: JSX.Element
    danger?: boolean
  }> = [
    {
      value: 'record-only',
      label: '仅清空记录（不删除文件）',
      hint: '本地视频保留在磁盘上',
      icon: <ListX size={16} />
    },
    {
      value: 'record-and-file',
      label: '清空记录并删除本地文件',
      hint: '不可恢复',
      icon: <FileX size={16} />,
      danger: true
    }
  ]

  if (allowFileOnly && !isBatch) {
    options.push({
      value: 'file-only',
      label: '仅删除本地文件',
      hint: '保留记录，之后可重新下载',
      icon: <FileMinus size={16} />
    })
  }

  const isDestructive = mode === 'record-and-file'

  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ width: '460px' }}
      >
        <div className="modal-header">
          <h3 className="modal-title" style={{ color: 'var(--error)' }}>
            <AlertTriangle size={24} style={{ marginRight: '10px' }} /> {titleText}
          </h3>
          <button className="close-btn" onClick={handleClose} title="关闭">
            <X size={20} />
          </button>
        </div>

        <div style={{ marginBottom: '16px', fontSize: '14px', color: 'var(--text-sub)' }}>
          <p style={{ margin: '0 0 6px 0' }}>
            <b style={{ color: 'white' }}>{mainLine}</b>
          </p>
          {isBatch && activeCount > 0 && (
            <p style={{ margin: 0, fontSize: '12px' }}>
              进行中的 {activeCount} 个任务不受影响，会继续下载。
            </p>
          )}
        </div>

        <div className="delete-mode-list">
          {options.map((opt) => (
            <label
              key={opt.value}
              className={`delete-mode-item ${mode === opt.value ? 'selected' : ''} ${
                opt.danger ? 'danger' : ''
              }`}
            >
              <input
                type="radio"
                name="delete-mode"
                checked={mode === opt.value}
                onChange={() => setMode(opt.value)}
              />
              <span
                className="delete-mode-icon"
                style={{ color: opt.danger ? 'var(--error)' : 'var(--text-sub)' }}
              >
                {opt.icon}
              </span>
              <span className="delete-mode-text">
                <b>{opt.label}</b>
                <span className="delete-mode-hint">{opt.hint}</span>
              </span>
            </label>
          ))}
        </div>

        <p
          style={{
            margin: '0 0 20px 0',
            fontSize: '12px',
            color: isDestructive ? 'var(--error)' : 'var(--text-sub)'
          }}
        >
          {isDestructive
            ? '该操作会同时删除磁盘文件，且不可撤销！'
            : '不会删除磁盘上的视频文件。'}
        </p>

        <div className="modal-actions">
          <button className="modal-btn cancel" onClick={handleClose}>
            取消
          </button>
          <button
            className="modal-btn confirm"
            onClick={handleConfirm}
            style={isDestructive ? { backgroundColor: 'var(--error)', color: '#fff' } : undefined}
          >
            {isBatch ? '确认清空' : '确认删除'}
          </button>
        </div>
      </div>
    </div>
  )
}