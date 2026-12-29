'use client'

import { useCallback, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { FileAudio, FileImage, FileVideo, Link2, Loader2, UploadCloud, X } from 'lucide-react'

interface MediaUploaderProps {
  onSubmit: (formData: FormData) => void
  disabled?: boolean
}

const ACCEPTED = 'image/png,image/jpeg,image/webp,video/mp4,video/quicktime,audio/mpeg,audio/wav,audio/mp3,audio/ogg'
const MAX_FILE_BYTES = 25 * 1024 * 1024

function fileIcon(type: string) {
  if (type.startsWith('image/')) return <FileImage className="h-4 w-4" />
  if (type.startsWith('video/')) return <FileVideo className="h-4 w-4" />
  if (type.startsWith('audio/')) return <FileAudio className="h-4 w-4" />
  return <UploadCloud className="h-4 w-4" />
}

async function extractVideoFrames(file: File, count = 4): Promise<string[]> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.src = url
    video.muted = true
    video.playsInline = true
    video.preload = 'metadata'

    video.onloadedmetadata = async () => {
      const duration = video.duration && isFinite(video.duration) ? video.duration : 1
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      const frames: string[] = []
      if (!ctx) {
        URL.revokeObjectURL(url)
        resolve([])
        return
      }
      for (let i = 0; i < count; i += 1) {
        const t = (duration / (count + 1)) * (i + 1)
        video.currentTime = Math.min(Math.max(t, 0), Math.max(duration - 0.1, 0))
        await new Promise<void>((r) => {
          const handler = () => {
            video.removeEventListener('seeked', handler)
            r()
          }
          video.addEventListener('seeked', handler)
        })
        const width = Math.min(640, video.videoWidth || 640)
        const height = Math.round(width * ((video.videoHeight || 360) / (video.videoWidth || 640)))
        canvas.width = width
        canvas.height = height
        ctx.drawImage(video, 0, 0, width, height)
        try {
          frames.push(canvas.toDataURL('image/jpeg', 0.7))
        } catch {
          /* ignore frame */
        }
      }
      URL.revokeObjectURL(url)
      resolve(frames)
    }

    video.onerror = () => {
      URL.revokeObjectURL(url)
      resolve([])
    }
  })
}

export function MediaUploader({ onSubmit, disabled = false }: MediaUploaderProps) {
  const [tab, setTab] = useState<'upload' | 'link'>('upload')
  const [files, setFiles] = useState<File[]>([])
  const [link, setLink] = useState('')
  const [prompt, setPrompt] = useState('')
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [extracting, setExtracting] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const addFiles = useCallback(async (incoming: File[]) => {
    setError(null)
    const accepted: File[] = []
    for (const file of incoming) {
      if (file.size > MAX_FILE_BYTES) {
        setError(`${file.name} is larger than 25 MB`)
        continue
      }
      accepted.push(file)
    }
    setFiles((prev) => {
      const names = new Set(prev.map((f) => f.name + f.size))
      return [...prev, ...accepted.filter((f) => !names.has(f.name + f.size))]
    })
  }, [])

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault()
      setDragging(false)
      if (disabled) return
      const dropped = Array.from(event.dataTransfer.files || [])
      void addFiles(dropped)
    },
    [addFiles, disabled],
  )

  const handleRemove = useCallback((index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index))
  }, [])

  const handleSubmit = useCallback(async () => {
    setError(null)
    if (tab === 'upload' && files.length === 0) {
      setError('Add at least one file')
      return
    }
    if (tab === 'link' && !link.trim()) {
      setError('Paste a link to analyze')
      return
    }

    setExtracting(true)
    let frames: string[] = []
    try {
      const videoFiles = files.filter((f) => f.type.startsWith('video/'))
      for (const vf of videoFiles) {
        const extracted = await extractVideoFrames(vf)
        frames = frames.concat(extracted)
      }
    } finally {
      setExtracting(false)
    }

    const formData = new FormData()
    if (tab === 'upload') {
      for (const file of files) formData.append('files', file)
    } else {
      formData.append('link', link.trim())
    }
    formData.append('prompt', prompt.trim())
    formData.append('frames', JSON.stringify(frames))
    onSubmit(formData)
  }, [files, link, prompt, tab, onSubmit])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab('upload')}
          className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
            tab === 'upload' ? 'bg-ai text-ai-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
          }`}
        >
          Upload files
        </button>
        <button
          type="button"
          onClick={() => setTab('link')}
          className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
            tab === 'link' ? 'bg-ai text-ai-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
          }`}
        >
          Paste link
        </button>
      </div>

      {tab === 'upload' ? (
        <div
          onDragOver={(event) => {
            event.preventDefault()
            if (!disabled) setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
            dragging ? 'border-ai bg-ai/5' : 'border-border bg-background'
          } ${disabled ? 'opacity-50' : ''}`}
        >
          <UploadCloud className="h-8 w-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            Drag & drop images, videos or audio here, or
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={disabled}
              className="ml-1 font-medium text-ai hover:underline disabled:cursor-not-allowed"
            >
              browse
            </button>
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPTED}
            className="hidden"
            disabled={disabled}
            onChange={(event) => {
              const selected = Array.from(event.target.files || [])
              void addFiles(selected)
              event.target.value = ''
            }}
          />
          {files.length > 0 ? (
            <ul className="mt-2 w-full space-y-2">
              {files.map((file, index) => (
                <li
                  key={`${file.name}-${file.size}-${index}`}
                  className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2 text-xs"
                >
                  <span className="flex items-center gap-2 truncate">
                    {fileIcon(file.type)}
                    <span className="truncate">{file.name}</span>
                    <span className="text-muted-foreground">({Math.round(file.size / 1024)} KB)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemove(index)}
                    disabled={disabled}
                    className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed"
                    aria-label={`Remove ${file.name}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="link-input">
            Media or page URL
          </label>
          <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-3">
            <Link2 className="h-4 w-4 text-muted-foreground" />
            <input
              id="link-input"
              type="url"
              value={link}
              onChange={(event) => setLink(event.target.value)}
              disabled={disabled}
              placeholder="https://example.com/image-or-video"
              className="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <label className="text-xs font-medium text-muted-foreground" htmlFor="prompt-input">
          Instruction (optional)
        </label>
        <textarea
          id="prompt-input"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          disabled={disabled}
          rows={3}
          placeholder="e.g. Summarize this video and read it out loud"
          className="resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:border-ai"
        />
      </div>

      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      <button
        type="button"
        onClick={() => void handleSubmit()}
        disabled={disabled || extracting}
        className="inline-flex items-center justify-center gap-2 rounded-full bg-ai px-4 py-2.5 text-sm font-medium text-ai-foreground transition-colors hover:bg-ai/90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {disabled || extracting ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
        {extracting ? 'Extracting frames…' : disabled ? 'Processing…' : 'Analyze media'}
      </button>
    </div>
  )
}
