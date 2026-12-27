/**
 * useSpeech — text-to-speech hook for Genie AI responses.
 *
 * Uses the browser's SpeechSynthesis API (zero external dependencies).
 * Provides mute/unmute, stop, and a speak function that only fires when
 * unmuted and only after the full response arrives (not during streaming).
 *
 * Supported: Chrome 33+, Edge 14+, Firefox 49+, Safari 7+.
 * On browsers without speechSynthesis the hook is a safe no-op.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

// Characters that shouldn't be read aloud (markdown, code fences, etc.)
function cleanForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, 'code block')   // fenced code blocks
    .replace(/`[^`]+`/g, '')                     // inline code
    .replace(/\*\*(.+?)\*\*/g, '$1')             // bold
    .replace(/\*(.+?)\*/g, '$1')                 // italic
    .replace(/#{1,6}\s+/g, '')                   // headings
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')     // markdown links
    .replace(/\|[^\n]+\|/g, '')                  // table rows
    .replace(/:?-{3,}:?/g, '')                   // table separators
    .replace(/\n{3,}/g, '\n\n')                  // excessive newlines
    .replace(/[*_~]/g, '')                        // remaining markdown
    .replace(/₹(\d+)/g, '$1')                // currency symbol for TTS
    .trim()
}

// Very short or obviously non-prose text shouldn't be spoken
function isSpeakable(text: string): boolean {
  const cleaned = cleanForSpeech(text)
  if (cleaned.length < 8) return false
  // Skip pure error messages that are likely technical
  if (/^(error|failed|unable|could not)/i.test(cleaned) && cleaned.length < 60) return false
  return true
}

// Reply-language → BCP-47 locale used for speech synthesis
const SPEECH_LOCALES: Record<string, string> = {
  en: 'en-US',
  hi: 'hi-IN',
  te: 'te-IN',
}

function resolveSpeechLocale(lang?: string): string {
  return SPEECH_LOCALES[(lang || 'en').slice(0, 2)] || 'en-US'
}

// Pick a synthesis voice matching the locale when the platform exposes one.
function pickVoiceForLocale(locale: string): SpeechSynthesisVoice | null {
  try {
    const voices = window.speechSynthesis.getVoices()
    if (!voices.length) return null
    const prefix = locale.split('-')[0]
    return (
      voices.find(v => v.lang === locale) ||
      voices.find(v => v.lang.replace('_', '-').toLowerCase().startsWith(prefix.toLowerCase())) ||
      null
    )
  } catch {
    return null
  }
}

export type SpeechState = 'idle' | 'speaking'

export interface UseSpeechReturn {
  speechState: SpeechState
  muted: boolean
  toggleMute: () => void
  stop: () => void
  speak: (text: string, lang?: string) => void
  supported: boolean
}

export function useSpeech(): UseSpeechReturn {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window
  const [muted, setMuted] = useState(() => {
    try { return localStorage.getItem('twiggy_tts_muted') === '1' } catch { return false }
  })
  const [speechState, setSpeechState] = useState<SpeechState>('idle')
  // Track the utterance so we can cancel it
  const utterRef = useRef<SpeechSynthesisUtterance | null>(null)
  // Debounce: ignore speak() calls that arrive within 300ms of the previous one
  // (streaming delta events arrive frequently; we only want to speak the final text)
  const speakTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestTextRef = useRef('')
  const latestLangRef = useRef<string | undefined>(undefined)

  // Clean up synthesis on unmount
  useEffect(() => {
    return () => {
      if (supported) window.speechSynthesis.cancel()
      if (speakTimerRef.current) clearTimeout(speakTimerRef.current)
    }
  }, [supported])

  const stop = useCallback(() => {
    if (!supported) return
    window.speechSynthesis.cancel()
    setSpeechState('idle')
  }, [supported])

  const toggleMute = useCallback(() => {
    setMuted(prev => {
      const next = !prev
      try { localStorage.setItem('twiggy_tts_muted', next ? '1' : '0') } catch {}
      if (next) {
        // Muting immediately stops any in-progress speech
        if (supported) window.speechSynthesis.cancel()
        setSpeechState('idle')
      }
      return next
    })
  }, [supported])

  const speak = useCallback((text: string, lang?: string) => {
    if (!supported || muted) return
    // Buffer the latest text; we fire after a short quiet period (250ms)
    // so streaming chunks coalesce while speech still starts promptly.
    latestTextRef.current = text
    latestLangRef.current = lang
    if (speakTimerRef.current) clearTimeout(speakTimerRef.current)
    speakTimerRef.current = setTimeout(() => {
      const toSpeak = latestTextRef.current
      if (!isSpeakable(toSpeak)) return

      window.speechSynthesis.cancel()

      const cleaned = cleanForSpeech(toSpeak)
      // Chunk to ≤200 chars at sentence boundaries to avoid iOS silence bug
      const chunks = chunkText(cleaned, 200)
      if (chunks.length === 0) return

      const locale = resolveSpeechLocale(latestLangRef.current)
      const voice = pickVoiceForLocale(locale)
      setSpeechState('speaking')

      let idx = 0
      function speakNext() {
        if (idx >= chunks.length) { setSpeechState('idle'); return }
        const utter = new SpeechSynthesisUtterance(chunks[idx])
        utter.lang = locale
        if (voice) utter.voice = voice
        utter.rate = 1.0
        utter.pitch = 1.0
        utter.volume = 1.0
        utter.onend = () => { idx++; speakNext() }
        utter.onerror = () => { setSpeechState('idle') }
        utterRef.current = utter
        window.speechSynthesis.speak(utter)
        idx++
      }
      // Chrome requires at least one chunk to call speak() on first tick
      // Workaround: speak the first chunk immediately, rest in onend
      idx = 0
      const first = new SpeechSynthesisUtterance(chunks[0])
      first.lang = locale
      if (voice) first.voice = voice
      first.rate = 1.0
      first.pitch = 1.0
      first.volume = 1.0
      first.onend = () => {
        idx = 1
        speakNext()
      }
      first.onerror = () => setSpeechState('idle')
      utterRef.current = first
      window.speechSynthesis.speak(first)
    }, 250)
  }, [supported, muted])

  // If muted changes to true mid-speech, stop immediately
  useEffect(() => {
    if (muted && supported) {
      window.speechSynthesis.cancel()
      setSpeechState('idle')
    }
  }, [muted, supported])

  return { speechState, muted, toggleMute, stop, speak, supported }
}

// Split text at sentence boundaries without exceeding maxLen characters
function chunkText(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text]
  const sentenceRe = /[.!?।॥]+/g
  const chunks: string[] = []
  let last = 0
  let m: RegExpExecArray | null
  let current = ''
  const sentences: string[] = []
  let prev = 0
  while ((m = sentenceRe.exec(text)) !== null) {
    sentences.push(text.slice(prev, m.index + m[0].length))
    prev = m.index + m[0].length
  }
  if (prev < text.length) sentences.push(text.slice(prev))
  void last // suppress unused warning
  for (const s of sentences) {
    if ((current + s).length > maxLen && current.length > 0) {
      chunks.push(current.trim())
      current = s
    } else {
      current += s
    }
  }
  if (current.trim()) chunks.push(current.trim())
  return chunks.length > 0 ? chunks : [text.slice(0, maxLen)]
}
