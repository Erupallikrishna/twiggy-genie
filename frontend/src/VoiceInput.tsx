/**
 * VoiceInput — English voice recording component for Genie AI.
 *
 * Speech-to-text
 * ──────────────
 * Uses the browser's Web Speech API (SpeechRecognition) with the en-US
 * locale only. A single recognition attempt runs per mic press and settles
 * on its FIRST final result (never waiting for the recognizer's trailing
 * onend/silence window), so the transcript reaches Genie quickly.
 *
 * Waveform visualization
 * ──────────────────────
 * An AudioContext + AnalyserNode reads real microphone amplitude at 60fps and
 * drives the vertical bars rendered inside the button while recording.
 *
 * Voice Activity Detection
 * ────────────────────────
 * Silence below SILENCE_THRESHOLD for SILENCE_DURATION_MS ends recognition
 * early so nothing keeps recording in the background.
 *
 * States: idle → listening → processing → (parent drives thinking/speaking).
 * Errors collapse back to idle with a tooltip message.
 *
 * Browser support: Chrome/Edge fully, Safari 14.1+, Android Chrome;
 * Firefox behind a flag. getUserMedia requires HTTPS or localhost.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import './VoiceInput.css'

// ── Constants ─────────────────────────────────────────────────────────────────

const SILENCE_DURATION_MS = 2500   // quiet after speech ends the utterance
const SILENCE_THRESHOLD   = 10     // average amplitude below this = silence
const FFT_SIZE            = 64
const BAR_COUNT           = 7
const ATTEMPT_TIMEOUT_MS  = 8000   // recognition budget for one utterance

// ── Type shim ─────────────────────────────────────────────────────────────────

interface ISpeechRecognition extends EventTarget {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  continuous: boolean
  start(): void
  stop(): void
  abort(): void
  onresult:   ((event: SpeechRecognitionEvent) => void)        | null
  onnomatch:  ((event: Event) => void)                         | null
  onerror:    ((event: SpeechRecognitionErrorEvent) => void)   | null
  onend:      ((event: Event) => void)                         | null
}

// ── Types ─────────────────────────────────────────────────────────────────────

export type VoiceState = 'idle' | 'listening' | 'processing' | 'error'

interface Props {
  /** Called with the final recognised English transcript */
  onTranscript: (text: string) => void
  chatBusy: boolean
  externalState?: 'thinking' | 'speaking' | null
  className?: string
}

// ── Component ─────────────────────────────────────────────────────────────────

function getSR(): { new(): ISpeechRecognition } | null {
  if (typeof window === 'undefined') return null
  return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null
}

function isSpeechSupported(): boolean {
  return getSR() !== null
}

export default function VoiceInput({ onTranscript, chatBusy, externalState, className = '' }: Props) {
  const [voiceState, setVoiceState] = useState<VoiceState>('idle')
  const [errorMsg,   setErrorMsg]   = useState('')
  const [bars,       setBars]       = useState<number[]>(Array(BAR_COUNT).fill(0))
  const [permDenied, setPermDenied] = useState(false)

  const recognitionRef  = useRef<ISpeechRecognition | null>(null)
  const streamRef       = useRef<MediaStream | null>(null)
  const audioCtxRef     = useRef<AudioContext | null>(null)
  const analyserRef     = useRef<AnalyserNode | null>(null)
  const rafRef          = useRef<number>(0)
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hasSpokeRef     = useRef(false)
  const sessionRef      = useRef(0)
  const mountedRef      = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      sessionRef.current++
      cleanupAll()
    }
  }, [])

  // ── Cleanup ────────────────────────────────────────────────────────────────

  const cleanupAll = useCallback(() => {
    try { recognitionRef.current?.abort() } catch {}
    recognitionRef.current = null

    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null

    cancelAnimationFrame(rafRef.current)
    try { audioCtxRef.current?.close() } catch {}
    audioCtxRef.current  = null
    analyserRef.current  = null

    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current)
    silenceTimerRef.current = null

    hasSpokeRef.current = false
  }, [])

  // ── Waveform + VAD loop ────────────────────────────────────────────────────

  const startWaveform = useCallback((stream: MediaStream) => {
    if (typeof AudioContext === 'undefined' && typeof (window as any).webkitAudioContext === 'undefined') {
      return
    }
    try {
      const AC = (window.AudioContext || (window as any).webkitAudioContext) as typeof AudioContext
      const ctx = new AC()
      audioCtxRef.current = ctx

      const analyser = ctx.createAnalyser()
      analyser.fftSize = FFT_SIZE
      analyser.smoothingTimeConstant = 0.6
      analyserRef.current = analyser

      const source = ctx.createMediaStreamSource(stream)
      source.connect(analyser)

      const dataArray = new Uint8Array(analyser.frequencyBinCount)

      function loop() {
        if (!mountedRef.current || !analyserRef.current) return
        rafRef.current = requestAnimationFrame(loop)
        analyserRef.current.getByteFrequencyData(dataArray)

        const avg = dataArray.reduce((s, v) => s + v, 0) / dataArray.length
        const usable = Array.from(dataArray).slice(1, BAR_COUNT + 1)
        setBars(usable.map(v => Math.min(100, (v / 255) * 100)))

        if (avg > SILENCE_THRESHOLD) {
          hasSpokeRef.current = true
          if (silenceTimerRef.current) {
            clearTimeout(silenceTimerRef.current)
            silenceTimerRef.current = null
          }
        } else if (hasSpokeRef.current && !silenceTimerRef.current) {
          silenceTimerRef.current = setTimeout(() => {
            recognitionRef.current?.stop()
          }, SILENCE_DURATION_MS)
        }
      }
      loop()
    } catch {
      // AudioContext failed — degrade gracefully; recognition still works
    }
  }, [])

  // ── Start listening (single English recognition pass) ─────────────────────

  const startListening = useCallback(async () => {
    if (!isSpeechSupported()) {
      setVoiceState('error')
      setErrorMsg('Voice recognition is not supported in this browser. Try Chrome or Edge.')
      return
    }
    if (voiceState === 'listening' || voiceState === 'processing') return

    setErrorMsg('')
    hasSpokeRef.current = false

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
    } catch (err: any) {
      if (!mountedRef.current) return
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        setPermDenied(true)
        setVoiceState('error')
        setErrorMsg('Microphone access denied. Enable it in your browser settings.')
      } else if (err?.name === 'NotFoundError') {
        setVoiceState('error')
        setErrorMsg('No microphone found. Connect one and try again.')
      } else {
        setVoiceState('error')
        setErrorMsg('Could not access the microphone.')
      }
      return
    }

    const session = ++sessionRef.current
    streamRef.current = stream
    setVoiceState('listening')
    startWaveform(stream)

    const finish = (text: string) => {
      cleanupAll()
      setBars(Array(BAR_COUNT).fill(0))
      if (text) {
        setVoiceState('processing')
        onTranscript(text)
      } else {
        setErrorMsg('No speech detected. Tap the mic and speak clearly.')
        setVoiceState('error')
      }
    }

    // Single en-US recognition attempt that settles on its first final result.
    const SR = getSR()
    if (!SR) {
      finish('')
      return
    }
    const rec = new SR()
    rec.lang = 'en-US'
    rec.interimResults = true    // keep recognition alive during natural pauses
    rec.maxAlternatives = 1
    rec.continuous = false

    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const settle = (value: string) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (recognitionRef.current === rec) recognitionRef.current = null
      try { rec.onresult = null; rec.stop() } catch {}
      if (sessionRef.current === session) finish(value.trim())
    }

    rec.onresult = (event: SpeechRecognitionEvent) => {
      // Accumulate finals; interim results just keep the session alive.
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        if (result.isFinal) {
          const transcript = (result[0]?.transcript ?? '').trim()
          if (transcript) settle(transcript)
        }
      }
    }
    rec.onnomatch = () => settle('')
    rec.onerror = () => settle('')
    rec.onend = () => settle('')

    recognitionRef.current = rec
    timer = setTimeout(() => settle(''), ATTEMPT_TIMEOUT_MS)

    try {
      rec.start()
    } catch {
      settle('')
    }
  }, [voiceState, startWaveform, cleanupAll, onTranscript])

  // ── Cancel — clicking the recording button aborts immediately ───────────────

  const cancelRecording = useCallback(() => {
    if (voiceState !== 'listening') return
    sessionRef.current++
    recognitionRef.current?.abort()
    cleanupAll()
    setBars(Array(BAR_COUNT).fill(0))
    setVoiceState('idle')
  }, [voiceState, cleanupAll])

  // ── Dismiss error ──────────────────────────────────────────────────────────

  const dismissError = useCallback(() => {
    setVoiceState('idle')
    setErrorMsg('')
  }, [])

  // ── Derived display state ──────────────────────────────────────────────────

  const isActive = voiceState === 'listening'
  const isProcessing = voiceState === 'processing'
  const isError = voiceState === 'error'
  const isDisabled = chatBusy && voiceState === 'idle'

  useEffect(() => {
    if (!chatBusy && voiceState === 'processing') {
      setVoiceState('idle')
    }
  }, [chatBusy, voiceState])

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className={`vi-root${className ? ` ${className}` : ''}`}>
      <button
        className={[
          'vi-btn',
          isActive        ? 'vi-btn--listening'   : '',
          isProcessing    ? 'vi-btn--processing'  : '',
          isError         ? 'vi-btn--error'        : '',
          externalState === 'speaking'  ? 'vi-btn--speaking'  : '',
          externalState === 'thinking'  ? 'vi-btn--thinking'  : '',
          isDisabled      ? 'vi-btn--disabled'    : '',
        ].filter(Boolean).join(' ')}
        onClick={() => {
          if (isActive)      { cancelRecording(); return }
          if (isProcessing)  { return }
          if (isError)       { dismissError();   return }
          void startListening()
        }}
        aria-label={
          isActive     ? 'Cancel recording'    :
          isProcessing ? 'Processing speech'  :
          isError      ? 'Dismiss error'      :
          'Start voice input'
        }
        aria-pressed={isActive}
        disabled={isDisabled}
        title={
          !isSpeechSupported() ? 'Voice input not supported in this browser' :
          permDenied           ? 'Microphone access denied'                  :
          isError              ? (errorMsg || 'Voice error')                :
          isActive             ? 'Tap to cancel recording'                   :
          'Voice input'
        }
      >
        {isActive && <>
          <span className="vi-ring vi-ring--1" aria-hidden="true" />
          <span className="vi-ring vi-ring--2" aria-hidden="true" />
        </>}

        {isProcessing ? (
          <span className="vi-spinner" aria-hidden="true" />
        ) : isError ? (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
        ) : isActive ? (
          <span className="vi-btn-wave" aria-hidden="true">
            {bars.map((h, i) => (
              <span key={i} className="vi-wave-bar" style={{ height: `${Math.max(15, h)}%` }} />
            ))}
          </span>
        ) : (
          <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
            <path d="M6 10a1 1 0 0 1 1 1 5 5 0 0 0 10 0 1 1 0 1 1 2 0 7 7 0 0 1-6 6.92V20h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-2.08A7 7 0 0 1 5 11a1 1 0 0 1 1-1Z"/>
          </svg>
        )}
      </button>
    </div>
  )
}
