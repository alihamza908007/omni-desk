import { NextRequest, NextResponse } from 'next/server'
import { OllamaError, OLLAMA_TIMEOUT_MS, synthesizeSpeech } from '@/lib/ollama'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  let body: { text?: string } = {}
  try {
    body = (await req.json()) as { text?: string }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const text = (body?.text ?? '').trim()
  if (!text) {
    return NextResponse.json({ error: 'Missing text for speech synthesis' }, { status: 400 })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), OLLAMA_TIMEOUT_MS)

  try {
    const { audioBase64, mimeType } = await synthesizeSpeech({ text, signal: controller.signal })
    return NextResponse.json({ audioBase64, mimeType })
  } catch (error) {
    if (controller.signal.aborted) {
      return NextResponse.json({ error: 'Speech synthesis timed out' }, { status: 504 })
    }
    const status = error instanceof OllamaError ? error.status ?? 502 : 502
    const message = error instanceof Error ? error.message : 'Speech synthesis failed'
    return NextResponse.json({ error: message }, { status })
  } finally {
    clearTimeout(timer)
  }
}
