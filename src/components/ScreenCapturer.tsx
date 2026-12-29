'use client'

import { forwardRef, useCallback, useEffect, useRef, useState, useImperativeHandle } from 'react'
import { Loader2, Square } from 'lucide-react'
import type { AudioBufferPayload, ScreenFrame } from '@/lib/types'

const MAX_FRAME_WIDTH = 640
const FRAME_QUALITY = 0.72
const FRAME_INTERVAL_FALLBACK_MS = 500
const MAX_CAPTURE_LATENCY_MS = 120

export interface ScreenCapturerHandle {
  /** Stops the microphone and returns the captured PCM buffer (if any). */
  stopMic: () => AudioBufferPayload | null
  /** Stops the screen capture. */
  stopScreen: () => void
}

interface ScreenCapturerProps {
  /** Whether the user is sharing their screen. */
  screenActive: boolean
  /** Whether the microphone capture is live. */
  micActive: boolean
  onStreamsReady?: (streams: { screen: MediaStream | null; mic: MediaStream | null }) => void
  onError?: (error: Error) => void
  onFrame?: (frame: ScreenFrame) => void
  onMicLevel?: (level: number) => void
}

type VideoFrameCallbackSource = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (time: number) => void) => number
  cancelVideoFrameCallback?: (callbackId: number) => void
}

function encodePcm16ToBase64(chunks: Int16Array[], sampleRate: number): string {
  const total = chunks.reduce((acc, chunk) => acc + chunk.length, 0)
  const samples = new Int16Array(total)
  let offset = 0
  for (const chunk of chunks) {
    samples.set(chunk, offset)
    offset += chunk.length
  }
  const bytes = new Uint8Array(total * 2)
  for (let i = 0; i < total; i += 1) {
    const sample = samples[i]
    bytes[i * 2] = sample & 0xff
    bytes[i * 2 + 1] = (sample >> 8) & 0xff
  }
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    let slice = ''
    for (let j = i; j < Math.min(i + chunkSize, bytes.length); j += 1) {
      slice += String.fromCharCode(bytes[j])
    }
    binary += slice
  }
  return btoa(binary)
}

export const ScreenCapturer = forwardRef<ScreenCapturerHandle, ScreenCapturerProps>(function ScreenCapturer({
  screenActive,
  micActive,
  onStreamsReady,
  onError,
  onFrame,
  onMicLevel,
}: ScreenCapturerProps, ref) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const screenStreamRef = useRef<MediaStream | null>(null)
  const micStreamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const rafRef = useRef(0)
  const frameTimerRef = useRef<number | null>(null)
  const frameCbRef = useRef(0)
  const micRafRef = useRef(0)
  const scriptRef = useRef<ScriptProcessorNode | null>(null)
  const pcmChunksRef = useRef<Int16Array[]>([])
  const pcmDurationRef = useRef(0)
  const lastFrameSentRef = useRef(0)

  const [streamReady, setStreamReady] = useState(false)

  const onErrorRef = useRef(onError)
  const onFrameRef = useRef(onFrame)
  const onMicLevelRef = useRef(onMicLevel)
  const onStreamsReadyRef = useRef(onStreamsReady)

  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])
  useEffect(() => {
    onFrameRef.current = onFrame
  }, [onFrame])
  useEffect(() => {
    onMicLevelRef.current = onMicLevel
  }, [onMicLevel])
  useEffect(() => {
    onStreamsReadyRef.current = onStreamsReady
  }, [onStreamsReady])

  const captureScreenFrame = useCallback(() => {
    const video = videoRef.current
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!video || !canvas || !ctx) return
    if (video.videoWidth === 0 || video.videoHeight === 0) return

    const scale = Math.min(1, MAX_FRAME_WIDTH / video.videoWidth)
    const width = Math.max(2, Math.round(video.videoWidth * scale))
    const height = Math.max(2, Math.round(video.videoHeight * scale))
    canvas.width = width
    canvas.height = height
    ctx.drawImage(video, 0, 0, width, height)

    let dataUrl: string
    try {
      dataUrl = canvas.toDataURL('image/jpeg', FRAME_QUALITY)
    } catch {
      return
    }

    const now = Date.now()
    if (now - lastFrameSentRef.current < MAX_CAPTURE_LATENCY_MS) return
    lastFrameSentRef.current = now
    onFrameRef.current?.({ timestampMs: now, dataUrl })
  }, [])

  const scheduleFrameLoop = useCallback(() => {
    const video = videoRef.current as (HTMLVideoElement & VideoFrameCallbackSource) | null
    if (video && typeof video.requestVideoFrameCallback === 'function') {
      const callbackId = video.requestVideoFrameCallback(() => {
        captureScreenFrame()
        scheduleFrameLoop()
      })
      frameCbRef.current = callbackId
    } else {
      frameTimerRef.current = window.setInterval(captureScreenFrame, FRAME_INTERVAL_FALLBACK_MS)
    }
  }, [captureScreenFrame])

  const stopScreen = useCallback(() => {
    if (frameTimerRef.current !== null) {
      window.clearInterval(frameTimerRef.current)
      frameTimerRef.current = null
    }
    const video = videoRef.current as (HTMLVideoElement & VideoFrameCallbackSource) | null
    if (video && typeof video.cancelVideoFrameCallback === 'function') {
      video.cancelVideoFrameCallback(frameCbRef.current)
    }
    screenStreamRef.current?.getTracks().forEach((track) => track.stop())
    screenStreamRef.current = null
    if (video) video.srcObject = null
    setStreamReady(false)
  }, [])

  const startScreen = useCallback(async () => {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
    })
    screenStreamRef.current = stream
    const [track] = stream.getVideoTracks()
    if (!track) throw new Error('Screen capture did not return a video track')
    track.onended = () => {
      stopScreen()
      onErrorRef.current?.(new Error('Screen capture ended'))
    }
    const video = videoRef.current
    if (video) {
      video.srcObject = stream
      await video.play().catch(() => undefined)
    }
    setStreamReady(true)
    onStreamsReadyRef.current?.({ screen: stream, mic: micStreamRef.current })
    scheduleFrameLoop()
  }, [scheduleFrameLoop, stopScreen])

  const stopMicInternal = useCallback((): AudioBufferPayload | null => {
    cancelAnimationFrame(micRafRef.current)
    if (scriptRef.current) {
      scriptRef.current.onaudioprocess = null
      scriptRef.current.disconnect()
      scriptRef.current = null
    }
    micStreamRef.current?.getTracks().forEach((track) => track.stop())
    micStreamRef.current = null

    const ctx = audioCtxRef.current
    audioCtxRef.current = null
    if (ctx) {
      try {
        void ctx.close()
      } catch {
        /* already closed */
      }
    }
    cancelAnimationFrame(micRafRef.current)
    onMicLevelRef.current?.(0)

    let buffer: AudioBufferPayload | null = null
    if (pcmChunksRef.current.length > 0 && ctx) {
      const sampleRate = ctx.sampleRate || 16_000
      const data = encodePcm16ToBase64(pcmChunksRef.current, sampleRate)
      const durationMs = (pcmDurationRef.current / Math.max(1, sampleRate)) * 1000
      buffer = { data, format: 'pcm16', sampleRate, channels: 1, durationMs }
    }
    pcmChunksRef.current = []
    pcmDurationRef.current = 0
    return buffer
  }, [])

  const startMic = useCallback(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    micStreamRef.current = stream

    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioContextCtor) {
      throw new Error('Web Audio API is not supported in this browser')
    }
    const ctx = new AudioContextCtor()
    audioCtxRef.current = ctx

    const source = ctx.createMediaStreamSource(stream)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    source.connect(analyser)
    const levelGain = ctx.createGain()
    levelGain.gain.value = 0
    analyser.connect(levelGain)
    levelGain.connect(ctx.destination)
    const analyserData = new Uint8Array(analyser.frequencyBinCount)
    const tick = () => {
      analyser.getByteTimeDomainData(analyserData)
      let sum = 0
      for (let i = 0; i < analyserData.length; i += 1) {
        const value = (analyserData[i] - 128) / 128
        sum += value * value
      }
      const rms = Math.sqrt(sum / analyserData.length)
      onMicLevelRef.current?.(Math.min(1, rms * 3))
      micRafRef.current = requestAnimationFrame(tick)
    }
    micRafRef.current = requestAnimationFrame(tick)

    const audioContextWithProcessor = ctx as unknown as {
      createScriptProcessor?: (bufferSize: number, inputChannels: number, outputChannels: number) => ScriptProcessorNode
    }
    const processor = audioContextWithProcessor.createScriptProcessor?.(4096, 1, 1)
    if (processor) {
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        const channel = event.inputBuffer.getChannelData(0)
        const length = channel.length
        const int16 = new Int16Array(length)
        for (let i = 0; i < length; i += 1) {
          const sample = Math.max(-1, Math.min(1, channel[i]))
          int16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
        }
        pcmChunksRef.current.push(int16)
        pcmDurationRef.current += length
      }
      source.connect(processor)
      const processorGain = ctx.createGain()
      processorGain.gain.value = 0
      processor.connect(processorGain)
      processorGain.connect(ctx.destination)
      scriptRef.current = processor
    }

    onStreamsReadyRef.current?.({ screen: screenStreamRef.current, mic: stream })
  }, [])

  useEffect(() => {
    if (!screenActive) return
    let cancelled = false
    startScreen()
      .then(() => {
        if (!cancelled) setStreamReady(true)
      })
      .catch((error: Error) => {
        if (!cancelled) onErrorRef.current?.(error)
      })
    return () => {
      cancelled = true
      stopScreen()
    }
  }, [screenActive, startScreen, stopScreen])

  useEffect(() => {
    if (!micActive) return
    let cancelled = false
    startMic()
      .then(() => {
        /* mic ready */
      })
      .catch((error: Error) => {
        if (!cancelled) onErrorRef.current?.(error)
      })
    return () => {
      cancelled = true
      stopMicInternal()
    }
  }, [micActive, startMic, stopMicInternal])

  useEffect(
    () => () => {
      stopScreen()
      stopMicInternal()
    },
    [stopScreen, stopMicInternal],
  )

  useImperativeHandle(
    ref,
    () => ({
      stopMic: stopMicInternal,
      stopScreen,
    }),
    [stopMicInternal, stopScreen],
  )

  if (!screenActive) return null

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-border bg-black shadow-2xl">
      <video ref={videoRef} className="h-full w-full object-contain" muted playsInline autoPlay />
      <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-zinc-100 backdrop-blur-md">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-omni-pulse-ring rounded-full bg-red-500" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
        </span>
        Screen capture
      </div>
      <div className="absolute right-3 top-3">
        <button
          type="button"
          onClick={stopScreen}
          className="inline-flex items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-xs font-medium text-zinc-100 backdrop-blur-md transition-colors hover:bg-black/90"
        >
          <Square className="h-3 w-3" />
          Stop sharing
        </button>
      </div>
      {!streamReady && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-zinc-200">
          <Loader2 className="h-6 w-6 animate-spin" />
          <p className="text-sm">Starting screen capture…</p>
        </div>
      )}
    </div>
  )
})
