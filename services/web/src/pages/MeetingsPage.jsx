import { useEffect, useRef, useState } from 'react'
import { Room, RoomEvent, Track } from 'livekit-client'
import { apiRequest } from '../api/client'

const meetingsPath = '/api/meetings'

function Call({ meeting, onLeave }) {
  const [room, setRoom] = useState(null)
  const [error, setError] = useState('')
  const [controls, setControls] = useState({ mic: false, camera: false, screen: false })
  const [people, setPeople] = useState([])
  const tracks = useRef(new Map())
  const videoArea = useRef(null)

  useEffect(() => {
    const connection = new Room({ adaptiveStream: true, dynacast: true })
    let active = true
    const attachments = tracks.current
    const refresh = () => {
      if (!active) return
      const list = [connection.localParticipant, ...connection.remoteParticipants.values()]
      setPeople(list.filter(({ identity }) => identity).map(({ identity, name }) => name || identity))
    }
    const attach = (track) => {
      if (!active || attachments.has(track)) return
      const element = track.attach()
      element.autoplay = true
      element.playsInline = true
      if (track.kind === Track.Kind.Video) element.style.maxWidth = '100%'
      videoArea.current?.appendChild(element)
      attachments.set(track, element)
    }
    const detach = (track) => {
      track.detach()
      attachments.get(track)?.remove()
      attachments.delete(track)
    }
    connection.on(RoomEvent.TrackSubscribed, attach)
    connection.on(RoomEvent.TrackUnsubscribed, detach)
    connection.on(RoomEvent.LocalTrackPublished, (publication) => {
      if (publication.track?.kind === Track.Kind.Video) attach(publication.track)
    })
    connection.on(RoomEvent.LocalTrackUnpublished, (publication) => {
      if (publication.track) detach(publication.track)
    })
    connection.on(RoomEvent.ParticipantConnected, refresh)
    connection.on(RoomEvent.ParticipantDisconnected, refresh)
    connection.on(RoomEvent.Disconnected, () => {
      if (active) {
        setRoom(null)
        setPeople([])
        setError('회의 연결이 종료되었습니다.')
      }
    })
    async function connect() {
      try {
        const { token, livekitUrl } = await apiRequest(meetingsPath + '/' + meeting.id + '/token')
        if (!active) return
        await connection.connect(livekitUrl, token)
        if (!active) { await connection.disconnect(); return }
        setRoom(connection)
        refresh()
      } catch (failure) {
        if (active) setError(failure.message)
      }
    }
    void connect()
    return () => {
      active = false
      for (const track of attachments.keys()) detach(track)
      void connection.disconnect()
    }
  }, [meeting.id])

  async function toggle(kind) {
    if (!room) return
    setError('')
    const enabled = !controls[kind]
    try {
      if (kind === 'mic') await room.localParticipant.setMicrophoneEnabled(enabled)
      if (kind === 'camera') await room.localParticipant.setCameraEnabled(enabled)
      if (kind === 'screen') await room.localParticipant.setScreenShareEnabled(enabled)
      setControls((current) => ({ ...current, [kind]: enabled }))
    } catch (failure) {
      setError(failure.message)
    }
  }

  return (
    <section>
      <h2>{meeting.title}</h2>
      {error && <p role="alert">{error}</p>}
      <div className="team-work-actions">
        {Object.entries({ mic: '마이크', camera: '카메라', screen: '화면 공유' })
          .map(([kind, label]) => <button key={kind} type="button" aria-pressed={controls[kind]} disabled={!room}
            onClick={() => { void toggle(kind) }}>{label}</button>)}
        <button type="button" onClick={onLeave}>나가기</button>
      </div>
      <p>참여자 {people.length}명</p>
      <ul>{people.map((person, index) => <li key={person + index}>{person}</li>)}</ul>
      <div ref={videoArea} />
    </section>
  )
}

export default function MeetingsPage({ orgId, userId, owner }) {
  const [list, setList] = useState([])
  const [title, setTitle] = useState('')
  const [active, setActive] = useState(null)
  const [transcript, setTranscript] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    apiRequest(meetingsPath + '?' + new URLSearchParams({ orgId }))
      .then((rooms) => { if (current) setList(rooms) })
      .catch((failure) => { if (current) setError(failure.message) })
    return () => { current = false }
  }, [orgId])

  async function add(event) {
    event.preventDefault()
    setError('')
    try {
      const meeting = await apiRequest(meetingsPath, { method: 'POST', body: JSON.stringify({ orgId, title }) })
      setList((current) => [meeting, ...current])
      setTitle('')
    } catch (failure) {
      setError(failure.message)
    }
  }

  async function end(meeting) {
    setError('')
    try {
      await apiRequest(meetingsPath + '/' + meeting.id + '/end', { method: 'POST' })
      setList((current) => current.map((entry) => entry.id === meeting.id ? { ...entry, endedAt: new Date().toISOString() } : entry))
      setActive((current) => current?.id === meeting.id ? null : current)
    } catch (failure) {
      setError(failure.message)
    }
  }

  async function loadTranscript(meeting) {
    setError('')
    setTranscript(null)
    try {
      const result = await apiRequest(meetingsPath + '/' + meeting.id + '/transcript')
      setTranscript({ ...result, title: meeting.title })
    } catch (failure) {
      setError(failure.message)
    }
  }

  return (
    <section className="team-work">
      <h1>회의</h1>
      {error && <p role="alert">{error}</p>}
      <form className="team-work-actions" onSubmit={(event) => { void add(event) }}>
        <input aria-label="회의 제목" required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} />
        <button type="submit">회의 만들기</button>
      </form>
      <ul>
        {list.map((meeting) => <li key={meeting.id} className="team-work-actions">
          <strong>{meeting.title}</strong>
          {meeting.endedAt ? <button type="button" onClick={() => { void loadTranscript(meeting) }}>전사 보기</button> : <>
            <button type="button" onClick={() => setActive(meeting)}>입장</button>
            {(owner || meeting.createdBy === userId) && <button type="button" onClick={() => { void end(meeting) }}>종료</button>}
          </>}
        </li>)}
      </ul>
      {active && <Call key={active.id} meeting={active} onLeave={() => setActive(null)} />}
      {transcript && <section>
        <h2>{transcript.title}</h2>
        {transcript.content && <p style={{ whiteSpace: 'pre-wrap' }}>{transcript.content}</p>}
        {!transcript.content && transcript.status === null && (
          <p>등록된 전사가 없습니다. 녹음을 끈 회의에서는 전사가 생성되지 않습니다.</p>
        )}
        {!transcript.content && transcript.status !== null && (
          <p>{transcript.status === 'FAILED' ? '전사에 실패했습니다.' : '저장된 전사 결과를 기다리고 있습니다.'}</p>
        )}
      </section>}
    </section>
  )
}
