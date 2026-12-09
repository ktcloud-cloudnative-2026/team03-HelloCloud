import { useEffect, useState } from 'react'
import { apiRequest } from '../api/client'
import { getMembers } from '../api/members'

const notifications = '/api/notifications'

export default function NotificationsPage({ orgId }) {
  const [items, setItems] = useState([])
  const [members, setMembers] = useState([])
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [recipients, setRecipients] = useState([])
  const [when, setWhen] = useState('')
  const [scheduled, setScheduled] = useState([])
  const [channels, setChannels] = useState(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    let timer
    async function load() {
      try {
        const result = await apiRequest(notifications + '/me?' + new URLSearchParams({ orgId }))
        if (active) setItems(result)
      } catch (failure) {
        if (active) setError(failure.message)
      } finally {
        if (active) timer = window.setTimeout(() => { void load() }, 3000)
      }
    }
    void load()
    async function loadMembers() {
      const all = []
      for (let page = 0; ; page++) {
        const { items, total } = await getMembers(orgId, page, 100)
        if (!active) return
        all.push(...items)
        if (all.length >= total || !items.length) break
      }
      setMembers(all)
    }
    loadMembers().catch((failure) => { if (active) setError(failure.message) })
    apiRequest(notifications + '/me/channels').then((settings) => { if (active) setChannels(settings) })
      .catch((failure) => { if (active) setError(failure.message) })
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [orgId])

  async function action(work) {
    setBusy(true)
    setStatus('')
    setError('')
    try {
      await work()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  function send(event) {
    event.preventDefault()
    void action(async () => {
      const endpoint = when ? '/scheduled' : ''
      const result = await apiRequest(notifications + endpoint, {
        method: 'POST', body: JSON.stringify({
          orgId, title, body, recipientIds: recipients, ...(when && { scheduledAt: when + '+09:00' }),
        }),
      })
      if (when) setScheduled((current) => [...current, { ...result, title }])
      setTitle('')
      setBody('')
      setWhen('')
      setStatus(endpoint ? '발송을 예약했습니다.' : '알림을 보냈습니다.')
    })
  }

  return (
    <section className="team-work">
      <h1>알림</h1>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      <form className="team-work-form" onSubmit={send}>
        <fieldset disabled={busy}>
          <legend>안내 보내기</legend>
          <label>제목<input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>내용<textarea required maxLength={4000} value={body} onChange={(event) => setBody(event.target.value)} /></label>
          <label>수신자
            <select required multiple value={recipients} onChange={(event) => setRecipients(
              Array.from(event.target.selectedOptions, ({ value }) => value),
            )}>
              {members.map(({ userId, displayName }) => <option key={userId} value={userId}>{displayName}</option>)}
            </select>
          </label>
          <label>예약 시각 (한국 시간)<input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} /></label>
          <div><button type="submit">{when ? '예약 보내기' : '지금 보내기'}</button></div>
        </fieldset>
      </form>
      {scheduled.length > 0 && <ul aria-label="이 화면에서 예약한 알림">
        {scheduled.map((entry) => <li key={entry.id}>{entry.title}{' '}
          <button type="button" disabled={busy} onClick={() => { void action(async () => {
            await apiRequest(notifications + '/scheduled/' + entry.id, { method: 'DELETE' })
            setScheduled((current) => current.filter(({ id }) => id !== entry.id))
          }) }}>예약 취소</button>
        </li>)}
      </ul>}
      {channels && <label className="team-work-actions">
        <input type="checkbox" checked={channels.webEnabled} disabled={busy} onChange={(event) => {
          const webEnabled = event.target.checked
          void action(async () => setChannels(await apiRequest(notifications + '/me/channels', {
            method: 'PUT', body: JSON.stringify({ ...channels, webEnabled }),
          })))
        }} /> 웹 알림 받기
      </label>}
      {channels && <label className="team-work-actions">
        <input type="checkbox" checked={channels.emailEnabled} disabled={busy} onChange={(event) => {
          const emailEnabled = event.target.checked
          void action(async () => setChannels(await apiRequest(notifications + '/me/channels', {
            method: 'PUT', body: JSON.stringify({ ...channels, emailEnabled }),
          })))
        }} /> 이메일 알림 받기
      </label>}
      <h2>받은 알림</h2>
      <ul>
        {items.map((item) => <li key={item.id}>
          <strong>{item.title}</strong>
          <p>{item.body}</p>
          <time dateTime={item.scheduledAt}>{new Date(item.scheduledAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}</time>
          {!item.readAt && <button type="button" disabled={busy} onClick={() => { void action(async () => {
            await apiRequest(notifications + '/me/' + item.id + '/read', { method: 'PATCH' })
            setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, readAt: new Date().toISOString() } : entry))
          }) }}>읽음</button>}
        </li>)}
        {!items.length && <li>받은 알림이 없습니다.</li>}
      </ul>
    </section>
  )
}
