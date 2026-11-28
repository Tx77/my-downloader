import { useState, useEffect, useMemo, useCallback, JSX } from 'react'
import { X } from 'lucide-react'
import './index.css'

interface Format {
  format_id: string
  ext: string
  resolution: string
  filesize: string
  vcodec: string
  acodec: string
  abr?: number
  tbr: number
}

interface SubtitleTrack {
  lang: string
  name?: string
  type: 'manual' | 'auto'
  formats: string[]
}

export interface SubtitleOptions {
  mode: 'none' | 'subtitle-only' | 'with-media'
  languages: string[]
  format: 'srt' | 'vtt'
  includeAuto: boolean
  includeManual: boolean
}

interface VideoData {
  title: string
  thumbnail: string
  duration: string
  formats: Format[]
  subtitles?: SubtitleTrack[]
}

interface ConfirmModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (payload: { formatId: string | null; subtitleOptions: SubtitleOptions }) => void
  data: VideoData | null
  mode: 'video' | 'audio'
  savePath?: string
}

const preferredLangs = ['zh-Hans', 'zh-CN', 'zh', 'zh-Hant', 'en']

export function ConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  data,
  mode,
  savePath
}: ConfirmModalProps): JSX.Element | null {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [subtitleMode, setSubtitleMode] = useState<SubtitleOptions['mode']>('none')
  const [subtitleFormat, setSubtitleFormat] = useState<SubtitleOptions['format']>('srt')
  const [includeManual, setIncludeManual] = useState(true)
  const [includeAuto, setIncludeAuto] = useState(true)
  const [selectedLangs, setSelectedLangs] = useState<string[]>([])
  const [showAllLangs, setShowAllLangs] = useState(false)

  const formatsToShow = useMemo(() => {
    if (!data?.formats) return []
    return data.formats.filter((f) => {
      if (mode === 'audio') {
        return f.vcodec === 'none' && f.acodec && f.acodec !== 'none'
      }
      return f.vcodec !== 'none'
    })
  }, [data, mode])

  const selectedFormat = useMemo(
    () => formatsToShow.find((f) => f.format_id === selectedId) || formatsToShow[0] || null,
    [formatsToShow, selectedId]
  )

  const subtitleTracks = useMemo(() => data?.subtitles || [], [data])
  const subtitleLangs = useMemo(() => {
    const langs = Array.from(new Set(subtitleTracks.map((item) => item.lang).filter(Boolean)))
    return langs.sort((a, b) => {
      const ai = preferredLangs.indexOf(a)
      const bi = preferredLangs.indexOf(b)
      if (ai >= 0 || bi >= 0) return (ai >= 0 ? ai : 999) - (bi >= 0 ? bi : 999)
      return a.localeCompare(b)
    })
  }, [subtitleTracks])
  const hasSubtitleTracks = subtitleLangs.length > 0

  useEffect(() => {
    if (isOpen && formatsToShow.length > 0) {
      setSelectedId(formatsToShow[0].format_id)
    } else {
      setSelectedId(null)
    }
  }, [isOpen, formatsToShow])

  useEffect(() => {
    if (!isOpen) return

    setSubtitleMode('none')
    setSubtitleFormat('srt')
    setIncludeManual(true)
    setIncludeAuto(true)
    setShowAllLangs(false)

    const defaults = preferredLangs.filter((lang) => subtitleLangs.includes(lang))
    setSelectedLangs(defaults.length ? defaults.slice(0, 2) : subtitleLangs.slice(0, 2))
  }, [isOpen, subtitleLangs])

  useEffect(() => {
    if (!hasSubtitleTracks && subtitleMode !== 'none') {
      setSubtitleMode('none')
    }
  }, [hasSubtitleTracks, subtitleMode])

  const handleConfirm = useCallback(() => {
    const languages = selectedLangs.length ? selectedLangs : preferredLangs
    const shouldIncludeManual = includeManual || !includeAuto
    const safeSubtitleMode = hasSubtitleTracks ? subtitleMode : 'none'
    onConfirm({
      formatId: formatsToShow.length > 0 ? selectedId : null,
      subtitleOptions: {
        mode: safeSubtitleMode,
        languages,
        format: subtitleFormat,
        includeAuto,
        includeManual: shouldIncludeManual
      }
    })
  }, [
    selectedLangs,
    includeManual,
    includeAuto,
    hasSubtitleTracks,
    subtitleMode,
    formatsToShow.length,
    selectedId,
    subtitleFormat,
    onConfirm
  ])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        handleConfirm()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose, handleConfirm])

  if (!isOpen || !data) return null

  const toggleLang = (lang: string) => {
    setSelectedLangs((prev) =>
      prev.includes(lang) ? prev.filter((item) => item !== lang) : [...prev, lang]
    )
  }

  const codecBadge = selectedFormat
    ? `${selectedFormat.resolution} // ${(
        (mode === 'audio' ? selectedFormat.acodec : selectedFormat.vcodec) ||
        selectedFormat.ext ||
        ''
      )
        .split('.')[0]
        .toUpperCase()}`
    : mode === 'audio'
      ? 'AUDIO // BEST'
      : 'VIDEO // BEST'

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content modal-ingest" onClick={(e) => e.stopPropagation()}>
        {/* 4 Inner Corner L-Reticles */}
        <span className="m-reticle tl" aria-hidden="true" />
        <span className="m-reticle tr" aria-hidden="true" />
        <span className="m-reticle bl" aria-hidden="true" />
        <span className="m-reticle br" aria-hidden="true" />

        {/* === Top Header === */}
        <div className="ingest-header">
          <div className="ingest-header-left">
            <span className="modal-code">SYS.DL // INGEST_CONFIRMATION</span>
            <h3 className="ingest-title">
              {mode === 'video' ? 'DOWNLOAD CONFIRMATION' : 'AUDIO INGEST CONFIRMATION'}
            </h3>
            <div className="ingest-target" title={data.title}>
              TARGET: {data.title}
            </div>
          </div>

          <div className="ingest-header-right">
            <div className="ingest-size-block">
              <span className="ingest-size-val">
                {selectedFormat?.filesize || 'AUTO'}
              </span>
              <span className="ingest-dur-val">{data.duration || '--:--'}</span>
            </div>
            <button
              type="button"
              className="close-btn"
              onClick={onClose}
              title="关闭 [ESC]"
              aria-label="Close"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* === Two-Column Body (16:9 HUD Thumbnail + Parameters) === */}
        <div className="ingest-body">
          {/* Left: 16:9 Visual Preview with HUD Overlay */}
          <div className="ingest-preview-col">
            <div className="ingest-thumb-frame">
              <img
                src={data.thumbnail}
                alt={data.title}
                className="ingest-thumb-img"
                referrerPolicy="no-referrer"
              />
              {data.duration && (
                <span className="thumb-hud tl">{data.duration}</span>
              )}
              <span className="thumb-hud bl">[{codecBadge}]</span>
              <span className="thumb-hud br">{mode === 'audio' ? 'AUDIO' : '16:9'}</span>
            </div>
          </div>

          {/* Right: Format + Subtitles + Output Path */}
          <div className="ingest-config-col">
            {subtitleMode !== 'subtitle-only' && (
              <div className="ingest-section">
                <div className="format-section-title">FORMAT / RESOLUTION</div>
                <div className="format-list">
                  {formatsToShow.length > 0 ? (
                    formatsToShow.map((format) => {
                      const isSelected = selectedId === format.format_id
                      const codecShort = (
                        (mode === 'audio' ? format.acodec : format.vcodec) || ''
                      )
                        .split('.')[0]
                        .toUpperCase()
                      return (
                        <label
                          key={format.format_id}
                          className={`format-item ${isSelected ? 'selected' : ''}`}
                        >
                          <input
                            type="radio"
                            name="format"
                            checked={isSelected}
                            onChange={() => setSelectedId(format.format_id)}
                          />
                          <span className="format-radio-box" aria-hidden="true">
                            {isSelected ? '■' : ''}
                          </span>
                          <div className="format-details">
                            <span className="format-resolution">
                              {format.resolution} — {format.ext.toUpperCase()}
                              {codecShort && codecShort !== 'NONE' ? ` (${codecShort})` : ''}
                            </span>
                            <span className="format-size">~ {format.filesize || 'AUTO'}</span>
                          </div>
                        </label>
                      )
                    })
                  ) : (
                    <div className="format-empty">
                      未检测到可选分辨率，将使用默认最佳质量下载。
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="ingest-section">
              <div className="subtitle-header-row">
                <span className="format-section-title" style={{ marginBottom: 0 }}>
                  SUBTITLES LANGUAGE
                </span>
                <div className="subtitle-mode-inline">
                  {[
                    { value: 'none', label: '关闭' },
                    { value: 'with-media', label: '同下' },
                    { value: 'subtitle-only', label: '仅字幕' }
                  ].map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`sub-mode-pill ${subtitleMode === item.value ? 'selected' : ''}`}
                      disabled={!hasSubtitleTracks && item.value !== 'none'}
                      onClick={() => setSubtitleMode(item.value as SubtitleOptions['mode'])}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {hasSubtitleTracks ? (
                <div className={`subtitle-lang-list ${showAllLangs ? 'expanded' : ''}`}>
                  {(showAllLangs ? subtitleLangs : subtitleLangs.slice(0, 10)).map((lang) => {
                    const active = subtitleMode !== 'none' && selectedLangs.includes(lang)
                    return (
                      <button
                        key={lang}
                        type="button"
                        className={`subtitle-lang ${active ? 'selected' : ''}`}
                        onClick={() => {
                          if (subtitleMode === 'none') setSubtitleMode('with-media')
                          toggleLang(lang)
                        }}
                      >
                        [{lang.toUpperCase()}]
                      </button>
                    )
                  })}
                  {subtitleLangs.length > 10 && (
                    <button
                      type="button"
                      className="subtitle-lang more-toggle"
                      onClick={() => setShowAllLangs((v) => !v)}
                    >
                      {showAllLangs ? '[收起]' : `[+${subtitleLangs.length - 10} 更多]`}
                    </button>
                  )}
                </div>
              ) : (
                <div className="subtitle-empty">未检测到可用外挂字幕</div>
              )}

              {subtitleMode !== 'none' && hasSubtitleTracks && (
                <div className="subtitle-extra-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={includeManual}
                      onChange={(e) => setIncludeManual(e.target.checked)}
                    />
                    官方字幕
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={includeAuto}
                      onChange={(e) => setIncludeAuto(e.target.checked)}
                    />
                    自动字幕
                  </label>
                  <span className="sub-sep">|</span>
                  <label>
                    <input
                      type="radio"
                      name="subtitle-format"
                      checked={subtitleFormat === 'srt'}
                      onChange={() => setSubtitleFormat('srt')}
                    />
                    SRT
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="subtitle-format"
                      checked={subtitleFormat === 'vtt'}
                      onChange={() => setSubtitleFormat('vtt')}
                    />
                    VTT
                  </label>
                </div>
              )}
            </div>

            {savePath && (
              <div className="ingest-section">
                <div className="format-section-title">OUTPUT LOCATION</div>
                <div className="ingest-path-box" title={savePath}>
                  {savePath}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* === Footer Actions === */}
        <div className="modal-actions">
          <button type="button" className="modal-btn confirm" onClick={handleConfirm}>
            START DOWNLOAD [ ENTER ]
          </button>
          <button type="button" className="modal-btn cancel" onClick={onClose}>
            CANCEL [ ESC ]
          </button>
        </div>
      </div>
    </div>
  )
}
