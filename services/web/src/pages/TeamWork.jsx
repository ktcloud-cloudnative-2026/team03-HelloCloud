import { useEffect, useState } from 'react'
import { apiRequest } from '../api/client'
import { getMembers } from '../api/members'
import './TeamWork.css'

const stages = { TODO: '할 일', IN_PROGRESS: '진행 중', DONE: '완료' }
const card = { title: '', description: '', stage: 'TODO', assigneeId: '', startDate: '', dueDate: '' }
const entry = { title: '', room: '', startsAt: '', endsAt: '', reminderMinutesBefore: '10' }
const day = 24 * 60 * 60 * 1000

function Timeline({ items }) {
  const scheduled = items.filter(({ startDate, dueDate }) => startDate && dueDate)
  if (!scheduled.length) return <p>시작일과 마감일을 입력하면 타임라인에 표시됩니다.</p>

  const start = Math.min(...scheduled.map(({ startDate }) => Date.parse(startDate)))
  const end = Math.max(...scheduled.map(({ dueDate }) => Date.parse(dueDate))) + day
  return (
    <ul className="team-work-timeline">
      {scheduled.map(({ id, title, startDate, dueDate }) => {
        const offset = (Date.parse(startDate) - start) / (end - start) * 100
        const duration = (Date.parse(dueDate) + day - Date.parse(startDate)) / (end - start) * 100
        return (
          <li key={id}>
            <strong>{title}</strong>
            <span>{startDate} ~ {dueDate}</span>
            <div className="team-work-timeline-track">
              <div
                aria-hidden="true"
                className="team-work-timeline-bar"
                style={{ marginInlineStart: offset + '%', width: duration + '%' }}
              />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

const calendarDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
})
const calendarTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const weekDays = ['일', '월', '화', '수', '목', '금', '토']

function localDateTime(value) {
  const date = new Date(value)
  return calendarDay.format(date) + 'T' + calendarTime.format(date)
}

function MonthCalendar({ month, items, renderItem, onAdd, pending }) {
  const [selected, setSelected] = useState(null)
  const start = Date.parse(month)
  const firstWeekday = new Date(start).getUTCDay()
  const today = calendarDay.format(new Date())
  const days = []
  for (let time = start; new Date(time).toISOString().slice(0, 7) === month.slice(0, 7); time += day) {
    const date = new Date(time).toISOString().slice(0, 10)
    const from = Date.parse(date + 'T00:00+09:00')
    const events = items.filter((item) => Date.parse(item.startsAt) < from + day && Date.parse(item.endsAt) > from)
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    days.push({ date, events })
  }
  const current = days.find(({ date }) => date === selected)
    ?? days.find(({ date }) => date === today) ?? days[0]

  return (
    <div className="team-work-calendar">
      <div className="team-work-calendar-grid" aria-label={month.slice(0, 7) + ' 월간 달력'}>
        {weekDays.map((label) => <span className="team-work-weekday" key={label}>{label}</span>)}
        {Array.from({ length: firstWeekday }, (_, index) => <span key={index} aria-hidden="true" />)}
        {days.map(({ date, events }) => (
          <button type="button" key={date} aria-label={date + ' 일정 ' + events.length + '개'}
            aria-current={date === today ? 'date' : undefined} aria-pressed={date === current.date}
            onClick={() => setSelected(date)}>
            <span className="team-work-calendar-date">
              <strong>{Number(date.slice(-2))}</strong>
              {events.length > 0 && <span className="team-work-calendar-count" aria-hidden="true">{events.length}</span>}
            </span>
            {events.slice(0, 2).map((event) => (
              <span key={event.id} className="team-work-calendar-event" title={event.title}>
                {calendarDay.format(new Date(event.startsAt)) === date && calendarTime.format(new Date(event.startsAt)) + ' '}
                {event.title}
              </span>
            ))}
            {events.length > 2 && <span className="team-work-calendar-more">+{events.length - 2}</span>}
          </button>
        ))}
      </div>
      <section className="team-work-calendar-agenda" aria-label="선택한 날 일정">
        <div className="team-work-actions team-work-calendar-detail">
          <h2>{Number(current.date.slice(5, 7))}월 {Number(current.date.slice(-2))}일 일정</h2>
          <button type="button" disabled={pending} onClick={() => onAdd(current.date)}>이 날짜에 추가</button>
        </div>
        <ul>{current.events.length ? current.events.map((item) => renderItem(item)) : <li>등록된 일정이 없어요.</li>}</ul>
      </section>
    </div>
  )
}

function monthStart(offset) {
  const [year, month] = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit',
  }).format(new Date()).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10)
}

export default function TeamWork({ orgId, calendar, userId, owner, onOpenSource }) {
  const [form, setForm] = useState(null)
  const [offset, setOffset] = useState(0)
  const [members, setMembers] = useState([])
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [revision, setRevision] = useState(0)
  const [scope, setScope] = useState('TEAM')
  const [timeline, setTimeline] = useState(false)
  const [google, setGoogle] = useState(null)
  const month = monthStart(offset)
  const path = calendar ? `/api/calendars/${orgId}/events` : `/api/boards/${orgId}/cards`
  const range = new URLSearchParams({
    scope,
    from: `${month}T00:00+09:00`, to: `${monthStart(offset + 1)}T00:00+09:00`,
  })
  const query = calendar ? `${path}?${range}` : path

  useEffect(() => {
    let active = true
    let timer
    async function refresh() {
      try {
        const items = await apiRequest(query)
        if (active) setResult({ query, items })
      } catch (failure) {
        if (active) setResult({ query, error: failure.message })
      } finally {
        if (active) timer = window.setTimeout(() => { void refresh() }, 2000)
      }
    }
    void refresh()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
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

  useEffect(() => {
    if (!calendar) return undefined
    let active = true
    apiRequest('/api/calendars/me/google-calendar')
      .then((settings) => { if (active) setGoogle(settings) })
      .catch((failure) => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [calendar])

  async function connectGoogle() {
    try {
      const { authorizationUrl } = await apiRequest('/api/calendars/me/google-calendar', { method: 'POST' })
      window.location.assign(authorizationUrl)
    } catch (failure) {
      setError(failure.message)
    }
  }

  async function disconnectGoogle() {
    try {
      await apiRequest('/api/calendars/me/google-calendar', { method: 'DELETE' })
      setGoogle((current) => ({ ...current, connected: false }))
    } catch (failure) {
      setError(failure.message)
    }
  }

  async function save(item, method) {
    setPending(true)
    setError('')
    try {
      const { id, ...body } = item
      if (calendar && method !== 'DELETE') {
        body.startsAt += '+09:00'
        body.endsAt += '+09:00'
        body.scope = scope
        body.reminderMinutesBefore = body.room.trim() ? Number(body.reminderMinutesBefore) : 0
      } else if (!calendar && method !== 'DELETE') {
        body.startDate ||= null
        body.dueDate ||= null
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

  async function swap(id, swapWithId) {
    setError('')
    setPending(true)
    try {
      await apiRequest(path + '/' + id + '/position', {
        method: 'PATCH', body: JSON.stringify({ swapWithId }),
      })
      setRevision((value) => value + 1)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setPending(false)
    }
  }

  function renderItem(item, previous, next) {
    const assignee = members.find(({ userId }) => userId === item.assigneeId)
    const canChange = !calendar || owner || item.authorId === userId
    return (
      <li key={item.id}>
        <strong>{item.title}</strong>
        {calendar ? <p>{localDateTime(item.startsAt).replace('T', ' ')} ~ {localDateTime(item.endsAt).replace('T', ' ')} {item.room}{item.reminderMinutesBefore > 0 && ' · ' + item.reminderMinutesBefore + '분 전 알림'}</p> : (
          <>{item.description && <p>{item.description}</p>}{assignee && <p>담당자 {assignee.displayName}</p>}</>
        )}
        {!calendar && item.sourceMessageId && (
          <button type="button" onClick={() => onOpenSource(item)}>원본 메시지 보기</button>
        )}
        {canChange && <div className="team-work-actions">
          {!calendar && previous && <button type="button" disabled={pending}
            onClick={() => { void swap(item.id, previous.id) }}>위로</button>}
          {!calendar && next && <button type="button" disabled={pending}
            onClick={() => { void swap(item.id, next.id) }}>아래로</button>}
          <button type="button" disabled={pending} onClick={() => setForm(calendar ? {
            id: item.id, title: item.title, room: item.room, startsAt: localDateTime(item.startsAt), endsAt: localDateTime(item.endsAt),
            reminderMinutesBefore: String(item.reminderMinutesBefore ?? 10),
          } : { ...item, assigneeId: item.assigneeId ?? '', startDate: item.startDate ?? '', dueDate: item.dueDate ?? '' })}>수정</button>
          <button type="button" disabled={pending} onClick={() => {
            if (window.confirm('이 항목을 삭제할까요?')) void save({ id: item.id }, 'DELETE')
          }}>삭제</button>
        </div>}
      </li>
    )
  }

  const items = result?.query === query ? result.items ?? [] : []
  return (
    <section className={calendar ? 'team-work calendar-page' : 'team-work'}>
      <header className="team-work-actions">
        <h1>{calendar ? '캘린더' : '칸반 보드'}</h1>
        {!calendar && (
          <button type="button" aria-pressed={timeline} onClick={() => setTimeline(!timeline)}>타임라인</button>
        )}
        {calendar && <>
          {google?.available && (google.connected
            ? <button type="button" onClick={() => { void disconnectGoogle() }}>Google Calendar 연결 해제</button>
            : <button type="button" onClick={() => { void connectGoogle() }}>Google Calendar 연결</button>)}
          <label>
            일정 범위
            <select value={scope} onChange={(event) => {
              setScope(event.target.value)
              setForm(null)
              setError('')
            }}>
              <option value="TEAM">팀 일정</option>
              <option value="PERSONAL">개인 일정</option>
            </select>
          </label>
          <button type="button" onClick={() => setOffset(offset - 1)}>이전 달</button>
          <strong>{month.slice(0, 7)}</strong>
          <button type="button" onClick={() => setOffset(offset + 1)}>다음 달</button>
        </>}
        <button type="button" className="team-work-primary" disabled={pending} onClick={() => setForm(calendar ? entry : card)}>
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
              {scope === 'TEAM' && (
                <label>회의실 (선택)<input maxLength={100} {...field('room')} /></label>
              )}
              {form.room.trim() && (
                <label>시작 전 알림 (분, 0은 끄기)
                  <input required type="number" min="0" max="2147483647" step="1" {...field('reminderMinutesBefore')} />
                </label>
              )}
              <label>시작 (한국 시간)<input required type="datetime-local" {...field('startsAt')} /></label>
              <label>종료 (한국 시간)<input required type="datetime-local" {...field('endsAt')} /></label>
            </> : <>
              <label>내용<textarea maxLength={4000} {...field('description')} /></label>
              <label>시작일<input type="date" {...field('startDate')} /></label>
              <label>마감일<input type="date" min={form.startDate || undefined} {...field('dueDate')} /></label>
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
              <button type="submit" className="team-work-primary">저장</button>
              <button type="button" onClick={() => setForm(null)}>취소</button>
            </div>
          </fieldset>
        </form>
      )}
      {calendar ? (
        <MonthCalendar key={month} month={month} items={items} renderItem={renderItem} pending={pending}
          onAdd={(date) => setForm({ ...entry, startsAt: date + 'T09:00', endsAt: date + 'T10:00' })} />
      ) : timeline ? <Timeline items={items} /> : (
        <div className="team-work-board">
          {Object.entries(stages).map(([stage, label]) => (
            <section key={stage}><h2>{label}</h2><ul>{items.filter((item) => item.stage === stage).map((item, index, column) => renderItem(item, column[index - 1], column[index + 1]))}</ul></section>
          ))}
        </div>
      )}
    </section>
  )
}
