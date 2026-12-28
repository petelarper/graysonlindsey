// Serves graysonlindsey.com. Code and design come from this repository (static
// assets); photos and the photo list live in KV and are edited at /admin/.
const HOST = 'graysonlindsey.com';
const LIST = '/content/photos.json';
const PHOTO = /^\/images\/(web|thumb)\/[\w-]+\.(jpg|jpeg|png|webp)$/i;
const MAX_BYTES = 8 * 1024 * 1024;
const SESSION_DAYS = 30;
const encoder = new TextEncoder();

const reply = (status, text, headers) => new Response(text, { status, headers: { 'cache-control': 'no-store', ...headers } });

const hmacKey = (secret) => crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const sign = async (secret, text) => new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(text)));
const verify = async (secret, signature, text) => crypto.subtle.verify('HMAC', await hmacKey(secret), signature, encoder.encode(text));
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (text) => new Uint8Array((text.match(/../g) || []).map((pair) => parseInt(pair, 16)));

const cookie = (value, maxAge) => `session=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Strict`;

async function signedIn(request, env) {
  const match = (request.headers.get('cookie') || '').match(/(?:^|; )session=(\d+)\.([0-9a-f]{64})/);
  if (!match || !env.ADMIN_PASSWORD || Number(match[1]) < Date.now()) return false;
  return verify(env.ADMIN_PASSWORD, unhex(match[2]), `session:${match[1]}`);
}

async function login(request, env) {
  const { success } = await env.LOGIN_LIMIT.limit({ key: request.headers.get('cf-connecting-ip') || 'unknown' });
  if (!success) return reply(429, 'Too many attempts. Wait a minute and try again.');
  if (!env.ADMIN_PASSWORD) return reply(503, 'No password is set for the editor yet.');
  const attempt = await request.text();
  // Comparing two signatures keeps the check constant-time.
  const expected = await sign(env.ADMIN_PASSWORD, `password:${env.ADMIN_PASSWORD}`);
  if (!await verify(env.ADMIN_PASSWORD, expected, `password:${attempt}`)) return reply(401, 'Wrong password.');
  const expires = Date.now() + SESSION_DAYS * 86400_000;
  const signature = hex(await sign(env.ADMIN_PASSWORD, `session:${expires}`));
  return reply(204, null, { 'set-cookie': cookie(`${expires}.${signature}`, SESSION_DAYS * 86400) });
}

// shortcut: KV is eventually consistent and has no transactions, so the version
// check cannot stop two saves made within the same minute. Use D1 or a Durable
// Object if more than one person ever edits.
async function saveList(request, env) {
  const body = await request.json().catch(() => null);
  const photos = body?.photos;
  const valid = Array.isArray(photos) && photos.length <= 500 && photos.every((p) =>
    typeof p?.image === 'string' && PHOTO.test(p.image) && typeof p.alt === 'string' && p.alt.length <= 500);
  if (!valid) return reply(400, 'That photo list is not valid.');
  const current = await env.PHOTOS.get(LIST, 'json');
  const version = current?.version || 0;
  if (body.version !== version) return reply(409, 'The photo list changed somewhere else. Reload the page, then make your changes again.');
  const list = photos.map(({ image, alt }) => ({ image, alt }));
  await env.PHOTOS.put(LIST, JSON.stringify({ version: version + 1, photos: list }), { metadata: { type: 'application/json' } });
  return Response.json({ version: version + 1 });
}

async function savePhoto(path, request, env) {
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return reply(413, 'That photo is too large.');
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) return reply(413, 'That photo is too large.');
  const [a, b, c] = new Uint8Array(bytes);
  if (a !== 0xff || b !== 0xd8 || c !== 0xff) return reply(415, 'Only JPEG photos can be saved.');
  // Thumbnails keep the .webp name the gallery asks for; the stored type is what counts.
  await env.PHOTOS.put(path, bytes, { metadata: { type: 'image/jpeg' } });
  return reply(204, null);
}

async function stored(path, env) {
  const { value, metadata } = await env.PHOTOS.getWithMetadata(path, 'stream');
  if (!value) return reply(404, 'Not found');
  return new Response(value, {
    headers: {
      'content-type': metadata?.type || 'application/octet-stream',
      'cache-control': path === LIST ? 'no-cache' : 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const local = url.hostname === 'localhost';
    if (!local && (url.hostname !== HOST || url.protocol !== 'https:')) {
      return Response.redirect(`https://${HOST}${url.pathname}${url.search}`, 301);
    }
    const { method } = request;
    const path = url.pathname;

    if (method === 'GET' || method === 'HEAD') {
      if (path === '/api/session') return reply(await signedIn(request, env) ? 204 : 401, null);
      if (path === LIST || PHOTO.test(path)) return stored(path, env);
      return env.ASSETS.fetch(request);
    }

    // Everything below changes something: only accept it from the site itself.
    if (request.headers.get('origin') !== url.origin) return reply(403, 'Forbidden');
    if (method === 'POST' && path === '/api/login') return login(request, env);
    if (method === 'POST' && path === '/api/logout') return reply(204, null, { 'set-cookie': cookie('', 0) });
    if (method !== 'PUT') return reply(405, 'Method not allowed');
    if (!await signedIn(request, env)) return reply(401, 'Please sign in again.');
    if (path === LIST) return saveList(request, env);
    if (PHOTO.test(path)) return savePhoto(path, request, env);
    return reply(404, 'Not found');
  },
};
