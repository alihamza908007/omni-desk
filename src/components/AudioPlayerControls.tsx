'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { Download, Pause, Play } from 'lucide-react'

interface AudioPlayerControlsProps {
  audioBase64: string | null
  mimeType?: string
  autoPlay?: boolean
  text?: string | null
}

function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

export function AudioPlayerControls({ audioBase64, mimeType = 'audio/mpeg', autoPlay = false, text = null }: AudioPlayerControlsProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [hasAudio, setHasAudio] = useState(false)

  useEffect(() => {
    const el = audioRef.current
    if (!el) return

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }

    if (!audioBase64) {
      el.removeAttribute('src')
      el.load()
      setIsPlaying(false)
      setCurrentTime(0)
      setDuration(0)
      setHasAudio(false)
      return
    }

    const binary = atob(audioBase64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType })
    const url = URL.createObjectURL(blob)
    objectUrlRef.current = url
    el.src = url
    el.load()
    setHasAudio(true)

    if (autoPlay) {
      void el.play().catch(() => undefined)
    }

    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
    }
  }, [audioBase64, mimeType, autoPlay])

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    const onPlay = () => setIsPlaying(true)
    const onPause = () => setIsPlaying(false)
    const onEnded = () => setIsPlaying(false)
    const onTimeUpdate = () => setCurrentTime(el.currentTime)
    const onLoadedMetadata = () => setDuration(el.duration || 0)
    const onDurationChange = () => setDuration(el.duration || 0)

    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('ended', onEnded)
    el.addEventListener('timeupdate', onTimeUpdate)
    el.addEventListener('loadedmetadata', onLoadedMetadata)
    el.addEventListener('durationchange', onDurationChange)

    return () => {
      el.removeEventListener('play', onPlay)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('ended', onEnded)
      el.removeEventListener('timeupdate', onTimeUpdate)
      el.removeEventListener('loadedmetadata', onLoadedMetadata)
      el.removeEventListener('durationchange', onDurationChange)
    }
  }, [])

  const togglePlay = useCallback(() => {
    const el = audioRef.current
    if (!el || !hasAudio) return
    if (el.paused) {
      void el.play().catch(() => undefined)
    } else {
      el.pause()
    }
  }, [hasAudio])

  const handleSeek = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const el = audioRef.current
      if (!el || !duration) return
      const rect = event.currentTarget.getBoundingClientRect()
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
      el.currentTime = ratio * duration
      setCurrentTime(el.currentTime)
    },
    [duration],
  )

  const [speaking, setSpeaking] = useState(false)
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const hasSpeech = !audioBase64 && !!text

  useEffect(() => {
    if (!hasSpeech || !autoPlay) return
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text as string)
    utteranceRef.current = utterance
    utterance.onstart = () => setSpeaking(true)
    utterance.onend = () => setSpeaking(false)
    utterance.onerror = () => setSpeaking(false)
    window.speechSynthesis.speak(utterance)
    return () => {
      window.speechSynthesis.cancel()
      utteranceRef.current = null
    }
  }, [hasSpeech, autoPlay, text])

  const toggleSpeech = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    if (speaking) {
      window.speechSynthesis.cancel()
      setSpeaking(false)
    } else if (text) {
      const utterance = new SpeechSynthesisUtterance(text)
      utteranceRef.current = utterance
      utterance.onstart = () => setSpeaking(true)
      utterance.onend = () => setSpeaking(false)
      utterance.onerror = () => setSpeaking(false)
      window.speechSynthesis.speak(utterance)
    }
  }, [speaking, text])

  if (hasSpeech) {
    return (
      <div className="rounded-xl border border-border bg-background p-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={toggleSpeech}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-ai text-ai-foreground transition-colors hover:bg-ai/90"
            aria-label={speaking ? 'Stop reading' : 'Read aloud'}
          >
            {speaking ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
          </button>
          <div className="flex-1">
            <p className="text-sm font-medium">Browser speech synthesis</p>
            <p className="text-xs text-muted-foreground">
              Local TTS unavailable — reading the summary aloud with the browser voice.
            </p>
          </div>
        </div>
      </div>
    )
  }

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0

  return (
    <div className="rounded-xl border border-border bg-background p-4">
      <audio ref={audioRef} className="hidden" preload="metadata" />

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!hasAudio}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-ai text-ai-foreground transition-colors hover:bg-ai/90 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
        </button>

        <div className="flex flex-1 flex-col gap-1">
          <div
            className="relative h-2 w-full cursor-pointer overflow-hidden rounded-full bg-muted"
            onClick={handleSeek}
            role="slider"
            aria-valuemin={0}
            aria-valuemax={duration}
            aria-valuenow={currentTime}
            tabIndex={0}
          >
            <div
              className="absolute left-0 top-0 h-full rounded-full bg-ai transition-[width] duration-100"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>

        {audioBase64 ? (
          <a
            href={`data:${mimeType};base64,${audioBase64}`}
            download="omni-desk-response.wav"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Download audio"
          >
            <Download className="h-4 w-4" />
          </a>
        ) : (
          <span className="flex h-11 w-11 items-center justify-center text-muted-foreground">
            <Download className="h-4 w-4 opacity-30" />
          </span>
        )}
      </div>

      {!hasAudio ? (
        <p className="mt-3 text-xs text-muted-foreground">No audio response yet. Run an analysis to generate speech.</p>
      ) : null}
    </div>
  )
}
