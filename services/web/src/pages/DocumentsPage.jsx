import { useEffect, useRef, useState } from 'react'
import { HocuspocusProvider } from '@hocuspocus/provider'
import { Doc } from 'yjs'
import { apiRequest } from '../api/client'
import { getAccessToken } from '../auth/keycloak'

const documentsPath = '/api/documents'

function replaceText(target, next, document) {
  const previous = target.toString()
  let prefix = 0
  while (prefix < Math.min(previous.length, next.length) && previous[prefix] === next[prefix]) prefix++
  let suffix = 0
  while (
    suffix < Math.min(previous.length, next.length) - prefix
    && previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) suffix++
  document.transact(() => {
    target.delete(prefix, previous.length - prefix - suffix)
    target.insert(prefix, next.slice(prefix, next.length - suffix))
  })
}

function DocumentEditor({ item }) {
  const [connection, setConnection] = useState(null)
  const [status, setStatus] = useState('연결 중')
  const [value, setValue] = useState('')
  const canvas = useRef(null)
  const stroke = useRef(null)

  useEffect(() => {
    const document = new Doc()
    const text = document.getText('content')
    const strokes = document.getArray('strokes')
    const url = new URL(documentsPath + '/' + item.id + '/ws', window.location.href)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const provider = new HocuspocusProvider({
      url: url.href, name: item.id, document, token: getAccessToken,
      onSynced: ({ state }) => setStatus(state ? '연결됨' : '연결 중'),
      onDisconnect: () => setStatus('연결 끊김'),
      onAuthenticationFailed: () => setStatus('편집 권한을 확인할 수 없습니다.'),
    })
    const readText = () => setValue(text.toString())
    const repaint = () => {
      const surface = canvas.current
      if (!surface) return
      const ctx = surface.getContext('2d')
      ctx.clearRect(0, 0, surface.width, surface.height)
      ctx.lineWidth = 3
      ctx.lineCap = 'round'
      ctx.strokeStyle = '#2457a6'
      for (const points of [...strokes.toArray(), stroke.current].filter(Array.isArray)) {
        ctx.beginPath()
        points.forEach((point, index) => {
          if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) return
          const x = point[0] * surface.width
          const y = point[1] * surface.height
          if (index === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.stroke()
      }
    }
    text.observe(readText)
    strokes.observe(repaint)
    setConnection({ document, text, strokes, repaint })
    return () => {
      text.unobserve(readText)
      strokes.unobserve(repaint)
      provider.destroy()
      document.destroy()
    }
  }, [item.id])

  function point(event) {
    const rect = canvas.current.getBoundingClientRect()
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]
  }

  return (
    <section>
      <h2>{item.title}</h2>
      <p role="status">{status}</p>
      {item.type === 'DRAWING' ? (
        <>
          <canvas
            ref={canvas} width={960} height={540} aria-label="공동 드로잉 캔버스"
            style={{ width: '100%', touchAction: 'none', border: '1px solid #8ca4bb' }}
            onPointerDown={(event) => {
              if (status !== '연결됨' || stroke.current) return
              event.currentTarget.setPointerCapture(event.pointerId)
              stroke.current = [point(event)]
            }}
            onPointerMove={(event) => {
              if (!stroke.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
              stroke.current.push(point(event))
              connection.repaint()
            }}
            onPointerUp={(event) => {
              if (!stroke.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
              const points = stroke.current
              stroke.current = null
              if (points.length > 1) connection.strokes.push([points])
            }}
            onPointerCancel={() => { stroke.current = null; connection?.repaint() }}
          />
          <button type="button" disabled={status !== '연결됨'} onClick={() => {
            if (window.confirm('캔버스의 선을 모두 지울까요?')) {
              connection.strokes.delete(0, connection.strokes.length)
            }
          }}>전체 지우기</button>
        </>
      ) : (
        <textarea
          aria-label="공동 문서 본문" rows={20} style={{ width: '100%' }} value={value}
          disabled={status !== '연결됨'}
          onChange={(event) => replaceText(connection.text, event.target.value, connection.document)}
        />
      )}
    </section>
  )
}

export default function DocumentsPage({ orgId, userId, owner }) {
  const [items, setItems] = useState([])
  const [selected, setSelected] = useState(null)
  const [name, setName] = useState('')
  const [type, setType] = useState('DOCUMENT')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    apiRequest(documentsPath + '?' + new URLSearchParams({ orgId }))
      .then((rows) => { if (active) setItems(rows) })
      .catch((failure) => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [orgId])

  async function create(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const created = await apiRequest(documentsPath, {
        method: 'POST', body: JSON.stringify({ orgId, title: name, type }),
      })
      setItems((current) => [created, ...current])
      setSelected(created.id)
      setName('')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  async function remove(item) {
    if (!window.confirm('문서를 삭제할까요?')) return
    setError('')
    try {
      await apiRequest(documentsPath + '/' + item.id, { method: 'DELETE' })
      setItems((current) => current.filter(({ id }) => id !== item.id))
      setSelected((current) => current === item.id ? null : current)
    } catch (failure) {
      setError(failure.message)
    }
  }

  const item = items.find(({ id }) => id === selected)
  return (
    <section className="team-work">
      <h1>공동 문서</h1>
      <form className="team-work-actions" onSubmit={(event) => { void create(event) }}>
        <input aria-label="새 문서 제목" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        <select aria-label="문서 유형" value={type} onChange={(event) => setType(event.target.value)}>
          <option value="DOCUMENT">문서</option>
          <option value="DRAWING">드로잉</option>
        </select>
        <button disabled={busy} type="submit">만들기</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <ul>
        {items.map((entry) => <li key={entry.id} className="team-work-actions">
          <button type="button" aria-pressed={entry.id === selected} onClick={() => setSelected(entry.id)}>{entry.title}</button>
          {(owner || entry.createdBy === userId) && <button type="button" onClick={() => { void remove(entry) }}>삭제</button>}
        </li>)}
      </ul>
      {item && <DocumentEditor key={item.id} item={item} />}
    </section>
  )
}
