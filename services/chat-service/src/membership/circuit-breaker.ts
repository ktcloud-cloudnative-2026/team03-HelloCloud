// 최근 N건으로 판단하는 차단기. Java 서비스(Resilience4j COUNT_BASED)와 같은 규칙이다
// (docs/advanced/resilience.md 4절).
// - 닫힘: 최근 windowSize건 중 실패가 failureRate 이상이면 연다
// - 열림: openMs 동안 user-service를 부르지 않는다
// - 반열림: halfOpenCalls건만 보내 보고, 실패율로 다시 열지 닫을지 정한다
// 제한 시간(1초)을 넘긴 호출은 이미 실패로 끝나므로 "느린 성공"은 따로 세지 않는다.
export type BreakerState = 'closed' | 'open' | 'half_open';

export type BreakerOptions = {
  windowSize: number;
  failureRate: number;
  openMs: number;
  halfOpenCalls: number;
  now?: () => number;
};

export class CircuitBreaker {
  private current: BreakerState = 'closed';
  private results: boolean[] = [];
  private openedAt = 0;
  private permits = 0;
  private readonly now: () => number;

  constructor(private readonly options: BreakerOptions) {
    this.now = options.now ?? Date.now;
  }

  get state(): BreakerState {
    if (
      this.current === 'open' &&
      this.now() - this.openedAt >= this.options.openMs
    ) {
      this.moveTo('half_open');
    }
    return this.current;
  }

  // 보내도 되면 true. 반열림에서는 정해진 건수만 허락한다
  tryAcquire(): boolean {
    const state = this.state;
    if (state === 'open') return false;
    if (state === 'half_open') {
      if (this.permits >= this.options.halfOpenCalls) return false;
      this.permits += 1;
    }
    return true;
  }

  record(failed: boolean): void {
    this.results.push(failed);
    const limit =
      this.current === 'half_open'
        ? this.options.halfOpenCalls
        : this.options.windowSize;
    if (this.results.length > limit) this.results.shift();
    if (this.results.length < limit) return;

    const failures = this.results.filter(Boolean).length;
    if (failures / limit >= this.options.failureRate) {
      this.moveTo('open');
    } else if (this.current === 'half_open') {
      this.moveTo('closed');
    }
  }

  // 401 · 403처럼 user가 정상으로 답한 결과. 세지 않고, 반열림이면 자리를 돌려준다
  ignore(): void {
    if (this.current === 'half_open' && this.permits > 0) this.permits -= 1;
  }

  private moveTo(state: BreakerState): void {
    this.current = state;
    this.results = [];
    this.permits = 0;
    if (state === 'open') this.openedAt = this.now();
  }
}
