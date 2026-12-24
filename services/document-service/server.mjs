import { Server } from '@hocuspocus/server';
import { Redis } from '@hocuspocus/extension-redis';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { MongoClient } from 'mongodb';
import { createClient } from 'redis';
import { Documents, objectId, serialize } from './documents.mjs';
import { connectStartupDatabase } from './startup-database.mjs';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const env = process.env;
const issuer = env.OIDC_ISSUER_URI;
if (!issuer || !env.DB_URL) throw new Error('OIDC_ISSUER_URI and DB_URL are required');
const keys = createRemoteJWKSet(new URL(issuer + '/protocol/openid-connect/certs'), { timeoutDuration: 2000 });
const allowed = new Set((env.OIDC_ALLOWED_CLIENTS || 'hellocloud-web').split(','));
const mongo = new MongoClient(env.DB_URL, { serverSelectionTimeoutMS: 2500 });
await connectStartupDatabase(mongo);
const database = mongo.db();
const collection = database.collection('documents');
await collection.createIndex({ orgId: 1, updatedAt: -1 });
const documents = new Documents(collection);
const sockets = new Map();

async function verify(token) {
  if (!token) throw new HttpError(401, '로그인이 필요합니다.');
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keys, { issuer, algorithms: ['RS256'] }));
  } catch {
    throw new HttpError(401, '로그인 토큰이 올바르지 않습니다.');
  }
  if (!payload.sub || !payload.exp || !allowed.has(payload.azp)) {
    throw new HttpError(401, '로그인 토큰이 올바르지 않습니다.');
  }
  return { userId: payload.sub, expiration: payload.exp * 1000, token };
}

async function membership(orgId, { userId, token }) {
  if (!/^[1-9][0-9]{0,18}$/.test(orgId)) throw new HttpError(400, '조직을 확인해 주세요.');
  const root = env.USER_SERVICE_URL || 'http://user-service';
  const path = '/internal/users/orgs/' + orgId + '/members/' + encodeURIComponent(userId);
  const response = await fetch(root + path, {
    signal: AbortSignal.timeout(1000), redirect: 'error',
    headers: { authorization: 'Bearer ' + token },
  }).catch(() => null);
  if (response?.status === 401) throw new HttpError(401, '다시 로그인해 주세요.');
  if (!response?.ok) throw new HttpError(503, '조직 소속을 확인할 수 없습니다.');
  const member = await response.json();
  if (!member.member) throw new HttpError(403, '조직 멤버만 사용할 수 있습니다.');
  return member.role;
}

async function body(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 16 * 1024) throw new HttpError(413, '요청이 너무 큽니다.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new HttpError(400, '요청 내용을 확인해 주세요.');
  }
}

function title(input) {
  const value = typeof input?.title === 'string' ? input.title.trim() : '';
  if (!value || [...value].length > 120) throw new HttpError(400, '문서 제목을 확인해 주세요.');
  return value;
}

function send(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(data === undefined ? undefined : JSON.stringify(data));
}

async function route(request, response) {
  const url = new URL(request.url, 'http://local');
  if (request.method === 'GET' && url.pathname === '/health/liveness') return send(response, 200, { status: 'UP' });
  if (request.method === 'GET' && url.pathname === '/health/readiness') {
    await database.command({ ping: 1 });
    return send(response, 200, { status: 'UP' });
  }
  const match = /^\/api\/documents(?:\/([0-9a-f]{24}))?$/.exec(url.pathname);
  if (!match) throw new HttpError(404, '문서를 찾을 수 없습니다.');
  const token = /^Bearer\s+(.+)$/i.exec(request.headers.authorization || '')?.[1];
  const user = await verify(token);
  const id = match[1] ? objectId(match[1]) : null;
  if (!id && request.method === 'GET') {
    const org = url.searchParams.get('orgId') || '';
    await membership(org, user);
    return send(response, 200, (await documents.list(org)).map(serialize));
  }
  if (!id && request.method === 'POST') {
    const input = await body(request);
    if (!['DOCUMENT', 'DRAWING'].includes(input?.type)) throw new HttpError(400, '문서 유형을 확인해 주세요.');
    await membership(input.orgId, user);
    return send(response, 201, await documents.add(input.orgId, title(input), input.type, user.userId));
  }
  const document = id && await documents.get(id);
  if (!document) throw new HttpError(404, '문서를 찾을 수 없습니다.');
  const role = await membership(document.orgId, user);
  if (request.method === 'GET') return send(response, 200, serialize(document));
  if (request.method === 'PATCH') {
    const changed = await documents.rename(id, title(await body(request)));
    if (!changed) throw new HttpError(404, '문서를 찾을 수 없습니다.');
    return send(response, 200, changed);
  }
  if (request.method === 'DELETE') {
    if (role !== 'OWNER' && document.createdBy !== user.userId) throw new HttpError(403, '삭제 권한이 없습니다.');
    await documents.delete(id);
    for (const item of sockets.values()) {
      if (item.documentName === String(id)) item.connection.close({ code: 1008, reason: 'Document deleted' });
    }
    return send(response, 204);
  }
  throw new HttpError(405, '지원하지 않는 요청입니다.');
}

const redisUrl = env.REDIS_URL ? new URL(env.REDIS_URL) : null;
const extensions = redisUrl ? [new Redis({
  host: redisUrl.hostname, port: Number(redisUrl.port || 6379),
  options: { password: env.REDIS_PASSWORD || undefined },
})] : [];
const subscriber = redisUrl ? createClient({ url: env.REDIS_URL, password: env.REDIS_PASSWORD }) : null;
if (subscriber) {
  subscriber.on('error', () => console.error('Document membership events disconnected'));
  await subscriber.connect();
  await subscriber.subscribe('hellocloud-member-events', (raw) => {
    let event;
    try { event = JSON.parse(raw); } catch { return; }
    if (event.type !== 'MEMBER_REMOVED') return;
    for (const item of sockets.values()) {
      if (item.context.orgId === String(event.orgId) && item.context.userId === event.userId) {
        item.connection.close({ code: 1008, reason: 'Membership revoked' });
      }
    }
  });
}

const server = new Server({
  port: Number(env.PORT || 8086),
  quiet: true,
  debounce: 400,
  maxDebounce: 1200,
  extensions,
  websocketOptions: { maxPayload: 256 * 1024 },
  async onRequest({ request, response }) {
    try {
      await route(request, response);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 503;
      send(response, status, { message: status === 503 ? '문서 서비스를 사용할 수 없습니다.' : error.message });
    }
    return Promise.reject();
  },
  async onAuthenticate({ token, documentName, request }) {
    const id = objectId(documentName);
    const path = new URL(request.url).pathname;
    const row = id && path === '/api/documents/' + documentName + '/ws' && await documents.get(id);
    if (!row) throw new Error('Document not found');
    const user = await verify(token);
    await membership(row.orgId, user);
    return { ...user, orgId: row.orgId, checkedAt: Date.now() };
  },
  async connected({ socketId, connection, context, documentName }) {
    sockets.set(socketId, { connection, context, documentName });
  },
  async onDisconnect({ socketId }) { sockets.delete(socketId); },
  async beforeHandleMessage({ context }) {
    if (context.expiration <= Date.now()) throw new Error('Token expired');
    if (Date.now() - context.checkedAt >= 3500) {
      await membership(context.orgId, context);
      context.checkedAt = Date.now();
    }
  },
  async onLoadDocument({ documentName }) { return documents.state(objectId(documentName)); },
  async onStoreDocument({ documentName, document }) { await documents.save(objectId(documentName), document); },
});
await server.listen();
