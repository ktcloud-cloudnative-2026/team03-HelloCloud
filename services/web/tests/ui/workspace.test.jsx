import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from '../../src/App'
import { apiRequest } from '../../src/api/client'

vi.mock('../../src/api/client', () => ({ apiRequest: vi.fn() }))
vi.mock('../../src/auth/keycloak', () => ({
  getAccessToken: vi.fn(), getCurrentUserId: () => 'u1',
  login: vi.fn(), logout: vi.fn(), register: vi.fn(), signUpWithGoogle: vi.fn(),
}))
vi.mock('../../src/pages/dashboard/useDashboardData', () => ({ useDashboardData: () => ({ activities: [] }) }))
vi.mock('../../src/pages/chat/chatConnection', () => ({
  chatSocketUrl: () => 'wss://chat.test',
  createChatConnection: ({ onSubscribed }) => ({
    subscribe: (id) => queueMicrotask(() => onSubscribed(id)),
    unsubscribe() {},
    close() {},
  }),
}))

const organization = { id: '1', name: '기존 조직', role: 'OWNER' }
const source = { id: 'm1', seq: 1, channelId: 'ch1', senderId: 'u2', senderType: 'SYSTEM',
  text: '원본 메시지', createdAt: '2026-12-09T00:00Z' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url) => ({ ok: true, json: async () => url === '/features/collaboration.json' })))
  vi.stubGlobal('CSS', { escape: (value) => value })
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
  window.HTMLElement.prototype.scrollTo = vi.fn()
  apiRequest.mockImplementation(async (path, options) => {
    if (path.startsWith('/api/orgs/1/members')) return { total: 0, items: [] }
    if (path.startsWith('/api/orgs') && !options) return { items: [organization] }
    if (path === '/api/me') return { id: 'u1', displayName: '작성자' }
    if (path.startsWith('/api/chat/channels/')) return [source]
    if (path.startsWith('/api/chat/channels')) return [{ id: 'ch1', name: '대화방' }]
    if (path === '/api/boards/1/cards') return [{
      id: 'c1', title: '채팅에서 만든 카드', stage: 'TODO', sourceMessageId: 'm1', sourceChannelId: 'ch1',
    }]
    if (path.endsWith('/channels')) return { webEnabled: true, emailEnabled: false }
    return []
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete window.HTMLElement.prototype.scrollIntoView
  delete window.HTMLElement.prototype.scrollTo
})

function click(name) {
  fireEvent.click(screen.getByRole('button', { name, exact: true }))
}

function menu(name) {
  const nav = screen.getByRole('navigation', { name: '워크스페이스 메뉴' })
  fireEvent.click(within(nav).getByRole('button', { name, exact: true }))
}

async function openWorkspace() {
  render(<App authenticated />)
  fireEvent.click(await screen.findByText(organization.name))
  await screen.findByRole('navigation', { name: '워크스페이스 메뉴' })
}

test('조직 이름 변경 실패를 표시하고 재시도에 성공하면 대시보드 이름을 갱신한다', async () => {
  await openWorkspace()
  apiRequest.mockRejectedValueOnce(new Error('이름을 확인해 주세요.'))
  click('조직 이름 변경')
  fireEvent.change(screen.getByLabelText('새 이름'), { target: { value: '새 조직명' } })
  click('저장')
  await screen.findByText('이름을 확인해 주세요.')
  click('취소')
  click('조직 이름 변경')
  fireEvent.change(screen.getByLabelText('새 이름'), { target: { value: '새 조직명' } })
  apiRequest.mockResolvedValueOnce({ ...organization, name: '새 조직명' })
  click('저장')
  await waitFor(() => expect(screen.getAllByText('새 조직명')).toHaveLength(2))
  expect(apiRequest).toHaveBeenCalledWith('/api/orgs/1', {
    method: 'PATCH', body: JSON.stringify({ name: '새 조직명' }),
  })
})

test('협업 메뉴를 열고 칸반 원본 메시지로 돌아가 카드를 생성한다', async () => {
  await openWorkspace()
  for (const page of ['캘린더', '알림', '공동 문서']) {
    menu(page)
    await screen.findByRole('heading', { name: page, exact: true })
  }
  expect(screen.queryByRole('button', { name: '화상회의' })).toBeNull()
  menu('업무 관리')
  fireEvent.click(await screen.findByRole('button', { name: '원본 메시지 보기' }))
  await screen.findByText('원본 메시지')
  expect(screen.getByText('시스템')).toBeTruthy()
  await waitFor(() => expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center' }))
  apiRequest.mockRejectedValueOnce(new Error('재시도 필요'))
  click('카드 만들기')
  await screen.findByText('카드를 만들지 못했어요. 재시도 필요')
  click('카드 만들기')
  await screen.findByRole('button', { name: '보드에 추가됨' })
  expect(apiRequest).toHaveBeenCalledWith('/api/chat/messages/m1/card', { method: 'POST' })
})

test('보안 컨텍스트에서 회의 메뉴를 켜면 선택한 조직의 회의를 연다', async () => {
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => true }))
  await openWorkspace()
  await screen.findByRole('button', { name: '화상회의' })
  menu('화상회의')
  await screen.findByRole('heading', { name: '회의' })
  expect(apiRequest).toHaveBeenCalledWith('/api/meetings?orgId=1')
})

test.each([false, 'true', null])('회의 설정이 %j이면 회의 메뉴를 숨긴다', async (value) => {
  vi.stubGlobal('isSecureContext', true)
  const read = vi.fn().mockResolvedValue(value)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: read }))
  await openWorkspace()
  await waitFor(() => expect(read).toHaveBeenCalled())
  expect(screen.queryByRole('button', { name: '화상회의' })).toBeNull()
})

test('보안 컨텍스트가 아니면 화상회의 설정을 요청하지 않는다', async () => {
  vi.stubGlobal('isSecureContext', false)
  const fetchConfig = vi.fn().mockResolvedValue({ ok: true, json: async () => false })
  vi.stubGlobal('fetch', fetchConfig)
  await openWorkspace()
  expect(fetchConfig).not.toHaveBeenCalledWith('/features/meetings.json', expect.anything())
  expect(screen.queryByRole('button', { name: '화상회의' })).toBeNull()
})

test('운영에서는 미배포 메뉴와 카드 버튼을 숨기고 업무·캘린더 안내를 표시한다', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => false }))
  await openWorkspace()
  for (const label of ['알림', '공동 문서']) {
    expect(screen.queryByRole('button', { name: label, exact: true })).toBeNull()
  }
  for (const label of ['업무 관리', '캘린더']) {
    menu(label)
    expect(screen.getByText('준비 중')).toBeTruthy()
  }
  menu('채팅')
  await screen.findByText('원본 메시지')
  expect(screen.queryByRole('button', { name: '카드 만들기' })).toBeNull()
  expect(apiRequest.mock.calls.some(([path]) => /^\/api\/(boards|calendars)/.test(path))).toBe(false)
})
