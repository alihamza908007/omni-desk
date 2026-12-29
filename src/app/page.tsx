'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioLines, Loader2, UploadCloud } from 'lucide-react'
import { AudioPlayerControls } from '@/components/AudioPlayerControls'
import { MediaUploader } from '@/components/MediaUploader'

export default function MediaStudioPage() {
  const [resultText, setResultText] = useState('')
  const [audioBase64, setAudioBase64] = useState<string | null>(null)
  const [audioMimeType, setAudioMimeType] = useState<string>('audio/mpeg')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [connection, setConnection] = useState<'online' | 'offline'>('offline')
  const [model, setModel] = useState('lfm3-omni:2b')

  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/omni')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('health check failed'))))
      .then((data: { status?: string; model?: string }) => {
        if (cancelled) return
        setConnection(data?.status === 'online' ? 'online' : 'offline')
        if (data?.model) setModel(data.model)
      })
      .catch(() => {
        if (!cancelled) setConnection('offline')
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [resultText])

  const handleProcess = useCallback(async (formData: FormData) => {
    setLoading(true)
    setError(null)
    setResultText('')
    setAudioBase64(null)

    try {
      const res = await fetch('/api/omni-process', { method: 'POST', body: formData })
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => '')
        throw new Error(text || `Request failed with status ${res.status}`)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let finished = false

      const readLoop = async (): Promise<void> => {
        while (!finished) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() ?? ''
          for (const line of lines) {
            const trimmed = line.trim()
            if (!trimmed.startsWith('data:')) continue
            const data = JSON.parse(trimmed.slice(5)) as {
              response?: string
              done?: boolean
              audioBase64?: string
              mimeType?: string
              error?: string
            }
            if (data.error) throw new Error(data.error)
            if (data.response) setResultText((prev) => prev + data.response)
            if (data.done) {
              finished = true
              if (data.audioBase64) {
                setAudioBase64(data.audioBase64)
                setAudioMimeType(data.mimeType || 'audio/mpeg')
              }
            }
          }
        }
      }
      await readLoop()
    } catch (err) {
      console.error('[Omni-Desk Media Studio] process failed', err)
      setError(err instanceof Error ? err.message : 'Failed to process media')
    } finally {
      setLoading(false)
    }
  }, [])

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-background text-foreground">
      <header className="flex items-center justify-between gap-4 border-b border-border bg-background/80 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-ai text-ai-foreground">
            <AudioLines className="h-5 w-5" />
          </div>
          <div className="leading-tight">
            <h1 className="text-base font-semibold tracking-tight">Omni-Desk Media Studio</h1>
            <p className="text-xs text-muted-foreground">Multimodal analysis with native speech output</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
              connection === 'online'
                ? 'border-success/40 bg-success/10 text-success'
                : 'border-destructive/40 bg-destructive/10 text-destructive'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${connection === 'online' ? 'bg-success' : 'bg-destructive'}`} />
            {connection === 'online' ? 'Ollama online' : 'Ollama offline'}
          </span>
          <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted-foreground">
            {model}
          </span>
        </div>
      </header>

      <main className="flex-1 overflow-hidden">
        <div className="grid h-full grid-cols-1 gap-4 p-4 lg:grid-cols-2">
          <section className="flex flex-col gap-4 overflow-y-auto rounded-2xl border border-border bg-surface/40 p-4">
            <div className="flex items-center gap-2">
              <UploadCloud className="h-5 w-5 text-ai" />
              <h2 className="text-sm font-semibold">Multimodal Input Hub</h2>
            </div>
            <MediaUploader onSubmit={handleProcess} disabled={loading} />
          </section>

          <section className="flex flex-col gap-4 overflow-hidden rounded-2xl border border-border bg-surface/40 p-4">
            <div className="flex items-center gap-2">
              <AudioLines className="h-5 w-5 text-ai" />
              <h2 className="text-sm font-semibold">Results</h2>
            </div>

            {error ? (
              <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            ) : null}

            <div className="flex min-h-0 flex-1 flex-col gap-4">
              <div
                ref={scrollRef}
                className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-border bg-background p-4"
              >
                {loading && !resultText ? (
                  <div className="flex h-full items-center justify-center gap-2 text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin" />
                    <span className="text-sm">Analyzing media…</span>
                  </div>
                ) : resultText ? (
                  <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-foreground">
                    {resultText}
                  </pre>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Upload media or paste a link, add an instruction, and run analysis. The text summary
                    and spoken response will appear here.
                  </p>
                )}
              </div>

              <AudioPlayerControls
                audioBase64={audioBase64}
                mimeType={audioMimeType}
                autoPlay
                text={loading ? null : resultText || null}
              />
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}
