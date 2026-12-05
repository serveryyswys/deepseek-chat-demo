import { create } from 'zustand'
import { API_ORIGIN, request } from '../api/client.js'
import { synthesize, transcribe, type TtsVoice } from '../api/speech.js'
import { onSettingsApplied } from '../settings.js'
import { noteSettingsChange } from '../sync/settingsSync.js'

/** 语音条目的协议：DeepSeek 原生工具接口，或 OpenAI 兼容的 audio 接口 */
export type SpeechProtocol = 'deepseek' | 'openai'

export type SpeechKind = 'tts' | 'asr'

export type SpeechEntry = {
  id: string
  kind: SpeechKind
  name: string
  protocol: SpeechProtocol
  /** 对话接口根地址，例如 https://api.openai.com/v1 */
  baseUrl: string
  model: string
  /** TTS 的音色 id；OpenAI 兼容用 alloy 这类名字，DeepSeek 用 stella / tide */
  voice: string
}

const STORE_KEY = 'chat-demo:spectrum-speech'
const KEY_PREFIX = 'chat-demo:spectrum-speech-key:'

type SpeechState = {
  entries: SpeechEntry[]
  activeTtsId: string | null
  activeAsrId: string | null
  seeded: boolean
}

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存生效
  }
}

const empty = (): SpeechState => ({
  entries: [],
  activeTtsId: null,
  activeAsrId: null,
  seeded: false,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const parseEntry = (value: unknown): SpeechEntry | null => {
  if (!isRecord(value)) {
    return null
  }
  const { id, kind, name, protocol, baseUrl, model, voice } = value
  if (typeof id !== 'string' || typeof name !== 'string') {
    return null
  }
  if (kind !== 'tts' && kind !== 'asr') {
    return null
  }
  return {
    id,
    kind,
    name,
    protocol: protocol === 'deepseek' ? 'deepseek' : 'openai',
    baseUrl: typeof baseUrl === 'string' ? baseUrl : '',
    model: typeof model === 'string' ? model : '',
    voice: typeof voice === 'string' ? voice : kind === 'tts' ? 'alloy' : '',
  }
}

const load = (): SpeechState => {
  const raw = read(STORE_KEY)
  if (!raw) {
    return empty()
  }
  try {
    const value = JSON.parse(raw) as unknown
    if (!isRecord(value)) {
      return empty()
    }
    const entries = Array.isArray(value.entries)
      ? value.entries.flatMap((item) => {
          const parsed = parseEntry(item)
          return parsed ? [parsed] : []
        })
      : []
    const active = (input: unknown, kind: SpeechKind) =>
      typeof input === 'string' && entries.some((item) => item.id === input && item.kind === kind)
        ? input
        : (entries.find((item) => item.kind === kind)?.id ?? null)
    return {
      entries,
      activeTtsId: active(value.activeTtsId, 'tts'),
      activeAsrId: active(value.activeAsrId, 'asr'),
      seeded: value.seeded === true,
    }
  } catch {
    return empty()
  }
}

export const useSpeech = create<SpeechState>(load)

onSettingsApplied(() => useSpeech.setState(load()))

const persist = () => {
  const { entries, activeTtsId, activeAsrId, seeded } = useSpeech.getState()
  write(STORE_KEY, JSON.stringify({ entries, activeTtsId, activeAsrId, seeded }))
  noteSettingsChange()
}

export const speechKey = (id: string): string => `${KEY_PREFIX}${id}`

export const readSpeechKey = (id: string): string => read(speechKey(id)) ?? ''

export const writeSpeechKey = (id: string, apiKey: string): void => {
  write(speechKey(id), apiKey || null)
}

/** 当前生效的 TTS / ASR 条目与它的密钥 */
export const activeSpeech = (kind: SpeechKind): { entry: SpeechEntry; apiKey: string } | null => {
  const state = useSpeech.getState()
  const id = kind === 'tts' ? state.activeTtsId : state.activeAsrId
  const entry =
    state.entries.find((item) => item.id === id && item.kind === kind) ??
    state.entries.find((item) => item.kind === kind)
  return entry ? { entry, apiKey: readSpeechKey(entry.id) } : null
}

export const addSpeech = (input: {
  kind: SpeechKind
  name?: string
  protocol?: SpeechProtocol
  baseUrl?: string
  model?: string
  voice?: string
  apiKey?: string
}): string => {
  const ids = new Set(useSpeech.getState().entries.map((item) => item.id))
  let id = `${input.kind}-${input.protocol ?? 'openai'}`
  let index = 2
  while (ids.has(id)) {
    id = `${input.kind}-${input.protocol ?? 'openai'}-${index}`
    index += 1
  }
  const entry: SpeechEntry = {
    id,
    kind: input.kind,
    name: input.name ?? (input.kind === 'tts' ? 'TTS' : 'ASR'),
    protocol: input.protocol ?? 'openai',
    baseUrl: input.baseUrl ?? '',
    model: input.model ?? '',
    voice: input.voice ?? (input.kind === 'tts' ? 'alloy' : ''),
  }
  useSpeech.setState((state) => ({
    entries: [...state.entries, entry],
    ...(input.kind === 'tts'
      ? { activeTtsId: state.activeTtsId ?? id }
      : { activeAsrId: state.activeAsrId ?? id }),
    seeded: true,
  }))
  if (input.apiKey) {
    writeSpeechKey(id, input.apiKey)
  }
  persist()
  return id
}

export const updateSpeech = (id: string, patch: Partial<Omit<SpeechEntry, 'id'>>): void => {
  useSpeech.setState((state) => ({
    entries: state.entries.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  }))
  persist()
}

export const removeSpeech = (id: string): void => {
  const state = useSpeech.getState()
  const entries = state.entries.filter((item) => item.id !== id)
  useSpeech.setState({
    entries,
    activeTtsId:
      state.activeTtsId === id
        ? (entries.find((item) => item.kind === 'tts')?.id ?? null)
        : state.activeTtsId,
    activeAsrId:
      state.activeAsrId === id
        ? (entries.find((item) => item.kind === 'asr')?.id ?? null)
        : state.activeAsrId,
  })
  write(speechKey(id), null)
  persist()
}

export const setActiveSpeech = (id: string): void => {
  const entry = useSpeech.getState().entries.find((item) => item.id === id)
  if (!entry) {
    return
  }
  useSpeech.setState(entry.kind === 'tts' ? { activeTtsId: id } : { activeAsrId: id })
  persist()
}

/** 首次按对话 API Key 建 DeepSeek TTS 与 ASR 两条，没有 Key 就留空表 */
export const seedSpeech = (apiKey: string | null): void => {
  const state = useSpeech.getState()
  if (state.seeded || apiKey === null || state.entries.length > 0) {
    return
  }
  for (const kind of ['tts', 'asr'] as const) {
    addSpeech({
      kind,
      name: kind === 'tts' ? 'DeepSeek TTS' : 'DeepSeek ASR',
      protocol: 'deepseek',
      baseUrl: API_ORIGIN,
      model: '',
      voice: kind === 'tts' ? 'stella' : '',
      apiKey,
    })
  }
}

const trimBase = (value: string): string => value.replace(/\/+$/, '')

/** 语音识别：DeepSeek 走 /v1/tools/asr，OpenAI 兼容走 /audio/transcriptions */
export const transcribeAudio = async (
  audio: Blob,
  fallbackKey: string,
  signal?: AbortSignal
): Promise<string> => {
  const active = activeSpeech('asr')
  if (!active || active.entry.protocol === 'deepseek') {
    return transcribe(active?.apiKey || fallbackKey, audio, signal)
  }
  const { entry, apiKey } = active
  const form = new FormData()
  form.append('file', audio, 'recording.wav')
  if (entry.model) {
    form.append('model', entry.model)
  }
  const response = await request(`${trimBase(entry.baseUrl)}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey || fallbackKey}` },
    body: form,
    signal,
  })
  const body = (await response.json()) as { text?: unknown }
  if (typeof body.text !== 'string') {
    throw new Error('语音识别返回了无法识别的内容')
  }
  return body.text
}

/** 语音合成：DeepSeek 走 /v1/tools/tts，OpenAI 兼容走 /audio/speech 并要 pcm 原始流 */
export const synthesizeText = async (
  text: string,
  fallbackKey: string,
  fallbackVoice: TtsVoice,
  signal: AbortSignal
): Promise<ReadableStream<Uint8Array>> => {
  const active = activeSpeech('tts')
  if (!active || active.entry.protocol === 'deepseek') {
    return synthesize(active?.apiKey || fallbackKey, text, fallbackVoice, signal)
  }
  const { entry, apiKey } = active
  const response = await request(`${trimBase(entry.baseUrl)}/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey || fallbackKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: entry.model || 'tts-1',
      input: text,
      voice: entry.voice || 'alloy',
      // 24kHz、16-bit 小端、单声道，与播放端的参数一致
      response_format: 'pcm',
    }),
    signal,
  })
  if (!response.body) {
    throw new Error('语音合成没有返回音频流')
  }
  return response.body
}
