// 심화 S1 (#322): user-service가 느려질 때 file · chat이 어떻게 버티는지 잰다.
// 같은 스크립트를 장애 주입 전(before)과 후(delay)에 한 번씩 돌려 비교한다.
//
// 부르는 API (모두 읽기 전용)
//   files    GET /api/files          → file-service가 user-service에 소속 확인 (제한 시간 1초)
//   channels GET /api/chat/channels  → chat-service가 user-service에 소속 확인 (제한 시간 3초)
//   me       GET /api/users/me       → user-service 직접. 장애 주입이 file · chat → user에만 걸리는지 보는 대조군
//
// 비밀번호는 환경 변수로만 받는다. 결과는 OUT_DIR/result.txt · summary.json에 남는다.
import http from 'k6/http';
import { sleep, fail } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://10.10.24.101';
const REALM = __ENV.KC_REALM || 'hellocloud';
const CLIENT_ID = __ENV.KC_CLIENT_ID || 'k6-loadtest';
const USERNAME = __ENV.K6_USERNAME;
const PASSWORD = __ENV.K6_PASSWORD;
const CLIENT_SECRET = __ENV.K6_CLIENT_SECRET;
const ORG_ID = __ENV.ORG_ID || '7';
const VUS = Number(__ENV.VUS || 10);
const THINK_SECONDS = Number(__ENV.THINK_SECONDS ?? 1);
const LABEL = __ENV.LABEL || 'run';
const OUT_DIR = __ENV.OUT_DIR || '.';

// 워밍업 30초 뒤 3분만 센다. 지연 주입 중에는 file 요청이 거의 모두 실패하므로 짧게 잡는다
const WARMUP_SECONDS = 30;
const MEASURE_SECONDS = 180;

const TARGETS = ['files', 'channels', 'me'];
const duration = {};
const errors = {};
const count = {};
for (const t of TARGETS) {
  duration[t] = new Trend(`${t}_duration`, true);
  errors[t] = new Rate(`${t}_errors`);
  count[t] = new Counter(`${t}_requests`);
}

export const options = {
  scenarios: {
    resilience: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: `${WARMUP_SECONDS}s`, target: VUS },
        { duration: `${MEASURE_SECONDS}s`, target: VUS },
      ],
      gracefulRampDown: '0s',
      gracefulStop: '10s',
    },
  },
  // 대조군(me)마저 절반 넘게 실패하면 측정이 아니라 dev 장애다. 바로 멈춘다
  thresholds: {
    me_errors: [{ threshold: 'rate<0.5', abortOnFail: true, delayAbortEval: '30s' }],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

function login() {
  const form = { grant_type: 'password', client_id: CLIENT_ID, username: USERNAME, password: PASSWORD };
  if (CLIENT_SECRET) {
    form.client_secret = CLIENT_SECRET;
  }
  const res = http.post(`${BASE_URL}/realms/${REALM}/protocol/openid-connect/token`, form, {
    tags: { name: 'token', type: 'auth' },
  });
  if (res.status !== 200) {
    fail(`토큰 발급 실패: ${res.status}`);
  }
  const body = res.json();
  return { token: body.access_token, renewAt: Date.now() + (body.expires_in - 30) * 1000 };
}

export function setup() {
  if (!USERNAME || !PASSWORD) {
    fail('K6_USERNAME, K6_PASSWORD 환경 변수가 필요합니다');
  }
  const { token } = login();
  const res = http.get(`${BASE_URL}/api/orgs?page=0&size=20`, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { name: 'setup-orgs', type: 'setup' },
  });
  const items = res.status === 200 ? res.json('items') : [];
  if (!items.some((o) => String(o.id) === String(ORG_ID))) {
    fail(`테스트 계정이 조직 ${ORG_ID}에 속해 있지 않습니다 (status ${res.status})`);
  }
  const start = Date.now() + WARMUP_SECONDS * 1000;
  const kst = (ms) => new Date(ms + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');
  console.log(`[${LABEL}] 측정 구간(KST): ${kst(start)} ~ ${kst(start + MEASURE_SECONDS * 1000)}`);
}

let session = null;

function measuring() {
  return (Date.now() - exec.scenario.startTime) / 1000 >= WARMUP_SECONDS;
}

function call(target, url) {
  const res = http.get(url, {
    headers: { Authorization: `Bearer ${session.token}` },
    tags: { name: target, type: 'api' },
  });
  if (measuring()) {
    duration[target].add(res.timings.duration);
    errors[target].add(res.status !== 200);
    count[target].add(1);
  }
  return res;
}

export default function () {
  if (!session || Date.now() > session.renewAt) {
    session = login();
  }
  call('files', `${BASE_URL}/api/files?orgId=${ORG_ID}&page=0&size=20`);
  call('channels', `${BASE_URL}/api/chat/channels?orgId=${ORG_ID}`);
  call('me', `${BASE_URL}/api/users/me`);
  sleep(THINK_SECONDS);
}

// 서비스별 표 한 장으로 남긴다. 외부 라이브러리(jslib)를 받지 않으려고 직접 만든다
export function handleSummary(data) {
  const m = data.metrics;
  const ms = (v) => (v === undefined ? '-' : `${v.toFixed(1)}ms`);
  const lines = [
    `label: ${LABEL}`,
    `base_url: ${BASE_URL}, org: ${ORG_ID}, vus: ${VUS}, think: ${THINK_SECONDS}s, measure: ${MEASURE_SECONDS}s`,
    '',
    '| 대상 | 요청 | 에러율 | 평균 | p50 | p95 | p99 | 최대 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const t of TARGETS) {
    const d = m[`${t}_duration`]?.values || {};
    const e = m[`${t}_errors`]?.values?.rate;
    const c = m[`${t}_requests`]?.values?.count || 0;
    lines.push(
      `| ${t} | ${c} | ${e === undefined ? '-' : `${(e * 100).toFixed(2)}%`} | ${ms(d.avg)} | ${ms(d['p(50)'])} | ${ms(d['p(95)'])} | ${ms(d['p(99)'])} | ${ms(d.max)} |`,
    );
  }
  const text = `${lines.join('\n')}\n`;
  return {
    stdout: text,
    [`${OUT_DIR}/result.txt`]: text,
    [`${OUT_DIR}/summary.json`]: JSON.stringify(data, null, 2),
  };
}
