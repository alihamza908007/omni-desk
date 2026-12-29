import type { OmniMessage, OmniRequest } from './types'

export const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL?.replace(/\/+$/, '') || 'http://localhost:11434'
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'lfm3-omni:2b'
export const OLLAMA_TTS_MODEL = process.env.OLLAMA_TTS_MODEL || 'phonon:40m-multilingual'
export const OLLAMA_TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS || 120_000)
const TTS_VOICE = process.env.TTS_VOICE || 'default'

export class OllamaError extends Error {
  status?: number

  constructor(message: string, status = 502) {
    super(message)
    this.name = 'OllamaError'
    this.status = status
  }
}

export const OMNICOPilot_SYSTEM_PROMPT =
  'You are Omni-Desk, a real-time voice and vision co-pilot running a single local omni-modal model. ' +
  'You receive screen frames and microphone audio together with user intent. Answer concisely, ' +
  'in plain language, and directly help the user with what they are doing. Use the screen context ' +
  'whenever it is relevant, and confirm when you cannot see or hear something clearly.'

export interface HealthCheckResult {
  status: 'online' | 'offline'
  model: string
  latencyMs?: number
}

export async function checkOllamaHealth(signal?: AbortSignal): Promise<HealthCheckResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5_000)
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/tags`, {
      signal: signal ?? controller.signal,
      cache: 'no-store',
    })
    if (!res.ok) {
      return { status: 'offline', model: OLLAMA_MODEL }
    }
    const data = (await res.json().catch(() => null)) as { models?: Array<{ name?: string }> } | null
    const models = Array.isArray(data?.models) ? data.models : []
    const active = models.find((m) => m?.name === OLLAMA_MODEL) ?? models[0]
    return { status: 'online', model: active?.name ?? OLLAMA_MODEL, latencyMs: undefined }
  } catch {
    return { status: 'offline', model: OLLAMA_MODEL }
  } finally {
    clearTimeout(timer)
  }
}

export interface ChatStreamParams {
  model?: string
  messages: OmniMessage[]
  signal?: AbortSignal
  onToken?: (delta: string) => void
}

/**
 * Streams tokens from the Ollama `/api/chat` multimodal endpoint as an async
 * generator of incremental text deltas.
 */
export async function* streamOllamaChat({
  model = OLLAMA_MODEL,
  messages,
  signal,
  onToken,
}: ChatStreamParams): AsyncGenerator<string> {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, stream: true }),
    signal,
  })

  if (!res.ok || !res.body) {
    throw new OllamaError(`Ollama chat failed with status ${res.status}`, !res.ok ? res.status : 502)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        let json: { message?: { content?: string }; done?: boolean }
        try {
          json = JSON.parse(trimmed) as typeof json
        } catch {
          continue
        }
        const delta = json?.message?.content
        if (delta) {
          onToken?.(delta)
          yield delta
        }
        if (json?.done) return
      }
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      /* stream already closed */
    }
  }
}

export interface SpeechResult {
  audioBase64: string
  mimeType: string
}

export async function synthesizeSpeech({
  text,
  signal,
}: {
  text: string
  signal?: AbortSignal
}): Promise<SpeechResult> {
  // Strip common Markdown formatting so the TTS model reads clean prose.
  const spoken = stripMarkdown(text)
  const res = await fetch(`${OLLAMA_BASE_URL}/v1/audio/speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: OLLAMA_TTS_MODEL,
      input: spoken,
      voice: TTS_VOICE,
      response_format: 'wav',
    }),
    signal,
  })

  if (!res.ok || !res.body) {
    throw new OllamaError(`Ollama speech synthesis failed with status ${res.status}`, !res.ok ? res.status : 502)
  }

  const arrayBuffer = await res.arrayBuffer()
  const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/wav'
  const audioBase64 = Buffer.from(arrayBuffer).toString('base64')
  return { audioBase64, mimeType }
}

function stripMarkdown(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

const MAX_FRAMES = 8

/**
 * Builds the unified omni-modal payload: a single user turn containing text
 * intent + screen frame images + microphone audio.
 */
export function buildOmniMessages(payload: Partial<OmniRequest>): OmniMessage[] {
  const images: string[] = []
  for (const frame of payload.frames ?? []) {
    const raw = frame?.dataUrl || frame?.jpeg
    if (!raw) continue
    const dataUrl = raw.startsWith('data:') ? raw : `data:image/jpeg;base64,${raw}`
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
    if (!base64 || images.length >= MAX_FRAMES) continue
    images.push(base64)
  }

  const userContent =
    payload.text?.trim() ||
    'The user is currently sharing their screen. Listen to what they are doing and respond helpfully.'

  const userMessage: OmniMessage = { role: 'user', content: userContent }
  if (images.length > 0) {
    userMessage.images = images
  }
  if (payload.audio?.data) {
    userMessage.audio = {
      data: payload.audio.data,
      format: payload.audio.format ?? 'pcm16',
      sampleRate: payload.audio.sampleRate ?? 16_000,
      channels: payload.audio.channels ?? 1,
      durationMs: payload.audio.durationMs ?? 0,
    }
  }

  return [
    { role: 'system', content: OMNICOPilot_SYSTEM_PROMPT },
    userMessage,
  ]
}
