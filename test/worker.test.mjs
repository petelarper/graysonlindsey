import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

const kv = new Map();
let allow = true;
const env = {
  ADMIN_PASSWORD: 'test-password-only',
  LOGIN_LIMIT: { limit: async () => ({ success: allow }) },
  ASSETS: { fetch: async () => new Response('asset') },
  PHOTOS: {
    get: async (key) => (kv.has(key) ? JSON.parse(kv.get(key)[0]) : null),
    put: async (key, value, options) => { kv.set(key, [value, options.metadata]); },
    getWithMetadata: async (key) => ({ value: kv.get(key)?.[0] ?? null, metadata: kv.get(key)?.[1] }),
  },
};
const origin = 'https://graysonlindsey.com';
const call = (path, { method = 'GET', headers = {}, body } = {}, e = env) =>
  worker.fetch(new Request(origin + path, { method, body, headers: { origin, ...headers } }), e);
const login = (body, e) => call('/api/login', { method: 'POST', body }, e);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

test('writes need a session from this site', async () => {
  assert.equal((await call('/content/photos.json', { method: 'PUT', body: '{}' })).status, 401);
  assert.equal((await call('/images/web/a.jpg', { method: 'PUT', body: jpeg })).status, 401);
  const forged = { cookie: `session=${Date.now() + 1e6}.${'0'.repeat(64)}` };
  assert.equal((await call('/images/web/a.jpg', { method: 'PUT', body: jpeg, headers: forged })).status, 401);
  assert.equal((await call('/api/login', { method: 'POST', body: 'x', headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal(kv.size, 0);
});

test('sign-in', async () => {
  assert.equal((await login('nope')).status, 401);
  assert.equal((await login('', { ...env, ADMIN_PASSWORD: undefined })).status, 503);
  allow = false;
  assert.equal((await login(env.ADMIN_PASSWORD)).status, 429);
  allow = true;
});

test('save a photo and the list', async () => {
  const response = await login(env.ADMIN_PASSWORD);
  assert.equal(response.status, 204);
  const headers = { cookie: response.headers.get('set-cookie').split(';')[0] };
  assert.equal((await call('/api/session', { headers })).status, 204);
  assert.equal((await call('/images/web/a.jpg', { method: 'PUT', body: '<script>', headers })).status, 415);
  assert.equal((await call('/images/web/a.jpg', { method: 'PUT', body: jpeg, headers })).status, 204);
  const photos = [{ image: '/images/web/a.jpg', alt: 'A' }];
  const save = (version, list = photos) =>
    call('/content/photos.json', { method: 'PUT', headers, body: JSON.stringify({ version, photos: list }) });
  assert.equal((await save(0, [{ image: 'https://evil.example/x.jpg', alt: '' }])).status, 400);
  assert.equal((await save(0)).status, 200);
  assert.equal((await save(0)).status, 409);
  assert.equal((await call('/images/web/a.jpg')).headers.get('content-type'), 'image/jpeg');
  assert.equal((await call('/images/web/missing.jpg')).status, 404);
});

test('other addresses redirect', async () => {
  const response = await worker.fetch(new Request('http://www.graysonlindsey.com/admin/'), env);
  assert.equal(response.headers.get('location'), `${origin}/admin/`);
});
