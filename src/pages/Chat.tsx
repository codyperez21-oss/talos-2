import { FormEvent, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { Orb } from '../components/Orb'

type Bot = { slug: string; name: string; glyph: string; hue: number }
type Message = { id: string; to: string; text: string; status: string; reply: string | null; createdAt: string }

export function Chat() {
  const [bots, setBots] = useState<Bot[]>([])
  const [messages, setMessages] = useState<Message[]>([])
  const [text, setText] = useState('')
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
  const hermes = bots.find((bot) => bot.slug === 'hermes')
  return (
    <section className="page">
      <div className="today-hero">
        <div>
          <p className="kicker">Messenger</p>
          <h2 className="display">{hermes?.name ?? 'Chat'}</h2>
          <p className="muted">Start with @name to reach another bot. A reply lands in this thread.</p>
        </div>
        <Orb hue={hermes?.hue ?? 42} label={hermes?.name ?? 'Hermes'} />
      </div>
      <div className="chat-log">
        {messages.map((message) => (
          <div key={message.id}>
            <article className="bubble mine"><p className="who">You → {message.to}</p>{message.text}</article>
            {message.reply ? <article className="bubble"><p className="who">{message.to} · {message.status}</p>{message.reply}</article> : <p className="muted">{message.status}</p>}
          </div>
        ))}
      </div>
      <form onSubmit={send} className="row">
        <input className="field" value={text} onChange={(event) => setText(event.target.value)} placeholder="Message Hermes, or @apollo …" />
        <button className="solid" type="submit">Send</button>
      </form>
    </section>
  )
}
