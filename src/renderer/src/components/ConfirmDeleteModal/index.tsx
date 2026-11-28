import { useState, useEffect, useCallback, type JSX } from 'react'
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

  const handleConfirm = useCallback(() => onConfirm(mode), [onConfirm, mode])
  const handleClose = useCallback(() => onClose(), [onClose])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleClose()
      } else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        handleConfirm()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, handleClose, handleConfirm])

  if (!isOpen) return null

  const titleText = isBatch ? 'PURGE HISTORY // 清空记录' : 'CONFIRM DELETE // 删除任务'
  const targetLine = isBatch
    ? `BATCH_TARGET: ${count} 条历史记录（已完成 / 失败 / 已取消）`
    : `TARGET: ${taskTitle || '未知任务'}`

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
      icon: <ListX size={15} />
    },
    {
      value: 'record-and-file',
      label: '清空记录并删除本地文件',
      hint: '磁盘文件将被永久移除，不可恢复',
      icon: <FileX size={15} />,
      danger: true
    }
  ]

  if (allowFileOnly && !isBatch) {
    options.push({
      value: 'file-only',
      label: '仅删除本地文件',
      hint: '保留任务记录，之后可点击 [重试] 重新下载',
      icon: <FileMinus size={15} />
    })
  }

  const isDestructive = mode === 'record-and-file'

  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div
        className={`modal-content delete-modal ${isDestructive ? 'is-danger' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="m-reticle tl" aria-hidden="true" />
        <span className="m-reticle tr" aria-hidden="true" />
        <span className="m-reticle bl" aria-hidden="true" />
        <span className="m-reticle br" aria-hidden="true" />

        <div className="delete-header">
          <div className="delete-header-left">
            <span className="modal-code">
              <AlertTriangle size={11} style={{ verticalAlign: '-1px', marginRight: 5 }} />
              SYS.DL // {isBatch ? 'BATCH_PURGE' : 'TASK_TERMINATION'}
            </span>
            <h3 className={`delete-title ${isDestructive ? 'danger' : ''}`}>{titleText}</h3>
            <div className="delete-target" title={targetLine}>
              {targetLine}
            </div>
          </div>
          <button
            type="button"
            className="close-btn"
            onClick={handleClose}
            title="关闭 [ESC]"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {isBatch && activeCount > 0 && (
          <div className="delete-info-strip">
            ACTIVE_GUARD // 进行中的 {activeCount} 个下载任务不受影响
          </div>
        )}

        <div className="delete-mode-list">
          {options.map((opt) => {
            const isSelected = mode === opt.value
            return (
              <label
                key={opt.value}
                className={`delete-mode-item ${isSelected ? 'selected' : ''} ${
                  opt.danger ? 'danger' : ''
                }`}
              >
                <input
                  type="radio"
                  name="delete-mode"
                  checked={isSelected}
                  onChange={() => setMode(opt.value)}
                />
                <span className={`delete-radio-box ${opt.danger ? 'danger' : ''}`} aria-hidden="true">
                  {isSelected ? '■' : ''}
                </span>
                <span
                  className="delete-mode-icon"
                  style={{ color: opt.danger ? 'var(--error)' : 'var(--bone-dim)' }}
                >
                  {opt.icon}
                </span>
                <span className="delete-mode-text">
                  <span className="delete-mode-label">{opt.label}</span>
                  <span className="delete-mode-hint">{opt.hint}</span>
                </span>
              </label>
            )
          })}
        </div>

        <div className={`delete-warning-bar ${isDestructive ? 'danger' : ''}`}>
          {isDestructive
            ? 'WARN // 该操作会同时删除磁盘文件，且不可撤销！'
            : 'SAFE // 不会删除磁盘上的本地视频文件。'}
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className={`modal-btn confirm ${isDestructive ? 'danger-btn' : ''}`}
            onClick={handleConfirm}
          >
            {isBatch ? 'PURGE // 确认清空 [ ENTER ]' : 'DELETE // 确认删除 [ ENTER ]'}
          </button>
          <button type="button" className="modal-btn cancel" onClick={handleClose}>
            CANCEL [ ESC ]
          </button>
        </div>
      </div>
    </div>
  )
}
