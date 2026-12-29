import { NextRequest, NextResponse } from 'next/server'
import { OllamaError, OLLAMA_TIMEOUT_MS, streamOllamaChat, synthesizeSpeech } from '@/lib/ollama'
import type { OmniMessage } from '@/lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_FILE_BYTES = 25 * 1024 * 1024
const MAX_TOTAL_BYTES = 50 * 1024 * 1024

const OMNI_SYSTEM_PROMPT =
  'You are Omni-Desk Media Studio, a multimodal analyst. You receive images (including thumbnails and frames extracted from videos), ' +
  'audio tracks, links and user instructions. Analyze the provided media thoroughly, summarize key content, describe what is visible, ' +
  'and produce a clear, well-structured text response. Be helpful and concrete; never refuse to analyze media you can see. ' +
  'If you only have a thumbnail or a link, describe what you can infer and clearly state any limitation (for example, that you cannot ' +
  'watch the full video or generate new video clips). Do not claim you can create or edit video files.'

interface ParsedInput {
  prompt: string
  link?: string
  files: File[]
  frames: string[]
}

async function parseInput(req: NextRequest): Promise<ParsedInput> {
  const contentType = req.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    const body = (await req.json()) as { prompt?: string; link?: string; frames?: string[] }
    return {
      prompt: (body?.prompt || '').trim(),
      link: body?.link?.trim(),
      files: [],
      frames: Array.isArray(body?.frames) ? body.frames : [],
    }
  }

  const formData = await req.formData()
  const prompt = String(formData.get('prompt') || '').trim()
  const link = String(formData.get('link') || '').trim() || undefined
  const framesRaw = String(formData.get('frames') || '[]')
  let frames: string[] = []
  try {
    const parsed = JSON.parse(framesRaw)
    if (Array.isArray(parsed)) frames = parsed.filter((x) => typeof x === 'string')
  } catch {
    frames = []
  }
  const files = formData.getAll('files').filter((v): v is File => v instanceof File)
  return { prompt, link, files, frames }
}

function extractYouTubeId(url: string): string | null {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    if (host === 'youtu.be') {
      return u.pathname.slice(1).split('/')[0] || null
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (u.pathname === '/watch') return u.searchParams.get('v')
      const m = u.pathname.match(/^\/(embed|shorts|v)\/([^/?#]+)/)
      if (m) return m[2]
    }
    return null
  } catch {
    return null
  }
}

async function fetchAsBase64(url: string, timeoutMs = 8000): Promise<{ base64: string; mimeType: string } | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' })
    if (!res.ok) return null
    const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || 'application/octet-stream'
    if (!mimeType.startsWith('image/')) return null
    const buf = await res.arrayBuffer()
    if (buf.byteLength === 0 || buf.byteLength > MAX_FILE_BYTES) return null
    return { base64: Buffer.from(buf).toString('base64'), mimeType }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function resolveLink(link: string): Promise<{ images: string[]; description: string }> {
  const images: string[] = []
  const desc: string[] = []

  const ytId = extractYouTubeId(link)
  if (ytId) {
    desc.push(`YouTube video ID: ${ytId}`)
    // Fetch oEmbed metadata for title/author.
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(link)}&format=json`
      const oRes = await fetch(oembedUrl, { signal: AbortSignal.timeout(5000) })
      if (oRes.ok) {
        const meta = (await oRes.json()) as { title?: string; author_name?: string }
        if (meta?.title) desc.push(`Title: ${meta.title}`)
        if (meta?.author_name) desc.push(`Channel: ${meta.author_name}`)
      }
    } catch {
      /* metadata optional */
    }
    // Fetch the video thumbnail as a visual proxy.
    for (const thumb of [`https://img.youtube.com/vi/${ytId}/maxresdefault.jpg`, `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`]) {
      const result = await fetchAsBase64(thumb)
      if (result) {
        images.push(result.base64)
        break
      }
    }
    if (images.length === 0) desc.push('No thumbnail could be retrieved.')
    return { images, description: desc.join(' | ') }
  }

  // Generic link: try to fetch and treat images directly, or scrape og:image from HTML.
  try {
    const res = await fetch(link, { redirect: 'follow', signal: AbortSignal.timeout(8000) })
    if (res.ok) {
      const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || ''
      if (mimeType.startsWith('image/')) {
        const buf = await res.arrayBuffer()
        if (buf.byteLength > 0 && buf.byteLength <= MAX_FILE_BYTES) {
          images.push(Buffer.from(buf).toString('base64'))
          desc.push(`Direct image fetched (${mimeType})`)
        }
      } else if (mimeType.includes('text/html')) {
        const html = await res.text()
        const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i)
        if (titleMatch?.[1]) desc.push(`Page title: ${titleMatch[1].trim()}`)
        const ogMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
          || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)
        const ogImage = ogMatch?.[1]
        if (ogImage) {
          try {
            const absolute = new URL(ogImage, link).toString()
            const result = await fetchAsBase64(absolute)
            if (result) {
              images.push(result.base64)
              desc.push('Preview image fetched from page metadata')
            }
          } catch {
            /* ignore */
          }
        }
      } else {
        desc.push(`Linked resource content-type: ${mimeType || 'unknown'}`)
      }
    } else {
      desc.push(`Link returned HTTP ${res.status}`)
    }
  } catch (err) {
    desc.push(`Could not fetch link: ${err instanceof Error ? err.message : 'unknown error'}`)
  }

  return { images, description: desc.join(' | ') || 'No additional context retrieved.' }
}

function fileToBase64(file: File): Promise<string> {
  return file.arrayBuffer().then((buf) => Buffer.from(buf).toString('base64'))
}

export async function POST(req: NextRequest) {
  let input: ParsedInput
  try {
    input = await parseInput(req)
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const { prompt, link, files, frames } = input

  // Resolve links (YouTube thumbnails, direct images, page previews) into visual context.
  let linkImages: string[] = []
  let linkDescription = ''
  if (link) {
    const resolved = await resolveLink(link)
    linkImages = resolved.images
    linkDescription = resolved.description
  }

  let totalBytes = 0
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: `${file.name} exceeds 25 MB limit` }, { status: 413 })
    }
    totalBytes += file.size
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    return NextResponse.json({ error: 'Total upload size exceeds 50 MB' }, { status: 413 })
  }

  const images: string[] = []
  // Frames extracted client-side (e.g. from videos) are already data URLs.
  for (const frame of frames) {
    const base64 = frame.startsWith('data:') ? frame.slice(frame.indexOf(',') + 1) : frame
    if (base64) images.push(base64)
  }
  for (const img of linkImages) images.push(img)

  // audio handling removed – only image & video support

  const textParts: string[] = []
  if (prompt) textParts.push(`Instruction: ${prompt}`)
  if (link) {
    textParts.push(`Link to analyze: ${link}`)
    if (linkDescription) textParts.push(`Link context: ${linkDescription}`)
    if (linkImages.length > 0) textParts.push(`(Included ${linkImages.length} preview image(s) retrieved from the link.)`)
  }
  if (files.length > 0) {
    textParts.push(`Uploaded files: ${files.map((f) => `${f.name} (${f.type || 'unknown'})`).join(', ')}`)
  }
  if (images.length > 0) {
    textParts.push(`(Included ${images.length} image frame(s) from the provided media.)`)
  }

  const userContent = textParts.length > 0 ? textParts.join('\n') : 'Analyze the provided media and summarize it.'

  for (const file of files) {
    if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
      try {
        const base64 = await fileToBase64(file)
        images.push(base64)
      } catch {
        /* skip unreadable image */
      }
      }
  }
  const userMessage: OmniMessage = { role: 'user', content: userContent }
  if (images.length > 0) userMessage.images = images
  // userMessage.audio omitted – only image support


  const messages: OmniMessage[] = [
    { role: 'system', content: OMNI_SYSTEM_PROMPT },
    userMessage,
  ]

  const abortController = new AbortController()
  const timer = setTimeout(() => abortController.abort(), OLLAMA_TIMEOUT_MS)

  const encoder = new TextEncoder()
  const webStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let fullText = ''
      try {
        for await (const delta of streamOllamaChat({ messages, signal: abortController.signal })) {
          fullText += delta
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ response: delta, done: false })}\n\n`))
        }

        // Best-effort speech synthesis for the final answer.
        let audioPayload: string | null = null
        let audioMime: string | null = null
        const answer = fullText.trim()
        if (answer) {
          try {
            const { audioBase64: ttsBase64, mimeType } = await synthesizeSpeech({ text: answer, signal: abortController.signal })
            audioPayload = ttsBase64
            audioMime = mimeType
          } catch {
            /* TTS unavailable - text still returned */
          }
        }

        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ response: '', done: true, audioBase64: audioPayload, mimeType: audioMime })}\n\n`,
          ),
        )
        controller.close()
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to process media'
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: message, done: true })}\n\n`))
        controller.close()
      } finally {
        clearTimeout(timer)
      }
    },
    cancel() {
      abortController.abort()
    },
  })

  return new NextResponse(webStream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
