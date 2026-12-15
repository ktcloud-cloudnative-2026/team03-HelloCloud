import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { MetricsService } from '../metrics/metrics.service';
import { MembershipService } from './membership.service';

// docs/advanced/resilience.md 4절의 동작을 가짜 user-service로 확인한다
describe('MembershipService', () => {
  let server: Server;
  let hits = 0;
  let statuses: number[] = [];
  let status = 200;
  let body = JSON.stringify({ member: true, role: 'MEMBER' });
  let delayMs = 0;
  let metrics: MetricsService;

  beforeEach(async () => {
    hits = 0;
    statuses = [];
    status = 200;
    body = JSON.stringify({ member: true, role: 'MEMBER' });
    delayMs = 0;
    server = createServer((req, res) => {
      hits += 1;
      setTimeout(() => {
        res.statusCode = statuses.shift() ?? status;
        res.setHeader('content-type', 'application/json');
        res.end(body);
      }, delayMs);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    process.env.USER_SERVICE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    metrics = new MetricsService();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    delete process.env.USER_SERVICE_URL;
  });

  const ask = (service: MembershipService) =>
    service.assertMember('1', 'u1', 'token');

  const metric = async (name: string, labels: Record<string, string>) => {
    const values = (await metrics.registry.getSingleMetric(name)?.get())
      ?.values;
    return values?.find((v) =>
      Object.entries(labels).every(([k, value]) => v.labels[k] === value),
    )?.value;
  };

  it('503이면 한 번 더 물어 성공한다', async () => {
    statuses = [503];
    await expect(ask(new MembershipService(metrics))).resolves.toBeUndefined();
    expect(hits).toBe(2);
  });

  it('연결이 거부되면 한 번 더 보내고 503으로 막는다', async () => {
    const service = new MembershipService(metrics);
    server.close();
    await expect(ask(service)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(
      await metric('resilience4j_retry_calls_total', {
        kind: 'failed_with_retry',
      }),
    ).toBe(1);
  });

  it('user가 느리면 1초에 끊고 다시 보내지 않는다', async () => {
    delayMs = 1500;
    const started = Date.now();
    await expect(ask(new MembershipService(metrics))).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(Date.now() - started).toBeLessThan(1400);
    expect(hits).toBe(1);
  });

  it('20번 실패하면 열리고 그다음은 user를 부르지 않는다', async () => {
    status = 500;
    const service = new MembershipService(metrics);
    for (let i = 0; i < 20; i++) {
      await expect(ask(service)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    }
    expect(hits).toBe(20);

    status = 200;
    await expect(ask(service)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(hits).toBe(20);
    expect(
      await metric('resilience4j_circuitbreaker_state', { state: 'open' }),
    ).toBe(1);
  });

  it('401 · 403 · 멤버 아님은 차단기를 열지 않는다', async () => {
    const service = new MembershipService(metrics);
    status = 401;
    for (let i = 0; i < 25; i++) {
      await expect(ask(service)).rejects.toBeInstanceOf(ForbiddenException);
    }
    status = 403;
    for (let i = 0; i < 25; i++) {
      await expect(ask(service)).rejects.toBeInstanceOf(ForbiddenException);
    }
    status = 200;
    body = JSON.stringify({ member: false });
    for (let i = 0; i < 25; i++) {
      await expect(ask(service)).rejects.toBeInstanceOf(ForbiddenException);
    }
    body = JSON.stringify({ member: true, role: 'MEMBER' });
    await expect(ask(service)).resolves.toBeUndefined();
    expect(hits).toBe(76);
  });

  it('500은 다시 보내지 않는다', async () => {
    status = 500;
    await expect(ask(new MembershipService(metrics))).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(hits).toBe(1);
  });

  describe('소속 확인 캐시 (RS-04, docs/api/user.md 4절)', () => {
    let now = 1_000_000;
    const later = (ms: number) => {
      now += ms;
    };
    const member = JSON.stringify({ member: true, role: 'MEMBER' });
    const notMember = JSON.stringify({ member: false });

    beforeEach(() => {
      now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });

    it('멤버 맞음은 3초 동안 다시 묻지 않는다', async () => {
      const service = new MembershipService(metrics);
      await ask(service);
      later(2_999);
      await expect(ask(service)).resolves.toBeUndefined();
      expect(hits).toBe(1);
    });

    it('3초가 지나면 다시 묻는다', async () => {
      const service = new MembershipService(metrics);
      await ask(service);
      later(3_000);
      body = notMember;
      await expect(ask(service)).rejects.toBeInstanceOf(ForbiddenException);
      expect(hits).toBe(2);
    });

    it('기억한 동안은 user가 멈춰도 통과하고, 만료 뒤에는 503이다', async () => {
      const service = new MembershipService(metrics);
      await ask(service);
      status = 500;
      later(2_000);
      await expect(ask(service)).resolves.toBeUndefined();
      later(1_000);
      await expect(ask(service)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('멤버 아님은 기억하지 않는다', async () => {
      const service = new MembershipService(metrics);
      body = notMember;
      await expect(ask(service)).rejects.toBeInstanceOf(ForbiddenException);
      body = member;
      await expect(ask(service)).resolves.toBeUndefined();
      expect(hits).toBe(2);
    });

    it('확인 실패는 기억하지 않는다', async () => {
      const service = new MembershipService(metrics);
      status = 500;
      await expect(ask(service)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      status = 200;
      await expect(ask(service)).resolves.toBeUndefined();
      expect(hits).toBe(2);
    });

    it('조직이 다르면 섞이지 않는다', async () => {
      const service = new MembershipService(metrics);
      await ask(service);
      body = notMember;
      await expect(
        service.assertMember('2', 'u1', 'token'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(hits).toBe(2);
    });

    it('forget으로 지우면 바로 다시 묻는다(MEMBER_REMOVED)', async () => {
      const service = new MembershipService(metrics);
      await ask(service);
      service.forget('1', 'u1');
      body = notMember;
      await expect(ask(service)).rejects.toBeInstanceOf(ForbiddenException);
      expect(hits).toBe(2);
    });

    it('적중 · 물음 수를 지표로 낸다', async () => {
      const service = new MembershipService(metrics);
      await ask(service);
      await ask(service);
      await ask(service);
      expect(
        await metric('membership_cache_requests_total', { result: 'hit' }),
      ).toBe(2);
      expect(
        await metric('membership_cache_requests_total', { result: 'miss' }),
      ).toBe(1);
    });
  });
});
