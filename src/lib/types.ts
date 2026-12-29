export interface OmniFrameInput {
  id?: string
  timestampMs?: number
  /** Base64-encoded JPEG frame, with or without a `data:` prefix. */
  dataUrl?: string
  /** Raw base64 JPEG payload. */
  jpeg?: string
}

export interface OmniAudioInput {
  /** Base64-encoded PCM audio buffer captured from the microphone. */
  data?: string
  format?: string
  sampleRate?: number
  channels?: number
  durationMs?: number
}

export interface OmniRequest {
  frames?: OmniFrameInput[]
  audio?: OmniAudioInput
  text?: string
  model?: string
  stream?: boolean
}

export interface OmniMessage {
  role: 'system' | 'user' | 'assistant'
  content?: string
  images?: string[]
  audio?: Record<string, unknown>
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  streaming?: boolean
  audioBase64?: string | null
  error?: boolean
}

export interface ScreenFrame {
  timestampMs: number
  dataUrl: string
}

export interface AudioBufferPayload {
  data: string
  format: string
  sampleRate: number
  channels: number
  durationMs: number
}

export type ConnectionStatus = 'online' | 'offline'
export type SessionStatus = 'idle' | 'listening' | 'processing' | 'speaking' | 'error'
