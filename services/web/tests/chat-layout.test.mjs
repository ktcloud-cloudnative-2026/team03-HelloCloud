import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/pages/ChatPage.css', import.meta.url), 'utf8')

// jsdom은 화면 배치를 계산하지 않아 규칙이 남아 있는지만 본다
test('채팅 칸의 행 높이를 묶어 메시지가 쌓여도 입력창이 잘리지 않는다', () => {
  const layout = css.match(/^\.chat-layout \{([^}]*)\}/m)?.[1] ?? ''
  assert.match(layout, /grid-template-rows:\s*minmax\(0, 1fr\);/)
})
