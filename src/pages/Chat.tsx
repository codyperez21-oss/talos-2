import { FormEvent, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { Mark } from '../components/Mark'

type Bot = { slug: string; name: string; glyph: string; hue: number }
type Message = { id: string; to: string; text: string; status: string; reply: string | null; createdAt: string }

export function Chat() {
  const [bots, setBots] = useState<Bot[]>([])
  const [messages, setMessages] = useState<Message[]>([])
  const [text, setText] = useState('')
  const [listening, setListening] = useState(false)
  const [voiceNote, setVoiceNote] = useState<string | null>(null)
  const speech = useRef<SpeechRecognition | null>(null)
  const voiceStarted = useRef(0)
  const ignoreMicClick = useRef(false)
  const speechSupported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  const load = () => api<{ bots: Bot[]; messages: Message[] }>('/api/ui/chat').then((data) => { setBots(data.bots); setMessages(data.messages) })
  useEffect(() => { load(); const timer = window.setInterval(load, 2500); return () => window.clearInterval(timer) }, [])
  async function send(event: FormEvent) {
    event.preventDefault()
    const mention = text.match(/^@([a-z0-9_-]+)\s+/i)
    const to = mention?.[1] ?? bots.find((bot) => bot.slug === 'hermes')?.slug ?? bots[0]?.slug
    if (!to) return
    const body = mention ? text.slice(mention[0].length) : text
    await api('/api/ui/chat', { method: 'POST', body: JSON.stringify({ to, text: body, clientMsgId: crypto.randomUUID() }) })
    setText('')
    load()
  }
  function stopVoice() {
    speech.current?.stop()
    setListening(false)
  }
  function startVoice() {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Ctor) {
      setVoiceNote('This browser cannot dictate. Type the message instead.')
      return
    }
    const rec = new Ctor()
    rec.lang = 'en-US'
    rec.interimResults = true
    rec.continuous = false
    rec.onresult = (event: SpeechRecognitionEvent) => {
      let spoken = ''
      for (let i = event.resultIndex; i < event.results.length; i += 1) spoken += event.results[i][0]?.transcript ?? ''
      if (event.results[event.results.length - 1]?.isFinal && spoken.trim()) {
        setText((current) => `${current}${current && !current.endsWith(' ') ? ' ' : ''}${spoken.trim()}`)
      }
    }
    rec.onerror = () => { setListening(false); setVoiceNote('Dictation stopped. You can type instead.') }
    rec.onend = () => setListening(false)
    speech.current = rec
    setVoiceNote('Listening. Release or tap again to stop. Review the text before you send.')
    setListening(true)
    rec.start()
  }
  const hermes = bots.find((bot) => bot.slug === 'hermes')
  return (
    <section className="page chat-page">
      <div>
        <p className="kicker">Comms</p>
        <h2 className="display">{hermes?.name ?? 'Chat'}</h2>
      </div>
      <div className="chat-stage">
        <aside className="card">
          <p className="muted">Start with @ and a system slug. A reply lands in this thread.</p>
          <div className="list">
            {bots.map((bot) => (
              <p className="queue-top" key={bot.slug}><Mark glyph={bot.glyph} hue={bot.hue} /> <span>{bot.name}<br /><span className="muted">@{bot.slug}</span></span></p>
            ))}
          </div>
        </aside>
        <div className="card chat-thread">
          <div className="chat-log">
            {messages.length === 0 ? (
              <div className="chat-empty">
                <p className="kicker">The line is open</p>
                <p className="lede">{hermes?.name ?? 'The coordinator'} is listening.</p>
              </div>
            ) : messages.map((message) => (
              <div key={message.id}>
                <article className="bubble mine"><p className="who">You → {message.to}</p>{message.text}</article>
                {message.reply ? <article className="bubble"><p className="who">{message.to} · {message.status}</p>{message.reply}</article> : <p className="muted">{message.status}</p>}
              </div>
            ))}
          </div>
          <form onSubmit={send} className="row composer">
            <input className="field" value={text} onChange={(event) => setText(event.target.value)} placeholder="Message, or @slug …" aria-label="Message" />
            <button
              className={listening ? 'quiet mic on' : 'quiet mic'}
              type="button"
              aria-pressed={listening}
              aria-label={speechSupported ? 'Dictate a message' : 'Dictation is not available in this browser'}
              title={speechSupported ? (listening ? 'Listening' : 'Hold or tap to dictate') : 'Dictation is not available in this browser'}
              disabled={!speechSupported}
              onPointerDown={(event) => {
                event.preventDefault()
                voiceStarted.current = Date.now()
                if (!listening) {
                  ignoreMicClick.current = true
                  startVoice()
                }
              }}
              onPointerUp={() => {
                if (listening && Date.now() - voiceStarted.current > 400) {
                  ignoreMicClick.current = true
                  stopVoice()
                }
              }}
              onClick={() => {
                if (ignoreMicClick.current) {
                  ignoreMicClick.current = false
                  return
                }
                if (listening) stopVoice()
                else startVoice()
              }}
            >{listening ? 'Listening' : 'Mic'}</button>
            <button className="solid" type="submit">Send</button>
          </form>
          {voiceNote ? <p className="muted">{voiceNote}</p> : null}
          {!speechSupported ? <p className="muted">Dictation is not available in this browser. Type the message instead.</p> : null}
        </div>
      </div>
    </section>
  )
}
