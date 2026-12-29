import { NextRequest, NextResponse } from 'next/server'
import { buildOmniMessages, checkOllamaHealth, OllamaError, streamOllamaChat, OLLAMA_TIMEOUT_MS } from '@/lib/ollama'
import type { OmniRequest } from '@/lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const health = await checkOllamaHealth()
  return NextResponse.json(health)
}

export async function POST(req: NextRequest) {
  let payload: Partial<OmniRequest> = {}
  try {
    payload = (await req.json()) as Partial<OmniRequest>
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), OLLAMA_TIMEOUT_MS)

  try {
    const messages = buildOmniMessages(payload)
    const chatStream = streamOllamaChat({
      model: payload.model,
      messages,
      signal: controller.signal,
    })

    const encoder = new TextEncoder()
    const webStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const delta of chatStream) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ response: delta, done: false })}\n\n`),
            )
          }
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ response: '', done: true })}\n\n`))
          controller.close()
        } catch (error) {
          controller.close()
          throw error
        }
      },
      cancel() {
        void chatStream.return?.(undefined)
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
  } catch (error) {
    if (controller.signal.aborted) {
      return NextResponse.json({ error: 'Ollama request timed out' }, { status: 504 })
    }
    const status = error instanceof OllamaError ? error.status ?? 502 : 502
    const message = error instanceof Error ? error.message : 'Failed to reach the local Omni-Desk model'
    return NextResponse.json({ error: message }, { status })
  } finally {
    clearTimeout(timer)
  }
}
