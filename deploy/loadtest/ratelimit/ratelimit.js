// #351 사용자별 요청 한도(RS-05) 확인. 네 사용자를 동시에 3분 보낸다.
// flood: 한도(1분 300건)를 넘게 보내는 사용자. 두 경로를 번갈아 불러 합친 200이 1분 창마다 300건 이하이고(경로마다 따로 세면 실패),
//        429마다 Retry-After와 RATE_LIMITED가 있어야 한다
// normal: 화면 하나를 켜 둔 정상 사용자(2초마다 1건). 429가 0건이어야 한다
// spoof: 토큰 없이 normal의 사용자 ID 헤더를 붙여 보낸다. 입구가 그 헤더를 지우므로 normal의 한도가 줄면 안 된다
// baseline: k6 기준 부하 계정. 한도에서 빠지므로 429가 0건이어야 한다
// ABUSE=0이면 flood와 spoof를 빼고 보낸다. normal의 p95를 몰아 보내는 사용자가 있을 때와 비교하는 대조군이다
// 클러스터에서는 job.yaml이 실행한다. 비밀번호는 Secret에서 환경 변수로만 받는다.
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Counter, Gauge } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://10.10.24.101';
const REALM = __ENV.KC_REALM || 'hellocloud';
const CLIENT_ID = __ENV.KC_CLIENT_ID || 'k6-loadtest';
const DURATION_S = Number(__ENV.DURATION_S || 180);
const ABUSE = __ENV.ABUSE !== '0';
const LIMIT = Number(__ENV.LIMIT || 300);
// 한도 서버와 k6의 시계가 조금 달라 창 경계의 몇 건이 옆 창으로 넘어갈 수 있다
const WINDOW_SLACK = Number(__ENV.WINDOW_SLACK || 5);
const ME = `${BASE_URL}/api/users/me`;
// 서비스가 다른 두 경로(user의 /api/users, /api/orgs 매치). 조직 소속과 무관하게 200
const FLOOD_PATHS = [ME, `${BASE_URL}/api/orgs?page=0&size=1`];

const limited = new Counter('limited');
const floodMaxAllowed = new Gauge('flood_max_allowed_per_window');

const one = (exec) => ({ executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: `${DURATION_S + 60}s`, exec });

export const options = {
  scenarios: {
    normal: one('normal'),
    baseline: one('baseline'),
    ...(ABUSE && { flood: one('flood'), spoof: one('spoof') }),
  },
  thresholds: {
    'limited{scenario:normal}': ['count==0'],
    'limited{scenario:baseline}': ['count==0'],
    // 기준(500ms)보다 결과에 normal만의 p95를 찍는 것이 목적이다
    'http_req_duration{scenario:normal}': ['p(95)<500'],
    ...(ABUSE && {
      flood_max_allowed_per_window: [`value<=${LIMIT + WINDOW_SLACK}`],
      'limited{scenario:flood}': ['count>0'],
      'limited{scenario:spoof}': ['count==0'],
      'checks{scenario:flood}': ['rate==1'],
      'checks{scenario:spoof}': ['rate==1'],
    }),
  },
  summaryTrendStats: ['min', 'avg', 'p(95)', 'max'],
};

function login(prefix) {
  const username = __ENV[`${prefix}_USERNAME`];
  const password = __ENV[`${prefix}_PASSWORD`];
  if (!username || !password) fail(`${prefix}_USERNAME, ${prefix}_PASSWORD 환경 변수가 필요합니다`);
  const res = http.post(
    `${BASE_URL}/realms/${REALM}/protocol/openid-connect/token`,
    { grant_type: 'password', client_id: CLIENT_ID, username, password },
    { tags: { name: 'token' } },
  );
  if (res.status !== 200) fail(`${prefix} 토큰 발급 실패: ${res.status}`);
  return res.json('access_token');
}

const auth = (token) => ({ headers: { Authorization: `Bearer ${token}` }, tags: { name: '/api/users/me' } });

export function setup() {
  const tokens = { flood: login('MEMBER'), normal: login('OTHER'), baseline: login('OWNER') };
  const me = http.get(ME, auth(tokens.normal));
  if (me.status !== 200) fail(`normal 사용자 확인 실패: ${me.status}`);
  return { tokens, normalId: me.json('id') };
}

// 3분 동안 send를 반복한다. 응답마다 429면 limited를 센다
function loop(send, pauseS, onResponse) {
  const end = Date.now() + DURATION_S * 1000;
  while (Date.now() < end) {
    const res = send();
    if (res.status === 429) limited.add(1);
    if (onResponse) onResponse(res);
    sleep(pauseS);
  }
}

export function flood(data) {
  const allowed = {};
  let n = 0;
  loop(() => http.get(FLOOD_PATHS[n++ % FLOOD_PATHS.length], auth(data.tokens.flood)), 0.1, (res) => {
    const window = Math.floor(Date.now() / 60000);
    if (res.status === 200) allowed[window] = (allowed[window] || 0) + 1;
    if (res.status === 429) {
      check(res, {
        '429에 Retry-After': (r) => Boolean(r.headers['Retry-After']),
        '429 본문 RATE_LIMITED': (r) => r.json('code') === 'RATE_LIMITED',
      });
    }
  });
  const counts = Object.values(allowed);
  floodMaxAllowed.add(Math.max(0, ...counts));
  console.log(`flood 1분 창별 200 건수: ${JSON.stringify(allowed)}`);
}

export function normal(data) {
  loop(() => http.get(ME, auth(data.tokens.normal)), 2);
}

export function spoof(data) {
  loop(
    () => http.get(ME, { headers: { 'x-user-id': data.normalId }, tags: { name: '/api/users/me (no token)' } }),
    0.1,
    (res) => check(res, { '토큰 없으면 401': (r) => r.status === 401 }),
  );
}

export function baseline(data) {
  loop(() => http.get(ME, auth(data.tokens.baseline)), 0.1);
}
