import { useState, useEffect, useRef, JSX } from 'react'
import {
  Download,
  FolderOpen,
  FileSearch,
  Music2,
  Link2,
  Terminal,
  Settings,
  CheckCircle2,
  AlertCircle,
  Clock,
  X,
  Trash2,
  Film,
  Captions,
  Users,
  Copy,
  CheckSquare,
  RefreshCw,
  RotateCw
} from 'lucide-react'
import './assets/base.css'
import './assets/App.css'
import { Toast } from './components/Toast'
import { CustomSelect } from './components/CustomSelect'
import { ConfirmModal, type SubtitleOptions } from './components/ConfirmModal'
import {
  ConfirmHlsModal,
  type HlsVideo,
  type HlsSniffData
} from './components/ConfirmHlsModal'
import { ConfirmDeleteModal, type DeleteMode } from './components/ConfirmDeleteModal'
import { CookieManager } from './components/CookieManager'
import { VideoAnalysisPanel } from './components/VideoAnalysisPanel'

interface DownloadTask {
  id: string
  url: string
  title: string
  status: 'queued' | 'downloading' | 'completed' | 'error' | 'canceled'
  percent: number
  totalSize: string
  formatId: string | null
  isAudioOnly: boolean
  savePath: string
  ext: string
  log: string

  // ✅ 新增：记录真实落盘路径（含 .part / 合并后的 mp4 / 中间文件）
  files: string[]
  subtitleOptions?: SubtitleOptions

  // 🔎 HLS 嗅探兜底任务（yt-dlp 无 extractor 时走这条路）
  kind?: 'ytdlp' | 'hls'
  m3u8Url?: string
  referer?: string
  /** HLS 任务：嗅探时拿到的总时长（秒），下载后用来校验是否被截断 */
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

/**
 * 统一容量单位：yt-dlp 会吐 "102.1MiB" / "1.5GiB" / "800KiB" 这种，
 * 界面上一律换算成 MB 显示（HLS 走 ffmpeg 的那条路径本来就已经是 MB，换算后不变）。
 */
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

/** MB 数值 → 展示文本，统一成 "102.1 MB" */
function mbToText(mb: number): string {
  if (!mb || mb <= 0) return ''
  return mb < 0.1 ? '<0.1 MB' : `${mb.toFixed(1)} MB`
}

/** 把大小文本规范化为 MB 文本（解析不出来则原样返回） */
function toMb(raw: string): string {
  if (!raw) return raw
  const mb = sizeTextToMb(raw)
  return mb > 0 ? mbToText(mb) : raw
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
  const [toast, setToast] = useState({ show: false, message: '', type: 'success', id: 0 })
  const [tab, setTab] = useState<'all' | 'active' | 'completed' | 'interview' | 'analysis'>('all')

  const [tasks, setTasks] = useState<DownloadTask[]>([])

  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false)

  // 🔎 HLS 嗅探结果的确认弹窗
  const [hlsData, setHlsData] = useState<HlsSniffData | null>(null)
  const [isHlsModalOpen, setIsHlsModalOpen] = useState(false)

  const [globalLogs, setGlobalLogs] = useState<string[]>([])
  const [ytdlpUpdating, setYtdlpUpdating] = useState(false)
  const [ytdlpUpdateResult, setYtdlpUpdateResult] = useState<{ success: boolean; version?: string; message: string } | null>(null)
  const [restartNote, setRestartNote] = useState('')
  const logEndRef = useRef<HTMLDivElement>(null)
  const persistTimerRef = useRef<any>(null)
  const tasksLoadedRef = useRef(false)
  /** 每个任务见过的最大单流大小（MB），避免分轨下载时显示成音频大小 */
  const maxStreamMbRef = useRef<Record<string, number>>({})
  /** 每个任务最后一个非临时文件路径，用于完成后读取真实大小 */
  const lastFileRef = useRef<Record<string, string>>({})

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
        // 重启后，未完成任务统一标记为中断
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

    // ✅ 记录真实路径
    window.electron.onFile?.(({ id, path }) => {
      // 记住最后一个"非临时"文件：合并下载时它就是最终的 mp4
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

    // 进度：已取消的不再覆盖状态
    window.electron.onProgress(({ id, log, percent, totalSize }) => {
      // yt-dlp 对 bestvideo+bestaudio 会分两次下载（先视频后音频），
      // 主进程发来的 totalSize 是"最后一个流"的大小 —— 音频往往只有几 MB，
      // 所以这里取所有流里最大的那个作为展示值，避免显示成音频大小。
      let shownSize: string | null = null
      if (totalSize) {
        const mb = sizeTextToMb(totalSize)
        if (mb > 0) {
          const prevMax = maxStreamMbRef.current[id] || 0
          const maxMb = Math.max(prevMax, mb)
          maxStreamMbRef.current[id] = maxMb
          shownSize = mbToText(maxMb)
        } else {
          shownSize = toMb(totalSize)
        }
      }

      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t
          if (t.status === 'canceled') return t
          return {
            ...t,
            percent,
            totalSize: shownSize || t.totalSize,
            log,
            status: 'downloading'
          }
        })
      )

      if (log && log.trim()) {
        setGlobalLogs((prev) => [...prev, log].slice(-50))
      }
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    })

    // 完成：已取消的不再覆盖
    // @ts-ignore
    window.electron.onComplete(({ id, code, error }) => {
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id === id) {
            const ok = code === 0

            // 🔥 修复逻辑：如果是“计算中...”或“等待中...”，则强制改为“已完成”或保持原样
            let finalSize = t.totalSize
            if (ok) {
              if (t.totalSize === '计算中...' || t.totalSize === '等待中...') {
                finalSize = '未知大小' // 或者可以直接显示 '已完成'
              }
            }

            return {
              ...t,
              status: ok ? 'completed' : 'error',
              percent: ok ? 100 : t.percent,
              totalSize: finalSize, // 使用修正后的大小
              log: ok ? '下载成功' : error ? `❌ 错误: ${error}` : t.log.startsWith('❌') ? t.log : '下载失败'
            }
          }
          return t
        })
      )

      // ✅ 完成后用磁盘上的真实文件大小校正显示值（合并下载最准）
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
    })

    // 错误
    window.electron.onError(({ id, error }) => {
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t
          if (t.status === 'canceled') return t
          return { ...t, status: 'error', log: `❌ 错误: ${error}` }
        })
      )
      showToastMsg('任务下载失败，请检查日志', 'error')
    })

    // ✅ 取消确认（并提示清理了多少 .part）
    window.electron.onCanceled(({ id, removed }) => {
      setTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, status: 'canceled', log: '任务已取消' } : t))
      )
      if (removed > 0) {
        setGlobalLogs((prev) => [...prev, `🧹 已清理临时文件: ${removed} 个`].slice(-50))
      }
    })

    // yt-dlp 更新进度
    window.electron.onYtdlpUpdateProgress(({ text }) => {
      setGlobalLogs((prev) => [...prev, text.trim()].slice(-100))
    })

    return () => {
      window.electron.removeListeners && window.electron.removeListeners()
    }
  }, [])

  // ✅ 新增：tasks 变化时持久化（单独一个 useEffect）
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

  // --- 调度器 ---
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
              totalSize: '计算中...' // 确保开始时重置
            }
          : t
      )
    )

    // 🔎 HLS 嗅探任务：交给 ffmpeg，事件走同一套 download-* 通道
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
    // id 每次都变，保证连续弹出相同文案时计时器也能重新计时
    setToast({ show: true, message: msg, type: type as any, id: Date.now() })
  }

  const handleAnalyze = async () => {
    if (!url) return showToastMsg('请填写链接', 'error')
    if (!savePath) return showToastMsg('请选择目录', 'error')

    setIsAnalyzing(true)
    setVideoData(null)
    try {
      const data = await window.electron.analyzeUrl({ url, sessData })
      setVideoData(data)
      setIsModalOpen(true)
    } catch (err) {
      // yt-dlp 无 extractor（典型：DPlayer + MSE 站点）→ 走通用 HLS 嗅探兜底
      setGlobalLogs((prev) => [...prev, `❌ yt-dlp 解析失败: ${err}`].slice(-50))
      await fallbackToHlsSniff()
    } finally {
      setIsAnalyzing(false)
    }
  }

  /**
   * 通用兜底：用隐藏浏览器真实加载页面，在网络层嗅探 .m3u8。
   * 适用于 yt-dlp 没有 extractor 的站点 —— 这类站点的视频藏在 DPlayer/MSE 配置里，
   * <video src> 是 blob: 内存句柄，任何下载器都取不到，只能嗅探真实流地址。
   * 嗅探结果先弹窗让用户确认（可能一个页面里有多个视频）。
   */
  const fallbackToHlsSniff = async () => {
    setGlobalLogs((prev) => [...prev, '🔎 yt-dlp 不支持该站点，尝试嗅探页面视频流...'].slice(-50))
    try {
      const sniff = await window.electron.analyzeUrlHls({ url })
      setHlsData(sniff)
      setIsHlsModalOpen(true)
      setGlobalLogs((prev) =>
        [
          ...prev,
          `✅ 嗅探到 ${sniff.candidates} 条流，识别出 ${sniff.videos.length} 个视频，等待确认`
        ].slice(-50)
      )
    } catch (e: any) {
      showToastMsg('解析失败：该链接既不被 yt-dlp 支持，也未嗅探到视频流', 'error')
      setGlobalLogs((prev) => [...prev, `❌ 嗅探失败: ${e?.message || e}`].slice(-50))
    }
  }

  /** 弹窗确认后，把勾选的视频批量加入下载队列 */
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
      [...prev, `📥 已加入队列: ${newTasks.map((t) => t.title).join(' / ').slice(0, 160)}`].slice(
        -50
      )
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
      url,
      title: videoData?.title || url,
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
      files: [], // ✅ 新增
      subtitleOptions
    }

    setTasks((prev) => [...prev, newTask])
    showToastMsg('已加入下载队列')
    setUrl('')
  }

  const handleDeleteClick = (task: DownloadTask) => {
    setDeleteTargets([task])
    setIsDeleteModalOpen(true)
  }

  /** 历史记录 = 已完成 / 失败 / 已取消（进行中的下载不算） */
  const isFinishedTask = (t: DownloadTask) =>
    t.status === 'completed' || t.status === 'error' || t.status === 'canceled'

  const finishedTasks = tasks.filter(isFinishedTask)
  const activeTasks = tasks.filter(
    (t) => t.status === 'downloading' || t.status === 'queued'
  )

  /**
   * 「删除全部」：批量处理历史记录（已完成/失败/已取消）。
   * 具体是"只清记录"还是"连文件一起删"，由弹窗里选择。
   * 进行中的下载不受影响。
   */
  const handleDeleteAllClick = () => {
    if (finishedTasks.length === 0) return
    setDeleteMode('bulk')
    setDeleteTargets([...finishedTasks])
    setIsDeleteModalOpen(true)
  }

  const handleConfirmDelete = async (mode: DeleteMode) => {
    if (!deleteTargets.length) return

    // ✅ 先关弹窗
    setIsDeleteModalOpen(false)

    const targets = [...deleteTargets]
    setDeleteTargets([])

    const deleteFile = mode !== 'record-only'
    const removeRecord = mode !== 'file-only'

    // 1) 先取消所有 downloading/queued（不删除记录也可以，但批量一般直接清）
    const needCancel = targets.filter((t) => t.status === 'downloading' || t.status === 'queued')
    await Promise.allSettled(
      needCancel.map(async (t) => {
        const ok = await window.electron.cancelDownload(t.id)
        if (!ok) await window.electron.cancelDownloadHls(t.id)
      })
    )

    // 2) 删除本地文件（只删 completed；你想 error/canceled 也删的话可加条件）
    if (deleteFile) {
      // 汇总路径（优先用 files，最精准）
      const paths: string[] = []
      for (const t of targets) {
        if (t.status !== 'completed') continue

        if (Array.isArray(t.files) && t.files.length > 0) {
          for (const p of t.files) {
            paths.push(p)
            // 顺手删 .part（如果存在）
            if (!p.endsWith('.part')) paths.push(`${p}.part`)
          }
        } else {
          // 兜底：老的按 title/ext（可能命不中，但不影响主流程）
          // @ts-ignore
          await window.electron.deleteLocalFile(t.savePath, t.title, t.ext)
        }
      }

      const uniq = Array.from(new Set(paths)).filter(Boolean)

      // 如果你有 deleteLocalFiles（推荐）
      if (uniq.length && window.electron.deleteLocalFiles) {
        await window.electron.deleteLocalFiles(uniq)
      }
    }

    // 3) 记录处理：移除，或（只删文件时）保留记录并标注可重新下载
    const removeIds = new Set(targets.map((t) => t.id))
    if (removeRecord) {
      setTasks((prev) => prev.filter((t) => !removeIds.has(t.id)))
    } else {
      setTasks((prev) =>
        prev.map((t) =>
          removeIds.has(t.id)
            ? { ...t, files: [], log: '本地文件已删除（可点「重新下载」再次下载）' }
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
      // HLS 嗅探任务跑的是 ffmpeg，与 yt-dlp 分属不同进程表，两个通道都试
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

  /** 重新下载：HLS 的签名地址约 1 小时过期，所以必须先重新嗅探 */
  const handleRedownload = async (task: DownloadTask) => {
    if (task.status === 'downloading' || task.status === 'queued') {
      return showToastMsg('该任务正在进行中', 'error')
    }

    // 用新任务替换旧记录，避免列表里出现重复项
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
      setGlobalLogs((prev) => [...prev, `🔄 重新嗅探: ${task.title}`].slice(-50))
      try {
        const sniff = await window.electron.analyzeUrlHls({ url: task.url })
        // 同一页面的标题是稳定的，用标题把"同一个视频"认回来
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
        setGlobalLogs((prev) => [...prev, `❌ 重新嗅探失败: ${e?.message || e}`].slice(-50))
      }
      return
    }

    enqueue({ log: '等待调度...' })
    showToastMsg('已重新加入下载队列')
  }

  const handleSelectFolder = async () => {
    const path = await window.electron.selectFolder()
    if (path) setSavePath(path)
  }

  const handleUpdateYtdlp = async () => {
    if (ytdlpUpdating) return
    setYtdlpUpdating(true)
    setYtdlpUpdateResult(null)
    setGlobalLogs((prev) => [...prev, '🔄 正在更新 yt-dlp ...'].slice(-100))
    try {
      const result = await window.electron.updateYtdlp()
      setYtdlpUpdateResult(result)
      if (result.success) {
        setGlobalLogs((prev) => [...prev, `✅ ${result.message} (${result.version || 'latest'})`].slice(-100))
      } else {
        setGlobalLogs((prev) => [...prev, `❌ 更新失败: ${result.message}`].slice(-100))
      }
    } catch (err) {
      const msg = (err as Error).message || String(err)
      setYtdlpUpdateResult({ success: false, message: msg })
      setGlobalLogs((prev) => [...prev, `❌ 更新异常: ${msg}`].slice(-100))
    } finally {
      setYtdlpUpdating(false)
    }
  }

  const handleRestartApp = async () => {
    const result = await window.electron.restartApp()
    if (result === false) {
      // dev 模式：无法自动重启，提示手动操作
      setRestartNote('请手动重启: 在终端 Ctrl+C 后重新运行 pnpm dev')
    }
    // packaged 模式：app.relaunch() + app.exit() 已执行，不会到达这里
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
      setTab('interview')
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
      if (tab === 'active') return t.status === 'downloading' || t.status === 'queued'
      if (tab === 'completed')
        return t.status === 'completed' || t.status === 'canceled' || t.status === 'error'
      if (tab === 'interview') return false
      if (tab === 'analysis') return false
      return true
    })

    .sort((a, b) => {
      const statusOrder: any = { downloading: 1, queued: 2, error: 3, canceled: 4, completed: 5 }
      return (statusOrder[a.status] || 9) - (statusOrder[b.status] || 9)
    })

  const speakerNames = Array.from(
    new Set(subtitleSegments.map((segment) => segment.speaker || '未标注'))
  )

  const visibleSubtitleSegments =
    selectedSpeaker === 'all'
      ? subtitleSegments
      : subtitleSegments.filter((segment) => (segment.speaker || '未标注') === selectedSpeaker)

  function getStatusText(status: string) {
    switch (status) {
      case 'queued':
        return '排队中'
      case 'downloading':
        return '下载中'
      case 'completed':
        return '完成'
      case 'error':
        return '错误'
      case 'canceled':
        return '已取消'
      default:
        return ''
    }
  }

  function getStatusIcon(status: string) {
    switch (status) {
      case 'queued':
        return <Clock size={12} />
      case 'downloading':
        return <Download size={12} />
      case 'completed':
        return <CheckCircle2 size={12} />
      case 'error':
        return <AlertCircle size={12} />
      case 'canceled':
        return <X size={12} />
      default:
        return null
    }
  }

  function getStatusColor(status: string) {
    if (status === 'error' || status === 'canceled') return '#e91429'
    if (status === 'completed') return '#1db954'
    if (status === 'queued') return '#b3b3b3'
    return '#1db954'
  }

  return (
    <div className="app-layout">
      <div className="left-panel">
        <div className="header">
          <Music2 size={32} color="#1db954" />
          <h1 style={{ fontSize: '24px', margin: 0 }}>Downloader Pro</h1>
        </div>

        <div className="input-card">
          <div className="input-wrapper">
            <Link2 className="input-icon" size={18} />
            <input
              type="text"
              className="styled-input"
              placeholder="输入链接..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>

          {url && url.includes('bilibili') ? (
            <CookieManager
              sessData={sessData}
              setSessData={setSessData}
              handleLogin={async () => {
                const c = await window.electron.openLoginWindow()
                if (c) {
                  setSessData(c)
                  showToastMsg('登录成功')
                }
              }}
              showToastMsg={showToastMsg}
            />
          ) : null}

          <div className="options-row">
            <div style={{ flex: 1 }}>
              <CustomSelect
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'video', label: '视频' },
                  { value: 'audio', label: '音频' }
                ]}
              />
            </div>
            <button className="icon-btn" onClick={handleSelectFolder}>
              <FolderOpen size={16} /> 目录
            </button>
          </div>

          <button
            className="download-btn"
            onClick={handleAnalyze}
            disabled={isAnalyzing || !savePath}
            style={{ marginTop: '15px' }}
          >
            {isAnalyzing ? '正在解析...' : '解析链接'} <Download size={20} />
          </button>
          <span style={{ fontSize: '12px', color: savePath ? '#999' : 'var(--error)' }}>
            {savePath ? `保存至: ${savePath}` : '请先选择保存目录'}
          </span>
        </div>

        <div className="logs-container" style={{ flex: 1, marginTop: '20px', minHeight: '150px' }}>
          <div className="logs-header">
            <Terminal size={14} /> <span>全局日志</span>
          </div>
          <div className="logs-content">
            {globalLogs.map((log, i) => (
              <div key={i}>{log}</div>
            ))}
            <div ref={logEndRef} />
          </div>
        </div>

        <div className="settings-row">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              marginBottom: '10px',
              fontSize: '14px',
              color: '#ccc'
            }}
          >
            <span style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
              <Settings size={14} /> 最大并发数
            </span>
            <span>{maxConcurrent} / 10</span>
          </div>
          <input
            type="range"
            min="1"
            max="10"
            value={maxConcurrent}
            onChange={(e) => setMaxConcurrent(parseInt(e.target.value))}
            className="range-input"
          />
        </div>

        <div className="settings-row">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {!ytdlpUpdateResult?.success ? (
              <button
                className="btn ytdlp-update-btn"
                onClick={handleUpdateYtdlp}
                disabled={ytdlpUpdating}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  width: '100%',
                  padding: '10px',
                  fontSize: '13px',
                  borderRadius: '6px',
                  border: '1px solid #444',
                  background: ytdlpUpdating ? '#2a2a2a' : '#1e1e1e',
                  color: ytdlpUpdating ? '#888' : '#ccc',
                  cursor: ytdlpUpdating ? 'not-allowed' : 'pointer',
                  transition: 'all 0.2s'
                }}
              >
                {ytdlpUpdating ? (
                  <>
                    <RefreshCw size={14} className="spin-icon" /> 更新中...
                  </>
                ) : (
                  <>
                    <RefreshCw size={14} /> 更新 yt-dlp
                  </>
                )}
              </button>
            ) : (
              <button
                className="btn ytdlp-restart-btn"
                onClick={handleRestartApp}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  width: '100%',
                  padding: '10px',
                  fontSize: '13px',
                  borderRadius: '6px',
                  border: '1px solid #4caf50',
                  background: '#1a3a1a',
                  color: '#4caf50',
                  cursor: 'pointer',
                  transition: 'all 0.2s'
                }}
              >
                <RotateCw size={14} /> 重启应用 (yt-dlp 已更新)
              </button>
            )}
            {ytdlpUpdateResult && !ytdlpUpdateResult.success && (
              <div style={{ fontSize: '12px', color: '#ff6b6b', textAlign: 'center' }}>
                {ytdlpUpdateResult.message}
              </div>
            )}
            {restartNote && (
              <div style={{ fontSize: '12px', color: '#ffa726', textAlign: 'center' }}>
                {restartNote}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="right-panel">
        <div className="tabs">
          <button
            className={`tab-btn ${tab === 'all' ? 'active' : ''}`}
            onClick={() => setTab('all')}
          >
            全部 ({tasks.length})
          </button>
          <button
            className={`tab-btn ${tab === 'active' ? 'active' : ''}`}
            onClick={() => setTab('active')}
          >
            进行中 (
            {tasks.filter((t) => t.status === 'downloading' || t.status === 'queued').length})
          </button>
          <button
            className={`tab-btn ${tab === 'completed' ? 'active' : ''}`}
            onClick={() => setTab('completed')}
          >
            历史 ({tasks.filter((t) => t.status !== 'downloading' && t.status !== 'queued').length})
          </button>
          <button
            className={`tab-btn ${tab === 'interview' ? 'active' : ''}`}
            onClick={() => setTab('interview')}
          >
            访谈整理 ({subtitleSegments.length})
          </button>
          <button
            className={`tab-btn ${tab === 'analysis' ? 'active' : ''}`}
            onClick={() => setTab('analysis')}
          >
            📊 视频分析
          </button>

          <button
            className="tab-btn"
            onClick={handleDeleteAllClick}
            disabled={finishedTasks.length === 0}
            style={{
              marginLeft: 'auto',
              border: '1px solid var(--border)',
              color: 'var(--error)'
            }}
            title="批量清空下载记录，可选择是否同时删除本地文件"
          >
            删除全部
          </button>
        </div>

        <div className="download-list">
          {tab === 'analysis' && (
            <VideoAnalysisPanel
              savePath={savePath}
              sessData={sessData}
              onLog={(msg) => setGlobalLogs((prev) => [...prev, msg].slice(-50))}
            />
          )}

          {tab === 'interview' && (
            <div className="interview-panel">
              <div className="interview-toolbar">
                <div>
                  <div className="interview-title">
                    <Users size={18} />
                    <span>{interviewTask?.title || '访谈整理'}</span>
                  </div>
                  <div className="interview-subtitle">
                    {subtitleSegments.length
                      ? `${subtitleSegments.length} 条字幕，${speakerNames.length} 个发言人`
                      : '从已完成任务的字幕按钮进入整理。'}
                  </div>
                </div>

                <button
                  className="icon-btn"
                  onClick={copyInterviewText}
                  disabled={subtitleSegments.length === 0}
                  title="复制当前筛选结果"
                >
                  <Copy size={16} /> 复制
                </button>
              </div>

              {subtitleSegments.length > 0 && (
                <>
                  <div className="interview-controls">
                    <div className="speaker-filter">
                      <button
                        className={`speaker-chip ${selectedSpeaker === 'all' ? 'active' : ''}`}
                        onClick={() => setSelectedSpeaker('all')}
                      >
                        全部
                      </button>
                      {speakerNames.map((speaker) => (
                        <button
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
                      />
                      <button className="icon-btn" onClick={applySpeakerToUnknown}>
                        <CheckSquare size={16} /> 未标注设为此人
                      </button>
                    </div>
                  </div>

                  <div className="subtitle-segment-list">
                    {visibleSubtitleSegments.map((segment) => (
                      <div key={segment.id} className="subtitle-segment">
                        <div className="segment-time">
                          {formatSubtitleTime(segment.startTime)} - {formatSubtitleTime(segment.endTime)}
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
              )}
            </div>
          )}

          {tab !== 'interview' && tab !== 'analysis' && visibleTasks.length === 0 && (
            <div style={{ textAlign: 'center', marginTop: '100px', color: '#555' }}>
              <div style={{ fontSize: '40px', marginBottom: '10px' }}>📭</div>
              {tab === 'all' && '没有任务，快去解析一个链接吧！'}
              {tab === 'active' && '当前没有任务正在下载或排队。'}
              {tab === 'completed' && '历史任务列表为空。'}
            </div>
          )}

          {tab !== 'interview' && tab !== 'analysis' && visibleTasks.map((task) => (
            <div key={task.id} className="download-item">
              <div className="item-icon" style={{ backgroundColor: getStatusColor(task.status) }}>
                {task.isAudioOnly ? (
                  <Music2 size={20} color="black" />
                ) : (
                  <Film size={20} color="black" />
                )}
              </div>

              <div className="item-info">
                <div className="item-title" title={task.title}>
                  {task.title}
                </div>
                <div className="item-meta">
                  <span
                    style={{
                      display: 'flex',
                      gap: '5px',
                      alignItems: 'center',
                      color: getStatusColor(task.status)
                    }}
                  >
                    {getStatusIcon(task.status)}
                    {getStatusText(task.status)} ({task.percent.toFixed(1)}%)
                  </span>
                  <span>{task.totalSize}</span>
                </div>

                <div className="item-progress-bg">
                  <div
                    className="item-progress-fill"
                    style={{
                      width: `${task.percent}%`,
                      backgroundColor: getStatusColor(task.status)
                    }}
                  />
                </div>

                <div
                  style={{
                    fontSize: '12px',
                    color: '#666',
                    marginTop: '4px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {task.log}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                {task.status === 'completed' && getSubtitleFiles(task).length > 0 && (
                  <button
                    onClick={() => handleOpenInterview(task)}
                    className="icon-btn"
                    disabled={isParsingSubtitle}
                    style={{
                      backgroundColor: 'transparent',
                      border: '1px solid var(--border)',
                      padding: '8px'
                    }}
                    title="整理字幕"
                  >
                    <Captions size={18} color="var(--text-sub)" />
                  </button>
                )}
                {task.status === 'completed' && (
                  <button
                    onClick={() => handleRevealFile(task)}
                    className="icon-btn"
                    style={{
                      backgroundColor: 'transparent',
                      border: '1px solid var(--border)',
                      padding: '8px'
                    }}
                    title="查看文件"
                  >
                    <FileSearch size={18} color="var(--text-sub)" />
                  </button>
                )}
                {task.status !== 'downloading' && task.status !== 'queued' && (
                  <button
                    onClick={() => handleRedownload(task)}
                    className="icon-btn"
                    style={{
                      backgroundColor: 'transparent',
                      border: '1px solid var(--border)',
                      padding: '8px'
                    }}
                    title="重新下载"
                  >
                    <RotateCw size={18} color="var(--text-sub)" />
                  </button>
                )}
                {task.status === 'downloading' || task.status === 'queued' ? (
                  <button
                    onClick={() => handleCancelTask(task.id)}
                    className="icon-btn"
                    style={{ backgroundColor: 'var(--error)', padding: '8px' }}
                  >
                    <X size={18} color="white" />
                  </button>
                ) : (
                  <button
                    onClick={() => handleDeleteClick(task)}
                    className="icon-btn"
                    style={{
                      backgroundColor: 'transparent',
                      border: '1px solid var(--border)',
                      padding: '8px'
                    }}
                  >
                    <Trash2 size={18} color="var(--text-sub)" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <ConfirmModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onConfirm={handleConfirmDownload}
        data={videoData}
        mode={mode}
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
          setGlobalLogs((prev) => [...prev, '已取消 HLS 下载'].slice(-50))
        }}
        onConfirm={handleConfirmHls}
      />

      <Toast {...toast} onClose={() => setToast((p) => ({ ...p, show: false }))} />
    </div>
  )
}

export default App
