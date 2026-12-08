import { useEffect, useState } from 'react'
import { apiRequest } from '../api/client'
import { getMembers } from '../api/members'
import './TeamWork.css'

const stages = { TODO: '할 일', IN_PROGRESS: '진행 중', DONE: '완료' }
const card = { title: '', description: '', stage: 'TODO', assigneeId: '' }
const entry = { title: '', room: '', startsAt: '', endsAt: '' }

function monthStart(offset) {
  const [year, month] = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit',
  }).format(new Date()).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10)
}

export default function TeamWork({ orgId, calendar, userId, owner }) {
  const [form, setForm] = useState(null)
  const [offset, setOffset] = useState(0)
  const [members, setMembers] = useState([])
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [revision, setRevision] = useState(0)
  const month = monthStart(offset)
  const path = calendar ? `/api/calendars/${orgId}/events` : `/api/boards/${orgId}/cards`
  const range = new URLSearchParams({
    from: `${month}T00:00+09:00`, to: `${monthStart(offset + 1)}T00:00+09:00`,
  })
  const query = calendar ? `${path}?${range}` : path

  useEffect(() => {
    let active = true
    apiRequest(query).then((items) => {
      if (active) setResult({ query, items })
    }).catch((failure) => {
      if (active) setResult({ query, error: failure.message })
    })
    return () => { active = false }
  }, [query, revision])

  useEffect(() => {
    if (calendar) return
    let active = true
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
    return () => { active = false }
  }, [calendar, orgId])

  async function save(item, method) {
    setPending(true)
    setError('')
    try {
      const { id, ...body } = item
      if (calendar && method !== 'DELETE') {
        body.startsAt += '+09:00'
        body.endsAt += '+09:00'
      }
      await apiRequest(id ? `${path}/${id}` : path, {
        method, ...(method !== 'DELETE' && { body: JSON.stringify(body) }),
      })
      setForm(null)
      setRevision((value) => value + 1)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setPending(false)
    }
  }

  function field(key) {
    return { value: form[key], onChange: (event) => setForm({ ...form, [key]: event.target.value }) }
  }

  function renderItem(item) {
    const assignee = members.find(({ userId }) => userId === item.assigneeId)
    const canChange = !calendar || owner || item.authorId === userId
    return (
      <li key={item.id}>
        <strong>{item.title}</strong>
        {calendar ? <p>{item.startsAt.slice(0, 16).replace('T', ' ')} ~ {item.endsAt.slice(0, 16).replace('T', ' ')} {item.room}</p> : (
          <>{item.description && <p>{item.description}</p>}{assignee && <p>담당자 {assignee.displayName}</p>}</>
        )}
        {canChange && <div className="team-work-actions">
          <button type="button" disabled={pending} onClick={() => setForm(calendar ? {
            id: item.id, title: item.title, room: item.room, startsAt: item.startsAt.slice(0, 16), endsAt: item.endsAt.slice(0, 16),
          } : { ...item, assigneeId: item.assigneeId ?? '' })}>수정</button>
          <button type="button" disabled={pending} onClick={() => {
            if (window.confirm('이 항목을 삭제할까요?')) void save({ id: item.id }, 'DELETE')
          }}>삭제</button>
        </div>}
      </li>
    )
  }

  const items = result?.query === query ? result.items ?? [] : []
  return (
    <section className="team-work">
      <header className="team-work-actions">
        <h1>{calendar ? '팀 캘린더' : '칸반 보드'}</h1>
        {calendar && <>
          <button type="button" onClick={() => setOffset(offset - 1)}>이전 달</button>
          <strong>{month.slice(0, 7)}</strong>
          <button type="button" onClick={() => setOffset(offset + 1)}>다음 달</button>
        </>}
        <button type="button" disabled={pending} onClick={() => setForm(calendar ? entry : card)}>
          {calendar ? '일정 추가' : '카드 추가'}
        </button>
      </header>
      {result?.query !== query && <p role="status">불러오는 중…</p>}
      {result?.query === query && result.error && <p role="alert">{result.error}</p>}
      {error && <p role="alert">{error}</p>}
      {form && (
        <form className="team-work-form" onSubmit={(event) => {
          event.preventDefault()
          void save(form, form.id ? 'PUT' : 'POST')
        }}>
          <fieldset disabled={pending}>
            <legend>{form.id ? '항목 수정' : '새 항목'}</legend>
            <label>제목<input required maxLength={120} {...field('title')} /></label>
            {calendar ? <>
              <label>회의실 (선택)<input maxLength={100} {...field('room')} /></label>
              <label>시작 (한국 시간)<input required type="datetime-local" {...field('startsAt')} /></label>
              <label>종료 (한국 시간)<input required type="datetime-local" {...field('endsAt')} /></label>
            </> : <>
              <label>내용<textarea maxLength={2000} {...field('description')} /></label>
              <label>상태<select {...field('stage')}>
                {Object.entries(stages).map(([stage, label]) => <option key={stage} value={stage}>{label}</option>)}
              </select></label>
              <label>담당자<select {...field('assigneeId')}>
                <option value="">미지정</option>
                {form.assigneeId && !members.some(({ userId }) => userId === form.assigneeId) && (
                  <option value={form.assigneeId}>현재 담당자</option>
                )}
                {members.map(({ userId, displayName }) => <option key={userId} value={userId}>{displayName}</option>)}
              </select></label>
            </>}
            <div className="team-work-actions">
              <button type="submit">저장</button>
              <button type="button" onClick={() => setForm(null)}>취소</button>
            </div>
          </fieldset>
        </form>
      )}
      {calendar ? (
        <ul>{items.map(renderItem)}{result?.items && !items.length && <li>등록된 일정이 없어요.</li>}</ul>
      ) : (
        <div className="team-work-board">
          {Object.entries(stages).map(([stage, label]) => (
            <section key={stage}><h2>{label}</h2><ul>{items.filter((item) => item.stage === stage).map(renderItem)}</ul></section>
          ))}
        </div>
      )}
    </section>
  )
}
