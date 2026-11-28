import { useState, useEffect, useRef, Fragment, JSX } from 'react'
import {
  Play,
  Square,
  AlertCircle,
  Activity,
  Copy,
  CheckCircle2,
  Clock,
  SlidersHorizontal
} from 'lucide-react'
import {
  SummaryContent,
  KeyPointsContent,
  MindMapContent,
  formatSeconds,
  type KeyPoint,
  type MindMapNode,
  type SummaryResult
} from '../AnalysisResultCard'
import { CustomSelect } from '../CustomSelect'
import { GridJoint } from '../MarathonHud'
import './index.css'

interface AnalysisProgress {
  id: string
  stage: string
  percent: number
  overallPercent: number
  message: string
  elapsed: number
}

interface WhisperSegment {
  start: number
  end: number
  text: string
}

interface AnalysisResult {
  id: string
  title: string
  url: string
  subtitleSource: 'external' | 'asr' | 'ocr' | 'none'
  transcript: {
    fullText: string
    segments: WhisperSegment[]
    language: string
    processingTime: number
    paragraphs?: { startMs: number; endMs: number; text: string }[]
    translation?: {
      targetLanguage: string
      paragraphs: string[]
      processingTimeMs: number
      error?: string
    }
  }
  outputFiles: {
    txt: string
    json: string
    readme?: string
    analysisMd?: string
    promptMd?: string
  }
  savePath: string
  summary?: SummaryResult
  keyPoints?: KeyPoint[]
  mindMap?: MindMapNode
  llmProvider?: LLMProvider
  llmModel?: string
  analysisPreset?: AnalysisPreset
  classification?: {
    type: string
    confidence: number
    reason: string
    secondaryTypes?: string[]
    recommendedPreset: string
  }
  metrics?: {
    totalDurationMs: number
    stages: Array<{
      code: 'FETCH' | 'AUDIO' | 'ASR' | 'TRANSLATE' | 'LLM'
      label: string
      durationMs: number
      skipped?: boolean
    }>
    llmUsage: {
      calls: number
      inputTokens: number
      outputTokens: number
      cacheHitTokens: number
      totalTokens: number
      estimatedCost: number
      currency: 'CNY' | 'USD' | 'FREE'
    }
  }
  error?: string
}

type LLMProvider =
  | 'deepseek'
  | 'openai'
  | 'gemini'
  | 'claude'
  | 'glm'
  | 'qwen'
  | 'local'
  | 'custom'
  | 'codex-cli'
type ContentAnalysisType = 'summary' | 'key-points' | 'mind-map'
type AnalysisPreset =
  | 'auto'
  | 'news'
  | 'knowledge'
  | 'opinion'
  | 'interview'
  | 'tutorial'
  | 'generic'

interface ExistingTranscriptCandidate {
  path: string
  name: string
  kind: 'transcript' | 'readme'
  recommended: boolean
}

interface DepsStatus {
  whisperAvailable: boolean
  modelAvailable: boolean
  modelPath: string
}

interface Props {
  savePath: string
  sessData: string
  incomingUrl?: { url: string; ts: number } | null
  onLog?: (message: string) => void
}

const STAGE_LABELS: Record<string, string> = {
  'checking-deps': '检查依赖',
  'fetching-info': '获取信息',
  downloading: '下载媒体',
  'extracting-audio': '提取音频',
  transcribing: '语音识别',
  translating: '双语翻译',
  'cross-validating': 'OCR 校验',
  analyzing: 'AI 深度分析',
  done: '完成'
}

/** 5-Stage Connected Macro Pipeline Track (Figure 2) */
const PIPELINE_MACRO = [
  {
    num: '01',
    code: 'FETCH',
    label: 'METADATA',
    desc: '解析视频元信息、时长与可用外挂字幕轨道',
    stages: ['checking-deps', 'fetching-info']
  },
  {
    num: '02',
    code: 'AUDIO',
    label: 'EXTRACT',
    desc: '下载媒体流并由 FFmpeg 提取 16kHz 单声道 WAV 音频',
    stages: ['downloading', 'extracting-audio']
  },
  {
    num: '03',
    code: 'ASR',
    label: 'TRANSCRIBE',
    desc: '本地 Vulkan GPU 运行 Whisper 语音识别并按语义分段',
    stages: ['transcribing']
  },
  {
    num: '04',
    code: 'TRANSLATE',
    label: 'BILINGUAL',
    desc: '检测原文语言，非中文内容调用 LLM 生成双语段落对照',
    stages: ['translating', 'cross-validating']
  },
  {
    num: '05',
    code: 'LLM',
    label: 'SYNTHESIS',
    desc: '生成摘要、时间轴要点、思维导图，两阶段合成深度长文',
    stages: ['analyzing', 'done']
  }
] as const

function fmtDurationMs(ms: number): string {
  if (!ms || ms < 100) return '<0.1s'
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const totalSec = Math.round(ms / 1000)
  return `${Math.floor(totalSec / 60)}m ${totalSec % 60}s`
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

function fmtBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function fmtCost(cost: number, currency: 'CNY' | 'USD' | 'FREE'): string {
  if (currency === 'FREE') return 'LOCAL / FREE'
  const sym = currency === 'CNY' ? '¥' : '$'
  if (cost <= 0) return `${sym}0.000`
  if (cost < 0.001) return `<${sym}0.001`
  return `≈ ${sym}${cost.toFixed(4)}`
}

const STRATEGY_OPTIONS = [
  { value: 'asr-only', label: 'ASR 转录' },
  { value: 'ocr', label: 'ASR+OCR 校验' }
]

const MODEL_OPTIONS = [
  { value: 'large-v3', label: 'large-v3 (~3GB)' },
  { value: 'medium', label: 'medium (~1.5GB)' }
]

const LANGUAGE_OPTIONS = [
  { value: 'auto', label: '自动识别' },
  { value: 'zh', label: '中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' }
]

const PROVIDER_OPTIONS: Array<{ value: LLMProvider; label: string }> = [
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'gemini', label: 'Gemini' },
  { value: 'claude', label: 'Claude' },
  { value: 'glm', label: '智谱 GLM' },
  { value: 'qwen', label: '通义千问' },
  { value: 'local', label: '本地模型' },
  { value: 'custom', label: '自定义 API' },
  { value: 'codex-cli', label: 'Codex CLI' }
]

const PRESET_OPTIONS = [
  { value: 'auto', label: '自动识别' },
  { value: 'news', label: '新闻 / 事件' },
  { value: 'knowledge', label: '知识 / 课程' },
  { value: 'opinion', label: '评论 / 观点' },
  { value: 'interview', label: '访谈 / 播客' },
  { value: 'tutorial', label: '教程 / How-to' },
  { value: 'generic', label: '通用' }
]

type ResultTab = 'article' | 'summary' | 'key-points' | 'mind-map' | 'transcript'

const PARAGRAPH_GAP_MS = 2000
const VU_SEGMENTS = 18

function fmtTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function getMacroIndex(stage: string): number {
  const idx = PIPELINE_MACRO.findIndex((m) => (m.stages as readonly string[]).includes(stage))
  return idx >= 0 ? idx : 0
}

function TranscriptContent({
  segments,
  paragraphs,
  translation,
  keyPoints
}: {
  segments: WhisperSegment[]
  paragraphs?: { startMs: number; endMs: number; text: string }[]
  translation?: {
    targetLanguage: string
    paragraphs: string[]
    processingTimeMs: number
    error?: string
  }
  keyPoints?: KeyPoint[]
}): JSX.Element {
  const [showTranslation, setShowTranslation] = useState(true)

  if (!segments.length) {
    return <div className="transcript-empty">// NO TRANSCRIPT DATA</div>
  }

  const paraGroups: WhisperSegment[][] = []
  if (paragraphs?.length) {
    let segIdx = 0
    for (const para of paragraphs) {
      const group: WhisperSegment[] = []
      while (segIdx < segments.length && segments[segIdx].start < para.endMs + 200) {
        group.push(segments[segIdx])
        segIdx++
      }
      if (group.length) paraGroups.push(group)
    }
  } else {
    let current: WhisperSegment[] = []
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]
      const prev = i > 0 ? segments[i - 1] : null
      const gap = prev ? seg.start - prev.end : Infinity
      if (gap > PARAGRAPH_GAP_MS && current.length > 0) {
        paraGroups.push(current)
        current = []
      }
      current.push(seg)
    }
    if (current.length) paraGroups.push(current)
  }

  const hasTranslation = !!translation?.paragraphs?.length
  const sortedKeyPoints = keyPoints?.length
    ? [...keyPoints].sort((a, b) => a.timestamp - b.timestamp)
    : []

  // Map each paragraph index to a chapter header if it's the first paragraph at/after a keyPoint
  const chapterByParaIdx = new Map<number, { idx: number; title: string; range: string }>()
  if (sortedKeyPoints.length > 0 && paraGroups.length > 0) {
    let nextKp = 0
    paraGroups.forEach((group, pi) => {
      const startSec = (group[0]?.start || 0) / 1000
      if (nextKp < sortedKeyPoints.length && (pi === 0 || startSec >= sortedKeyPoints[nextKp].timestamp)) {
        const kp = sortedKeyPoints[nextKp]
        const nextTs = sortedKeyPoints[nextKp + 1]?.timestamp
        const endMs = nextTs ? nextTs * 1000 : (paraGroups[paraGroups.length - 1]?.slice(-1)[0]?.end || 0)
        chapterByParaIdx.set(pi, {
          idx: nextKp + 1,
          title: kp.title,
          range: `${fmtTime(kp.timestamp * 1000)} - ${fmtTime(endMs)}`
        })
        nextKp++
      }
    })
  } else if (paraGroups.length > 0) {
    const startMs = paraGroups[0][0]?.start || 0
    const endMs = paraGroups[paraGroups.length - 1].slice(-1)[0]?.end || startMs
    chapterByParaIdx.set(0, {
      idx: 1,
      title: 'FULL TRANSCRIPT LOG',
      range: `${fmtTime(startMs)} - ${fmtTime(endMs)}`
    })
  }

  return (
    <div className="transcript-engine">
      {hasTranslation && (
        <div className="bilingual-controls">
          <label className="bilingual-toggle">
            <input
              type="checkbox"
              checked={showTranslation}
              onChange={(e) => setShowTranslation(e.target.checked)}
            />
            显示{translation!.targetLanguage === 'zh' ? '中文' : '双语'}译文对照
          </label>
          {translation!.error && (
            <span className="translation-error-warning" title={translation!.error}>
              WARN // 部分译文未完成
            </span>
          )}
        </div>
      )}

      <div className="transcript-stream">
        {paraGroups.map((para, pi) => {
          const chapter = chapterByParaIdx.get(pi)
          return (
            <div key={pi} className="transcript-block">
              {chapter && (
                <div className="transcript-chapter-banner">
                  <span className="chapter-num">{String(chapter.idx).padStart(2, '0')} //</span>
                  <span className="chapter-title">{chapter.title}</span>
                  <span className="chapter-range">[{chapter.range}]</span>
                </div>
              )}

              <div className="transcript-rows">
                {para.map((seg, si) => (
                  <div key={si} className="t-seg-row" data-segment-row data-start-ms={seg.start}>
                    <span className="t-seg-time">[{fmtTime(seg.start)}]</span>
                    <span className="t-seg-text">{seg.text}</span>
                  </div>
                ))}
              </div>

              {showTranslation && hasTranslation && translation!.paragraphs[pi] && (
                <div className="t-translation-card">
                  <div className="t-translation-label">
                    TRANSLATION // {translation!.targetLanguage.toUpperCase()}:
                  </div>
                  <div className="t-translation-body">{translation!.paragraphs[pi]}</div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function VideoAnalysisPanel({ savePath, sessData, incomingUrl, onLog }: Props): JSX.Element {
  const log = (msg: string) => {
    onLog?.(msg)
  }
  const [sourceMode, setSourceMode] = useState<'url' | 'archive'>('url')
  const [url, setUrl] = useState('')
  const [strategy, setStrategy] = useState<'asr-only' | 'ocr'>('asr-only')
  const [model, setModel] = useState<'medium' | 'large-v3'>('large-v3')
  const [language, setLanguage] = useState('auto')
  const [strategyOpen, setStrategyOpen] = useState(false)
  const [providersConfig, setProvidersConfig] = useState<any>(null)
  const [llmProvider, setLlmProvider] = useState<LLMProvider>('deepseek')
  const [llmModel, setLlmModel] = useState('deepseek-chat')
  const [llmBaseUrl, setLlmBaseUrl] = useState('https://api.deepseek.com/v1')
  const [llmApiKey, setLlmApiKey] = useState('')
  const [localModels, setLocalModels] = useState<
    Array<{ id: string; label: string; source: string; baseUrl: string }>
  >([])
  const [scanningLocal, setScanningLocal] = useState(false)
  const [localScanNote, setLocalScanNote] = useState('')
  const [testingConn, setTestingConn] = useState(false)
  const [connTestResult, setConnTestResult] = useState<{ ok: boolean; message: string } | null>(
    null
  )
  const [savingConfig, setSavingConfig] = useState(false)
  const [analysisTypes, setAnalysisTypes] = useState<ContentAnalysisType[]>([
    'summary',
    'key-points',
    'mind-map'
  ])
  const [analysisPreset, setAnalysisPreset] = useState<AnalysisPreset>('auto')
  const [existingFolderPath, setExistingFolderPath] = useState('')
  const [existingCandidates, setExistingCandidates] = useState<ExistingTranscriptCandidate[]>([])
  const [selectedTranscriptPath, setSelectedTranscriptPath] = useState('')

  const [analyzing, setAnalyzing] = useState(false)
  const [progress, setProgress] = useState<AnalysisProgress | null>(null)
  const [liveEvents, setLiveEvents] = useState<
    Array<{ elapsed: string; stage: string; message: string }>
  >([])
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [deps, setDeps] = useState<DepsStatus | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const [activeTab, setActiveTab] = useState<ResultTab>('article')
  const [activeKpIndex, setActiveKpIndex] = useState<number>(0)
  const [leftBottomTab, setLeftBottomTab] = useState<'history' | 'keypoints'>('history')
  const [historyRoot, setHistoryRoot] = useState('')
  const [historyTotalBytes, setHistoryTotalBytes] = useState(0)
  const [historyItems, setHistoryItems] = useState<
    Array<{
      folderPath: string
      folderName: string
      title: string
      url: string
      analyzedAt: string
      subtitleSource: 'external' | 'asr' | 'ocr' | 'none'
      llmProvider?: string
      llmModel?: string
      hasArticle: boolean
      hasBilingual: boolean
      keyPointsCount: number
      sizeBytes: number
    }>
  >([])
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null)
  const [analysisArticle, setAnalysisArticle] = useState('')
  const [articleLoading, setArticleLoading] = useState(false)
  const [showFileDetails, setShowFileDetails] = useState(false)

  const currentIdRef = useRef<string>('')
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (incomingUrl?.url && !analyzing) {
      setSourceMode('url')
      setUrl(incomingUrl.url)
      setError('')
    }
  }, [incomingUrl, analyzing])

  const refreshHistory = (targetSavePath = savePath) => {
    if (!targetSavePath) return
    window.electron.listAnalysisHistory
      ?.(targetSavePath)
      .then((res) => {
        setHistoryRoot(res.articleRoot || '')
        setHistoryTotalBytes(res.totalBytes || 0)
        setHistoryItems(res.items || [])
      })
      .catch(() => {})
  }

  useEffect(() => {
    refreshHistory(savePath)
  }, [savePath])

  const handleLoadHistoryItem = async (folderPath: string) => {
    if (analyzing) return
    setError('')
    setConfirmDeletePath(null)
    try {
      const loaded = await window.electron.loadAnalysisHistoryItem?.(folderPath)
      if (!loaded?.result) return
      setResult(loaded.result as AnalysisResult)
      setAnalysisArticle(loaded.articleContent || '')
      setArticleLoading(false)
      setActiveKpIndex(0)
      setActiveTab(loaded.articleContent ? 'article' : 'transcript')
    } catch (e: any) {
      setError(`读取历史记录失败: ${e?.message || String(e)}`)
    }
  }

  const handleDeleteHistoryItem = async (folderPath: string) => {
    if (confirmDeletePath !== folderPath) {
      setConfirmDeletePath(folderPath)
      return
    }
    try {
      await window.electron.deleteAnalysisHistoryItem?.(folderPath)
      setConfirmDeletePath(null)
      if (result?.savePath === folderPath) {
        setResult(null)
        setAnalysisArticle('')
      }
      refreshHistory(savePath)
    } catch (e: any) {
      setError(`删除历史记录失败: ${e?.message || String(e)}`)
    }
  }

  useEffect(() => {
    window.electron.checkAnalysisDeps?.().then(setDeps).catch(() => {})
    window.electron.getLlmProvidersConfig
      ?.()
      .then((cfg) => {
        setProvidersConfig(cfg)
        const active = cfg.activeProvider as LLMProvider
        const entry = cfg.providers[active]
        setLlmProvider(active)
        setLlmModel(entry?.model || entry?.defaultModel || 'deepseek-chat')
        setLlmBaseUrl(entry?.baseUrl || entry?.defaultBaseUrl || '')
        setLlmApiKey('')
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    let lastStage = ''
    let lastLogPct = -1
    let lastEventMsg = ''
    window.electron.onAnalysisProgress((data: AnalysisProgress) => {
      if (data.id === currentIdRef.current) {
        setProgress(data)
        const elapsed = formatElapsed(data.elapsed)
        const stageLabel = STAGE_LABELS[data.stage] || data.stage
        if (data.message && data.message !== lastEventMsg) {
          lastEventMsg = data.message
          setLiveEvents((prev) =>
            [...prev, { elapsed, stage: stageLabel, message: data.message }].slice(-60)
          )
        }
        if (data.stage !== lastStage) {
          lastStage = data.stage
          lastLogPct = -1
          log(`[${stageLabel}] ${data.message} (${elapsed})`)
        } else {
          const nextMilestone = Math.floor(data.percent / 10) * 10
          if (nextMilestone > lastLogPct) {
            lastLogPct = nextMilestone
            log(`  ${data.percent}% · ${data.message} (${elapsed})`)
          }
        }
      }
    })
    window.electron.onAnalysisComplete((data: AnalysisResult) => {
      if (data.id === currentIdRef.current) {
        setAnalyzing(false)
        setProgress(null)
        if (data.error) {
          setError(data.error)
          log(`[ERR] 分析失败: ${data.error}`)
        } else {
          log(
            `[OK] 分析完成: ${data.title} · ${data.transcript.segments.length}段 · ${
              data.subtitleSource === 'external'
                ? '外挂字幕'
                : data.subtitleSource === 'ocr'
                  ? 'ASR+OCR 校验'
                  : 'GPU ASR'
            }`
          )
          if (data.llmProvider) log(`  LLM: ${data.llmProvider}/${data.llmModel}`)
          setResult(data)
          setActiveKpIndex(0)
          if (data.keyPoints?.length) setLeftBottomTab('keypoints')
          refreshHistory(savePath)
          if (data.outputFiles.analysisMd) {
            setArticleLoading(true)
            setActiveTab('article')
            window.electron
              .readAnalysisFile(data.outputFiles.analysisMd)
              .then((content) => {
                setAnalysisArticle(content)
                setArticleLoading(false)
              })
              .catch(() => {
                setArticleLoading(false)
              })
          }
        }
      }
    })
    window.electron.onAnalysisError((data: { id: string; error: string }) => {
      if (data.id === currentIdRef.current) {
        setAnalyzing(false)
        setProgress(null)
        setError(data.error)
        log(`[ERR] 分析错误: ${data.error}`)
      }
    })
    return () => {
      window.electron.onAnalysisProgress(() => {})
      window.electron.onAnalysisComplete(() => {})
      window.electron.onAnalysisError(() => {})
    }
  }, [])

  const handleProviderChange = (provider: LLMProvider) => {
    setLlmProvider(provider)
    setLlmApiKey('')
    setConnTestResult(null)
    const entry = providersConfig?.providers?.[provider]
    if (entry) {
      setLlmModel(entry.model || entry.defaultModel || '')
      setLlmBaseUrl(entry.baseUrl || entry.defaultBaseUrl || '')
    }
    if (provider === 'local' && localModels.length === 0) {
      handleScanLocalModels(entry?.baseUrl)
    }
  }

  const handleScanLocalModels = async (customUrl?: string) => {
    setScanningLocal(true)
    setLocalScanNote('')
    try {
      const res = await window.electron.scanLocalLlmModels?.(customUrl ?? llmBaseUrl)
      const found = res?.models || []
      setLocalModels(found)
      if (found.length > 0) {
        setLocalScanNote(`发现 ${found.length} 个本机模型 (${res.scannedSources.join(' / ')})`)
        if (!llmModel || !found.some((m) => m.id === llmModel)) {
          setLlmModel(found[0].id)
          setLlmBaseUrl(found[0].baseUrl)
        }
      } else {
        setLocalScanNote(
          `未检测到运行中的本地服务（已扫描 ${res?.scannedSources?.join(' / ') || 'Ollama / llama.cpp / LM Studio / vLLM'}）`
        )
      }
    } catch (e: any) {
      setLocalScanNote(`扫描失败: ${e?.message || String(e)}`)
    } finally {
      setScanningLocal(false)
    }
  }

  const handleSaveProviderConfig = async (clearKey = false) => {
    setSavingConfig(true)
    try {
      const updated = await window.electron.saveLlmProviderConfig?.({
        activeProvider: llmProvider,
        providerId: llmProvider,
        model: llmModel,
        baseUrl: llmBaseUrl,
        ...(clearKey ? { clearApiKey: true } : llmApiKey.trim() ? { apiKey: llmApiKey.trim() } : {})
      })
      if (updated) {
        setProvidersConfig(updated)
        setLlmApiKey('')
        setConnTestResult({
          ok: true,
          message: clearKey ? '已清除该模型 API Key' : '模型配置已加密保存'
        })
      }
    } finally {
      setSavingConfig(false)
    }
  }

  const handleTestConnection = async () => {
    setTestingConn(true)
    setConnTestResult(null)
    try {
      const res = await window.electron.testLlmProvider?.({
        provider: llmProvider,
        model: llmModel,
        apiBase: llmBaseUrl || undefined,
        apiKey: llmApiKey.trim() || undefined
      })
      if (res) setConnTestResult({ ok: res.ok, message: res.message })
    } catch (e: any) {
      setConnTestResult({ ok: false, message: e?.message || String(e) })
    } finally {
      setTestingConn(false)
    }
  }

  const toggleAnalysisType = (type: ContentAnalysisType) => {
    setAnalysisTypes((current) =>
      current.includes(type) ? current.filter((item) => item !== type) : [...current, type]
    )
  }

  const saveCurrentLlmSettings = async () => {
    const updated = await window.electron.saveLlmProviderConfig?.({
      activeProvider: llmProvider,
      providerId: llmProvider,
      model: llmModel,
      baseUrl: llmBaseUrl,
      ...(llmApiKey.trim() ? { apiKey: llmApiKey.trim() } : {})
    })
    if (updated) setProvidersConfig(updated)
  }

  const handleStart = async () => {
    if (!url.trim()) return
    if (!savePath) {
      setError('请先在顶部状态栏或系统配置中选择保存目录')
      return
    }

    setError('')
    setResult(null)
    setLiveEvents([])
    setAnalyzing(true)
    const id = crypto.randomUUID()
    currentIdRef.current = id
    log(`[ANALYSIS] 开始视频分析: ${url.trim()}`)

    try {
      await saveCurrentLlmSettings()
      const res = await window.electron.startAnalysis({
        id,
        url: url.trim(),
        savePath,
        sessData,
        strategy,
        model,
        language,
        llmProvider,
        llmModel,
        llmApiKey: llmApiKey.trim() || undefined,
        llmApiBase: llmBaseUrl.trim() || undefined,
        analysisTypes,
        analysisPreset
      })
      if (res?.error) {
        setError(res.error)
        setAnalyzing(false)
      } else if (res?.transcript) {
        setResult(res)
        setAnalyzing(false)
      }
    } catch (e: any) {
      setError(e?.message || String(e))
      setAnalyzing(false)
    }
  }

  const handleSelectExistingFolder = async () => {
    const folder = await window.electron.selectAnalysisFolder()
    if (!folder) return

    setExistingFolderPath(folder)
    setSelectedTranscriptPath('')
    setExistingCandidates([])
    setError('')

    try {
      const candidates = await window.electron.listExistingTranscripts(folder)
      setExistingCandidates(candidates)
      setSelectedTranscriptPath(candidates[0]?.path || '')
      if (!candidates.length) {
        setError(
          '没有找到候选转录文件：请使用 transcript.txt、transcript.md、transcript.llm.md，或包含"## 转录文本"的 README.md。'
        )
      }
    } catch (e: any) {
      setError(e?.message || String(e))
    }
  }

  const handleAnalyzeExisting = async () => {
    if (!existingFolderPath) {
      setError('请先选择已有文章文件夹')
      return
    }
    if (!selectedTranscriptPath) {
      setError('请先选择要分析的转录文件')
      return
    }

    setError('')
    setResult(null)
    setLiveEvents([])
    setAnalyzing(true)
    const id = crypto.randomUUID()
    currentIdRef.current = id
    log(
      `[ANALYSIS] 已有文本分析: ${existingFolderPath} (${selectedTranscriptPath.split(/[/\\]/).pop()})`
    )

    try {
      await saveCurrentLlmSettings()
      const res = await window.electron.analyzeExistingFolder({
        id,
        folderPath: existingFolderPath,
        transcriptPath: selectedTranscriptPath,
        llmProvider,
        llmModel,
        llmApiKey: llmApiKey.trim() || undefined,
        llmApiBase: llmBaseUrl.trim() || undefined,
        analysisTypes,
        language,
        analysisPreset
      })
      if (res?.error) {
        setError(res.error)
        setAnalyzing(false)
      } else if (res?.transcript) {
        setResult(res)
        setAnalyzing(false)
      }
    } catch (e: any) {
      setError(e?.message || String(e))
      setAnalyzing(false)
    }
  }

  const handleCancel = async () => {
    if (currentIdRef.current) {
      await window.electron.cancelAnalysis(currentIdRef.current)
      setAnalyzing(false)
      setProgress(null)
      log('[ANALYSIS] 已取消分析')
    }
  }

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleOpenFile = (filePath?: string) => {
    if (filePath) window.electron.showItemInFolder(filePath)
  }

  const formatElapsed = (sec: number) => {
    if (sec < 60) return `${sec}s`
    return `${Math.floor(sec / 60)}m ${sec % 60}s`
  }

  const handleSeekTranscript = (seconds: number, kpIdx?: number) => {
    if (typeof kpIdx === 'number') setActiveKpIndex(kpIdx)
    setActiveTab('transcript')
    setTimeout(() => {
      const targetMs = seconds * 1000
      const rows = contentRef.current?.querySelectorAll<HTMLElement>('[data-segment-row]')
      let bestNode: HTMLElement | null = null
      if (rows?.length) {
        for (const row of Array.from(rows)) {
          const ms = Number(row.dataset.startMs || 0)
          if (ms >= targetMs - 1000) {
            bestNode = row
            break
          }
        }
        if (!bestNode) bestNode = rows[0]
      }
      bestNode?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 60)
  }

  const renderMarkdown = (md: string): string => {
    const escapeHtml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

    const lines = md.split('\n')
    const out: string[] = []
    let inTable = false
    let inCodeBlock = false
    let inList = false
    let tableRows: string[] = []

    const inlineFormat = (text: string): string => {
      return escapeHtml(text)
        .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>')
    }

    const flushTable = () => {
      if (!tableRows.length) return
      out.push('<table>')
      tableRows.forEach((row, idx) => {
        const cells = row
          .split('|')
          .map((c) => c.trim())
          .filter((c) => c !== '')
        if (cells.every((c) => /^[-:\s]+$/.test(c))) return
        const tag = idx === 0 ? 'th' : 'td'
        out.push(`<tr>${cells.map((c) => `<${tag}>${inlineFormat(c)}</${tag}>`).join('')}</tr>`)
      })
      out.push('</table>')
      tableRows = []
      inTable = false
    }

    const flushList = () => {
      if (inList) {
        out.push('</ul>')
        inList = false
      }
    }

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]
      const trimmed = raw.trim()

      if (trimmed.startsWith('```')) {
        flushTable()
        flushList()
        inCodeBlock = !inCodeBlock
        out.push(inCodeBlock ? '<pre><code>' : '</code></pre>')
        continue
      }
      if (inCodeBlock) {
        out.push(escapeHtml(raw))
        continue
      }

      if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
        flushList()
        if (!inTable) inTable = true
        tableRows.push(trimmed)
        continue
      } else if (inTable) {
        flushTable()
      }

      if (/^[-*_]{3,}$/.test(trimmed)) {
        flushList()
        out.push('<hr/>')
        continue
      }

      if (trimmed.startsWith('#### ')) {
        flushList()
        out.push(`<h4>${inlineFormat(trimmed.slice(5))}</h4>`)
        continue
      }
      if (trimmed.startsWith('### ')) {
        flushList()
        out.push(`<h3>${inlineFormat(trimmed.slice(4))}</h3>`)
        continue
      }
      if (trimmed.startsWith('## ')) {
        flushList()
        out.push(`<h2>${inlineFormat(trimmed.slice(3))}</h2>`)
        continue
      }
      if (trimmed.startsWith('# ')) {
        flushList()
        out.push(`<h1>${inlineFormat(trimmed.slice(2))}</h1>`)
        continue
      }

      if (/^[-*] /.test(trimmed)) {
        if (!inList) {
          out.push('<ul>')
          inList = true
        }
        out.push(`<li>${inlineFormat(trimmed.slice(2))}</li>`)
        continue
      } else {
        flushList()
      }

      if (!trimmed) {
        out.push('<br/>')
        continue
      }

      out.push(`<p>${inlineFormat(trimmed)}</p>`)
    }

    flushTable()
    flushList()
    if (inCodeBlock) out.push('</code></pre>')

    return out.join('\n')
  }

  const availableTabs: { key: ResultTab; label: string }[] = []
  if (analysisArticle || result?.outputFiles?.analysisMd) {
    availableTabs.push({ key: 'article', label: '01 文章' })
  }
  if (result?.summary) availableTabs.push({ key: 'summary', label: '02 摘要' })
  if (result?.keyPoints?.length) availableTabs.push({ key: 'key-points', label: '03 要点' })
  if (result?.mindMap) availableTabs.push({ key: 'mind-map', label: '04 导图' })
  availableTabs.push({ key: 'transcript', label: '05 转录' })

  const activeProviderEntry = providersConfig?.providers?.[llmProvider]
  const presetModelList: string[] = activeProviderEntry?.models || []
  const llmModelOptions =
    llmProvider === 'local'
      ? localModels.map((m) => ({ value: `${m.baseUrl}::${m.id}`, label: m.label }))
      : presetModelList.map((m) => ({ value: m, label: m }))
  const needsKeyWarning =
    Boolean(activeProviderEntry?.requiresKey) && !activeProviderEntry?.hasKey && !llmApiKey.trim()

  const existingCandidateOptions = existingCandidates.length
    ? existingCandidates.map((c) => ({
        value: c.path,
        label: `${c.name}${c.recommended ? ' (推荐)' : ''}`
      }))
    : [{ value: '', label: '未找到候选文件' }]

  const activeMacroIdx = progress
    ? progress.stage === 'done'
      ? PIPELINE_MACRO.length
      : getMacroIndex(progress.stage)
    : result
      ? PIPELINE_MACRO.length
      : -1

  const vuLitCount = analyzing
    ? Math.max(4, Math.round(((progress?.overallPercent || 25) / 100) * VU_SEGMENTS))
    : result
      ? Math.min(VU_SEGMENTS, Math.max(8, (result.keyPoints?.length || 6) * 2))
      : 3

  const targetStatus = analyzing ? 'PROCESSING' : result ? 'BUFFERED' : url.trim() ? 'READY' : 'IDLE'

  return (
    <div className="analysis-panel">
      {/* === Top 5-Stage Connected Pipeline Track (Exact Figure 2) === */}
      <section className="pipeline-banner">
        <GridJoint type="cross" style={{ top: '100%', left: 340 }} />
        <GridJoint type="cross" style={{ top: '100%', left: 0 }} />
        <GridJoint type="cross" style={{ top: '100%', left: '100%' }} />

        <div className="pipeline-chain">
          {PIPELINE_MACRO.map((node, idx) => {
            const isDone = activeMacroIdx > idx
            const isActive = activeMacroIdx === idx && !!progress
            const statusCls = isDone ? 'done' : isActive ? 'active' : 'pending'
            const segTotal = 18
            const filledCells = isActive ? Math.round(((progress?.percent || 0) / 100) * segTotal) : 0

            return (
              <Fragment key={node.num}>
                <div className={`pipeline-node ${statusCls}`}>
                  <div className="pipeline-node-top">
                    <span>
                      [{node.num} // {node.code}:{' '}
                      {isDone
                        ? 'OK'
                        : isActive
                          ? `${progress?.percent || 0}%`
                          : idx === PIPELINE_MACRO.length - 1
                            ? 'QUEUED'
                            : 'PENDING'}
                      ]
                    </span>
                  </div>

                  {isActive ? (
                    <div className="pipeline-seg-wrap">
                      <span className="p-br">[</span>
                      <div className="pipeline-seg-mini">
                        {Array.from({ length: segTotal }).map((_, ci) => {
                          const isLeading = ci === Math.min(filledCells, segTotal - 1)
                          return (
                            <span
                              key={ci}
                              className={`pipeline-seg-cell ${
                                isLeading ? 'leading' : ci < filledCells ? 'filled' : ''
                              }`}
                            />
                          )
                        })}
                      </div>
                      <span className="p-br">]</span>
                    </div>
                  ) : (
                    <div className="pipeline-node-sub">
                      {isDone ? `${node.label} // COMPLETE` : node.label}
                    </div>
                  )}
                </div>

                {idx < PIPELINE_MACRO.length - 1 && (
                  <span
                    className={`pipeline-connector ${isDone ? 'lit' : ''}`}
                    aria-hidden="true"
                  />
                )}
              </Fragment>
            )
          })}
        </div>

        {progress && (
          <div className="pipeline-status-strip">
            <span className="pipeline-status-msg">
              [{STAGE_LABELS[progress.stage] || progress.stage}] {progress.message}
            </span>
            <span className="pipeline-status-meta">
              <span>OVERALL {progress.overallPercent}%</span>
              <span>
                <Clock size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                {formatElapsed(progress.elapsed)}
              </span>
            </span>
          </div>
        )}
      </section>

      {/* === 340px / 1fr Architectural Split Workbench === */}
      <div className="analysis-split">
        {/* Left Column: 3 Compact Bays (URL -> Collapsible Strategy -> Key Points + VU Meter) */}
        <aside className="analysis-left-col">
          {deps && (!deps.whisperAvailable || !deps.modelAvailable) && (
            <div className="deps-warning">
              <span>GPU 依赖未就绪</span>
              <span>
                CLI:{deps.whisperAvailable ? 'OK' : 'NO'} / MODEL:{deps.modelAvailable ? 'OK' : 'NO'}
              </span>
            </div>
          )}

          {/* Bay 1: URL INPUT & TARGET (with Archive mode toggle) */}
          <section className="a-bay">
            <div className="a-bay-header">
              <span>// URL INPUT & TARGET</span>
              <div className="a-bay-header-right">
                <div className="a-source-switch">
                  <button
                    type="button"
                    className={`a-src-pill ${sourceMode === 'url' ? 'active' : ''}`}
                    onClick={() => setSourceMode('url')}
                  >
                    URL
                  </button>
                  <button
                    type="button"
                    className={`a-src-pill ${sourceMode === 'archive' ? 'active' : ''}`}
                    onClick={() => setSourceMode('archive')}
                  >
                    归档
                  </button>
                </div>
                <span className="a-bay-hatch" aria-hidden="true" />
              </div>
            </div>

            <div className="a-bay-body">
              {sourceMode === 'url' ? (
                <>
                  <input
                    type="text"
                    className="styled-input analysis-url-input"
                    placeholder="粘贴 B站 / YouTube 视频链接..."
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleStart()}
                    disabled={analyzing}
                  />
                  {analyzing ? (
                    <button type="button" className="analysis-btn cancel" onClick={handleCancel}>
                      <Square size={12} /> ABORT // 取消分析
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="analysis-btn"
                      onClick={handleStart}
                      disabled={!url.trim() || !savePath}
                    >
                      <Play size={12} /> EXECUTE // 开始分析
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div className="archive-pick-row">
                    <input
                      className="styled-input analysis-url-input"
                      value={existingFolderPath}
                      placeholder="选择已有文章文件夹..."
                      readOnly
                    />
                    <button
                      type="button"
                      className="tactical-text-btn"
                      onClick={handleSelectExistingFolder}
                      disabled={analyzing}
                    >
                      [目录]
                    </button>
                  </div>
                  {existingFolderPath && (
                    <CustomSelect
                      size="sm"
                      value={selectedTranscriptPath}
                      onChange={(v) => setSelectedTranscriptPath(v)}
                      options={existingCandidateOptions}
                      disabled={analyzing || !existingCandidates.length}
                    />
                  )}
                  <button
                    type="button"
                    className="analysis-btn"
                    onClick={handleAnalyzeExisting}
                    disabled={analyzing || !selectedTranscriptPath}
                  >
                    <Play size={12} /> EXECUTE // 分析已有文本
                  </button>
                </>
              )}

              <div className="target-status-row">
                <span className="target-status-text">
                  STATUS: <strong className={analyzing ? 'accent' : ''}>{targetStatus}</strong>
                </span>
                <svg className={`mini-wave ${analyzing ? 'active' : ''}`} viewBox="0 0 96 16" aria-hidden="true">
                  <polyline
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.2"
                    points="0,8 14,8 18,4 22,12 26,6 30,10 34,8 48,8 52,2 56,14 60,5 64,11 68,8 82,8 86,6 90,10 96,8"
                  />
                </svg>
              </div>
            </div>
          </section>

          {/* Bay 2: MODEL STRATEGY (Multi-Provider + Universal Local Scanner) */}
          <section className="a-bay">
            <button
              type="button"
              className="a-bay-header strategy-toggle-bar"
              onClick={() => setStrategyOpen((v) => !v)}
            >
              <span>// MODEL STRATEGY</span>
              <span className="strategy-toggle-right">
                {needsKeyWarning && <span className="strategy-warn-dot">未配KEY</span>}
                <SlidersHorizontal size={11} />
                <span>{strategyOpen ? '[收起]' : '[配置]'}</span>
              </span>
            </button>

            <div className="strategy-summary-line" title={`${llmProvider} / ${llmModel}`}>
              LLM: <strong>{activeProviderEntry?.label || llmProvider.toUpperCase()}</strong> (
              {llmModel || 'UNSET'}) // ASR: <strong>{model.toUpperCase()}</strong>
            </div>

            {strategyOpen && (
              <div className="a-bay-body strategy-drawer">
                <div className="a-grid-2">
                  <div className="control-group">
                    <label>LLM PROVIDER</label>
                    <CustomSelect
                      size="sm"
                      value={llmProvider}
                      onChange={(v) => handleProviderChange(v as LLMProvider)}
                      options={PROVIDER_OPTIONS}
                      disabled={analyzing}
                    />
                  </div>
                  <div className="control-group">
                    <label>PRESET</label>
                    <CustomSelect
                      size="sm"
                      value={analysisPreset}
                      onChange={(v) => setAnalysisPreset(v as AnalysisPreset)}
                      options={PRESET_OPTIONS}
                      disabled={analyzing}
                    />
                  </div>
                </div>

                {llmProvider === 'local' ? (
                  <>
                    <div className="local-scan-row">
                      <button
                        type="button"
                        className="tactical-text-btn"
                        onClick={() => handleScanLocalModels()}
                        disabled={scanningLocal || analyzing}
                      >
                        {scanningLocal ? '[扫描中...]' : '[扫描本机模型]'}
                      </button>
                      <span className="local-scan-hint">
                        Ollama / llama.cpp / LM Studio / vLLM
                      </span>
                    </div>
                    {localScanNote && <div className="strategy-feedback">{localScanNote}</div>}

                    {localModels.length > 0 && (
                      <div className="control-group">
                        <label>DISCOVERED LOCAL MODEL</label>
                        <CustomSelect
                          size="sm"
                          value={`${llmBaseUrl}::${llmModel}`}
                          onChange={(val) => {
                            const [base, id] = String(val).split('::')
                            if (base) setLlmBaseUrl(base)
                            if (id) setLlmModel(id)
                          }}
                          options={llmModelOptions}
                          disabled={analyzing}
                        />
                      </div>
                    )}

                    <div className="a-grid-2">
                      <div className="control-group">
                        <label>LOCAL BASE URL</label>
                        <input
                          type="text"
                          className="styled-input analysis-url-input"
                          value={llmBaseUrl}
                          onChange={(e) => setLlmBaseUrl(e.target.value)}
                          placeholder="http://127.0.0.1:11434/v1"
                          disabled={analyzing}
                        />
                      </div>
                      <div className="control-group">
                        <label>MODEL ID</label>
                        <input
                          type="text"
                          className="styled-input analysis-url-input"
                          value={llmModel}
                          onChange={(e) => setLlmModel(e.target.value)}
                          placeholder="如 qwen3:14b"
                          disabled={analyzing}
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="a-grid-2">
                      {llmModelOptions.length > 0 ? (
                        <div className="control-group">
                          <label>MODEL PRESET</label>
                          <CustomSelect
                            size="sm"
                            value={
                              presetModelList.includes(llmModel) ? llmModel : presetModelList[0]
                            }
                            onChange={(v) => setLlmModel(v)}
                            options={llmModelOptions}
                            disabled={analyzing}
                          />
                        </div>
                      ) : (
                        <div className="control-group">
                          <label>MODEL ID</label>
                          <input
                            type="text"
                            className="styled-input analysis-url-input"
                            value={llmModel}
                            onChange={(e) => setLlmModel(e.target.value)}
                            placeholder="填写模型名称"
                            disabled={analyzing}
                          />
                        </div>
                      )}

                      {llmProvider !== 'codex-cli' && (
                        <div className="control-group">
                          <label>CUSTOM MODEL</label>
                          <input
                            type="text"
                            className="styled-input analysis-url-input"
                            value={llmModel}
                            onChange={(e) => setLlmModel(e.target.value)}
                            placeholder="可手动覆写模型 ID"
                            disabled={analyzing}
                          />
                        </div>
                      )}
                    </div>

                    {llmProvider !== 'codex-cli' && (
                      <>
                        <div className="control-group">
                          <label>BASE URL</label>
                          <input
                            type="text"
                            className="styled-input analysis-url-input"
                            value={llmBaseUrl}
                            onChange={(e) => setLlmBaseUrl(e.target.value)}
                            placeholder={
                              activeProviderEntry?.defaultBaseUrl ||
                              'https://api.example.com/v1'
                            }
                            disabled={analyzing}
                          />
                        </div>

                        <div className="control-group">
                          <div className="key-label-row">
                            <label>API KEY</label>
                            <span
                              className={`key-status-badge ${
                                activeProviderEntry?.hasKey ? 'ok' : 'missing'
                              }`}
                            >
                              {activeProviderEntry?.hasKey
                                ? activeProviderEntry.keyPreview
                                : providersConfig?.isPackaged
                                  ? '未配置（请填写并保存）'
                                  : '未配置'}
                            </span>
                          </div>
                          <input
                            type="password"
                            className="styled-input analysis-url-input"
                            value={llmApiKey}
                            onChange={(e) => setLlmApiKey(e.target.value)}
                            placeholder={
                              activeProviderEntry?.hasKey
                                ? '已保存，输入新 Key 可覆盖'
                                : '输入 API Key 后点击保存'
                            }
                            disabled={analyzing}
                          />
                        </div>
                      </>
                    )}
                  </>
                )}

                <div className="strategy-action-row">
                  <button
                    type="button"
                    className="tactical-text-btn"
                    onClick={handleTestConnection}
                    disabled={testingConn || analyzing}
                  >
                    {testingConn ? '[测试中...]' : '[测试连接]'}
                  </button>
                  <div className="strategy-action-right">
                    {activeProviderEntry?.hasKey && !activeProviderEntry?.fromEnv && (
                      <button
                        type="button"
                        className="tactical-text-btn danger"
                        onClick={() => handleSaveProviderConfig(true)}
                        disabled={savingConfig || analyzing}
                      >
                        [清除KEY]
                      </button>
                    )}
                    <button
                      type="button"
                      className="tactical-text-btn accent"
                      onClick={() => handleSaveProviderConfig(false)}
                      disabled={savingConfig || analyzing}
                    >
                      {savingConfig ? '[保存中...]' : '[保存配置]'}
                    </button>
                  </div>
                </div>

                {connTestResult && (
                  <div className={`strategy-feedback ${connTestResult.ok ? 'ok' : 'err'}`}>
                    {connTestResult.ok ? 'OK // ' : 'ERR // '}
                    {connTestResult.message}
                  </div>
                )}

                <div className="strategy-divider" />

                <div className="a-grid-2">
                  <div className="control-group">
                    <label>ASR STRATEGY</label>
                    <CustomSelect
                      size="sm"
                      value={strategy}
                      onChange={(v) => setStrategy(v)}
                      options={STRATEGY_OPTIONS}
                      disabled={analyzing}
                    />
                  </div>
                  <div className="control-group">
                    <label>LANGUAGE</label>
                    <CustomSelect
                      size="sm"
                      value={language}
                      onChange={(v) => setLanguage(v)}
                      options={LANGUAGE_OPTIONS}
                      disabled={analyzing}
                    />
                  </div>
                </div>

                <div className="control-group">
                  <label>WHISPER MODEL</label>
                  <CustomSelect
                    size="sm"
                    value={model}
                    onChange={(v) => setModel(v)}
                    options={MODEL_OPTIONS}
                    disabled={analyzing}
                  />
                </div>

                <div className="analysis-type-options">
                  <label>
                    <input
                      type="checkbox"
                      checked={analysisTypes.includes('summary')}
                      onChange={() => toggleAnalysisType('summary')}
                      disabled={analyzing}
                    />
                    摘要
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={analysisTypes.includes('key-points')}
                      onChange={() => toggleAnalysisType('key-points')}
                      disabled={analyzing}
                    />
                    要点
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={analysisTypes.includes('mind-map')}
                      onChange={() => toggleAnalysisType('mind-map')}
                      disabled={analyzing}
                    />
                    导图
                  </label>
                </div>
              </div>
            )}
          </section>

          {/* Bay 3: HISTORY ARCHIVE & KEY POINTS INDEX (Primary Left Focus) */}
          <section className="a-bay kp-bay">
            <div className="a-bay-header">
              <span>{leftBottomTab === 'history' ? '// ANALYSIS HISTORY' : '// KEY POINTS INDEX'}</span>
              <div className="a-bay-header-right">
                <div className="a-source-switch">
                  <button
                    type="button"
                    className={`a-src-pill ${leftBottomTab === 'history' ? 'active' : ''}`}
                    onClick={() => setLeftBottomTab('history')}
                  >
                    历史 {historyItems.length}
                  </button>
                  <button
                    type="button"
                    className={`a-src-pill ${leftBottomTab === 'keypoints' ? 'active' : ''}`}
                    onClick={() => setLeftBottomTab('keypoints')}
                  >
                    要点 {result?.keyPoints?.length || 0}
                  </button>
                </div>
                <span className="a-bay-hatch" aria-hidden="true" />
              </div>
            </div>

            {leftBottomTab === 'history' ? (
              <div className="history-bay-body">
                <div className="history-storage-bar">
                  <span className="history-storage-info" title={historyRoot}>
                    ARCHIVE · {fmtBytes(historyTotalBytes)}
                  </span>
                  <div className="history-storage-actions">
                    {historyRoot && (
                      <button
                        type="button"
                        className="tactical-text-btn"
                        onClick={() => handleOpenFile(historyRoot)}
                        title={`打开归档目录: ${historyRoot}`}
                      >
                        [目录]
                      </button>
                    )}
                    <button
                      type="button"
                      className="tactical-text-btn"
                      onClick={() => refreshHistory(savePath)}
                    >
                      [刷新]
                    </button>
                  </div>
                </div>

                <div className="kp-index-list">
                  {historyItems.length > 0 ? (
                    historyItems.map((item, i) => {
                      const isLoaded = result?.savePath === item.folderPath
                      const isConfirming = confirmDeletePath === item.folderPath
                      return (
                        <div
                          key={item.folderPath}
                          className={`history-item-card ${isLoaded ? 'active' : ''}`}
                          onClick={() => handleLoadHistoryItem(item.folderPath)}
                        >
                          <div className="history-item-top">
                            <span className="kp-idx-num">[{String(i + 1).padStart(2, '0')}]</span>
                            <span className="history-item-title" title={item.title}>
                              {item.title}
                            </span>
                          </div>
                          <div className="history-item-bottom">
                            <span className="history-item-meta">
                              {(item.analyzedAt || '').slice(5, 16)} · {fmtBytes(item.sizeBytes)}
                              {item.llmModel ? ` · ${item.llmModel}` : ''}
                            </span>
                            <div
                              className="history-item-btns"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className="tactical-text-btn"
                                onClick={() => handleOpenFile(item.folderPath)}
                                title="在文件夹中定位"
                              >
                                [目录]
                              </button>
                              <button
                                type="button"
                                className={`tactical-text-btn danger ${isConfirming ? 'confirming' : ''}`}
                                onClick={() => handleDeleteHistoryItem(item.folderPath)}
                                onMouseLeave={() => {
                                  if (isConfirming) setConfirmDeletePath(null)
                                }}
                                title="删除此分析记录及本地报告文件"
                              >
                                {isConfirming ? '[确认删?]' : '[DEL]'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )
                    })
                  ) : (
                    <div className="kp-standby">
                      <span>// NO ANALYSIS ARCHIVE</span>
                      <span className="kp-standby-sub">
                        完成视频分析后，报告将自动保存在 article/ 目录并显示于此
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="kp-bay-body">
                <div className="kp-index-list">
                  {result?.keyPoints && result.keyPoints.length > 0 ? (
                    result.keyPoints.map((kp, i) => (
                      <button
                        type="button"
                        key={`${kp.timestamp}-${i}`}
                        className={`kp-index-item ${activeKpIndex === i ? 'active' : ''}`}
                        onClick={() => handleSeekTranscript(kp.timestamp, i)}
                        title={kp.description}
                      >
                        <span className="kp-idx-num">[{String(i + 1).padStart(2, '0')}]</span>
                        <div className="kp-idx-content">
                          <div className="kp-idx-top">
                            <span className="kp-idx-time">{formatSeconds(kp.timestamp)}</span>
                            <span className="kp-idx-sep">//</span>
                            <span className="kp-idx-title">{kp.title}</span>
                          </div>
                          {kp.description && (
                            <div className="kp-idx-desc">{kp.description}</div>
                          )}
                        </div>
                      </button>
                    ))
                  ) : (
                    <div className="kp-standby">
                      <span>// AWAITING KEY POINTS</span>
                      <span className="kp-standby-sub">
                        分析完成后或点击 [历史] 加载报告即可浏览时间轴要点
                      </span>
                    </div>
                  )}
                </div>

                {/* Right Slim Vertical VU Level Meter + Crosshair Reticle (Figure 2) */}
                <div className="kp-vu-col" aria-hidden="true">
                  <div className={`kp-vu-meter ${analyzing ? 'live' : ''}`}>
                    {Array.from({ length: VU_SEGMENTS }).map((_, idx) => {
                      const fromBottom = VU_SEGMENTS - 1 - idx
                      const isLit = fromBottom < vuLitCount
                      return (
                        <span
                          key={idx}
                          className={`kp-vu-seg ${isLit ? 'lit' : ''}`}
                        />
                      )
                    })}
                  </div>
                  <div className="kp-reticle-box">
                    <svg viewBox="0 0 22 22" width="16" height="16">
                      <circle cx="11" cy="11" r="6" fill="none" stroke="currentColor" strokeWidth="1" />
                      <line x1="11" y1="1" x2="11" y2="21" stroke="currentColor" strokeWidth="1" />
                      <line x1="1" y1="11" x2="21" y2="11" stroke="currentColor" strokeWidth="1" />
                    </svg>
                  </div>
                </div>
              </div>
            )}
          </section>
        </aside>

        {/* Right Reading & Transcript Terminal (Exact Figure 2) */}
        <section className="analysis-right-col">
          {error && (
            <div className="error-banner">
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span className="error-text">{error}</span>
              <button
                type="button"
                className="copy-error-btn"
                onClick={() => {
                  navigator.clipboard
                    .writeText(error)
                    .then(() => {
                      setCopied(true)
                      setTimeout(() => setCopied(false), 2000)
                    })
                    .catch(() => {})
                }}
                title="复制错误信息"
              >
                {copied ? <CheckCircle2 size={13} color="var(--primary)" /> : <Copy size={13} />}
              </button>
            </div>
          )}

          {result ? (
            <div className="analysis-result">
              <div className="terminal-engine-header">
                <div className="engine-meta-left">
                  <span className="engine-title-tag">
                    // TRANSCRIPT &amp; ANALYSIS ENGINE //{' '}
                    {result.subtitleSource === 'external'
                      ? 'SUBTITLE'
                      : result.subtitleSource === 'ocr'
                        ? 'ASR+OCR'
                        : 'GPU_ASR'}{' '}
                    // LANG: {(result.transcript.language || 'AUTO').toUpperCase()}
                  </span>
                </div>
                <div className="engine-meta-right">
                  <span className="a-bay-hatch" aria-hidden="true" />
                  <button
                    type="button"
                    className="tactical-text-btn"
                    onClick={() => handleOpenFile(result.outputFiles.analysisMd)}
                  >
                    [文章]
                  </button>
                  <button
                    type="button"
                    className="tactical-text-btn"
                    onClick={() => handleOpenFile(result.savePath || result.outputFiles.analysisMd)}
                  >
                    [目录]
                  </button>
                  {result.outputFiles.promptMd && (
                    <button
                      type="button"
                      className="tactical-text-btn"
                      onClick={() => handleOpenFile(result.outputFiles.promptMd)}
                    >
                      [PROMPT]
                    </button>
                  )}
                  <button
                    type="button"
                    className="tactical-text-btn"
                    onClick={() => handleCopy(result.transcript.fullText)}
                  >
                    {copied ? '[已复制]' : '[复制]'}
                  </button>
                </div>
              </div>

              {result.metrics && (
                <div className="run-summary-strip">
                  <div className="run-summary-kpis">
                    <span className="rs-kpi">
                      <span className="rs-k">TOTAL</span>
                      <strong className="rs-v">{fmtDurationMs(result.metrics.totalDurationMs)}</strong>
                    </span>
                    <span className="rs-sep">//</span>
                    <span className="rs-kpi">
                      <span className="rs-k">TOKENS</span>
                      <strong className="rs-v">
                        IN {fmtTokens(result.metrics.llmUsage.inputTokens)} · OUT{' '}
                        {fmtTokens(result.metrics.llmUsage.outputTokens)} ({result.metrics.llmUsage.calls}{' '}
                        CALLS)
                      </strong>
                    </span>
                    <span className="rs-sep">//</span>
                    <span className="rs-kpi">
                      <span className="rs-k">EST_COST</span>
                      <strong className="rs-v accent">
                        {fmtCost(
                          result.metrics.llmUsage.estimatedCost,
                          result.metrics.llmUsage.currency
                        )}
                      </strong>
                    </span>
                  </div>
                  <div className="run-summary-stages">
                    {result.metrics.stages.map((st) => (
                      <span
                        key={st.code}
                        className={`rs-stage-chip ${st.skipped ? 'skipped' : ''}`}
                      >
                        {st.code}: {st.skipped ? 'SKIP' : fmtDurationMs(st.durationMs)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="result-tabs">
                <div className="result-tabs-left">
                  {availableTabs.map((tab) => (
                    <button
                      type="button"
                      key={tab.key}
                      className={`result-tab ${activeTab === tab.key ? 'active' : ''}`}
                      onClick={() => setActiveTab(tab.key)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div className="result-tabs-right">
                  <span className="result-doc-title" title={result.title}>
                    {result.title}
                  </span>
                  <button
                    type="button"
                    className="tactical-text-btn"
                    onClick={() => setShowFileDetails(!showFileDetails)}
                  >
                    {showFileDetails ? '[收起路径]' : '[PATHS]'}
                  </button>
                </div>
              </div>

              {showFileDetails && (
                <div className="file-details">
                  {result.outputFiles.analysisMd && (
                    <div className="file-detail-row">
                      <span className="file-label">ARTICLE</span>
                      <code className="file-path-code">{result.outputFiles.analysisMd}</code>
                    </div>
                  )}
                  {result.outputFiles.promptMd && (
                    <div className="file-detail-row">
                      <span className="file-label">PROMPT</span>
                      <code className="file-path-code">{result.outputFiles.promptMd}</code>
                    </div>
                  )}
                  <div className="file-detail-row">
                    <span className="file-label">JSON</span>
                    <code className="file-path-code">{result.outputFiles.json}</code>
                  </div>
                  <div className="file-detail-row">
                    <span className="file-label">TXT</span>
                    <code className="file-path-code">{result.outputFiles.txt}</code>
                  </div>
                </div>
              )}

              <div className="result-content" ref={contentRef}>
                {activeTab === 'article' && (
                  <div className="analysis-article">
                    {articleLoading ? (
                      <div className="article-loading">// LOADING ANALYSIS ARTICLE...</div>
                    ) : analysisArticle ? (
                      <div
                        className="markdown-body"
                        dangerouslySetInnerHTML={{ __html: renderMarkdown(analysisArticle) }}
                      />
                    ) : (
                      <div className="article-empty">
                        <p>分析文章尚未生成。</p>
                        <button
                          type="button"
                          className="tactical-text-btn"
                          onClick={() => handleOpenFile(result.outputFiles.analysisMd)}
                        >
                          [打开文件]
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'summary' && result.summary && (
                  <SummaryContent summary={result.summary} />
                )}

                {activeTab === 'key-points' && !!result.keyPoints?.length && (
                  <KeyPointsContent keyPoints={result.keyPoints} onSeek={handleSeekTranscript} />
                )}

                {activeTab === 'mind-map' && result.mindMap && (
                  <MindMapContent mindMap={result.mindMap} />
                )}

                {activeTab === 'transcript' && (
                  <TranscriptContent
                    segments={result.transcript.segments}
                    paragraphs={result.transcript.paragraphs}
                    translation={result.transcript.translation}
                    keyPoints={result.keyPoints}
                  />
                )}
              </div>
            </div>
          ) : analyzing ? (
            <div className="live-monitor">
              <div className="terminal-engine-header">
                <div className="engine-meta-left">
                  <span className="engine-title-tag">
                    // PIPELINE TELEMETRY MONITOR // {llmProvider.toUpperCase()} ({llmModel}) //
                    ELAPSED {formatElapsed(progress?.elapsed || 0)}
                  </span>
                </div>
                <span className="live-monitor-pct">OVERALL {progress?.overallPercent || 0}%</span>
              </div>

              <div className="live-monitor-body">
                <div className="live-steps-grid">
                  {PIPELINE_MACRO.map((step, idx) => {
                    const isDone = activeMacroIdx > idx
                    const isActive = activeMacroIdx === idx
                    return (
                      <div
                        key={step.num}
                        className={`live-step-row ${isDone ? 'done' : isActive ? 'active' : 'pending'}`}
                      >
                        <div className="live-step-left">
                          <span className="live-step-num">[{step.num}]</span>
                          <span className="live-step-code">{step.code}</span>
                        </div>
                        <div className="live-step-mid">
                          <div className="live-step-desc">
                            {isActive && progress?.message ? progress.message : step.desc}
                          </div>
                        </div>
                        <div className="live-step-state">
                          {isDone
                            ? 'DONE'
                            : isActive
                              ? `${progress?.percent || 0}%`
                              : 'WAIT'}
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="live-log-panel">
                  <div className="live-log-header">// LIVE EXECUTION STREAM</div>
                  <div className="live-log-list">
                    {liveEvents.length === 0 ? (
                      <div className="live-log-line muted">// 正在初始化分析流水线...</div>
                    ) : (
                      liveEvents.map((ev, i) => (
                        <div key={i} className="live-log-line">
                          <span className="ev-time">[{ev.elapsed}]</span>
                          <span className="ev-stage">[{ev.stage}]</span>
                          <span className="ev-msg">{ev.message}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="empty-state dot-matrix-subtle">
              <div className="empty-state-inner">
                <Activity size={34} strokeWidth={1.3} className="icon" />
                <div className="empty-deck-title">ANALYSIS TERMINAL STANDBY</div>
                <div className="empty-deck-sub">
                  在左侧输入视频链接或切换 [归档] 选择本地文件夹，点击 EXECUTE // 开始分析
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
