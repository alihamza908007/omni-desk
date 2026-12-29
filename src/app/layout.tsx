import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Omni-Desk — Local Voice & Vision Co-pilot',
  description:
    'Real-time voice and vision co-pilot running a single local omni-modal model via Ollama.',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className="dark">
      <body>{children}</body>
    </html>
  )
}
