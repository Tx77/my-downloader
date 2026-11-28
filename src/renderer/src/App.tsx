import { useState, useEffect, useRef, JSX } from 'react'
import {
  Download,
  FolderOpen,
  Music2,
  Link2,
  Trash2,
  Film,
  Captions,
  Users,
  Copy,
  CheckSquare,
  RefreshCw,
  RotateCw,
  ClipboardPaste,
  SlidersHorizontal,
  ShieldCheck,
  Sparkles
} from 'lucide-react'
import './assets/base.css'
import './assets/App.css'
import { Toast, type ToastItem } from './components/Toast'
import { ConfirmModal, type SubtitleOptions } from './components/ConfirmModal'
import {
  ConfirmHlsModal,
  type HlsVideo,
  type HlsSniffData
} from './components/ConfirmHlsModal'
import { ConfirmDeleteModal, type DeleteMode } from './components/ConfirmDeleteModal'
import { CookieManager } from './components/CookieManager'
import { VideoAnalysisPanel } from './components/VideoAnalysisPanel'
import { WindowTitleBar, TacticalSwitchNav, GridJoint } from './components/MarathonHud'

interface DownloadTask {
  id: string
  url: string
  title: string
  status: 'queued' | 'downloading' | 'completed' | 'error' | 'canceled'
  percent: number
  totalSize: string
  downloadedSize?: string
  speed?: string
  speedMb?: number
  eta?: string
  formatId: string | null
  isAudioOnly: boolean
  savePath: string
  ext: string
  log: string
  files: string[]
  subtitleOptions?: SubtitleOptions
  kind?: 'ytdlp' | 'hls'
  m3u8Url?: string
  referer?: string
  durationSec?: number
}

interface SubtitleSegment {
  id: string
  index: number
  startTime: number
  endTime: number
  text: string
  speaker?: string
  speakerSource?: 'detected' | 'manual' | 'ai' | 'unknown'
}

type ActiveView = 'downloads' | 'analysis' | 'interview' | 'settings'
type DownloadFilter = 'all' | 'active' | 'completed'

const SEGMENTS_COUNT = 44
const SPEC_HEIGHTS = [35, 65, 45, 85, 55, 95, 40, 75, 60, 90, 50, 70, 35, 80, 55, 65, 45, 75]

function speedTextToMb(raw: string): number {
  if (!raw) return 0
  const m = raw.match(/([\d.]+)\s*([KMGT])?i?B\/s/i)
  if (!m) return 0
  const val = parseFloat(m[1])
  if (isNaN(val)) return 0
  const unit = (m[2] || '').toUpperCase()
  if (!unit) return val / (1024 * 1024)
  const mult = unit === 'K' ? 1 / 1024 : unit === 'M' ? 1 : unit === 'G' ? 1024 : 1024 * 1024
  return val * mult
}

function formatSpeed(mbPerSec: number): string {
  if (!mbPerSec || mbPerSec <= 0) return '0.0 KB/s'
  if (mbPerSec < 1) return `${(mbPerSec * 1024).toFixed(1)} KB/s`
  return `${mbPerSec.toFixed(1)} MB/s`
}

function sanitizeDisplayUnits(text: string): string {
  if (!text) return text
  return text
    .replace(/KiB\/s/gi, 'KB/s')
    .replace(/MiB\/s/gi, 'MB/s')
    .replace(/GiB\/s/gi, 'GB/s')
    .replace(/KiB/gi, 'KB')
    .replace(/MiB/gi, 'MB')
    .replace(/GiB/gi, 'GB')
}

function sizeTextToMb(raw: string): number {
  if (!raw) return 0
  const m = raw.match(/^\s*~?\s*([\d.]+)\s*([KMGT])i?B\s*$/i)
  if (!m) return 0
  const value = parseFloat(m[1])
  if (isNaN(value)) return 0
  const unit = m[2].toUpperCase()
  const mult = unit === 'K' ? 1 / 1024 : unit === 'M' ? 1 : unit === 'G' ? 1024 : 1024 * 1024
  return value * mult
}

function mbToText(mb: number): string {
  if (!mb || mb <= 0) return ''
  return mb < 0.1 ? '<0.1 MB' : `${mb.toFixed(1)} MB`
}

function toMb(raw: string): string {
  if (!raw) return raw
  const mb = sizeTextToMb(raw)
  return mb > 0 ? mbToText(mb) : raw
}

function detectPlatform(rawUrl: string): string | null {
  const lower = rawUrl.trim().toLowerCase()
  if (!lower) return null
  if (lower.includes('bilibili.com') || lower.includes('b23.tv')) return 'BILIBILI'
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'YOUTUBE'
  if (/^https?:\/\//.test(lower)) return 'WEB / HLS'
  return null
}

const VIEW_META: Record<ActiveView, { num: string; title: string; sub: string }> = {
  downloads: { num: '01', title: 'DOWNLOADS', sub: 'MEDIA INGESTION // QUEUE ENGINE' },
  analysis: { num: '02', title: 'ANALYSIS', sub: 'ASR + LLM // DEEP WORKBENCH' },
  interview: { num: '03', title: 'INTERVIEW', sub: 'SUBTITLE TIMELINE // SPEAKER MAP' },
  settings: { num: '04', title: 'CONFIG', sub: 'SYSTEM CONTROL // PARAMETERS' }
}

function SegmentedProgress({
  percent,
  status
}: {
  percent: number
  status: DownloadTask['status']
}): JSX.Element {
  const clamped = Math.min(100, Math.max(0, percent || 0))
  const filledCount = Math.round((clamped / 100) * SEGMENTS_COUNT)
  const isDownloading = status === 'downloading'

  return (
    <div className={`seg-progress-box ${isDownloading ? 'active' : ''} status-${status}`}>
      <span className="seg-pct">{clamped.toFixed(1)}%</span>
      <span className="seg-bracket">[</span>
      <div className="seg-track">
        {Array.from({ length: SEGMENTS_COUNT }).map((_, i) => {
          const isFilled = i < filledCount
          const isLeading = isDownloading && i === Math.min(filledCount, SEGMENTS_COUNT - 1)
          let cls = 'seg-block'
          if (isLeading) cls += ' leading'
          else if (isFilled) {
            cls += ' filled'
            if (status === 'completed') cls += ' completed'
            else if (status === 'error' || status === 'canceled') cls += ' error'
          } else {
            cls += ' empty-dot'
          }
          return <span key={i} className={cls} />
        })}
      </div>
      <span className="seg-bracket">]</span>
    </div>
  )
}

function App(): JSX.Element {
  const [savePath, setSavePath] = useState('')
  const [sessData, setSessData] = useState('')
  const [maxConcurrent, setMaxConcurrent] = useState(5)

  const [url, setUrl] = useState('')
  const [mode, setMode] = useState<'video' | 'audio'>('video')
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [videoData, setVideoData] = useState<any>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastSeqRef = useRef(0)

  const [view, setView] = useState<ActiveView>('downloads')
  const [downloadFilter, setDownloadFilter] = useState<DownloadFilter>('all')
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [analysisIncomingUrl, setAnalysisIncomingUrl] = useState<{ url: string; ts: number } | null>(
    null
  )

  const [tasks, setTasks] = useState<DownloadTask[]>([])
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false)

  const [hlsData, setHlsData] = useState<HlsSniffData | null>(null)
  const [isHlsModalOpen, setIsHlsModalOpen] = useState(false)

  const [globalLogs, setGlobalLogs] = useState<string[]>([])
  const [ytdlpUpdating, setYtdlpUpdating] = useState(false)
  const [ytdlpUpdateResult, setYtdlpUpdateResult] = useState<{
    success: boolean
    version?: string
    message: string
  } | null>(null)
  const [restartNote, setRestartNote] = useState('')
  const logEndRef = useRef<HTMLDivElement>(null)
  const persistTimerRef = useRef<any>(null)
  const tasksLoadedRef = useRef(false)
  const maxStreamMbRef = useRef<Record<string, number>>({})
  const lastFileRef = useRef<Record<string, string>>({})
  const progressTrackRef = useRef<
    Record<
      string,
      {
        streamIndex: number
        lastRawPct: number
        lastMappedPct: number
        isSubtitlePhase: boolean
        isMerging: boolean
      }
    >
  >({})

  const [deleteTargets, setDeleteTargets] = useState<DownloadTask[]>([])
  const [deleteMode, setDeleteMode] = useState<'single' | 'bulk'>('single')
  const [interviewTask, setInterviewTask] = useState<DownloadTask | null>(null)
  const [subtitleSegments, setSubtitleSegments] = useState<SubtitleSegment[]>([])
  const [selectedSpeaker, setSelectedSpeaker] = useState('all')
  const [manualSpeaker, setManualSpeaker] = useState('嘉宾')
  const [isParsingSubtitle, setIsParsingSubtitle] = useState(false)

  useEffect(() => {
    const init = async () => {
      // @ts-ignore
      const savedTasks = await window.electron.getTasks?.()
      if (Array.isArray(savedTasks) && savedTasks.length) {
        const fixed = savedTasks.map((t) => {
          if (t.status === 'downloading' || t.status === 'queued') {
            return { ...t, status: 'error', log: '应用重启，任务中断' }
          }
          return t
        })
        setTasks(fixed)
      }

      const path = await window.electron.getSavedPath()
      if (path) setSavePath(path)

      const cookie = await window.electron.getCookie()
      if (cookie) setSessData(cookie)

      tasksLoadedRef.current = true
    }
    init()

    window.electron.onFile?.(({ id, path }) => {
      const lower = String(path).toLowerCase()
      if (!/\.(part|ytdl|temp)$/.test(lower)) {
        lastFileRef.current[id] = path
      }
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t
          const files = Array.isArray(t.files) ? t.files : []
          if (files.includes(path)) return t
          return { ...t, files: [...files, path] }
        })
      )
    })

    window.electron.onProgress(({ id, log, percent, totalSize }) => {
      const tracker = (progressTrackRef.current[id] ||= {
        streamIndex: 0,
        lastRawPct: 0,
        lastMappedPct: 0,
        isSubtitlePhase: false,
        isMerging: false
      })

      let parsedRawPct: number | null = null
      let parsedTotal: string | null = null
      let parsedSpeedText: string | null = null
      let parsedSpeedMb: number | null = null
      let parsedEta: string | null = null

      if (log) {
        const lines = String(log).split(/[\r\n]+/)
        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line) continue

          if (
            /Writing video (?:subtitles|automatic captions) to:/i.test(line) ||
            /\[download\]\s+Destination:.*\.(srt|vtt|ass|ttml)$/i.test(line)
          ) {
            tracker.isSubtitlePhase = true
            continue
          }

          if (/\[download\]\s+Destination:.*\.(mp4|webm|mkv|m4a|mp3|opus|flv|ts)$/i.test(line)) {
            if (tracker.isSubtitlePhase) {
              tracker.isSubtitlePhase = false
            } else if (tracker.lastRawPct > 5) {
              tracker.streamIndex = Math.min(tracker.streamIndex + 1, 1)
              tracker.lastRawPct = 0
            }
            continue
          }

          if (/\[(?:ffmpeg|Merger)\]/i.test(line) || /Merging formats into/i.test(line)) {
            tracker.isMerging = true
            continue
          }

          const pctMatch = line.match(/\[download\]\s+(\d{1,3}(?:\.\d+)?)%/)
          if (pctMatch) {
            const p = parseFloat(pctMatch[1])
            if (!isNaN(p)) parsedRawPct = Math.min(100, Math.max(0, p))
          }

          const sizeMatch = line.match(/\bof\s+(?:~\s*)?([\d.]+\s*[KMGTP]?i?B)\b/i)
          if (sizeMatch?.[1]) {
            parsedTotal = sizeMatch[1].replace(/\s+/g, '')
          }

          const spdMatch = line.match(/\bat\s+([\d.]+)\s*([KMGT])?i?B\/s/i)
          if (spdMatch) {
            const spdMb = speedTextToMb(spdMatch[0])
            if (spdMb > 0) {
              parsedSpeedMb = spdMb
              parsedSpeedText = formatSpeed(spdMb)
            }
          }

          const etaMatch = line.match(/\bETA\s+(\d{1,2}:\d{2}(?::\d{2})?)/i)
          if (etaMatch?.[1]) {
            parsedEta = etaMatch[1]
          }
        }
      }

      const rawSizeSource = parsedTotal || totalSize
      let shownSize: string | null = null
      let streamMb = 0
      if (rawSizeSource) {
        const mb = sizeTextToMb(rawSizeSource)
        if (mb > 0) {
          streamMb = mb
          const prevMax = maxStreamMbRef.current[id] || 0
          const maxMb = Math.max(prevMax, mb)
          maxStreamMbRef.current[id] = maxMb
          shownSize = mbToText(maxMb)
        } else {
          shownSize = toMb(rawSizeSource)
        }
      }

      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t
          if (t.status === 'canceled') return t

          const isDualStreamVideo =
            !t.isAudioOnly && t.kind !== 'hls' && t.subtitleOptions?.mode !== 'subtitle-only'

          let nextPercent = tracker.lastMappedPct
          if (tracker.isMerging) {
            nextPercent = Math.max(tracker.lastMappedPct, 99)
          } else if (tracker.isSubtitlePhase && t.subtitleOptions?.mode !== 'subtitle-only') {
            nextPercent = tracker.lastMappedPct
          } else {
            const effectiveRaw = parsedRawPct !== null ? parsedRawPct : percent
            if (typeof effectiveRaw === 'number' && !isNaN(effectiveRaw)) {
              if (
                isDualStreamVideo &&
                tracker.streamIndex === 0 &&
                tracker.lastRawPct >= 90 &&
                effectiveRaw < tracker.lastRawPct - 20
              ) {
                tracker.streamIndex = 1
              }
              tracker.lastRawPct = effectiveRaw

              const mapped = isDualStreamVideo
                ? tracker.streamIndex === 0
                  ? effectiveRaw * 0.85
                  : 85 + effectiveRaw * 0.13
                : Math.min(99.5, effectiveRaw)

              nextPercent = Math.max(tracker.lastMappedPct, Math.min(99.5, mapped))
            }
          }
          tracker.lastMappedPct = nextPercent

          const downloadedSize =
            streamMb > 0 && parsedRawPct !== null
              ? mbToText((streamMb * parsedRawPct) / 100)
              : t.downloadedSize

          return {
            ...t,
            percent: nextPercent,
            totalSize: shownSize || t.totalSize,
            downloadedSize,
            speed: parsedSpeedText || t.speed,
            speedMb: parsedSpeedMb !== null ? parsedSpeedMb : t.speedMb,
            eta: parsedEta || t.eta,
            log: tracker.isMerging ? 'MERGING // 音视频合成中...' : sanitizeDisplayUnits(log),
            status: 'downloading'
          }
        })
      )

      if (log && log.trim()) {
        setGlobalLogs((prev) => [...prev, log].slice(-100))
      }
    })

    // @ts-ignore
    window.electron.onComplete(({ id, code, error }) => {
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id === id) {
            const ok = code === 0
            let finalSize = t.totalSize
            if (ok) {
              if (t.totalSize === '计算中...' || t.totalSize === '等待中...') {
                finalSize = '未知大小'
              }
            }
            return {
              ...t,
              status: ok ? 'completed' : 'error',
              percent: ok ? 100 : t.percent,
              totalSize: finalSize,
              log: ok
                ? '下载成功'
                : error
                  ? `错误: ${error}`
                  : t.log.startsWith('错误:') || t.log.startsWith('❌')
                    ? t.log
                    : '下载失败'
            }
          }
          return t
        })
      )

      if (code === 0) {
        const finalPath = lastFileRef.current[id]
        if (finalPath && window.electron.getFileSize) {
          window.electron
            .getFileSize(finalPath)
            .then((bytes) => {
              if (bytes > 0) {
                const text = mbToText(bytes / 1024 / 1024)
                setTasks((prev) =>
                  prev.map((t) => (t.id === id ? { ...t, totalSize: text } : t))
                )
              }
            })
            .catch(() => undefined)
        }
      }
      delete maxStreamMbRef.current[id]
      delete progressTrackRef.current[id]
    })

    window.electron.onError(({ id, error }) => {
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t
          if (t.status === 'canceled') return t
          return { ...t, status: 'error', log: `错误: ${error}` }
        })
      )
      showToastMsg('任务下载失败，请展开底部终端查看日志', 'error')
    })

    window.electron.onCanceled(({ id, removed }) => {
      setTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, status: 'canceled', log: '任务已取消' } : t))
      )
      if (removed > 0) {
        setGlobalLogs((prev) => [...prev, `已清理临时文件: ${removed} 个`].slice(-100))
      }
    })

    window.electron.onYtdlpUpdateProgress(({ text }) => {
      setGlobalLogs((prev) => [...prev, text.trim()].slice(-100))
    })

    return () => {
      window.electron.removeListeners && window.electron.removeListeners()
    }
  }, [])

  useEffect(() => {
    if (terminalOpen) {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [globalLogs, terminalOpen])

  useEffect(() => {
    if (!window.electron.setTasks) return
    if (!tasksLoadedRef.current) return

    if (persistTimerRef.current) clearTimeout(persistTimerRef.current)
    persistTimerRef.current = setTimeout(() => {
      window.electron.setTasks(tasks)
    }, 500)

    return () => {
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current)
    }
  }, [tasks])

  useEffect(() => {
    const activeCount = tasks.filter((t) => t.status === 'downloading').length
    const nextTask = tasks.find((t) => t.status === 'queued')

    if (activeCount < maxConcurrent && nextTask) {
      startTask(nextTask)
    }
  }, [tasks, maxConcurrent])

  const startTask = (task: DownloadTask) => {
    setTasks((prev) =>
      prev.map((t) =>
        t.id === task.id
          ? {
              ...t,
              status: 'downloading',
              log: '正在连接...',
              totalSize: '计算中...'
            }
          : t
      )
    )

    if (task.kind === 'hls' && task.m3u8Url) {
      window.electron.startDownloadHls({
        id: task.id,
        m3u8Url: task.m3u8Url,
        referer: task.referer || task.url,
        savePath: task.savePath,
        title: task.title,
        isAudioOnly: task.isAudioOnly,
        expectedDurationSec: task.durationSec
      })
      return
    }

    window.electron.startDownload(
      task.url,
      task.formatId,
      task.savePath,
      task.isAudioOnly,
      sessData,
      task.id,
      task.subtitleOptions
    )
  }

  const showToastMsg = (msg: string, type: 'success' | 'error' = 'success') => {
    const id = Date.now() * 1000 + (++toastSeqRef.current % 1000)
    setToasts((prev) => [{ id, message: msg, type }, ...prev].slice(0, 3))
  }

  const dismissToast = (id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id))
  }

  const handlePasteUrl = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text?.trim()) {
        setUrl(text.trim())
        showToastMsg('已粘贴剪贴板链接')
      }
    } catch {
      showToastMsg('无法读取剪贴板', 'error')
    }
  }

  const handleSendToAnalysis = (targetUrl: string) => {
    const cleaned = targetUrl.trim()
    if (!cleaned) {
      showToastMsg('请先填写视频链接', 'error')
      return
    }
    setAnalysisIncomingUrl({ url: cleaned, ts: Date.now() })
    setView('analysis')
    showToastMsg('已载入视频分析工作台')
  }

  const handleAnalyze = async () => {
    if (!url.trim()) return showToastMsg('请填写链接', 'error')
    if (!savePath) return showToastMsg('请先选择保存目录', 'error')

    setIsAnalyzing(true)
    setVideoData(null)
    try {
      const data = await window.electron.analyzeUrl({ url: url.trim(), sessData })
      setVideoData(data)
      setIsModalOpen(true)
    } catch (err) {
      setGlobalLogs((prev) => [...prev, `[ERR] yt-dlp 解析失败: ${err}`].slice(-100))
      await fallbackToHlsSniff()
    } finally {
      setIsAnalyzing(false)
    }
  }

  const fallbackToHlsSniff = async () => {
    setGlobalLogs((prev) =>
      [...prev, '[HLS] yt-dlp 不支持该站点，尝试嗅探页面视频流...'].slice(-100)
    )
    try {
      const sniff = await window.electron.analyzeUrlHls({ url: url.trim() })
      setHlsData(sniff)
      setIsHlsModalOpen(true)
      setGlobalLogs((prev) =>
        [
          ...prev,
          `[HLS] 嗅探到 ${sniff.candidates} 条流，识别出 ${sniff.videos.length} 个视频，等待确认`
        ].slice(-100)
      )
    } catch (e: any) {
      showToastMsg('解析失败：该链接既不被 yt-dlp 支持，也未嗅探到视频流', 'error')
      setGlobalLogs((prev) => [...prev, `[ERR] 嗅探失败: ${e?.message || e}`].slice(-100))
    }
  }

  const handleConfirmHls = (videos: HlsVideo[]) => {
    setIsHlsModalOpen(false)
    if (!videos.length || !hlsData) return

    const pageUrl = hlsData.pageUrl
    const referer = hlsData.referer

    const newTasks: DownloadTask[] = videos.map((v) => ({
      id: crypto.randomUUID(),
      url: pageUrl,
      title: v.title,
      status: 'queued',
      percent: 0,
      totalSize: '等待中...',
      formatId: null,
      isAudioOnly: mode === 'audio',
      savePath,
      ext: mode === 'audio' ? 'mp3' : 'mp4',
      log: '已嗅探到 HLS 视频流，等待调度...',
      files: [],
      kind: 'hls' as const,
      m3u8Url: v.url,
      referer,
      durationSec: v.durationSec
    }))

    setTasks((prev) => [...prev, ...newTasks])
    setUrl('')
    setHlsData(null)
    showToastMsg(
      newTasks.length > 1 ? `已加入下载队列（${newTasks.length} 个视频）` : '已加入下载队列'
    )
    setGlobalLogs((prev) =>
      [...prev, `[QUEUE] ${newTasks.map((t) => t.title).join(' / ').slice(0, 160)}`].slice(-100)
    )
  }

  const handleConfirmDownload = ({
    formatId,
    subtitleOptions
  }: {
    formatId: string | null
    subtitleOptions: SubtitleOptions
  }) => {
    setIsModalOpen(false)

    const selectedFormat = formatId
      ? videoData?.formats.find((f: any) => f.format_id === formatId)
      : null
    if (formatId && !selectedFormat) {
      return showToastMsg('未选择格式或格式无效', 'error')
    }

    const newTask: DownloadTask = {
      id: crypto.randomUUID(),
      url: url.trim(),
      title: videoData?.title || url.trim(),
      status: 'queued',
      percent: 0,
      totalSize: '等待中...',
      formatId,
      isAudioOnly: mode === 'audio',
      savePath,
      ext:
        subtitleOptions.mode === 'subtitle-only'
          ? subtitleOptions.format
          : selectedFormat?.ext || (mode === 'audio' ? 'mp3' : 'mp4'),
      log: '等待调度...',
      files: [],
      subtitleOptions
    }

    setTasks((prev) => [...prev, newTask])
    showToastMsg('已加入下载队列')
    setUrl('')
  }

  const handleDeleteClick = (task: DownloadTask) => {
    setDeleteMode('single')
    setDeleteTargets([task])
    setIsDeleteModalOpen(true)
  }

  const isFinishedTask = (t: DownloadTask) =>
    t.status === 'completed' || t.status === 'error' || t.status === 'canceled'

  const finishedTasks = tasks.filter(isFinishedTask)
  const activeTasks = tasks.filter((t) => t.status === 'downloading' || t.status === 'queued')
  const downloadingCount = tasks.filter((t) => t.status === 'downloading').length
  const errorCount = tasks.filter((t) => t.status === 'error').length
  const totalSpeedMb = tasks
    .filter((t) => t.status === 'downloading')
    .reduce((sum, t) => sum + (t.speedMb || 0), 0)
  const firstActiveEta = tasks.find((t) => t.status === 'downloading' && t.eta)?.eta || '--:--:--'

  const handleDeleteAllClick = () => {
    if (finishedTasks.length === 0) return
    setDeleteMode('bulk')
    setDeleteTargets([...finishedTasks])
    setIsDeleteModalOpen(true)
  }

  const handleConfirmDelete = async (mode: DeleteMode) => {
    if (!deleteTargets.length) return

    setIsDeleteModalOpen(false)

    const targets = [...deleteTargets]
    setDeleteTargets([])

    const deleteFile = mode !== 'record-only'
    const removeRecord = mode !== 'file-only'

    const needCancel = targets.filter((t) => t.status === 'downloading' || t.status === 'queued')
    if (needCancel.length > 0) {
      await Promise.allSettled(
        needCancel.map(async (t) => {
          const ok = await window.electron.cancelDownload(t.id)
          if (!ok) await window.electron.cancelDownloadHls(t.id)
        })
      )
      // Windows 上 taskkill 后进程释放文件句柄有短暂延迟，等待后再删临时文件避免 EBUSY 锁死
      if (deleteFile) {
        await new Promise((r) => setTimeout(r, 600))
      }
    }

    if (deleteFile) {
      const paths: string[] = []
      for (const t of targets) {
        if (Array.isArray(t.files) && t.files.length > 0) {
          for (const p of t.files) {
            paths.push(p)
            if (!p.endsWith('.part')) paths.push(`${p}.part`)
            if (!p.endsWith('.ytdl')) paths.push(`${p}.ytdl`)
            if (!p.endsWith('.temp')) paths.push(`${p}.temp`)
          }
        }
        // 无论任务是否已完成，都按目录+标题兜底扫一遍（覆盖 .part / .ytdl / .fXXX.mp4.part 等临时文件）
        if (t.savePath && t.title) {
          // @ts-ignore
          await window.electron.deleteLocalFile(t.savePath, t.title, t.ext)
        }
      }

      const uniq = Array.from(new Set(paths)).filter(Boolean)
      if (uniq.length && window.electron.deleteLocalFiles) {
        await window.electron.deleteLocalFiles(uniq)
      }
    }

    const removeIds = new Set(targets.map((t) => t.id))
    if (removeRecord) {
      setTasks((prev) => prev.filter((t) => !removeIds.has(t.id)))
    } else {
      setTasks((prev) =>
        prev.map((t) =>
          removeIds.has(t.id)
            ? { ...t, files: [], log: '本地文件已删除（可点「重试」再次下载）' }
            : t
        )
      )
    }

    const msg =
      mode === 'file-only'
        ? '已删除本地文件，任务记录已保留'
        : deleteMode === 'bulk'
          ? mode === 'record-and-file'
            ? `已清空 ${targets.length} 条记录并删除本地文件`
            : `已清空 ${targets.length} 条下载记录`
          : mode === 'record-and-file'
            ? '已删除任务及本地文件'
            : '任务已移除'

    showToastMsg(msg, 'success')
  }

  const handleCancelTask = async (id: string) => {
    try {
      let ok = await window.electron.cancelDownload(id)
      if (!ok) ok = await window.electron.cancelDownloadHls(id)
      if (!ok) {
        showToastMsg('取消失败：未找到下载进程', 'error')
        return
      }
      setTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, status: 'canceled', log: '任务已取消' } : t))
      )
      showToastMsg('任务已取消', 'error')
    } catch (e: any) {
      showToastMsg(`取消失败: ${String(e)}`, 'error')
    }
  }

  const handleRedownload = async (task: DownloadTask) => {
    if (task.status === 'downloading' || task.status === 'queued') {
      return showToastMsg('该任务正在进行中', 'error')
    }

    const enqueue = (patch: {
      m3u8Url?: string
      referer?: string
      durationSec?: number
      log: string
    }) => {
      const newTask: DownloadTask = {
        id: crypto.randomUUID(),
        url: task.url,
        title: task.title,
        status: 'queued',
        percent: 0,
        totalSize: '等待中...',
        formatId: task.formatId,
        isAudioOnly: task.isAudioOnly,
        savePath: task.savePath || savePath,
        ext: task.ext,
        log: patch.log,
        files: [],
        subtitleOptions: task.subtitleOptions,
        kind: task.kind,
        m3u8Url: patch.m3u8Url,
        referer: patch.referer,
        durationSec: patch.durationSec ?? task.durationSec
      }
      setTasks((prev) => [...prev.filter((t) => t.id !== task.id), newTask])
    }

    if (task.kind === 'hls') {
      setGlobalLogs((prev) => [...prev, `[HLS] 重新嗅探: ${task.title}`].slice(-100))
      try {
        const sniff = await window.electron.analyzeUrlHls({ url: task.url })
        const match = sniff.videos.find((v) => v.title === task.title) || sniff.videos[0]
        if (!match) throw new Error('页面中已找不到该视频流')
        enqueue({
          m3u8Url: match.url,
          referer: sniff.referer,
          durationSec: match.durationSec,
          log: '已重新嗅探到视频流，等待调度...'
        })
        showToastMsg('已重新加入下载队列')
      } catch (e: any) {
        showToastMsg('重新嗅探失败：链接可能已过期或页面已变更', 'error')
        setGlobalLogs((prev) => [...prev, `[ERR] 重新嗅探失败: ${e?.message || e}`].slice(-100))
      }
      return
    }

    enqueue({ log: '等待调度...' })
    showToastMsg('已重新加入下载队列')
  }

  const handleSelectFolder = async () => {
    const path = await window.electron.selectFolder()
    if (path) {
      setSavePath(path)
      showToastMsg('保存目录已更新')
    }
  }

  const handleBiliLogin = async () => {
    const c = await window.electron.openLoginWindow()
    if (c) {
      setSessData(c)
      showToastMsg('B站登录成功')
    }
  }

  const handleUpdateYtdlp = async () => {
    if (ytdlpUpdating) return
    setYtdlpUpdating(true)
    setYtdlpUpdateResult(null)
    setGlobalLogs((prev) => [...prev, '[SYS] 正在更新 yt-dlp ...'].slice(-100))
    try {
      const result = await window.electron.updateYtdlp()
      setYtdlpUpdateResult(result)
      if (result.success) {
        setGlobalLogs((prev) =>
          [...prev, `[OK] ${result.message} (${result.version || 'latest'})`].slice(-100)
        )
      } else {
        setGlobalLogs((prev) => [...prev, `[ERR] 更新失败: ${result.message}`].slice(-100))
      }
    } catch (err) {
      const msg = (err as Error).message || String(err)
      setYtdlpUpdateResult({ success: false, message: msg })
      setGlobalLogs((prev) => [...prev, `[ERR] 更新异常: ${msg}`].slice(-100))
    } finally {
      setYtdlpUpdating(false)
    }
  }

  const handleRestartApp = async () => {
    const result = await window.electron.restartApp()
    if (result === false) {
      setRestartNote('开发模式无法自动重启：请在终端 Ctrl+C 后重新运行 pnpm dev')
    }
  }

  const getTaskPrimaryFilePath = (task: DownloadTask): string => {
    if (Array.isArray(task.files) && task.files.length > 0) {
      const preferred = task.files.find((p) => {
        const lower = p.toLowerCase()
        return !lower.endsWith('.part') && !lower.endsWith('.ytdl') && !lower.endsWith('.temp')
      })
      return preferred || task.files[0]
    }
    return task.savePath
  }

  const handleRevealFile = async (task: DownloadTask) => {
    const target = getTaskPrimaryFilePath(task)
    const ok = await window.electron.showItemInFolder(target)
    if (!ok) showToastMsg('无法定位文件，请确认文件是否存在', 'error')
  }

  const formatSubtitleTime = (seconds: number) => {
    const total = Math.max(0, Math.floor(seconds))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    return h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${m}:${String(s).padStart(2, '0')}`
  }

  const getSubtitleFiles = (task: DownloadTask) => {
    const files = Array.isArray(task.files) ? task.files : []
    return files.filter((file) => /\.(srt|vtt)$/i.test(file))
  }

  const handleOpenInterview = async (task: DownloadTask) => {
    const subtitleFile = getSubtitleFiles(task)[0]
    if (!subtitleFile) {
      showToastMsg('这个任务还没有记录到字幕文件', 'error')
      return
    }

    setIsParsingSubtitle(true)
    try {
      const segments = await window.electron.parseSubtitleFile(subtitleFile)
      setInterviewTask(task)
      setSubtitleSegments(segments)
      setSelectedSpeaker('all')
      setView('interview')
      showToastMsg(`已解析 ${segments.length} 条字幕`)
    } catch (e: any) {
      showToastMsg(`字幕解析失败: ${String(e)}`, 'error')
    } finally {
      setIsParsingSubtitle(false)
    }
  }

  const applySpeakerToUnknown = () => {
    const speaker = manualSpeaker.trim()
    if (!speaker) return
    setSubtitleSegments((prev) =>
      prev.map((segment) =>
        segment.speaker
          ? segment
          : {
              ...segment,
              speaker,
              speakerSource: 'manual'
            }
      )
    )
  }

  const updateSegmentSpeaker = (id: string, speakerName: string) => {
    const speaker = speakerName.trim()
    setSubtitleSegments((prev) =>
      prev.map((segment) =>
        segment.id === id
          ? {
              ...segment,
              speaker: speaker || undefined,
              speakerSource: speaker ? 'manual' : 'unknown'
            }
          : segment
      )
    )
  }

  const copyInterviewText = async () => {
    const targetSegments =
      selectedSpeaker === 'all'
        ? subtitleSegments
        : subtitleSegments.filter((segment) => (segment.speaker || '未标注') === selectedSpeaker)

    const text = targetSegments
      .map((segment) => {
        const speaker = segment.speaker ? `【${segment.speaker}】` : '【未标注】'
        return `${formatSubtitleTime(segment.startTime)} ${speaker} ${segment.text}`
      })
      .join('\n')

    await navigator.clipboard.writeText(text)
    showToastMsg('已复制访谈文本')
  }

  const visibleTasks = tasks
    .filter((t) => {
      if (downloadFilter === 'active') return t.status === 'downloading' || t.status === 'queued'
      if (downloadFilter === 'completed')
        return t.status === 'completed' || t.status === 'canceled' || t.status === 'error'
      return true
    })
    .sort((a, b) => {
      const statusOrder: Record<string, number> = {
        downloading: 1,
        queued: 2,
        error: 3,
        canceled: 4,
        completed: 5
      }
      return (statusOrder[a.status] || 9) - (statusOrder[b.status] || 9)
    })

  const speakerNames = Array.from(
    new Set(subtitleSegments.map((segment) => segment.speaker || '未标注'))
  )

  const visibleSubtitleSegments =
    selectedSpeaker === 'all'
      ? subtitleSegments
      : subtitleSegments.filter((segment) => (segment.speaker || '未标注') === selectedSpeaker)

  const detectedPlatform = detectPlatform(url)
  const latestLog = globalLogs[globalLogs.length - 1] || 'IDLE // 等待指令输入'

  function getStatusLabel(status: DownloadTask['status']) {
    switch (status) {
      case 'queued':
        return 'QUEUED // VERIFYING'
      case 'downloading':
        return 'DOWNLOADING'
      case 'completed':
        return 'COMPLETE'
      case 'error':
        return 'ERR // FAILED'
      case 'canceled':
        return 'ABORTED'
    }
  }

  return (
    <div className="marathon-viewport">
      {/* === Frameless Marathon System Titlebar (28px) === */}
      <WindowTitleBar
        version="v1.5.9-SYS"
        statusText={downloadingCount > 0 ? `ACTIVE [${downloadingCount}]` : 'OPERATIONAL'}
        isBusy={downloadingCount > 0 || isAnalyzing}
      />

      <div className="marathon-workspace">
        {/* Vertical Edge Serial Labels */}
        <span className="edge-serial left">SYS.LOG // DL-PRO.V1.5 // GRID.SEC-01</span>
        <span className="edge-serial right">MODE // OPERATIONAL // MARATHON_HUD</span>

        <div className="marathon-frame-shell">
          {/* Exact Blueprint Outer Corner Crosshairs (+) */}
          <GridJoint type="cross" style={{ top: 0, left: 0 }} />
          <GridJoint type="cross" style={{ top: 0, left: '100%' }} />
          <GridJoint type="cross" style={{ top: '100%', left: 0 }} />
          <GridJoint type="cross" style={{ top: '100%', left: '100%' }} />

          <div className="marathon-frame">
          {/* === Top Modular Tactical Header (Module Identity Plate + Vector Switches + Telemetry) === */}
          <header className="marathon-header">
            {/* Blueprint Joints on Header Seam */}
            <GridJoint type="t-down" style={{ top: 0, left: 340 }} />
            <GridJoint type="cross" style={{ top: '100%', left: 340 }} />
            <GridJoint type="cross" style={{ top: '100%', left: 0 }} />
            <GridJoint type="cross" style={{ top: '100%', left: '100%' }} />
            <div className="header-brand-block">
              <div className="brand-text-col">
                <h1 className="brand-headline">
                  <span className="brand-num">{VIEW_META[view].num} //</span>
                  {VIEW_META[view].title}
                </h1>
                <div className="brand-sub">{VIEW_META[view].sub}</div>
              </div>
              <div className="brand-matrix-box dot-matrix-subtle" />
            </div>

            <TacticalSwitchNav
              activeId={view}
              onSelect={setView}
              items={[
                {
                  id: 'downloads',
                  num: '01',
                  label: 'DOWNLOADS',
                  count: activeTasks.length,
                  pulse: downloadingCount > 0
                },
                { id: 'analysis', num: '02', label: 'ANALYSIS' },
                { id: 'interview', num: '03', label: 'INTERVIEW', count: subtitleSegments.length },
                { id: 'settings', num: '04', label: 'CONFIG' }
              ]}
            />

            <div className="header-telemetry">
            <button
              type="button"
              className={`telemetry-line-btn ${savePath ? '' : 'warn'}`}
              onClick={handleSelectFolder}
              title={savePath ? `输出目录: ${savePath}（点击切换）` : '点击选择输出目录'}
            >
              <span>DIR:</span>
              <span className="t-val">{savePath || 'UNSET'}</span>
            </button>
            <button
              type="button"
              className={`telemetry-line-btn ${sessData ? 'accent' : ''}`}
              onClick={() => setView('settings')}
              title="点击配置 B站大会员 Cookie"
            >
              <span>AUTH:</span>
              <span className="t-val">{sessData ? 'BILI [ACTIVE]' : 'GUEST'}</span>
            </button>
            <div className="telemetry-line-btn" style={{ cursor: 'default' }}>
              <span>NODE:</span>
              <span className="t-val">CONC {maxConcurrent}/10</span>
            </div>
          </div>
        </header>

        {/* === Console Body === */}
        <div className="console-body">
          {/* VIEW 01: DOWNLOADS (340px / 1fr Swiss Grid) */}
          {view === 'downloads' && (
            <main className="downloads-grid">
              {/* Left Structural Command Column */}
              <aside className="dl-command-col">
                <div className="chamfer-shell bottom-right">
                  <section className="chamfer-inner ingestion-inner">
                    <div className="bay-top-bar">
                      <span className="bay-title">SOURCE // URL INGESTION [BAY_01]</span>
                      <div className="bay-hatch-mini hatch-strip" />
                    </div>
                    <div className="bay-content">
                      <div className="url-input-wrap">
                        <Link2 className="url-input-icon" size={14} />
                        <input
                          type="text"
                          className="styled-input url-field"
                          placeholder="输入或粘贴视频链接..."
                          value={url}
                          onChange={(e) => setUrl(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !isAnalyzing && savePath) handleAnalyze()
                          }}
                        />
                        <button
                          type="button"
                          className="paste-inline-btn"
                          onClick={handlePasteUrl}
                          title="粘贴剪贴板"
                        >
                          <ClipboardPaste size={10} /> 粘贴
                        </button>
                      </div>

                      <div className="tactical-mode-group">
                        <button
                          type="button"
                          className={`mode-toggle-btn ${mode === 'video' ? 'active' : ''}`}
                          onClick={() => setMode('video')}
                        >
                          <Film size={12} /> [ VIDEO ]
                        </button>
                        <button
                          type="button"
                          className={`mode-toggle-btn ${mode === 'audio' ? 'active' : ''}`}
                          onClick={() => setMode('audio')}
                        >
                          <Music2 size={12} /> [ AUDIO ]
                        </button>
                      </div>

                      {detectedPlatform && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span className="hud-label">TARGET DETECTED</span>
                          <span className="platform-chip">{detectedPlatform}</span>
                        </div>
                      )}
                    </div>
                    <div className="hatch-strip" />
                  </section>
                </div>

                {/* Giant Telemetry Counter + SVG Oscilloscope (Scheme A) */}
                <section className="telemetry-block">
                  <div className="telemetry-left">
                    <div className="telemetry-giant-num">
                      <span className="accent-num">
                        {String(downloadingCount).padStart(2, '0')}
                      </span>
                      {downloadingCount > 0 ? 'ACTIVE' : 'IDLE'}
                    </div>
                    <div className="telemetry-osc-row">
                      <span className="telemetry-rate">
                        {downloadingCount > 0 ? formatSpeed(totalSpeedMb) : 'STANDBY'}
                      </span>
                      <div className={`osc-box ${downloadingCount > 0 ? 'active' : ''}`}>
                        <svg className="osc-svg" viewBox="0 0 120 28" preserveAspectRatio="none">
                          <polyline
                            className="osc-line"
                            points={
                              downloadingCount > 0
                                ? '0,16 10,16 16,6 22,22 28,11 36,18 44,5 52,23 60,13 68,19 76,7 84,21 92,12 100,17 108,8 114,20 120,14'
                                : '0,16 20,16 26,13 32,18 38,16 62,16 68,12 74,19 80,16 104,16 110,14 120,16'
                            }
                          />
                        </svg>
                      </div>
                    </div>
                    <div className="telemetry-meta-row">
                      <span>ETA // {firstActiveEta}</span>
                      <span>QUEUE // {activeTasks.length} ITEMS</span>
                    </div>
                  </div>
                  <div className="telemetry-matrix-decor dot-matrix" />
                </section>

                {/* Primary Execute CTA with Corner Micro-Arrows + Hazard Strip */}
                <div className="execute-wrapper">
                  <button
                    type="button"
                    className={`execute-btn ${isAnalyzing ? 'scanning' : ''}`}
                    onClick={handleAnalyze}
                    disabled={isAnalyzing || !savePath}
                  >
                    <span className="exec-corner tl">↖</span>
                    <span className="exec-corner tr">↗</span>
                    <span className="exec-corner bl">↙</span>
                    <span className="exec-corner br">↘</span>
                    <Download size={16} />
                    {isAnalyzing ? 'SCANNING // 解析中...' : 'EXECUTE // PARSE'}
                  </button>
                  <div className={`hatch-strip ${isAnalyzing || downloadingCount > 0 ? 'accent animated' : ''}`} />
                </div>

                <button
                  type="button"
                  className="secondary-exec-btn"
                  onClick={() => handleSendToAnalysis(url)}
                  disabled={!url.trim()}
                >
                  <Sparkles size={12} /> DIRECT // 送入视频分析工作台
                </button>

                {detectedPlatform === 'BILIBILI' && !sessData && (
                  <div className="bili-alert-strip">
                    <span>检测到 B站链接 · 未授权大会员</span>
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => setView('settings')}
                    >
                      去授权 →
                    </button>
                  </div>
                )}

                {!savePath && (
                  <div className="bili-alert-strip">
                    <span>尚未选择保存目录</span>
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={handleSelectFolder}
                    >
                      选择目录 →
                    </button>
                  </div>
                )}

                {/* Left Bottom Hardware Diagnostics Module (Scheme A Footer Block) */}
                <div className="left-diag-module">
                  <div className="diag-matrix dot-matrix" />
                  <div className="diag-rows">
                    <div className="diag-row">
                      <span>THREADS</span>
                      <div className="diag-bars">
                        {Array.from({ length: 10 }).map((_, idx) => (
                          <span
                            key={idx}
                            className={`diag-bar ${idx < maxConcurrent ? 'on' : ''}`}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="diag-row">
                      <span>ENGINE</span>
                      <span style={{ color: 'var(--bone-soft)' }}>YT-DLP + HLS</span>
                    </div>
                    <div className="diag-row">
                      <span>TOTAL</span>
                      <span style={{ color: 'var(--primary)' }}>{tasks.length} TASKS</span>
                    </div>
                  </div>
                </div>
              </aside>

              {/* Right Task Operations Console */}
              <section className="dl-queue-col">
                <div className="queue-toolbar">
                  <div className="queue-filter-group">
                    <button
                      type="button"
                      className={`queue-filter-btn ${downloadFilter === 'all' ? 'active' : ''}`}
                      onClick={() => setDownloadFilter('all')}
                    >
                      ALL [{tasks.length}]
                    </button>
                    <button
                      type="button"
                      className={`queue-filter-btn ${downloadFilter === 'active' ? 'active' : ''}`}
                      onClick={() => setDownloadFilter('active')}
                    >
                      ACTIVE [{activeTasks.length}]
                    </button>
                    <button
                      type="button"
                      className={`queue-filter-btn ${downloadFilter === 'completed' ? 'active' : ''}`}
                      onClick={() => setDownloadFilter('completed')}
                    >
                      HISTORY [{finishedTasks.length}]
                    </button>
                  </div>

                  <button
                    type="button"
                    className="queue-clear-btn"
                    onClick={handleDeleteAllClick}
                    disabled={finishedTasks.length === 0}
                  >
                    <Trash2 size={11} /> CLEAR HISTORY
                  </button>
                </div>

                {visibleTasks.length === 0 ? (
                  <div className="standby-deck dot-matrix-subtle">
                    <span className="standby-corner tl" />
                    <span className="standby-corner tr" />
                    <span className="standby-corner bl" />
                    <span className="standby-corner br" />
                    <span className="standby-badge">QUEUE // STANDBY</span>
                    <div className="standby-title">
                      {downloadFilter === 'all' && 'OPERATIONS QUEUE READY'}
                      {downloadFilter === 'active' && 'NO ACTIVE TRANSFERS'}
                      {downloadFilter === 'completed' && 'NO ARCHIVED RECORDS'}
                    </div>
                    <div className="standby-steps">
                      <span className="standby-step">
                        <strong>01</strong> 粘贴视频链接
                      </span>
                      <span>→</span>
                      <span className="standby-step">
                        <strong>02</strong> 点击 EXECUTE 解析
                      </span>
                      <span>→</span>
                      <span className="standby-step">
                        <strong>03</strong> 确认画质与字幕
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="m-task-list">
                    {visibleTasks.map((task, idx) => (
                      <div key={task.id} className={`m-task-shell status-${task.status}`}>
                        <article className="m-task-card">
                          <div className="m-task-index-col">
                            <span className="m-task-num">
                              [{String(idx + 1).padStart(2, '0')}]
                            </span>
                            <div
                              className={`m-task-hatch hatch-strip ${
                                task.status === 'downloading' ? 'accent animated' : ''
                              }`}
                            />
                          </div>

                          <div className="m-task-main">
                            <div className="m-task-top">
                              <div className="m-task-title-wrap">
                                <span className="m-task-title" title={task.title}>
                                  {task.title}
                                </span>
                              </div>
                              <span className={`m-task-status ${task.status}`}>
                                {task.status === 'downloading' && (
                                  <span className="status-led pulsing" />
                                )}
                                {task.status === 'completed'
                                  ? 'DONE // 已完成'
                                  : getStatusLabel(task.status)}
                              </span>
                            </div>

                            <SegmentedProgress percent={task.percent} status={task.status} />

                            <div className="m-task-bottom">
                              <div className="m-task-meta-line">
                                {task.status === 'downloading' && task.downloadedSize ? (
                                  <>
                                    <span className="m-task-size">
                                      {task.downloadedSize} / {task.totalSize}
                                    </span>
                                    {task.speed && (
                                      <span className="m-task-speed">{task.speed}</span>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <span className="m-task-size">{task.totalSize}</span>
                                    <span className="m-task-sep">//</span>
                                    <span className="m-task-log" title={task.log}>
                                      {task.log}
                                    </span>
                                  </>
                                )}
                              </div>

                              <div className="m-task-actions">
                                {task.status === 'completed' && task.url && (
                                  <button
                                    type="button"
                                    className="tactical-text-btn"
                                    onClick={() => handleSendToAnalysis(task.url)}
                                    title="送入视频分析"
                                  >
                                    [分析]
                                  </button>
                                )}
                                {task.status === 'completed' &&
                                  getSubtitleFiles(task).length > 0 && (
                                    <button
                                      type="button"
                                      className="tactical-text-btn"
                                      onClick={() => handleOpenInterview(task)}
                                      disabled={isParsingSubtitle}
                                      title="整理字幕"
                                    >
                                      [字幕]
                                    </button>
                                  )}
                                {task.status === 'completed' && (
                                  <button
                                    type="button"
                                    className="tactical-text-btn"
                                    onClick={() => handleRevealFile(task)}
                                    title="定位本地文件"
                                  >
                                    [目录]
                                  </button>
                                )}
                                {task.status !== 'downloading' && task.status !== 'queued' && (
                                  <button
                                    type="button"
                                    className="tactical-text-btn"
                                    onClick={() => handleRedownload(task)}
                                    title="重新下载"
                                  >
                                    [重试]
                                  </button>
                                )}
                                {task.status === 'downloading' || task.status === 'queued' ? (
                                  <button
                                    type="button"
                                    className="tactical-text-btn danger"
                                    onClick={() => handleCancelTask(task.id)}
                                    title="终止任务"
                                  >
                                    [KILL]
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="tactical-text-btn danger"
                                    onClick={() => handleDeleteClick(task)}
                                    title="删除任务"
                                  >
                                    [DEL]
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </article>
                      </div>
                    ))}
                  </div>
                )}

                {/* Right Column Bottom Industrial Telemetry Strip (Scheme A) */}
                <div className="queue-footer-strip">
                  <div className="q-foot-card">
                    <div className="q-foot-label">
                      <span>IO_SPECTRUM</span>
                      <span>{downloadingCount > 0 ? 'LIVE' : 'IDLE'}</span>
                    </div>
                    <div className={`q-spectrum ${downloadingCount > 0 ? 'active' : ''}`}>
                      {SPEC_HEIGHTS.map((h, i) => (
                        <span
                          key={i}
                          className="q-spec-bar"
                          style={{
                            height: `${downloadingCount > 0 ? h : Math.max(18, Math.round(h * 0.35))}%`,
                            animationDelay: `${(i % 6) * 0.12}s`
                          }}
                        />
                      ))}
                    </div>
                  </div>

                  <div
                    className="q-foot-card"
                    style={{ cursor: 'pointer' }}
                    onClick={handleSelectFolder}
                    title="点击切换保存目录"
                  >
                    <div className="q-foot-label">
                      <span>STORAGE_TARGET</span>
                      <FolderOpen size={10} />
                    </div>
                    <div className="q-foot-val">{savePath || 'UNSET // 点击配置'}</div>
                  </div>

                  <div className="q-foot-card dot-matrix-subtle">
                    <div className="q-foot-label">
                      <span>SESSION_METRICS</span>
                      <span>CONC {maxConcurrent}/10</span>
                    </div>
                    <div className="q-foot-val">
                      DONE {tasks.filter((t) => t.status === 'completed').length} // TOTAL{' '}
                      {tasks.length}
                    </div>
                  </div>
                </div>
              </section>
            </main>
          )}

          {/* VIEW 02: VIDEO ANALYSIS (kept mounted so running analysis never resets) */}
          <main
            style={{
              display: view === 'analysis' ? 'flex' : 'none',
              flex: 1,
              minHeight: 0,
              flexDirection: 'column',
              overflow: 'hidden'
            }}
          >
            <VideoAnalysisPanel
              savePath={savePath}
              sessData={sessData}
              incomingUrl={analysisIncomingUrl}
              onLog={(msg) => setGlobalLogs((prev) => [...prev, msg].slice(-100))}
            />
          </main>

          {/* VIEW 03: INTERVIEW SUBTITLE ORGANIZER */}
          {view === 'interview' && (
            <main className="interview-panel">
              <div className="interview-toolbar">
                <div>
                  <div className="interview-title">
                    <Users size={16} color="var(--primary)" />
                    <span>{interviewTask?.title || '访谈字幕整理'}</span>
                  </div>
                  <div className="interview-subtitle">
                    {subtitleSegments.length
                      ? `${subtitleSegments.length} SEGMENTS // ${speakerNames.length} SPEAKERS`
                      : '在「DOWNLOADS」已完成的字幕任务上点击 [字幕] 即可载入整理'}
                  </div>
                </div>

                <button
                  type="button"
                  className="icon-btn"
                  onClick={copyInterviewText}
                  disabled={subtitleSegments.length === 0}
                >
                  <Copy size={13} /> COPY TEXT
                </button>
              </div>

              {subtitleSegments.length > 0 ? (
                <>
                  <div className="interview-controls">
                    <div className="speaker-filter">
                      <button
                        type="button"
                        className={`speaker-chip ${selectedSpeaker === 'all' ? 'active' : ''}`}
                        onClick={() => setSelectedSpeaker('all')}
                      >
                        ALL
                      </button>
                      {speakerNames.map((speaker) => (
                        <button
                          type="button"
                          key={speaker}
                          className={`speaker-chip ${selectedSpeaker === speaker ? 'active' : ''}`}
                          onClick={() => setSelectedSpeaker(speaker)}
                        >
                          {speaker}
                        </button>
                      ))}
                    </div>

                    <div className="speaker-assign">
                      <input
                        className="speaker-input"
                        value={manualSpeaker}
                        onChange={(e) => setManualSpeaker(e.target.value)}
                        placeholder="发言人名称"
                      />
                      <button type="button" className="icon-btn" onClick={applySpeakerToUnknown}>
                        <CheckSquare size={13} /> 未标注设为此人
                      </button>
                    </div>
                  </div>

                  <div className="subtitle-segment-list">
                    {visibleSubtitleSegments.map((segment) => (
                      <div key={segment.id} className="subtitle-segment">
                        <div className="segment-time">
                          {formatSubtitleTime(segment.startTime)} -{' '}
                          {formatSubtitleTime(segment.endTime)}
                        </div>
                        <input
                          className="segment-speaker-input"
                          value={segment.speaker || ''}
                          placeholder="未标注"
                          onChange={(e) => updateSegmentSpeaker(segment.id, e.target.value)}
                        />
                        <div className="segment-text">{segment.text}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="empty-deck dot-matrix-subtle">
                  <Captions size={36} strokeWidth={1.3} color="var(--text-muted)" />
                  <div className="empty-deck-title">NO SUBTITLE STREAM LOADED</div>
                  <div className="empty-deck-sub">
                    下载包含字幕的视频后，在任务卡片点击 [字幕] 进入整理
                  </div>
                </div>
              )}
            </main>
          )}

          {/* VIEW 04: SYSTEM CONFIG */}
          {view === 'settings' && (
            <main className="config-stage">
              <div className="settings-grid">
                <section className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">
                      <SlidersHorizontal size={15} />
                      <span>存储与并发调度</span>
                    </div>
                    <span className="hud-pill">CORE</span>
                  </div>

                  <div className="setting-field">
                    <span className="hud-label">OUTPUT DIRECTORY</span>
                    <div className="path-display-row">
                      <div className="path-display" title={savePath}>
                        {savePath || '未选择目录'}
                      </div>
                      <button type="button" className="icon-btn" onClick={handleSelectFolder}>
                        <FolderOpen size={13} /> 更改
                      </button>
                    </div>
                    <span className="setting-desc">
                      下载文件与视频分析输出（article/）默认均保存在此目录下。
                    </span>
                  </div>

                  <div className="setting-field">
                    <div className="setting-field-row">
                      <span className="hud-label">MAX CONCURRENT STREAMS</span>
                      <span className="hud-pill accent">{maxConcurrent} / 10</span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="10"
                      value={maxConcurrent}
                      onChange={(e) => setMaxConcurrent(parseInt(e.target.value))}
                      className="range-input"
                    />
                    <div className="range-ticks">
                      <span>01</span>
                      <span>05</span>
                      <span>10</span>
                    </div>
                  </div>
                </section>

                <section className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">
                      <ShieldCheck size={15} />
                      <span>B站大会员授权</span>
                    </div>
                    <span className={`hud-pill ${sessData ? 'accent' : ''}`}>
                      {sessData ? 'AUTH_OK' : 'GUEST'}
                    </span>
                  </div>
                  <span className="setting-desc">
                    授权后可解锁 B站高码率 / 4K 画质以及大会员专享视频与字幕。
                  </span>
                  <CookieManager
                    sessData={sessData}
                    setSessData={setSessData}
                    handleLogin={handleBiliLogin}
                    showToastMsg={showToastMsg}
                    defaultExpanded
                  />
                </section>

                <section className="settings-card">
                  <div className="settings-card-header">
                    <div className="settings-card-title">
                      <RefreshCw size={15} />
                      <span>下载内核维护 (YT-DLP)</span>
                    </div>
                    <span className="hud-pill">ENGINE</span>
                  </div>
                  <span className="setting-desc">
                    若遇 YouTube / B站解析报错或 HTTP 403，请先执行内核一键更新。
                  </span>

                  {!ytdlpUpdateResult?.success ? (
                    <button
                      type="button"
                      className="secondary-exec-btn"
                      onClick={handleUpdateYtdlp}
                      disabled={ytdlpUpdating}
                    >
                      <RefreshCw size={13} className={ytdlpUpdating ? 'spin-icon' : ''} />
                      {ytdlpUpdating ? 'UPDATING YT-DLP...' : 'UPDATE // 检查并更新 YT-DLP'}
                    </button>
                  ) : (
                    <button type="button" className="execute-btn" onClick={handleRestartApp}>
                      <RotateCw size={15} /> RESTART // 重启应用生效
                    </button>
                  )}

                  {ytdlpUpdateResult && !ytdlpUpdateResult.success && (
                    <div className="status-feedback error">{ytdlpUpdateResult.message}</div>
                  )}
                  {restartNote && <div className="status-feedback warn">{restartNote}</div>}
                </section>
              </div>
            </main>
          )}
        </div>

        {/* === Bottom Pure Telemetry Status Bar (Exact Figure 4 Fidelity) === */}
        <footer className="terminal-dock">
          {/* Blueprint Joints on Footer Seam (+ left/right, ┴ at 340px vertical seam) */}
          <GridJoint type="cross" style={{ top: 0, left: 0 }} />
          <GridJoint type="cross" style={{ top: 0, left: '100%' }} />
          {(view === 'downloads' || view === 'analysis') && (
            <GridJoint type="t-up" style={{ top: 0, left: 340 }} />
          )}

          <div
            className="terminal-bar"
            onClick={() => setTerminalOpen(!terminalOpen)}
            title="点击展开/收起系统终端日志"
          >
            <div className="terminal-telemetry-line">
              <span className="t-kv">
                SYS:{' '}
                <strong className={downloadingCount > 0 ? 'accent' : ''}>
                  {downloadingCount > 0 ? 'ACTIVE' : 'STANDBY'}
                </strong>
              </span>
              <span className="t-sep">//</span>
              <span className="t-kv">
                NET_FLOW: <strong>{formatSpeed(totalSpeedMb)}</strong>
              </span>
              <span className="t-sep">//</span>
              <span className="t-kv">
                ERR:{' '}
                <strong className={errorCount > 0 ? 'err' : ''}>{errorCount}</strong>
              </span>
              <span className="t-sep">//</span>
              <span className="t-kv">
                QUEUE: <strong>{activeTasks.length}</strong>
              </span>
              <span className="t-sep">//</span>
              <span className="t-kv">
                BUFFER: <strong>100% OK</strong>
              </span>
              <span className="t-sep">//</span>
              <span className="t-kv">
                TERM:{' '}
                <strong className={terminalOpen ? 'accent' : ''}>
                  {terminalOpen ? 'OPEN' : 'READY'}
                </strong>
              </span>
              <span className="t-sep">//</span>
              <span className="t-plus">+ + +</span>
            </div>

            <div className="terminal-bar-right" onClick={(e) => e.stopPropagation()}>
              {terminalOpen && globalLogs.length > 0 && (
                <button
                  type="button"
                  className="tactical-text-btn"
                  onClick={() => setGlobalLogs([])}
                >
                  [CLEAR]
                </button>
              )}
              <button
                type="button"
                className="tactical-text-btn"
                onClick={() => setTerminalOpen(!terminalOpen)}
              >
                {terminalOpen ? '[HIDE]' : `[LOGS:${globalLogs.length}]`}
              </button>
            </div>
          </div>

          {terminalOpen && (
            <div className="terminal-body">
              {globalLogs.length === 0 ? (
                <div className="terminal-empty">// 暂无终端日志输出 · {latestLog}</div>
              ) : (
                globalLogs.map((log, i) => (
                  <div key={i} className="terminal-line">
                    {log}
                  </div>
                ))
              )}
              <div ref={logEndRef} />
            </div>
          )}
        </footer>
        </div>
        </div>
      </div>

      {/* === Modals & Toast === */}
      <ConfirmModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onConfirm={handleConfirmDownload}
        data={videoData}
        mode={mode}
        savePath={savePath}
      />

      <ConfirmDeleteModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        onConfirm={handleConfirmDelete}
        taskTitle={deleteTargets[0]?.title || '未知任务'}
        isBatch={deleteMode === 'bulk'}
        count={deleteTargets.length}
        activeCount={activeTasks.length}
        allowFileOnly={deleteMode !== 'bulk'}
      />

      <ConfirmHlsModal
        isOpen={isHlsModalOpen}
        data={hlsData}
        onClose={() => {
          setIsHlsModalOpen(false)
          setHlsData(null)
          setGlobalLogs((prev) => [...prev, '[HLS] 已取消 HLS 下载'].slice(-100))
        }}
        onConfirm={handleConfirmHls}
      />

      <Toast toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}

export default App
