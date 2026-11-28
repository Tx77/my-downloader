import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

export type LLMProvider =
  | 'deepseek'
  | 'openai'
  | 'gemini'
  | 'claude'
  | 'glm'
  | 'qwen'
  | 'local'
  | 'custom'
  | 'codex-cli'

export interface ProviderPresetMeta {
  id: LLMProvider
  label: string
  defaultBaseUrl: string
  defaultModel: string
  models: string[]
  envKey?: string
  requiresKey: boolean
}

export const LLM_PROVIDER_PRESETS: Record<LLMProvider, ProviderPresetMeta> = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-v4-flash',
    models: ['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner'],
    envKey: 'DEEPSEEK_API_KEY',
    requiresKey: true
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    models: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'o4-mini'],
    envKey: 'OPENAI_API_KEY',
    requiresKey: true
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    envKey: 'GEMINI_API_KEY',
    requiresKey: true
  },
  claude: {
    id: 'claude',
    label: 'Claude',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219', 'claude-3-5-haiku-20241022'],
    envKey: 'ANTHROPIC_API_KEY',
    requiresKey: true
  },
  glm: {
    id: 'glm',
    label: '智谱 GLM',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-plus',
    models: ['glm-4-plus', 'glm-4-air', 'glm-4-flash'],
    envKey: 'GLM_API_KEY',
    requiresKey: true
  },
  qwen: {
    id: 'qwen',
    label: '通义千问',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    models: ['qwen-plus', 'qwen-max', 'qwen-turbo'],
    envKey: 'DASHSCOPE_API_KEY',
    requiresKey: true
  },
  local: {
    id: 'local',
    label: '本地模型',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: '',
    models: [],
    requiresKey: false
  },
  custom: {
    id: 'custom',
    label: '自定义 API',
    defaultBaseUrl: '',
    defaultModel: '',
    models: [],
    requiresKey: true
  },
  'codex-cli': {
    id: 'codex-cli',
    label: 'Codex CLI',
    defaultBaseUrl: '',
    defaultModel: 'gpt-5',
    models: ['gpt-5', 'o4-mini'],
    requiresKey: false
  }
}

export const ALL_PROVIDER_IDS = Object.keys(LLM_PROVIDER_PRESETS) as LLMProvider[]

interface StoredProviderEntry {
  apiKeyEncrypted?: string
  apiKeyPlain?: string
  baseUrl?: string
  model?: string
}

interface StoredConfigFile {
  schemaVersion: number
  activeProvider: LLMProvider
  providers: Partial<Record<LLMProvider, StoredProviderEntry>>
}

export interface ProviderPublicEntry {
  id: LLMProvider
  label: string
  hasKey: boolean
  keyPreview: string
  fromEnv: boolean
  baseUrl: string
  defaultBaseUrl: string
  model: string
  defaultModel: string
  models: string[]
  requiresKey: boolean
}

export interface ProvidersPublicConfig {
  activeProvider: LLMProvider
  isPackaged: boolean
  providers: Record<LLMProvider, ProviderPublicEntry>
}

export interface ProviderUpdatePatch {
  activeProvider?: LLMProvider
  providerId?: LLMProvider
  apiKey?: string
  clearApiKey?: boolean
  baseUrl?: string
  model?: string
}

export interface LocalScannedModel {
  id: string
  label: string
  source: string
  baseUrl: string
}

export interface LocalScanResult {
  models: LocalScannedModel[]
  scannedSources: string[]
}

let devEnvCache: Record<string, string> | null = null

/** 仅开发模式 (!app.isPackaged) 允许读取项目根目录 .env，打包后绝不读取或内置任何开发 Key */
export function loadDevEnvSync(): Record<string, string> {
  if (app.isPackaged) return {}
  if (devEnvCache) return devEnvCache

  const env: Record<string, string> = {}
  try {
    const envPath = join(process.cwd(), '.env')
    if (existsSync(envPath)) {
      const raw = readFileSync(envPath, 'utf8')
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eq = trimmed.indexOf('=')
        if (eq < 0) continue
        const key = trimmed.slice(0, eq).trim()
        let value = trimmed.slice(eq + 1).trim()
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1)
        }
        env[key] = value
      }
    }
  } catch {
    /* ignore */
  }
  devEnvCache = env
  return env
}

function getDevEnvKey(provider: LLMProvider): string {
  if (app.isPackaged) return ''
  const envName = LLM_PROVIDER_PRESETS[provider]?.envKey
  if (!envName) return ''
  const fromProcess = process.env[envName]?.trim()
  if (fromProcess) return fromProcess
  return loadDevEnvSync()[envName]?.trim() || ''
}

function maskApiKey(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 8) return '••••'
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`
}

function encryptKey(plain: string): { apiKeyEncrypted?: string; apiKeyPlain?: string } {
  const trimmed = plain.trim()
  if (!trimmed) return {}
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return { apiKeyEncrypted: safeStorage.encryptString(trimmed).toString('base64') }
    }
  } catch {
    /* fallback below */
  }
  return { apiKeyPlain: trimmed }
}

function decryptKey(entry?: StoredProviderEntry): string {
  if (!entry) return ''
  if (entry.apiKeyEncrypted) {
    try {
      if (safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(entry.apiKeyEncrypted, 'base64')).trim()
      }
    } catch {
      return ''
    }
  }
  return String(entry.apiKeyPlain || '').trim()
}

export function normalizeChatEndpoint(baseUrl: string, isAnthropicNative = false): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  if (!clean) return ''
  if (isAnthropicNative) {
    if (clean.endsWith('/messages')) return clean
    return `${clean}/messages`
  }
  if (clean.endsWith('/chat/completions')) return clean
  return `${clean}/chat/completions`
}

class LlmProviderConfigStore {
  private filePath: string | null = null
  private data: StoredConfigFile | null = null

  private ensureLoaded(): StoredConfigFile {
    if (this.data) return this.data
    this.filePath = join(app.getPath('userData'), 'llm-providers.json')
    const fallback: StoredConfigFile = {
      schemaVersion: 1,
      activeProvider: 'deepseek',
      providers: {}
    }
    if (!existsSync(this.filePath)) {
      this.data = fallback
      return this.data
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<StoredConfigFile>
      const active = ALL_PROVIDER_IDS.includes(parsed.activeProvider as LLMProvider)
        ? (parsed.activeProvider as LLMProvider)
        : 'deepseek'
      this.data = {
        schemaVersion: 1,
        activeProvider: active,
        providers: parsed.providers && typeof parsed.providers === 'object' ? parsed.providers : {}
      }
    } catch {
      this.data = fallback
    }
    return this.data
  }

  private save(): void {
    if (!this.filePath || !this.data) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8')
    } catch (err) {
      console.error('[LLM Config] Failed to save provider config:', err)
    }
  }

  getPublicConfig(): ProvidersPublicConfig {
    const data = this.ensureLoaded()
    const providers = {} as Record<LLMProvider, ProviderPublicEntry>

    for (const id of ALL_PROVIDER_IDS) {
      const meta = LLM_PROVIDER_PRESETS[id]
      const stored = data.providers[id]
      const savedKey = decryptKey(stored)
      const envKey = !savedKey ? getDevEnvKey(id) : ''
      const fromEnv = Boolean(!savedKey && envKey)

      providers[id] = {
        id,
        label: meta.label,
        hasKey: Boolean(savedKey || envKey),
        keyPreview: savedKey ? maskApiKey(savedKey) : fromEnv ? '开发模式 .env' : '',
        fromEnv,
        baseUrl: stored?.baseUrl || meta.defaultBaseUrl,
        defaultBaseUrl: meta.defaultBaseUrl,
        model: stored?.model || meta.defaultModel,
        defaultModel: meta.defaultModel,
        models: meta.models,
        requiresKey: meta.requiresKey
      }
    }

    return {
      activeProvider: data.activeProvider,
      isPackaged: app.isPackaged,
      providers
    }
  }

  resolveRuntimeCredentials(
    provider: LLMProvider,
    overrides?: { apiKey?: string; apiBase?: string; model?: string }
  ): { apiKey: string; baseUrl: string; model: string } {
    const data = this.ensureLoaded()
    const meta = LLM_PROVIDER_PRESETS[provider] || LLM_PROVIDER_PRESETS.deepseek
    const stored = data.providers[provider]

    const apiKey =
      overrides?.apiKey?.trim() || decryptKey(stored) || getDevEnvKey(provider) || ''
    const baseUrl = overrides?.apiBase?.trim() || stored?.baseUrl?.trim() || meta.defaultBaseUrl
    const model = overrides?.model?.trim() || stored?.model?.trim() || meta.defaultModel

    return { apiKey, baseUrl, model }
  }

  update(patch: ProviderUpdatePatch): ProvidersPublicConfig {
    const data = this.ensureLoaded()

    if (patch.activeProvider && ALL_PROVIDER_IDS.includes(patch.activeProvider)) {
      data.activeProvider = patch.activeProvider
    }

    if (patch.providerId && ALL_PROVIDER_IDS.includes(patch.providerId)) {
      const pid = patch.providerId
      const current: StoredProviderEntry = { ...(data.providers[pid] || {}) }

      if (patch.clearApiKey) {
        delete current.apiKeyEncrypted
        delete current.apiKeyPlain
      } else if (patch.apiKey !== undefined && patch.apiKey.trim()) {
        delete current.apiKeyEncrypted
        delete current.apiKeyPlain
        Object.assign(current, encryptKey(patch.apiKey))
      }

      if (patch.baseUrl !== undefined) {
        current.baseUrl = patch.baseUrl.trim()
      }
      if (patch.model !== undefined) {
        current.model = patch.model.trim()
      }

      data.providers[pid] = current
    }

    this.save()
    return this.getPublicConfig()
  }
}

export const llmConfigStore = new LlmProviderConfigStore()

export interface EstimatedCostResult {
  estimatedCost: number
  currency: 'CNY' | 'USD' | 'FREE'
}

/**
 * 基于主流 API 公开参考单价估算本次分析费用（按百万 Token 计费，仅供参考）
 */
export function estimateLlmCost(
  provider: LLMProvider,
  model: string,
  inputTokens: number,
  outputTokens: number,
  cacheHitTokens = 0
): EstimatedCostResult {
  if (provider === 'local' || provider === 'codex-cli') {
    return { estimatedCost: 0, currency: 'FREE' }
  }

  const m = (model || '').toLowerCase()
  const nonCachedInput = Math.max(0, inputTokens - cacheHitTokens)

  // [inputPer1M, cacheHitPer1M, outputPer1M, currency]
  let inRate = 2
  let cacheRate = 0.5
  let outRate = 8
  let currency: 'CNY' | 'USD' = 'CNY'

  if (provider === 'deepseek') {
    currency = 'CNY'
    if (m.includes('flash')) {
      inRate = 1.0; cacheRate = 0.02; outRate = 2.0
    } else if (m.includes('pro') || m.includes('reasoner') || m.includes('r1')) {
      inRate = 4.0; cacheRate = 1.0; outRate = 16.0
    } else {
      inRate = 1.0; cacheRate = 0.02; outRate = 2.0
    }
  } else if (provider === 'glm') {
    currency = 'CNY'
    if (m.includes('flash')) { inRate = 0.1; cacheRate = 0.1; outRate = 0.1 }
    else if (m.includes('air')) { inRate = 1; cacheRate = 0.5; outRate = 1 }
    else { inRate = 5; cacheRate = 2.5; outRate = 5 }
  } else if (provider === 'qwen') {
    currency = 'CNY'
    if (m.includes('turbo')) { inRate = 0.3; cacheRate = 0.15; outRate = 0.6 }
    else if (m.includes('max')) { inRate = 2.4; cacheRate = 1.2; outRate = 9.6 }
    else { inRate = 0.8; cacheRate = 0.4; outRate = 2 }
  } else if (provider === 'openai') {
    currency = 'USD'
    if (m.includes('mini')) { inRate = 0.4; cacheRate = 0.1; outRate = 1.6 }
    else if (m.includes('4o')) { inRate = 2.5; cacheRate = 1.25; outRate = 10 }
    else { inRate = 2; cacheRate = 0.5; outRate = 8 }
  } else if (provider === 'gemini') {
    currency = 'USD'
    if (m.includes('pro')) { inRate = 1.25; cacheRate = 0.31; outRate = 10 }
    else { inRate = 0.15; cacheRate = 0.04; outRate = 0.6 }
  } else if (provider === 'claude') {
    currency = 'USD'
    if (m.includes('haiku')) { inRate = 0.8; cacheRate = 0.08; outRate = 4 }
    else { inRate = 3; cacheRate = 0.3; outRate = 15 }
  } else {
    currency = 'USD'
    inRate = 1; cacheRate = 0.5; outRate = 3
  }

  const cost =
    (nonCachedInput / 1_000_000) * inRate +
    (cacheHitTokens / 1_000_000) * cacheRate +
    (outputTokens / 1_000_000) * outRate

  return { estimatedCost: cost, currency }
}

/**
 * 扫描本机常见本地大模型服务（不依赖 LM Studio）：
 * Ollama (:11434) / llama.cpp (:8080) / LM Studio (:1234) / vLLM/LocalAI (:8000) + 可选自定义本地地址
 */
export async function scanLocalLlmModels(customBaseUrl?: string): Promise<LocalScanResult> {
  const probes: Array<{
    source: string
    probeUrl: string
    baseUrl: string
    kind: 'ollama' | 'openai'
  }> = [
    {
      source: 'Ollama',
      probeUrl: 'http://127.0.0.1:11434/api/tags',
      baseUrl: 'http://127.0.0.1:11434/v1',
      kind: 'ollama'
    },
    {
      source: 'llama.cpp',
      probeUrl: 'http://127.0.0.1:8080/v1/models',
      baseUrl: 'http://127.0.0.1:8080/v1',
      kind: 'openai'
    },
    {
      source: 'LM Studio',
      probeUrl: 'http://127.0.0.1:1234/v1/models',
      baseUrl: 'http://127.0.0.1:1234/v1',
      kind: 'openai'
    },
    {
      source: 'vLLM/LocalAI',
      probeUrl: 'http://127.0.0.1:8000/v1/models',
      baseUrl: 'http://127.0.0.1:8000/v1',
      kind: 'openai'
    }
  ]

  const trimmedCustom = customBaseUrl?.trim().replace(/\/+$/, '')
  if (trimmedCustom && !probes.some((p) => p.baseUrl === trimmedCustom)) {
    const modelsUrl = trimmedCustom.endsWith('/models')
      ? trimmedCustom
      : trimmedCustom.endsWith('/v1')
        ? `${trimmedCustom}/models`
        : `${trimmedCustom}/v1/models`
    probes.unshift({
      source: 'Custom',
      probeUrl: modelsUrl,
      baseUrl: trimmedCustom,
      kind: 'openai'
    })
  }

  const results: LocalScannedModel[] = []
  const scannedSources: string[] = []

  await Promise.all(
    probes.map(async (probe) => {
      scannedSources.push(probe.source)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 1600)
      try {
        const res = await fetch(probe.probeUrl, { signal: controller.signal })
        if (!res.ok) return
        const json = (await res.json()) as any

        if (probe.kind === 'ollama' && Array.isArray(json?.models)) {
          for (const m of json.models) {
            const name = String(m?.name || m?.model || '').trim()
            if (!name) continue
            results.push({
              id: name,
              label: `[Ollama] ${name}`,
              source: probe.source,
              baseUrl: probe.baseUrl
            })
          }
        } else if (Array.isArray(json?.data)) {
          for (const m of json.data) {
            const id = String(m?.id || '').trim()
            if (!id) continue
            results.push({
              id,
              label: `[${probe.source}] ${id}`,
              source: probe.source,
              baseUrl: probe.baseUrl
            })
          }
        }
      } catch {
        /* service not running on this port */
      } finally {
        clearTimeout(timer)
      }
    })
  )

  // Deduplicate by baseUrl + id
  const seen = new Set<string>()
  const unique = results.filter((item) => {
    const key = `${item.baseUrl}::${item.id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  return { models: unique, scannedSources }
}
