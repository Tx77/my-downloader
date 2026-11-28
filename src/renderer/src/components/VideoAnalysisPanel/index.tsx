import { useState, useEffect, useRef, JSX } from 'react'
import {
  Play,
  Square,
  AlertCircle,
  Activity,
  FolderOpen,
  Copy,
  CheckCircle2,
  Clock,
  Settings,
  FileText,
  ChevronDown,
  ChevronRight,
  ExternalLink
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
  error?: string
}

type LLMProvider = 'deepseek' | 'openai' | 'codex-cli'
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

/** 5-Stage Macro Pipeline Bar (Scheme B) */
const PIPELINE_MACRO = [
  { num: '01', code: 'FETCH', label: '获取信息', stages: ['checking-deps', 'fetching-info'] },
  { num: '02', code: 'MEDIA', label: '下载提取', stages: ['downloading', 'extracting-audio'] },
  { num: '03', code: 'ASR', label: '语音识别', stages: ['transcribing'] },
  { num: '04', code: 'TRANS', label: '翻译校验', stages: ['translating', 'cross-validating'] },
  { num: '05', code: 'LLM', label: 'AI 分析', stages: ['analyzing', 'done'] }
] as const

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

const PROVIDER_OPTIONS = [
  { value: 'deepseek', label: 'DeepSeek v4' },
  { value: 'openai', label: 'GPT 5.5' },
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

function fmtTime(ms: number): string {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

function getMacroIndex(stage: string): number {
  const idx = PIPELINE_MACRO.findIndex((m) => (m.stages as readonly string[]).includes(stage))
  return idx >= 0 ? idx : 0
}

function TranscriptContent({
  segments,
  paragraphs,
  translation
}: {
  segments: WhisperSegment[]
  paragraphs?: { startMs: number; endMs: number; text: string }[]
  translation?: {
    targetLanguage: string
    paragraphs: string[]
    processingTimeMs: number
    error?: string
  }
}): JSX.Element {
  const [showTranslation, setShowTranslation] = useState(true)

  if (!segments.length) {
    return <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 40 }}>无内容</div>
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

  return (
    <div>
      {hasTranslation && (
        <div className="bilingual-controls">
          <label className="bilingual-toggle">
            <input
              type="checkbox"
              checked={showTranslation}
              onChange={(e) => setShowTranslation(e.target.checked)}
            />
            显示{translation!.targetLanguage === 'zh' ? '中文' : '翻译'}对照
          </label>
          {translation!.error && (
            <span className="translation-error-warning" title={translation!.error}>
              翻译未完成
            </span>
          )}
        </div>
      )}
      <div className="transcript-content">
        {paraGroups.map((para, pi) => (
          <div key={pi} className="transcript-paragraph">
            <div className="paragraph-segments">
              {para.map((seg, si) => (
                <div key={si} className="segment" data-segment-row data-start-ms={seg.start}>
                  <span className="segment-time">[{fmtTime(seg.start)}]</span>
                  <span className="segment-text">{seg.text}</span>
                </div>
              ))}
            </div>
            {showTranslation && hasTranslation && translation!.paragraphs[pi] && (
              <div className="paragraph-translation">
                <span className="translation-label">TRANSLATION // ZH:</span>
                <span className="translation-text">{translation!.paragraphs[pi]}</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export function VideoAnalysisPanel({ savePath, sessData, incomingUrl, onLog }: Props): JSX.Element {
  const log = (msg: string) => {
    onLog?.(msg)
  }
  const [url, setUrl] = useState('')
  const [strategy, setStrategy] = useState<'asr-only' | 'ocr'>('asr-only')
  const [model, setModel] = useState<'medium' | 'large-v3'>('large-v3')
  const [language, setLanguage] = useState('auto')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [llmProvider, setLlmProvider] = useState<LLMProvider>('deepseek')
  const [llmModel, setLlmModel] = useState('deepseek-chat')
  const [llmApiKey, setLlmApiKey] = useState('')
  const [saveApiKey, setSaveApiKey] = useState(false)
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
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [deps, setDeps] = useState<DepsStatus | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const [activeTab, setActiveTab] = useState<ResultTab>('article')
  const [analysisArticle, setAnalysisArticle] = useState('')
  const [articleLoading, setArticleLoading] = useState(false)
  const [showFileDetails, setShowFileDetails] = useState(false)

  const currentIdRef = useRef<string>('')
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (incomingUrl?.url && !analyzing) {
      setUrl(incomingUrl.url)
      setError('')
    }
  }, [incomingUrl, analyzing])

  useEffect(() => {
    window.electron.checkAnalysisDeps?.().then(setDeps).catch(() => {})
    window.electron.getLlmSettings
      ?.()
      .then((settings) => {
        setLlmProvider(settings.provider)
        setLlmModel(settings.model)
        setLlmApiKey(settings.apiKey || '')
        setSaveApiKey(settings.saveApiKey)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    let lastStage = ''
    let lastLogPct = -1
    window.electron.onAnalysisProgress((data: AnalysisProgress) => {
      if (data.id === currentIdRef.current) {
        setProgress(data)
        const elapsed = formatElapsed(data.elapsed)
        if (data.stage !== lastStage) {
          lastStage = data.stage
          lastLogPct = -1
          log(`[${STAGE_LABELS[data.stage] || data.stage}] ${data.message} (${elapsed})`)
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
    if (provider === 'deepseek') setLlmModel('deepseek-chat')
    else setLlmModel('gpt-5.5')
    if (provider === 'codex-cli') {
      setLlmApiKey('')
      setSaveApiKey(false)
    }
  }

  const toggleAnalysisType = (type: ContentAnalysisType) => {
    setAnalysisTypes((current) =>
      current.includes(type) ? current.filter((item) => item !== type) : [...current, type]
    )
  }

  const saveCurrentLlmSettings = async () => {
    await window.electron.saveLlmSettings?.({
      provider: llmProvider,
      model: llmModel,
      apiKey: llmApiKey,
      saveApiKey
    })
  }

  const handleStart = async () => {
    if (!url.trim()) return
    if (!savePath) {
      setError('请先在顶部状态栏或系统配置中选择保存目录')
      return
    }

    setError('')
    setResult(null)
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

  const handleSeekTranscript = (seconds: number) => {
    setActiveTab('transcript')
    setTimeout(() => {
      const targetMs = seconds * 1000
      const node =
        contentRef.current?.querySelector<HTMLElement>(`[data-start-ms="${targetMs}"]`) ||
        contentRef.current?.querySelector<HTMLElement>('[data-segment-row]')
      node?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 50)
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
    availableTabs.push({ key: 'article', label: '01 分析文章' })
  }
  if (result?.summary) availableTabs.push({ key: 'summary', label: '02 摘要' })
  if (result?.keyPoints?.length) availableTabs.push({ key: 'key-points', label: '03 要点' })
  if (result?.mindMap) availableTabs.push({ key: 'mind-map', label: '04 思维导图' })
  availableTabs.push({ key: 'transcript', label: '05 转录文本' })

  const llmModelOptions =
    llmProvider === 'deepseek'
      ? [
          { value: 'deepseek-chat', label: 'deepseek-chat (pro)' },
          { value: 'deepseek-chat-flash', label: 'deepseek-chat (flash)' }
        ]
      : [{ value: 'gpt-5.5', label: 'gpt-5.5' }]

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

  return (
    <div className="analysis-panel">
      {/* === Top 5-Stage Numbered Pipeline Track (Scheme B + Reference #2) === */}
      <section className="pipeline-banner">
        <div className="pipeline-nodes">
          {PIPELINE_MACRO.map((node, idx) => {
            const isDone = activeMacroIdx > idx
            const isActive = activeMacroIdx === idx && !!progress
            const statusCls = isDone ? 'done' : isActive ? 'active' : 'pending'
            const filledCells = isActive ? Math.round(((progress?.percent || 0) / 100) * 14) : 0

            return (
              <div key={node.num} className={`pipeline-node ${statusCls}`}>
                <div className="pipeline-node-top">
                  <span>
                    [{node.num} // {node.code}]
                  </span>
                  <span>
                    {isDone
                      ? 'OK'
                      : isActive
                        ? `${progress?.percent || 0}%`
                        : 'WAIT'}
                  </span>
                </div>
                {isActive ? (
                  <div className="pipeline-seg-mini">
                    {Array.from({ length: 14 }).map((_, ci) => {
                      const isLeading = ci === Math.min(filledCells, 13)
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
                ) : (
                  <div className="pipeline-node-sub">{node.label}</div>
                )}
              </div>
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

      {/* === 34 / 66 Architectural Split Reading Console === */}
      <div className="analysis-split">
        {/* Left Control & Key-Points Index Column */}
        <aside className="analysis-left-col">
          {deps && (!deps.whisperAvailable || !deps.modelAvailable) && (
            <div className="deps-warning">
              <span>GPU 依赖未就绪</span>
              <span>
                CLI:{deps.whisperAvailable ? 'OK' : 'NO'} / MODEL:{deps.modelAvailable ? 'OK' : 'NO'}
              </span>
            </div>
          )}

          {/* Bay 1: URL & Strategy */}
          <section className="a-bay">
            <div className="a-bay-header">
              <span>// URL INPUT & TARGET</span>
              <span className="hud-pill accent">{model}</span>
            </div>
            <div className="a-bay-body">
              <div className="control-group">
                <label>VIDEO STREAM URL</label>
                <input
                  type="text"
                  className="styled-input analysis-url-input"
                  placeholder="粘贴 B站 / YouTube 链接..."
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleStart()}
                  disabled={analyzing}
                />
              </div>

              <div className="a-grid-2">
                <div className="control-group">
                  <label>STRATEGY</label>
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

              {analyzing ? (
                <button type="button" className="analysis-btn cancel" onClick={handleCancel}>
                  <Square size={13} /> ABORT // 取消分析
                </button>
              ) : (
                <button
                  type="button"
                  className="analysis-btn"
                  onClick={handleStart}
                  disabled={!url.trim() || !savePath}
                >
                  <Play size={13} /> EXECUTE // 开始分析
                </button>
              )}
            </div>
          </section>

          {/* Bay 2: Existing Folder Analysis */}
          <section className="a-bay">
            <div className="a-bay-header">
              <span>// EXISTING ARCHIVE</span>
              <button
                type="button"
                className="tactical-mini-btn"
                onClick={handleSelectExistingFolder}
                disabled={analyzing}
              >
                <FolderOpen size={11} /> 选择目录
              </button>
            </div>
            {existingFolderPath && (
              <div className="a-bay-body">
                <input
                  className="styled-input analysis-url-input"
                  value={existingFolderPath}
                  readOnly
                />
                <CustomSelect
                  size="sm"
                  value={selectedTranscriptPath}
                  onChange={(v) => setSelectedTranscriptPath(v)}
                  options={existingCandidateOptions}
                  disabled={analyzing || !existingCandidates.length}
                />
                <button
                  type="button"
                  className="secondary-exec-btn"
                  onClick={handleAnalyzeExisting}
                  disabled={analyzing || !selectedTranscriptPath}
                >
                  <Play size={12} /> ANALYZE ARCHIVE // 分析已有文本
                </button>
              </div>
            )}
          </section>

          {/* Bay 3: LLM Engine & Preset */}
          <section className="a-bay">
            <button
              className="settings-toggle"
              onClick={() => setSettingsOpen(!settingsOpen)}
              type="button"
            >
              <span className="settings-toggle-left">
                <Settings size={13} color="var(--primary)" />
                <span>// LLM ENGINE & PRESET</span>
              </span>
              <span>{settingsOpen ? '[-]' : '[+]'}</span>
            </button>
            {settingsOpen && (
              <div className="a-bay-body">
                <div className="a-grid-2">
                  <div className="control-group">
                    <label>PROVIDER</label>
                    <CustomSelect
                      size="sm"
                      value={llmProvider}
                      onChange={(v) => handleProviderChange(v as LLMProvider)}
                      options={PROVIDER_OPTIONS}
                      disabled={analyzing}
                    />
                  </div>
                  <div className="control-group">
                    <label>MODEL</label>
                    <CustomSelect
                      size="sm"
                      value={llmModel}
                      onChange={(v) => setLlmModel(v)}
                      options={llmModelOptions}
                      disabled={analyzing}
                    />
                  </div>
                </div>

                {llmProvider !== 'codex-cli' && (
                  <>
                    <div className="control-group">
                      <label>API KEY</label>
                      <input
                        type="password"
                        className="styled-input analysis-url-input"
                        value={llmApiKey}
                        onChange={(e) => setLlmApiKey(e.target.value)}
                        placeholder={
                          llmProvider === 'deepseek' ? 'DEEPSEEK_API_KEY' : 'OPENAI_API_KEY'
                        }
                        disabled={analyzing}
                      />
                    </div>
                    <label className="save-key-option">
                      <input
                        type="checkbox"
                        checked={saveApiKey}
                        onChange={(e) => setSaveApiKey(e.target.checked)}
                        disabled={analyzing}
                      />
                      本地保存 API Key
                    </label>
                  </>
                )}

                <div className="control-group">
                  <label>ANALYSIS PRESET</label>
                  <CustomSelect
                    size="sm"
                    value={analysisPreset}
                    onChange={(v) => setAnalysisPreset(v as AnalysisPreset)}
                    options={PRESET_OPTIONS}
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
                    />{' '}
                    摘要
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={analysisTypes.includes('key-points')}
                      onChange={() => toggleAnalysisType('key-points')}
                      disabled={analyzing}
                    />{' '}
                    要点
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={analysisTypes.includes('mind-map')}
                      onChange={() => toggleAnalysisType('mind-map')}
                      disabled={analyzing}
                    />{' '}
                    导图
                  </label>
                </div>
              </div>
            )}
          </section>

          {/* Bay 4: Key Points Quick Index (Scheme B) */}
          {result?.keyPoints && result.keyPoints.length > 0 && (
            <section className="a-bay">
              <div className="a-bay-header">
                <span>// KEY POINTS INDEX</span>
                <span className="hud-pill">{result.keyPoints.length}</span>
              </div>
              <div className="a-bay-body">
                <div className="kp-index-list">
                  {result.keyPoints.map((kp, i) => (
                    <button
                      type="button"
                      key={`${kp.timestamp}-${i}`}
                      className="kp-index-item"
                      onClick={() => handleSeekTranscript(kp.timestamp)}
                      title={kp.description}
                    >
                      <div className="kp-index-head">
                        <span>[{String(i + 1).padStart(2, '0')}]</span>
                        <span>{formatSeconds(kp.timestamp)}</span>
                      </div>
                      <div className="kp-index-title">{kp.title}</div>
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}
        </aside>

        {/* Right Reading & Transcript Terminal */}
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
              <div className="result-header">
                <div className="result-title-row">
                  <span className="result-title" title={result.title}>
                    {result.title}
                  </span>
                  <span className="result-badge">
                    {result.subtitleSource === 'external'
                      ? 'SUBTITLE'
                      : result.subtitleSource === 'ocr'
                        ? 'ASR+OCR'
                        : 'GPU ASR'}{' '}
                    · {result.transcript.segments.length} SEG
                  </span>
                </div>
                <div className="result-actions">
                  <button
                    type="button"
                    className="tactical-mini-btn"
                    onClick={() => handleOpenFile(result.outputFiles.analysisMd)}
                  >
                    <FileText size={11} /> 文章
                  </button>
                  <button
                    type="button"
                    className="tactical-mini-btn"
                    onClick={() => handleOpenFile(result.savePath || result.outputFiles.analysisMd)}
                  >
                    <FolderOpen size={11} /> 目录
                  </button>
                  {result.outputFiles.promptMd && (
                    <button
                      type="button"
                      className="tactical-mini-btn"
                      onClick={() => handleOpenFile(result.outputFiles.promptMd)}
                    >
                      <ExternalLink size={11} /> Prompt
                    </button>
                  )}
                  <button
                    type="button"
                    className="tactical-mini-btn"
                    onClick={() => handleCopy(result.transcript.fullText)}
                  >
                    {copied ? <CheckCircle2 size={11} color="var(--primary)" /> : <Copy size={11} />}
                    {copied ? '已复制' : '复制'}
                  </button>
                </div>
              </div>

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
                <button
                  type="button"
                  className="tactical-mini-btn"
                  onClick={() => setShowFileDetails(!showFileDetails)}
                >
                  {showFileDetails ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  PATHS
                </button>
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
                      <div className="article-loading">加载分析文章中...</div>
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
                          className="icon-btn"
                          onClick={() => handleOpenFile(result.outputFiles.analysisMd)}
                        >
                          <FileText size={13} /> 打开文件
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
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="empty-state dot-matrix">
              <Activity size={38} strokeWidth={1.3} className="icon" />
              <div className="empty-deck-title">ANALYSIS TERMINAL STANDBY</div>
              <div className="empty-deck-sub">
                在左侧输入视频链接或选择已有归档目录，点击 EXECUTE // 开始分析
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
