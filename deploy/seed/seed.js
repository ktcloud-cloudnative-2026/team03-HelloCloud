// dev 샘플 데이터 (#269): 실제 API로 조직 · 멤버 · 채널 · 메시지 · 파일을 만든다.
// MODE=seed: 이름이 PREFIX로 시작하는 조직이 이미 있으면 멈춘다(중복을 쌓지 않음). 먼저 MODE=cleanup을 돌린다.
// MODE=cleanup: PREFIX 조직의 파일을 지우고 조직을 지운다. 채팅 채널 · 메시지는 지우는 API가 없어 MongoDB에 남는다(아무도 열 수 없음).
import http from 'k6/http';
import { fail, sleep } from 'k6';
import encoding from 'k6/encoding';

const BASE_URL = __ENV.BASE_URL || 'http://10.10.24.101';
const REALM = __ENV.KC_REALM || 'hellocloud';
const CLIENT_ID = __ENV.KC_CLIENT_ID || 'k6-loadtest';
const MODE = __ENV.MODE || 'seed';
const PREFIX = __ENV.PREFIX || '[seed] ';
const ORGS = Number(__ENV.ORGS || 20);
const CHANNELS = Number(__ENV.CHANNELS || 5);
const MESSAGES = Number(__ENV.MESSAGES || 5);
const FILES = Number(__ENV.FILES || 5);

if (!['seed', 'cleanup'].includes(MODE)) throw new Error(`MODE는 seed, cleanup 중 하나입니다: ${MODE}`);

export const options = {
  scenarios: { [MODE]: { executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: '20m' } },
};

const TEAMS = ['기획팀', '디자인팀', '백엔드팀', '프론트팀', '인프라팀', '마케팅팀', '영업팀', '고객지원팀', '데이터팀', '보안팀'];
const CHANNEL_NAMES = ['일반', '공지', '회의록', '질문', '잡담', '배포', '리뷰', '아이디어'];
const LINES = [
  '오늘 회의는 3시에 시작합니다',
  '어제 말씀드린 자료 올려 두었습니다',
  '이번 주 목표는 로그인 화면 마무리입니다',
  '확인했습니다. 내일 오전까지 의견 드릴게요',
  '배포는 금요일에 하지 않는다',
  '테스트 결과 정리해서 공유하겠습니다',
  '이 부분은 다음 스프린트로 넘기죠',
];
// 미리보기가 되는 작은 파일. PNG 64x64 단색, PDF 한 쪽
const PNG = encoding.b64decode('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsCtjTLsaxQi+hcEKLNXzWgQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQELgubxiFp99Ml9wAAAABJRU5ErkJggg==');
const PDF = encoding.b64decode('JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAzMDAgMTIwXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgNSAwIFIgPj4gPj4gPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCA1MSA+PgpzdHJlYW0KQlQgL0YxIDE2IFRmIDIwIDYwIFRkIChJZGVhQ29ubmVjdGlvbiBzYW1wbGUpIFRqIEVUCmVuZHN0cmVhbQplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvRm9udCAvU3VidHlwZSAvVHlwZTEgL0Jhc2VGb250IC9IZWx2ZXRpY2EgPj4KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDI0MSAwMDAwMCBuIAowMDAwMDAwMzQyIDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNiAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKNDEyCiUlRU9GCg==');

function login(prefix) {
  const username = __ENV[`${prefix}_USERNAME`];
  const password = __ENV[`${prefix}_PASSWORD`];
  if (!username || !password) fail(`${prefix}_USERNAME, ${prefix}_PASSWORD 환경 변수가 필요합니다`);
  const res = http.post(`${BASE_URL}/realms/${REALM}/protocol/openid-connect/token`, {
    grant_type: 'password', client_id: CLIENT_ID, username, password,
  });
  if (res.status !== 200) fail(`${prefix} 토큰 발급 실패: ${res.status}`);
  return res.json('access_token');
}

function call(token, method, path, body, want) {
  const params = { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, tags: { name: path.replace(/\d+/g, '{id}').split('?')[0] } };
  let res = http.request(method, `${BASE_URL}${path}`, body === undefined ? null : JSON.stringify(body), params);
  // 사용자별 요청 한도(1분 300건, #351)에 닿으면 알려 준 시간만큼 쉬고 같은 요청을 다시 보낸다
  for (let retry = 0; res.status === 429 && retry < 3; retry++) {
    sleep(Number(res.headers['Retry-After']) || 60);
    res = http.request(method, `${BASE_URL}${path}`, body === undefined ? null : JSON.stringify(body), params);
  }
  if (!want.includes(res.status)) fail(`${method} ${path} 실패: ${res.status} ${res.body}`);
  return res.body ? res.json() : null;
}

function seedOrgs(token) {
  return (call(token, 'GET', '/api/orgs?page=0&size=100', undefined, [200]).items || [])
    .filter((o) => o.name.startsWith(PREFIX) && o.role === 'OWNER');
}

// 한글은 글자 수와 바이트 수가 달라 sizeBytes가 틀리면 complete가 막힌다. UTF-8 바이트로 바꿔 보낸다
function utf8(text) {
  return encoding.b64decode(encoding.b64encode(text));
}

function upload(token, orgId, name, contentType, body) {
  const start = call(token, 'POST', '/api/files', { orgId, name, contentType, sizeBytes: body.byteLength }, [201]);
  const put = http.put(start.uploadUrl, body, { headers: { 'Content-Type': contentType }, tags: { name: 's3-put' } });
  if (put.status !== 200) fail(`파일 올리기 실패: ${put.status}`);
  call(token, 'POST', `/api/files/${start.id}/complete`, undefined, [200]);
  return { fileId: String(start.id), name, contentType };
}

function seed(owner, member) {
  if (seedOrgs(owner).length) fail(`'${PREFIX}'로 시작하는 조직이 이미 있습니다. MODE=cleanup을 먼저 돌립니다`);
  const memberId = call(member, 'GET', '/api/users/me', undefined, [200]).id;
  const count = { orgs: 0, members: 0, channels: 0, messages: 0, files: 0, decisions: 0 };

  for (let o = 1; o <= ORGS; o++) {
    const orgName = `${PREFIX}${String(o).padStart(2, '0')} ${TEAMS[(o - 1) % TEAMS.length]}`;
    const orgId = String(call(owner, 'POST', '/api/orgs', { name: orgName }, [201]).id);
    count.orgs++;

    const invite = call(owner, 'POST', `/api/orgs/${orgId}/invitations`, undefined, [201]);
    call(member, 'POST', `/api/invitations/${invite.inviteUrl.split('/').pop()}/accept`, undefined, [200]);
    count.members++;

    const files = [];
    for (let f = 1; f <= FILES; f++) {
      if (f % 5 === 1) files.push(upload(owner, orgId, `시안-${f}.png`, 'image/png', PNG));
      else if (f % 5 === 2) files.push(upload(owner, orgId, `회의자료-${f}.pdf`, 'application/pdf', PDF));
      else files.push(upload(owner, orgId, `메모-${f}.txt`, 'text/plain', utf8(`${orgName} 메모 ${f}\n${LINES[f % LINES.length]}\n`)));
      count.files++;
    }

    for (let c = 1; c <= CHANNELS; c++) {
      const channelId = String(call(owner, 'POST', '/api/chat/channels', { orgId, name: CHANNEL_NAMES[(c - 1) % CHANNEL_NAMES.length] }, [201]).id);
      count.channels++;
      for (let m = 1; m <= MESSAGES; m++) {
        const fromOwner = m % 2 === 1;
        const body = { clientMessageId: `seed-${orgId}-${c}-${m}`, text: LINES[(o + c + m) % LINES.length] };
        // 채널 첫 메시지에 파일 하나를 붙이고, 멤버에게 확인을 요청한다
        if (m === 1 && files.length) {
          body.attachments = [files[(c - 1) % files.length]];
          body.acknowledgementUserIds = [memberId];
        }
        const msg = call(fromOwner ? owner : member, 'POST', `/api/chat/channels/${channelId}/messages`, body, [200, 201]);
        count.messages++;
        if (c === 1 && m === MESSAGES) {
          call(owner, 'POST', `/api/chat/messages/${msg.id}/decision`, undefined, [200, 201]);
          count.decisions++;
        }
      }
    }
    console.log(`조직 ${o}/${ORGS} 완료: ${orgName} (id ${orgId})`);
  }
  console.log(`만든 것: ${JSON.stringify(count)}`);
}

function cleanup(owner) {
  const orgs = seedOrgs(owner);
  let files = 0;
  for (const org of orgs) {
    for (;;) {
      const page = call(owner, 'GET', `/api/files?orgId=${org.id}&page=0&size=100`, undefined, [200]).items || [];
      if (!page.length) break;
      for (const f of page) { call(owner, 'DELETE', `/api/files/${f.id}`, undefined, [204, 404]); files++; }
    }
    call(owner, 'DELETE', `/api/orgs/${org.id}`, undefined, [204, 404]);
  }
  console.log(`지운 것: ${JSON.stringify({ orgs: orgs.length, files })}`);
}

export default function () {
  const owner = login('OWNER');
  if (MODE === 'cleanup') return cleanup(owner);
  seed(owner, login('MEMBER'));
}
