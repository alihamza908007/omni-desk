'use client'

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'

export interface AudioResponseStreamHandle {
  play: () => void
  pause: () => void
  stop: () => void
}

interface AudioResponseStreamProps {
  /** Base64-encoded audio payload of the latest assistant response. */
  audioBase64: string | null
  /** Fallback text to speak via the Web Speech API when no audio payload exists. */
  text?: string | null
  mimeType?: string
  autoPlay?: boolean
  onEnded?: () => void
  onPlayStateChange?: (playing: boolean) => void
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

/**
 * Live speech playback for Omni-Desk responses. Consumes the base64 audio
 * payload produced by the local TTS stage and streams it through a hidden
 * HTMLAudioElement, exposing imperative play/pause/stop controls.
 */
export const AudioResponseStream = forwardRef<
  AudioResponseStreamHandle,
  AudioResponseStreamProps
>(function AudioResponseStream(
  { audioBase64, text = null, mimeType = 'audio/mpeg', autoPlay = true, onEnded, onPlayStateChange },
  ref,
) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)

  const onEndedRef = useRef(onEnded)
  const onPlayStateChangeRef = useRef(onPlayStateChange)

  useEffect(() => {
    onEndedRef.current = onEnded
  }, [onEnded])

  useEffect(() => {
    onPlayStateChangeRef.current = onPlayStateChange
  }, [onPlayStateChange])

  const stop = useCallback(() => {
    const el = audioRef.current
    if (el) {
      el.pause()
      el.currentTime = 0
    }
    setIsPlaying(false)
  }, [])

  const play = useCallback(() => {
    const el = audioRef.current
    if (!el) return
    void el.play().catch(() => undefined)
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      play,
      pause: () => {
        audioRef.current?.pause()
      },
      stop,
    }),
    [play, stop],
  )

  useEffect(() => {
    const el = audioRef.current
    if (!el) return

    if (!audioBase64) {
      el.pause()
      el.currentTime = 0
      return
    }

    const bytes = base64ToBytes(audioBase64)
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType })
    const url = URL.createObjectURL(blob)
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
    }
    objectUrlRef.current = url
    el.src = url
    el.playbackRate = 1
    if (autoPlay) {
      void el.play().catch(() => undefined)
    }
  }, [audioBase64, autoPlay, mimeType])

  useEffect(
    () => () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel()
      }
    },
    [],
  )

  useEffect(() => {
    if (audioBase64) return
    if (!text || !autoPlay) return
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return

    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utteranceRef.current = utterance
    utterance.onstart = () => {
      setIsPlaying(true)
      onPlayStateChangeRef.current?.(true)
    }
    utterance.onend = () => {
      setIsPlaying(false)
      onPlayStateChangeRef.current?.(false)
      onEndedRef.current?.()
    }
    utterance.onerror = () => {
      setIsPlaying(false)
      onPlayStateChangeRef.current?.(false)
    }
    window.speechSynthesis.speak(utterance)

    return () => {
      window.speechSynthesis.cancel()
      utteranceRef.current = null
    }
  }, [audioBase64, text, autoPlay])

  const handlePlay = useCallback(() => {
    setIsPlaying(true)
    onPlayStateChangeRef.current?.(true)
  }, [])

  const handlePause = useCallback(() => {
    setIsPlaying(false)
    onPlayStateChangeRef.current?.(false)
  }, [])

  const handleEnded = useCallback(() => {
    setIsPlaying(false)
    onEndedRef.current?.()
  }, [])

  return (
    <audio
      ref={audioRef}
      className="h-0 w-0 opacity-0"
      playsInline
      preload="auto"
      onPlay={handlePlay}
      onPause={handlePause}
      onEnded={handleEnded}
    />
  )
})
