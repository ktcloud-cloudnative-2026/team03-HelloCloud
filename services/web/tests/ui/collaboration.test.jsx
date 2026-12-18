import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { apiRequest } from '../../src/api/client'
import { getMembers } from '../../src/api/members'
import DocumentsPage from '../../src/pages/DocumentsPage'
import MeetingsPage from '../../src/pages/MeetingsPage'
import NotificationsPage from '../../src/pages/NotificationsPage'

const { providers, rooms } = vi.hoisted(() => ({ providers: [], rooms: [] }))
vi.mock('../../src/api/client', () => ({ apiRequest: vi.fn() }))
vi.mock('../../src/api/members', () => ({ getMembers: vi.fn() }))
vi.mock('../../src/auth/keycloak', () => ({ getAccessToken: vi.fn() }))
vi.mock('@hocuspocus/provider', () => ({
  HocuspocusProvider: class {
    constructor(options) {
      providers.push(options)
    }
    destroy() {}
  },
}))
vi.mock('livekit-client', () => ({
  RoomEvent: {
    TrackSubscribed: 'subscribed', TrackUnsubscribed: 'unsubscribed',
    LocalTrackPublished: 'published', LocalTrackUnpublished: 'unpublished',
    ParticipantConnected: 'joined', ParticipantDisconnected: 'left', Disconnected: 'disconnected',
  },
  Track: { Kind: { Video: 'video' } },
  Room: class {
    constructor() {
      this.events = new Map()
      this.remoteParticipants = new Map()
      this.localParticipant = {
        identity: 'u1', setMicrophoneEnabled: vi.fn(), setCameraEnabled: vi.fn(), setScreenShareEnabled: vi.fn(),
      }
      this.connect = vi.fn()
      this.disconnect = vi.fn()
      rooms.push(this)
    }
    on(event, callback) { this.events.set(event, callback) }
  },
}))

beforeEach(() => {
  vi.resetAllMocks()
  providers.length = 0
  rooms.length = 0
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function change(label, value) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

function click(name) {
  fireEvent.click(screen.getByRole('button', { name, exact: true }))
}

test('알림을 즉시 발송하고 예약을 취소하며 수신 채널과 읽음 상태를 변경한다', async () => {
  const base = '/api/notifications'
  const channels = { webEnabled: true, emailEnabled: false }
  getMembers.mockResolvedValue({ items: [{ userId: 'u1', displayName: '받는 사람' }], total: 1 })
  apiRequest.mockImplementation(async (path, action) => {
    if (path === base + '/me?orgId=1') return [{ id: 'n1', title: '받은 알림', body: '안내', scheduledAt: '2026-12-09T00:00Z' }]
    if (path.endsWith('/channels')) return action ? JSON.parse(action.body) : channels
    return { id: 's1' }
  })
  render(<NotificationsPage orgId="1" />)
  const recipient = await screen.findByRole('checkbox', { name: '받는 사람' })
  expect(screen.getByRole('button', { name: '지금 보내기' }).disabled).toBe(true)
  fireEvent.click(recipient)
  expect(screen.getByText('1명 선택')).toBeTruthy()
  const send = (title) => {
    change('제목', title)
    change('내용', '테스트')
  }
  send('즉시')
  click('지금 보내기')
  await screen.findByText('알림을 보냈습니다.')
  expect(apiRequest).toHaveBeenCalledWith(base, { method: 'POST', body: expect.stringContaining('"recipientIds":["u1"]') })
  expect(recipient.checked).toBe(false)
  change('멤버 검색', '없는 이름')
  expect(screen.getByText('검색 결과가 없습니다.')).toBeTruthy()
  change('멤버 검색', '받는')
  fireEvent.click(screen.getByRole('checkbox', { name: '받는 사람' }))
  click('선택 해제')
  expect(screen.getByRole('button', { name: '지금 보내기' }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: '받는 사람' }))
  send('예약')
  change('예약 시각 (한국 시간)', '2026-12-10T09:00')
  click('예약 보내기')
  await screen.findByText('발송을 예약했습니다.')
  click('예약 취소')
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(base + '/scheduled/s1', { method: 'DELETE' }))
  expect(screen.queryByRole('button', { name: '예약 취소' })).toBeNull()
  fireEvent.click(screen.getByLabelText('이메일 알림 받기'))
  await waitFor(() => expect(screen.getByLabelText('이메일 알림 받기').checked).toBe(true))
  fireEvent.click(screen.getByLabelText('웹 알림 받기'))
  await waitFor(() => expect(screen.getByLabelText('웹 알림 받기').checked).toBe(false))
  click('읽음')
  await waitFor(() => expect(screen.queryByRole('button', { name: '읽음' })).toBeNull())
})

test('공동 문서를 생성·수정하며 드로잉은 원격 선을 렌더링하고 지울 수 있다', async () => {
  const drawing = { id: 'd1', title: '그림', type: 'DRAWING', createdBy: 'u2' }
  const doc = { id: 'd2', title: '문서', type: 'DOCUMENT', createdBy: 'u1' }
  apiRequest.mockImplementation(async (_path, action) => action ? doc : [drawing])
  const context = {
    clearRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
  }
  vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
  render(<DocumentsPage orgId="1" userId="u1" />)
  await screen.findByRole('button', { name: '그림' })
  change('새 문서 제목', '문서')
  change('문서 유형', 'DOCUMENT')
  const beforeDocument = providers.length
  click('만들기')
  const editor = await screen.findByRole('textbox', { name: '공동 문서 본문' })
  await waitFor(() => expect(providers.length).toBeGreaterThan(beforeDocument))
  const documentProvider = providers.at(-1)
  act(() => documentProvider.onSynced({ state: true }))
  fireEvent.change(editor, { target: { value: '처음 내용 끝' } })
  fireEvent.change(editor, { target: { value: '처음 다른 내용 끝' } })
  expect(documentProvider.document.getText('content').toString()).toBe('처음 다른 내용 끝')
  const beforeDrawing = providers.length
  click('그림')
  const canvas = await screen.findByLabelText('공동 드로잉 캔버스')
  await waitFor(() => expect(providers.length).toBeGreaterThan(beforeDrawing))
  const drawingProvider = providers.at(-1)
  act(() => drawingProvider.onSynced({ state: true }))
  canvas.setPointerCapture = vi.fn()
  canvas.hasPointerCapture = () => true
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 })
  fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 })
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 20, clientY: 20 })
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 20, clientY: 20 })
  const strokes = drawingProvider.document.getArray('strokes')
  act(() => strokes.push([[[0, 0], [1, 1]]]))
  await waitFor(() => expect(context.lineTo).toHaveBeenCalledWith(960, 540))
  click('전체 지우기')
  expect(strokes.length).toBe(0)
  click('삭제')
  await waitFor(() => expect(screen.queryByRole('button', { name: '문서' })).toBeNull())
})

test('회의 생성·입장·미디어 제어·종료와 전사 조회를 연결한다', async () => {
  const meeting = { id: 'm1', title: '새 회의', createdBy: 'u1' }
  apiRequest.mockImplementation(async (path) => {
    if (path.includes('?')) return []
    if (path.endsWith('/token')) return { token: 'fixture', livekitUrl: 'wss://meeting.test' }
    if (path.endsWith('/transcript')) return { status: 'DONE', content: '전사 내용' }
    return meeting
  })
  render(<MeetingsPage orgId="1" userId="u1" />)
  change('회의 제목', '새 회의')
  click('회의 만들기')
  const item = (await screen.findByText('새 회의')).closest('li')
  fireEvent.click(within(item).getByRole('button', { name: '입장' }))
  await screen.findByText('참여자 1명')
  const room = rooms[0]
  act(() => {
    room.remoteParticipants.set('u2', { identity: 'u2', name: '동료' })
    room.events.get('joined')()
  })
  expect(screen.getByText('참여자 2명')).toBeTruthy()
  const video = document.createElement('video')
  const track = { kind: 'video', attach: () => video, detach: vi.fn() }
  act(() => room.events.get('published')({ track }))
  expect(video.isConnected).toBe(true)
  act(() => room.events.get('unpublished')({ track }))
  expect(video.isConnected).toBe(false)
  for (const label of ['마이크', '카메라', '화면 공유']) {
    click(label)
    await waitFor(() => expect(screen.getByRole('button', { name: label }).getAttribute('aria-pressed')).toBe('true'))
  }
  expect(room.localParticipant.setScreenShareEnabled).toHaveBeenCalledWith(true)
  click('나가기')
  expect(room.disconnect).toHaveBeenCalled()
  click('종료')
  await screen.findByRole('button', { name: '전사 보기' })
  click('전사 보기')
  await screen.findByText('전사 내용')
})

test.each([
  [null, '등록된 전사가 없습니다. 녹음을 끈 회의에서는 전사가 생성되지 않습니다.'],
  ['PENDING', '저장된 전사 결과를 기다리고 있습니다.'],
  ['RUNNING', '저장된 전사 결과를 기다리고 있습니다.'],
  ['FAILED', '전사에 실패했습니다.'],
])('전사 상태 %s에 맞는 안내를 표시한다', async (status, message) => {
  apiRequest.mockResolvedValueOnce([{ id: 'm1', title: '종료된 회의', endedAt: '2026-12-15T01:00:00Z' }])
    .mockResolvedValueOnce({ status, content: null })
  render(<MeetingsPage orgId="1" userId="u1" />)
  fireEvent.click(await screen.findByRole('button', { name: '전사 보기' }))
  await screen.findByText(message)
})
