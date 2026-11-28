import { useEffect, useState } from 'react'
import { X, Link2, Film, Clock, CheckSquare, Square } from 'lucide-react'
import './index.css'

export interface HlsVideo {
  id: string
  title: string
  url: string
  durationSec: number
  durationText: string
  resolution: string | null
  codec: string
  isH265: boolean
  sizeText: string
  variantCount: number
  fromConfig: boolean
  incomplete: boolean
}

export interface HlsSniffData {
  pageTitle: string
  pageUrl: string
  referer: string
  thumbnail: string
  videos: HlsVideo[]
  candidates: number
}

interface ConfirmHlsModalProps {
  isOpen: boolean
  data: HlsSniffData | null
  onClose: () => void
  onConfirm: (videos: HlsVideo[]) => void
}

export function ConfirmHlsModal({ isOpen, data, onClose, onConfirm }: ConfirmHlsModalProps) {
  const [selected, setSelected] = useState<string[]>([])

  useEffect(() => {
    if (!isOpen || !data) {
      setSelected([])
      return
    }
    // 默认只勾"正片"（来自页面播放器配置的那条）；没有正片标记再全选
    const fromConfig = data.videos.filter((v) => v.fromConfig).map((v) => v.id)
    setSelected(fromConfig.length ? fromConfig : data.videos.map((v) => v.id))
  }, [isOpen, data])

  if (!isOpen || !data) return null

  const videos = data.videos
  const allSelected = videos.length > 0 && selected.length === videos.length

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const toggleAll = () => setSelected(allSelected ? [] : videos.map((v) => v.id))

  const handleConfirm = () => onConfirm(videos.filter((v) => selected.includes(v.id)))

  let host = ''
  try {
    host = new URL(data.pageUrl).host
  } catch {
    host = data.pageUrl
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content hls-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">确认下载</h3>
          <button className="close-btn" onClick={onClose} title="关闭">
            <X size={20} />
          </button>
        </div>

        <div className="hls-source">
          {data.thumbnail ? (
            <img
              src={data.thumbnail}
              alt={data.pageTitle}
              className="hls-thumb"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="hls-thumb hls-thumb-empty">
              <Film size={22} />
            </div>
          )}
          <div className="hls-source-text">
            <h4 className="video-title" title={data.pageTitle}>
              {data.pageTitle}
            </h4>
            <div className="video-meta">
              <span className="hls-meta-inline">
                <Link2 size={13} />
                {host}
              </span>
              <span className="hls-meta-inline">
                <Film size={13} />
                嗅探到 {videos.length} 个视频
              </span>
            </div>
          </div>
        </div>

        {videos.length > 1 && (
          <div className="hls-toolbar">
            <button type="button" className="hls-select-all" onClick={toggleAll}>
              {allSelected ? <CheckSquare size={15} /> : <Square size={15} />}
              {allSelected ? '取消全选' : '全选'}
            </button>
            <span className="hls-count">
              已选 {selected.length} / {videos.length}
            </span>
          </div>
        )}

        <div className="hls-list">
          {videos.map((v) => {
            const isSel = selected.includes(v.id)
            return (
              <label key={v.id} className={`hls-item ${isSel ? 'selected' : ''}`}>
                <input type="checkbox" checked={isSel} onChange={() => toggle(v.id)} />
                <div className="hls-item-body">
                  <div className="hls-item-title" title={v.title}>
                    {v.title}
                  </div>
                  <div className="hls-item-meta">
                    <span className="hls-meta-inline">
                      <Clock size={12} />
                      {v.durationText}
                    </span>
                    {v.resolution && <span>{v.resolution}</span>}
                    <span className={`hls-badge ${v.isH265 ? 'warn' : ''}`}>{v.codec}</span>
                    <span>{v.sizeText}</span>
                    {v.variantCount > 1 && (
                      <span className="hls-badge muted">{v.variantCount} 个编码</span>
                    )}
                    {v.incomplete && (
                      <span
                        className="hls-badge warn"
                        title="视频可能仍在转码/直播中，下载内容可能不完整"
                      >
                        可能不完整
                      </span>
                    )}
                  </div>
                </div>
              </label>
            )
          })}
        </div>

        <div className="modal-actions">
          <button className="modal-btn cancel" onClick={onClose}>
            取消
          </button>
          <button
            className="modal-btn confirm"
            onClick={handleConfirm}
            disabled={selected.length === 0}
          >
            {selected.length > 1 ? `下载 ${selected.length} 个视频` : '开始下载'}
          </button>
        </div>
      </div>
    </div>
  )
}
