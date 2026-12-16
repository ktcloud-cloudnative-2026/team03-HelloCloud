import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Counter, Gauge, Histogram } from 'prom-client';

import { MetricsService } from '../metrics/metrics.service';
import { CircuitBreaker, type BreakerState } from './circuit-breaker';

type MembershipResponse = {
  member: boolean;
  role?: string;
};

type Answer = { status: number; membership?: MembershipResponse };

// 소속 확인 기준(docs/advanced/resilience.md 3 · 4절 A). Java 공통 클라이언트와 같은 값이다
const TIMEOUT_MS = 1000;
const RETRY_DELAY_MS = 100;
// 지표 name 이름표. Java 서비스와 같아서 한 쿼리로 함께 본다
const NAME = 'user-membership';
const STATES: BreakerState[] = ['closed', 'open', 'half_open'];
// "멤버 맞음"만 3초 기억한다(RS-04, docs/api/user.md 4절). Java 공통 클라이언트와 같은 값이다
const CACHE_TTL_MS = 3000;

// user가 답하지 못한 실패. retryable이면 한 번 더 보낸다
class UserUnavailable extends Error {
  constructor(readonly retryable: boolean) {
    super('user-service unavailable');
  }
}

@Injectable()
export class MembershipService {
  private readonly userServiceUrl =
    process.env.USER_SERVICE_URL ??
    'http://user-service.ideaconnection-dev.svc.cluster.local:80';

  private readonly breaker = new CircuitBreaker({
    windowSize: 20,
    failureRate: 0.5,
    openMs: 10_000,
    halfOpenCalls: 3,
  });

  // 지표 이름은 Java(Resilience4j)와 맞춘다. 대시보드 쿼리를 서비스마다 바꾸지 않으려고
  private readonly stateGauge: Gauge<'name' | 'state'>;
  private readonly calls: Histogram<'name' | 'kind'>;
  private readonly notPermitted: Counter<'name' | 'kind'>;
  private readonly retries: Counter<'name' | 'kind'>;
  private readonly cacheRequests: Counter<'name' | 'result'>;
  // (조직, 사용자) → 멤버로 확인한 시각
  private readonly remembered = new Map<string, number>();

  constructor(metrics: MetricsService) {
    const registers = [metrics.registry];
    const breaker = this.breaker;
    this.stateGauge = new Gauge({
      name: 'resilience4j_circuitbreaker_state',
      help: '소속 확인 차단기 상태 (1이면 지금 그 상태)',
      labelNames: ['name', 'state'] as const,
      registers,
      collect() {
        const current = breaker.state;
        for (const state of STATES) {
          this.set({ name: NAME, state }, state === current ? 1 : 0);
        }
      },
    });
    this.calls = new Histogram({
      name: 'resilience4j_circuitbreaker_calls_seconds',
      help: '차단기를 지난 소속 확인 호출 시간(초)',
      labelNames: ['name', 'kind'] as const,
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
      registers,
    });
    this.notPermitted = new Counter({
      name: 'resilience4j_circuitbreaker_not_permitted_calls_total',
      help: '차단기가 열려 user-service를 부르지 않은 호출 수',
      labelNames: ['name', 'kind'] as const,
      registers,
    });
    this.retries = new Counter({
      name: 'resilience4j_retry_calls_total',
      help: '소속 확인 다시 시도 결과별 호출 수',
      labelNames: ['name', 'kind'] as const,
      registers,
    });
    this.cacheRequests = new Counter({
      name: 'membership_cache_requests_total',
      help: '소속 확인 캐시 적중(hit) · user에 물음(miss)',
      labelNames: ['name', 'result'] as const,
      registers,
    });
  }

  // MEMBER_REMOVED를 받으면 부른다. 3초 만료를 기다리지 않고 바로 다시 묻게 한다
  forget(orgId: string, userId: string): void {
    this.remembered.delete(cacheKey(orgId, userId));
  }

  async assertMember(
    orgId: string,
    userId: string,
    token: string,
  ): Promise<void> {
    if (!token) {
      throw new ForbiddenException('인증 토큰이 필요합니다.');
    }

    const key = cacheKey(orgId, userId);
    const now = Date.now();
    const known = this.remembered.get(key);
    if (known !== undefined && now - known < CACHE_TTL_MS) {
      this.cacheRequests.inc({ name: NAME, result: 'hit' });
      return;
    }
    this.cacheRequests.inc({ name: NAME, result: 'miss' });

    const url = new URL(
      `/internal/users/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
      this.userServiceUrl,
    );

    if (!this.breaker.tryAcquire()) {
      this.notPermitted.inc({ name: NAME, kind: 'not_permitted' });
      throw unavailable();
    }

    const end = this.calls.startTimer({ name: NAME });
    let answer: Answer;
    try {
      answer = await this.askWithRetry(url, token);
    } catch {
      this.breaker.record(true);
      end({ kind: 'failed' });
      throw unavailable();
    }

    if (answer.status !== 200) {
      this.breaker.ignore();
      end({ kind: 'ignored' });
      if (answer.status === 401) {
        throw new ForbiddenException('유효하지 않은 인증 토큰입니다.');
      }
      throw new ForbiddenException('조직 접근 권한이 없습니다.');
    }

    this.breaker.record(false);
    end({ kind: 'successful' });
    if (answer.membership?.member !== true) {
      this.remembered.delete(key);
      throw new ForbiddenException('해당 조직의 구성원이 아닙니다.');
    }
    this.remember(key, now);
  }

  private remember(key: string, now: number): void {
    this.remembered.set(key, now);
    // 만료된 항목이 쌓이지 않게 가끔 비운다. 키 수는 최근 3초 안의 (조직, 사용자) 수 정도다
    if (this.remembered.size > 10_000) {
      for (const [k, at] of this.remembered) {
        if (now - at >= CACHE_TTL_MS) this.remembered.delete(k);
      }
    }
  }

  // 다른 사람이 멤버인지 묻는다(확인 요청 대상 확인). 멤버가 아니면 false,
  // 소속 확인 서비스 장애는 그대로 던진다
  async isMember(
    orgId: string,
    userId: string,
    token: string,
  ): Promise<boolean> {
    try {
      await this.assertMember(orgId, userId, token);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  // 연결 거부 · 503만 0.1초 뒤 한 번 더 보낸다. 시간 초과는 느린 user에 요청을 더 얹으므로 보내지 않는다
  private async askWithRetry(url: URL, token: string): Promise<Answer> {
    try {
      const answer = await this.ask(url, token);
      this.retries.inc({ name: NAME, kind: 'successful_without_retry' });
      return answer;
    } catch (error) {
      if (!(error instanceof UserUnavailable) || !error.retryable) {
        this.retries.inc({ name: NAME, kind: 'failed_without_retry' });
        throw error;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    try {
      const answer = await this.ask(url, token);
      this.retries.inc({ name: NAME, kind: 'successful_with_retry' });
      return answer;
    } catch (error) {
      this.retries.inc({ name: NAME, kind: 'failed_with_retry' });
      throw error;
    }
  }

  private async ask(url: URL, token: string): Promise<Answer> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new UserUnavailable(isConnectionRefused(error));
    }

    // user가 정상으로 답한 거절. 차단기는 이걸 실패로 세지 않는다
    if ([401, 403, 404].includes(response.status)) {
      await response.body?.cancel();
      return { status: response.status };
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new UserUnavailable(response.status === 503);
    }

    try {
      return {
        status: 200,
        membership: (await response.json()) as MembershipResponse,
      };
    } catch {
      throw new UserUnavailable(false);
    }
  }
}

function cacheKey(orgId: string, userId: string): string {
  return `${orgId}\u0000${userId}`;
}

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException('조직 소속을 확인할 수 없습니다.');
}

// fetch는 연결 거부를 TypeError로 감싸고 원인(cause)에 코드를 둔다.
// 주소가 여러 개면 AggregateError 안에 들어 있다
function isConnectionRefused(error: unknown): boolean {
  const cause = (error as { cause?: unknown })?.cause as
    { code?: string; errors?: { code?: string }[] } | undefined;
  if (cause?.code === 'ECONNREFUSED') return true;
  return cause?.errors?.some((e) => e.code === 'ECONNREFUSED') ?? false;
}
