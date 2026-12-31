// 내가 보낸 메시지는 HTTP 응답과 WebSocket으로 두 번 온다. 놓친 메시지를 다시 받을 때도
// 겹칠 수 있으므로 id로 한 번만 남기고 seq 순서로 정렬한다.
export function mergeMessages(current, incoming) {
  const byId = new Map(current.map((message) => [message.id, message]))
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort((a, b) => a.seq - b.seq)
}

// 놓친 메시지는 "마지막으로 받은 seq 다음부터" 조회한다. seq는 건너뛸 수 있어 개수로 세지 않는다.
export function lastSeq(messages) {
  return messages.length ? messages[messages.length - 1].seq : 0
}

const GAP_WINDOW = 100

// 다시 연결했을 때 어디부터 받을지. 끊긴 동안 내가 보낸 메시지는 HTTP 응답으로 화면에 들어와
// 마지막 seq 앞에 놓친 메시지가 남을 수 있으므로, 번호가 처음 빈 곳부터 받는다.
// 저장 실패로 영구히 빈 번호도 있어, 너무 앞에서 시작하지 않게 최근 메시지에서만 찾는다.
export function resumeSeq(messages) {
  const start = Math.max(0, messages.length - GAP_WINDOW)
  let previous = start > 0 ? messages[start - 1].seq : 0
  for (const { seq } of messages.slice(start)) {
    if (seq > previous + 1) return previous
    previous = seq
  }
  return previous
}

// 멤버 목록은 조직을 고를 때 한 번 받는다. 그 뒤 초대받아 들어온 사람이 보낸 메시지는
// 이름을 모르므로 골라내 멤버 목록을 다시 받게 한다. 같은 사람으로 여러 번 부르지 않게 asked는 뺀다
export function unknownSenders(messages, names, myId, asked) {
  const ids = new Set()
  for (const { senderId } of messages) {
    if (senderId && senderId !== myId && !(senderId in names) && !asked.has(senderId)) ids.add(senderId)
  }
  return [...ids]
}

const PAGE_SIZE = 100
const MAX_PAGES = 5

// after 이후 메시지를 페이지로 끝까지(최대 500개) 받는다
export async function fetchAfter(getMessages, channelId, after) {
  let collected = []
  let cursor = after
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const batch = await getMessages(channelId, cursor, PAGE_SIZE)
    collected = collected.concat(batch)
    if (batch.length < PAGE_SIZE) break
    cursor = batch[batch.length - 1].seq
  }
  return collected
}

export function formatTime(iso, now = new Date()) {
  const date = new Date(iso)
  const time = date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
  const sameDay = date.toDateString() === now.toDateString()
  return sameDay ? time : `${date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })} ${time}`
}

// 서버(chat.service.ts ALLOWED_REACTIONS)와 같은 목록
export const REACTIONS = ['👍', '✅', '❤️', '😂', '🎉', '👀']

export function hasReacted(message, emoji, userId) {
  return Boolean(message.reactions?.find((r) => r.emoji === emoji)?.userIds.includes(userId))
}

// 확인 요청 표시에 필요한 값. 확인 요청이 없는 메시지는 null
export function ackState(message, userId) {
  const required = message.acknowledgement?.requiredUserIds ?? []
  if (required.length === 0) return null
  const confirmed = new Set((message.acknowledgement?.confirmed ?? []).map((c) => c.userId))
  return {
    total: required.length,
    confirmedCount: required.filter((id) => confirmed.has(id)).length,
    isSender: message.senderId === userId,
    needsMyConfirm: required.includes(userId) && !confirmed.has(userId),
    confirmedByMe: confirmed.has(userId),
  }
}
