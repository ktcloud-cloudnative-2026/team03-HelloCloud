import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { apiRequest } from '../../src/api/client'
import { getMembers } from '../../src/api/members'
import TeamWork from '../../src/pages/TeamWork'

vi.mock('../../src/api/client', () => ({ apiRequest: vi.fn() }))
vi.mock('../../src/api/members', () => ({ getMembers: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  getMembers.mockResolvedValue({ items: [{ userId: 'u1', displayName: '작성자' }], total: 1 })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function field(label, value) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

function clicked(name) {
  fireEvent.click(screen.getByRole('button', { name }))
}

test('칸반에서 날짜가 있는 카드를 타임라인에 표시하고 카드 저장·이동·삭제를 요청한다', async () => {
  const path = '/api/boards/1/cards'
  const cards = [
    { id: 'c1', title: '첫 카드', stage: 'TODO', startDate: '2026-12-01', dueDate: '2026-12-02', assigneeId: 'u1', description: '본문', sourceMessageId: 'm1' },
    { id: 'c2', title: '둘째 카드', stage: 'TODO' },
  ]
  apiRequest.mockImplementation(async (_path, action) => action ? {} : cards)
  const openSource = vi.fn()
  render(<TeamWork orgId="1" onOpenSource={openSource} />)
  await screen.findByText('첫 카드')
  await screen.findByText('담당자 작성자')
  clicked('원본 메시지 보기')
  expect(openSource).toHaveBeenCalledWith(cards[0])
  clicked('타임라인')
  expect(screen.getByText('2026-12-01 ~ 2026-12-02')).toBeTruthy()
  expect(screen.queryByText('둘째 카드')).toBeNull()
  clicked('타임라인')
  clicked('아래로')
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(path + '/c1/position', {
    method: 'PATCH', body: JSON.stringify({ swapWithId: 'c2' }),
  }))
  clicked('카드 추가')
  field('제목', '새 카드')
  field('내용', '카드 본문')
  field('시작일', '2026-12-01')
  field('마감일', '2026-12-03')
  field('담당자', 'u1')
  clicked('저장')
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(path, expect.objectContaining({ method: 'POST' })))
  const changed = screen.getByText('첫 카드').closest('li')
  fireEvent.click(within(changed).getByRole('button', { name: '수정' }))
  field('상태', 'DONE')
  clicked('저장')
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(path + '/c1', expect.objectContaining({ method: 'PUT' })))
  fireEvent.click(within(changed).getByRole('button', { name: '삭제' }))
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(path + '/c1', { method: 'DELETE' }))
})

test('캘린더에서 개인 범위와 회의실 알림 시간을 선택하고 Google 연결을 해제한다', async () => {
  vi.setSystemTime(new Date('2026-12-10T10:00:00+09:00'))
  const path = '/api/calendars/1/events'
  const google = '/api/calendars/me/google-calendar'
  const reservation = { id: 'e1', title: '예약', room: 'A', authorId: 'u2',
    startsAt: '2026-12-09T03:00Z', endsAt: '2026-12-09T04:00Z', reminderMinutesBefore: 10 }
  apiRequest.mockImplementation(async (url, action) => {
    if (url === google) return { connected: !action, available: true }
    if (action) return reservation
    return url.includes('PERSONAL') ? [] : [reservation]
  })
  render(<TeamWork orgId="1" userId="u1" calendar owner />)
  const date = await screen.findByRole('button', { name: '2026-12-09 일정 1개' })
  expect(within(date).getByText('12:00 예약')).toBeTruthy()
  await screen.findByRole('button', { name: 'Google Calendar 연결 해제' })
  clicked('Google Calendar 연결 해제')
  await screen.findByRole('button', { name: 'Google Calendar 연결', exact: true })
  clicked('다음 달')
  clicked('이전 달')
  fireEvent.click(await screen.findByRole('button', { name: '2026-12-09 일정 1개' }))
  clicked('수정')
  expect(screen.getByLabelText('시작 (한국 시간)').value).toBe('2026-12-09T12:00')
  field('시작 전 알림 (분, 0은 끄기)', '5')
  clicked('저장')
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(path + '/e1', {
    method: 'PUT', body: expect.stringContaining('"reminderMinutesBefore":5'),
  }))
  field('일정 범위', 'PERSONAL')
  await screen.findByText('등록된 일정이 없어요.')
  clicked('2026-12-10 일정 0개')
  clicked('이 날짜에 추가')
  expect(screen.getByLabelText('시작 (한국 시간)').value).toBe('2026-12-10T09:00')
  field('제목', '개인 일정')
  field('시작 (한국 시간)', '2026-12-10T09:00')
  field('종료 (한국 시간)', '2026-12-10T10:00')
  clicked('저장')
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(path, {
    method: 'POST', body: expect.stringContaining('"scope":"PERSONAL"'),
  }))
})
