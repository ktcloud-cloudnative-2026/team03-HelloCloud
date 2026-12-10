import { CircuitBreaker } from './circuit-breaker';

describe('CircuitBreaker', () => {
  let now = 0;
  const breaker = () =>
    new CircuitBreaker({
      windowSize: 20,
      failureRate: 0.5,
      openMs: 10_000,
      halfOpenCalls: 3,
      now: () => now,
    });

  beforeEach(() => {
    now = 0;
  });

  it('20건 중 절반이 실패하면 열린다', () => {
    const b = breaker();
    for (let i = 0; i < 10; i++) b.record(false);
    for (let i = 0; i < 9; i++) b.record(true);
    expect(b.state).toBe('closed');
    b.record(true);
    expect(b.state).toBe('open');
    expect(b.tryAcquire()).toBe(false);
  });

  it('20건이 차기 전에는 열지 않는다', () => {
    const b = breaker();
    for (let i = 0; i < 19; i++) b.record(true);
    expect(b.state).toBe('closed');
  });

  it('10초 뒤 3건만 시험하고, 성공하면 닫힌다', () => {
    const b = breaker();
    for (let i = 0; i < 20; i++) b.record(true);
    now = 10_000;
    expect(b.state).toBe('half_open');
    expect([b.tryAcquire(), b.tryAcquire(), b.tryAcquire()]).toEqual([
      true,
      true,
      true,
    ]);
    expect(b.tryAcquire()).toBe(false);
    b.record(false);
    b.record(false);
    b.record(false);
    expect(b.state).toBe('closed');
  });

  it('시험에서 절반 넘게 실패하면 다시 10초 열린다', () => {
    const b = breaker();
    for (let i = 0; i < 20; i++) b.record(true);
    now = 10_000;
    b.tryAcquire();
    b.record(true);
    b.record(true);
    b.record(false);
    expect(b.state).toBe('open');
    now = 19_999;
    expect(b.state).toBe('open');
  });

  it('무시한 결과는 반열림 자리를 돌려준다', () => {
    const b = breaker();
    for (let i = 0; i < 20; i++) b.record(true);
    now = 10_000;
    b.tryAcquire();
    b.tryAcquire();
    b.tryAcquire();
    b.ignore();
    expect(b.tryAcquire()).toBe(true);
  });
});
