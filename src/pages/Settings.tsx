import { FormEvent, useEffect, useState } from 'react'
import { api, when } from '../lib/api'
import { resetDemo } from '../lib/demo'
import { playTone, setSoundEnabled, soundEnabled } from '../lib/sound'

type SettingsData = {
  tenant: { productName: string; tagline: string; timezone: string; quietStart: number; quietEnd: number; undoMs: number }
  businesses: { id: string; name: string; deityName: string; glyph: string; hue: number; kind: string; config: { initial_cents?: number; initial_minutes?: number; session_cents?: number; session_minutes?: number; auto_send_day_before?: boolean } }[]
  bots: { id: string; slug: string; name: string }[]
  keys: { id: string; label: string; prefix: string; revoked: boolean }[]
  secrets: Record<string, boolean>
  vapidPublic: string | null
  demo?: boolean
}

type RememberedDevice = {
  id: string
  label: string
  createdAt: string
  lastUsedAt: string
  expiresAt: string
  current: boolean
}

export function Settings() {
  const [data, setData] = useState<SettingsData | null>(null)
  const [token, setToken] = useState('')
  const [gateway, setGateway] = useState('')
  const [importText, setImportText] = useState('{\n  "clients": []\n}')
  const [importResult, setImportResult] = useState('')
  const [pin, setPin] = useState('')
  const [sound, setSound] = useState(() => soundEnabled())
  const [devices, setDevices] = useState<RememberedDevice[]>([])
  const load = () => Promise.all([
    api<SettingsData>('/api/ui/settings').then(setData),
    api<{ devices: RememberedDevice[] }>('/api/ui/devices').then((payload) => setDevices(payload.devices)).catch(() => setDevices([])),
  ])
  useEffect(() => { load() }, [])
  if (!data) return <section className="page"><p className="kicker">Settings</p></section>
  const practice = data.businesses.find((row) => row.kind === 'practice')
  const demo = Boolean(data.demo)
  async function save(event: FormEvent) {
    event.preventDefault()
    const form = new FormData(event.currentTarget as HTMLFormElement)
    const secrets: Record<string, string> = {}
    if (!demo) {
      for (const name of ['sms_username', 'sms_password', 'sms_signing_key', 'hermes_webhook_url', 'hermes_webhook_secret']) {
        const value = String(form.get(name) ?? '')
        if (value) secrets[name] = value
      }
    }
    await api('/api/ui/settings', {
      method: 'PUT',
      body: JSON.stringify({
        tenant: { productName: form.get('productName'), tagline: form.get('tagline'), quietStart: Number(form.get('quietStart')), quietEnd: Number(form.get('quietEnd')) },
        secrets,
        businesses: practice ? [{ id: practice.id, config: { ...practice.config, initial_cents: Number(form.get('initial')) * 100, session_cents: Number(form.get('session')) * 100, initial_minutes: Number(form.get('initialMinutes')), session_minutes: Number(form.get('sessionMinutes')), auto_send_day_before: form.get('autoSendDayBefore') === 'on' } }] : [],
      }),
    })
    load()
  }
  return (
    <section className="page">
      <p className="kicker">System</p>
      <h2 className="display">Settings</h2>
      <label className="sound-toggle">
        <input type="checkbox" checked={sound} onChange={(event) => { setSoundEnabled(event.target.checked); setSound(event.target.checked); if (event.target.checked) playTone('tick') }} />
        Interface sound
      </label>
      <p className="muted">Off by default. A short tone on confirm.</p>
      <form onSubmit={save} className="grid">
        <label>Name<input className="field" name="productName" defaultValue={data.tenant.productName} /></label>
        <label>Tagline<input className="field" name="tagline" defaultValue={data.tenant.tagline} /></label>
        <div className="row">
          <label>Quiet from<input className="field" name="quietStart" type="number" defaultValue={data.tenant.quietStart} /></label>
          <label>until<input className="field" name="quietEnd" type="number" defaultValue={data.tenant.quietEnd} /></label>
        </div>
        <div className="row">
          <label>Initial $<input className="field" name="initial" type="number" defaultValue={(Number(practice?.config.initial_cents ?? 0) / 100)} /></label>
          <label>minutes<input className="field" name="initialMinutes" type="number" defaultValue={practice?.config.initial_minutes ?? 90} /></label>
          <label>Session $<input className="field" name="session" type="number" defaultValue={(Number(practice?.config.session_cents ?? 0) / 100)} /></label>
          <label>minutes<input className="field" name="sessionMinutes" type="number" defaultValue={practice?.config.session_minutes ?? 60} /></label>
        </div>
        <p className="muted">{demo ? 'This demo does not store gateway credentials.' : 'Gateway and wake secrets are write-only. A saved value is never shown again.'}</p>
        <label>SMS username<input className="field" name="sms_username" placeholder={data.secrets.sms_password ? 'Password is set' : 'Not set'} autoComplete="off" disabled={demo} /></label>
        <label>SMS password<input className="field" name="sms_password" type="password" placeholder={data.secrets.sms_password ? 'Saved' : 'Not set'} autoComplete="new-password" disabled={demo} /></label>
        <label>Webhook signing key<input className="field" name="sms_signing_key" type="password" placeholder={data.secrets.sms_signing_key ? 'Saved' : 'Not set'} autoComplete="new-password" disabled={demo} /></label>
        <label>Coordinator wake URL<input className="field" name="hermes_webhook_url" placeholder={data.secrets.hermes_webhook_url ? 'Saved' : 'Not set'} autoComplete="off" disabled={demo} /></label>
        <label>Coordinator wake secret<input className="field" name="hermes_webhook_secret" type="password" placeholder={data.secrets.hermes_webhook_secret ? 'Saved' : 'Not set'} autoComplete="new-password" disabled={demo} /></label>
        <label className="check-row">
          <input name="autoSendDayBefore" type="checkbox" defaultChecked={practice?.config.auto_send_day_before !== false} />
          Auto-send day-before confirmations
        </label>
        <p className="muted">On by default. Day-before confirmations send automatically between 8 AM and 9 PM ET. Turn this off to keep them as drafts. Day-after check-ins always wait for approval.</p>
        <button className="solid" type="submit">Save</button>
      </form>
      <div className="meander" />
      <h3>Gateway</h3>
      <div className="row">
        <button className="quiet" onClick={() => api<{ detail: string; mode: string }>('/api/ui/gateway').then((health) => setGateway(`${health.mode}: ${health.detail}`))}>Check health</button>
        <button className="solid" onClick={() => api<{ ok?: boolean; status?: string; error?: string }>('/api/ui/gateway/test', { method: 'POST' }).then((result) => setGateway(result.ok ? `Test ${result.status}. The body is fixed and is not a client message.` : String(result.error))).catch((error: Error) => setGateway(error.message))}>Send test to myself</button>
        <button className="quiet" onClick={() => api<{ registered?: string[]; error?: string }>('/api/ui/gateway/webhooks', { method: 'POST' }).then((result) => setGateway(result.registered ? `Registered ${result.registered.join(', ')}` : 'Gateway is not configured')).catch((error: Error) => setGateway(error.message))}>Register webhooks</button>
      </div>
      {gateway ? <p>{gateway}</p> : null}
      <h3>Bot keys</h3>
      <div className="list">
        {data.keys.map((key) => (
          <p key={key.id}>{key.label} · {key.prefix} {key.revoked ? 'revoked' : ''}</p>
        ))}
      </div>
      <div className="row">
        {demo ? <p className="muted">New keys stay off in the demo. The seeded bots already have keys inside this browser.</p> : data.bots.map((bot) => (
          <button key={bot.id} className="quiet" onClick={() => api<{ token: string }>('/api/ui/keys', { method: 'POST', body: JSON.stringify({ botId: bot.id, label: bot.name }) }).then((minted) => { setToken(minted.token); load() })}>New {bot.name} key</button>
        ))}
      </div>
      {token ? <p className="keys">Copy this key now. It will not be shown again.<br /><code>{token}</code></p> : null}
      <h3>Remembered devices</h3>
      <p className="muted">This browser stays signed in for 180 days after each visit. Revoke a device to make it sign in again.</p>
      <div className="list">
        {devices.map((device) => (
          <div className="row device-row" key={device.id}>
            <p>{device.label}{device.current ? ' · this device' : ''}<br /><span className="muted">Last used {when(device.lastUsedAt)}</span></p>
            <button className="quiet" type="button" onClick={() => api<{ current?: boolean }>(`/api/ui/devices/${device.id}/revoke`, { method: 'POST' }).then((result) => {
              if (result.current) window.location.assign(import.meta.env.BASE_URL)
              else load()
            })}>Revoke</button>
          </div>
        ))}
      </div>
      <div className="row">
        <button className="quiet" type="button" onClick={() => api('/api/auth/logout', { method: 'POST' }).then(() => window.location.assign(import.meta.env.BASE_URL))}>Sign out this device</button>
        <button className="danger" type="button" onClick={() => api('/api/auth/logout-all', { method: 'POST' }).then(() => window.location.assign(import.meta.env.BASE_URL))}>Sign out everywhere</button>
      </div>
      <h3>Device PIN</h3>
      <form className="row" onSubmit={(event) => { event.preventDefault(); api('/api/auth/pin/setup', { method: 'POST', body: JSON.stringify({ pin }) }).then(() => setPin('')) }}>
        <input className="field" inputMode="numeric" value={pin} onChange={(event) => setPin(event.target.value)} placeholder="4 to 6 digits" />
        <button className="quiet" type="submit">Save PIN</button>
      </form>
      <h3>Import</h3>
      <p className="muted">Paste JSON, or a csv map of table name to CSV text. Dry run changes nothing. A second commit updates the same rows. Clients stay on the practice business. Clinics, leads, and blocked addresses stay on outreach. Project Nido stays on the venture.</p>
      <textarea value={importText} onChange={(event) => setImportText(event.target.value)} />
      <div className="row">
        <button className="quiet" onClick={() => runImport(true)}>Dry run</button>
        <button className="solid" onClick={() => runImport(false)}>Commit</button>
      </div>
      {importResult ? <pre>{importResult}</pre> : null}
      {demo ? <p className="muted">Notifications stay off in the demo.</p> : data.vapidPublic ? <button className="quiet" onClick={() => subscribe(data.vapidPublic!)}>Enable notifications</button> : <p className="muted">Notifications switch on once VAPID keys are set.</p>}
      {demo ? <button className="quiet" type="button" onClick={() => resetDemo()}>Reset demo</button> : null}
    </section>
  )
  async function runImport(dryRun: boolean) {
    const payload = JSON.parse(importText) as { businessSlug?: string }
    const slug = payload.businessSlug ?? (practice ? 'rvltn' : '')
    const result = await api<Record<string, unknown>>('/api/ui/import', { method: 'POST', body: JSON.stringify({ dryRun, payload: { ...payload, businessSlug: payload.businessSlug ?? slug } }) })
    setImportResult(JSON.stringify(result, null, 2))
  }
}

async function subscribe(vapid: string) {
  const registration = await navigator.serviceWorker.ready
  const key = Uint8Array.from(atob(vapid.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0))
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const json = subscription.toJSON()
  await api('/api/ui/push', { method: 'POST', body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }) })
}
