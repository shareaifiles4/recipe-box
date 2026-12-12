// End-to-end API test with an in-memory Postgres (PGlite), in-memory storage and canned AI.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.DATABASE_URL = 'pglite:';
process.env.STORAGE = 'memory';
process.env.AI_MOCK = '1';
process.env.PUSH_LOG = '1';
process.env.APP_SECRET = 'test-secret';
process.env.ADMIN_KEY = 'admin';
process.env.BATCH_MINUTES = '2';

const { default: handler } = await import('../api/index.js');
const { q } = await import('../lib/db.js');
const { finalizeBatch, extractPending } = await import('../lib/pipeline.js');

let server, base, cookie;
const call = async (path, { method = 'GET', body, headers = {}, raw } = {}) => {
  const r = await fetch(base + path, {
    method, redirect: 'manual',
    headers: { ...(cookie ? { cookie } : {}), ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text, headers: r.headers };
};

before(async () => {
  server = http.createServer((req, res) => handler(req, res)).listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('people, login and state', async () => {
  const a = await call('/api/admin/person', { method: 'POST', body: { name: 'Mohsin' }, headers: { 'x-admin-key': 'admin' } });
  assert.equal(a.status, 200);
  const b = await call('/api/admin/person', { method: 'POST', body: { name: 'Wahaj' }, headers: { 'x-admin-key': 'admin' } });
  globalThis.wahajToken = b.json.token;
  assert.equal((await call('/api/state')).status, 401);
  const l = await call('/api/login?t=' + a.json.token);
  assert.equal(l.status, 303);
  cookie = l.headers.get('set-cookie').split(';')[0];
  const s = await call('/api/state');
  assert.equal(s.status, 200);
  assert.equal(s.json.me.name, 'Mohsin');
  assert.equal(s.json.people.length, 2);
});

test('share a voice note + text (multipart, like the share sheet) -> one family version', async () => {
  const fd = new FormData();
  fd.append('text', 'dahi bilkul nahi!! sirf tamatar aur makhan aakhir mein');
  fd.append('media', new Blob([Buffer.from('OggS fake audio')], { type: 'audio/ogg' }), 'PTT-20261212-WA0003.opus');
  const r = await fetch(base + '/api/share', { method: 'POST', body: fd, headers: { cookie } });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.added, 2);
  await extractPending(j.batch_id);
  let b = await call(`/api/batch/${j.batch_id}`);
  assert.equal(b.json.items.length, 2);
  assert.ok(b.json.items.every(i => i.status === 'extracted'), JSON.stringify(b.json.items));
  await call(`/api/batch/${j.batch_id}`, { method: 'POST', body: { whose: 'Ammi' } });
  const res = await finalizeBatch(j.batch_id);
  assert.equal(res.versions.length, 1);
  assert.equal(res.versions[0].label, 'Ammi wali');
  b = await call(`/api/batch/${j.batch_id}`);
  assert.equal(b.json.status, 'done');
  assert.equal(globalThis.__pushes.at(-1).payload.title, 'Chicken Karahi is ready');
});

test('a second share within the window joins the same batch; a link becomes its own version', async () => {
  const r1 = await call('/api/share', { method: 'POST', body: { items: [{ kind: 'link', url: 'Watch this https://youtu.be/dQw4w9WgXcQ?si=abc' }] } });
  const r2 = await call('/api/share', { method: 'POST', body: { items: [{ kind: 'text', text: '1 kg chicken lena, tamatar 4-5' }] } });
  assert.equal(r1.json.batch_id, r2.json.batch_id);
  const res = await finalizeBatch(r1.json.batch_id);
  assert.equal(res.versions.length, 2);          // family version + YouTube version
  const d = await call('/api/dish/chicken-karahi');
  assert.equal(d.status, 200);
  const kinds = d.json.versions.map(v => v.kind).sort();
  assert.deepEqual(kinds, ['fam', 'fam', 'yt']);   // Ammi wali, new family version (no "whose"), YouTube
  const yt = d.json.versions.find(v => v.kind === 'yt');
  assert.equal(yt.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.ok(yt.photo);
});

test('the same YouTube link again is not duplicated, it is saved to the list', async () => {
  const wahaj = { authorization: 'Bearer ' + globalThis.wahajToken };
  const r = await call('/api/share', { method: 'POST', body: { items: [{ kind: 'link', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }] }, headers: wahaj });
  const res = await finalizeBatch(r.json.batch_id);
  assert.equal(res.versions.length, 0);
  assert.equal(res.duplicates.length, 1);
  const fav = await q(`SELECT * FROM favs WHERE person_id=(SELECT id FROM people WHERE name='Wahaj')`);
  assert.equal(fav.length, 1);
});

test('stars (max 3), hearts, notes, amounts, photo, media', async () => {
  const d = (await call('/api/dish/chicken-karahi')).json;
  const vids = d.versions.map(v => v.id);
  // add a 4th version so the star limit can be tested
  await q(`INSERT INTO versions(dish_id, kind, label, data) VALUES ($1,'web','Blog',$2)`, [d.dish.id, JSON.stringify({ steps: [], ingredients: [] })]);
  const all = (await call('/api/dish/chicken-karahi')).json.versions.map(v => v.id);
  for (const id of all.slice(0, 3)) assert.equal((await call('/api/star', { method: 'POST', body: { version_id: id } })).json.starred, true);
  assert.equal((await call('/api/star', { method: 'POST', body: { version_id: all[3] } })).status, 409);
  assert.equal((await call('/api/star', { method: 'POST', body: { version_id: all[0] } })).json.starred, false);
  assert.equal((await call('/api/fav', { method: 'POST', body: { dish_id: d.dish.id, version_id: vids[1] } })).status, 200);
  await call('/api/note', { method: 'POST', body: { version_id: vids[0], text: 'less salt' } });
  await call('/api/amount', { method: 'POST', body: { version_id: vids[0], k: 'salt', v: '1½ tsp' } });
  const p = await call(`/api/photo/${vids[0]}`, { method: 'POST', raw: Buffer.from('fakejpeg'), headers: { 'content-type': 'image/jpeg' } });
  assert.equal(p.status, 200);
  const d2 = (await call('/api/dish/chicken-karahi')).json;
  assert.equal(d2.notes[vids[0]], 'less salt');
  assert.equal(d2.amounts[vids[0]].salt, '1½ tsp');
  const audio = Object.values(d2.sources).find(s => s.kind === 'audio');
  assert.ok(audio.segments.length > 0);
  const m = await call(audio.media);
  assert.equal(m.status, 303);
  const s = (await call('/api/state')).json;
  assert.equal(s.dishes.length, 1);
  assert.ok(s.favs.some(f => f.version_id === vids[1]));
  assert.equal(s.stars.length, 2);
});

test('presigned upload flow and share-target redirect', async () => {
  const u = await call('/api/upload-url', { method: 'POST', body: { mime: '', name: 'video.mp4' } });
  assert.equal(u.json.mime, 'video/mp4');
  const { putObject } = await import('../lib/storage.js');
  await putObject(u.json.key, Buffer.from('fake mp4'), 'video/mp4');
  const r = await call('/api/share', { method: 'POST', body: { items: [{ kind: 'file', key: u.json.key, mime: 'video/mp4', name: 'video.mp4' }] } });
  assert.equal(r.status, 200);
  const bad = await call('/api/share', { method: 'POST', body: { items: [{ kind: 'file', key: 'media/999/x.mp4', mime: 'video/mp4' }] } });
  assert.equal(bad.status, 400);
  const fd = new FormData(); fd.append('text', 'https://www.instagram.com/reel/abc123/');
  const st = await fetch(base + '/api/share-target', { method: 'POST', body: fd, headers: { cookie }, redirect: 'manual' });
  assert.equal(st.status, 303);
  assert.match(st.headers.get('location'), /^\/#got\/\d+$/);
});
