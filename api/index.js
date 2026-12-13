// The whole API in one Vercel Function (the free plan limits how many functions a project may have).
// vercel.json rewrites /api/<route> to /api/index?route=<route>.
import { waitUntil } from '@vercel/functions';
import crypto from 'node:crypto';
import { q, q1 } from '../lib/db.js';
import { personFromRequest, sessionCookie } from '../lib/auth.js';
import { send, redirect, readJson, readRaw, readMultipart, guessMime, kindForMime, extFor, splitShared } from '../lib/http.js';
import { putObject, signedGetUrl, signedPutUrl, deleteObject } from '../lib/storage.js';
import { extractSource } from '../lib/extract.js';
import { testPush } from '../lib/push.js';
import { openBatch, addSources, extractPending, finalizeBatch, finalizeExpired, composeVersion, retryWaiting, retryVersion, aiLater, BATCH_MINUTES } from '../lib/pipeline.js';

export const APP_VERSION = '1.04';
const bg = p => { const safe = p.catch(e => console.error('background job failed:', e)); try { waitUntil(safe); } catch {} return safe; };
const fail = (status, message) => Object.assign(new Error(message), { status });

export default async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://x');
    const route = (url.searchParams.get('route') || url.pathname.replace(/^\/api\/?/, '')).replace(/^\/+|\/+$/g, '');
    const parts = route.split('/');
    const M = req.method;

    // ---------- no login needed
    if (route === 'login' && M === 'GET') {
      const p = await q1('SELECT id FROM people WHERE token=$1', [url.searchParams.get('t') || '']);
      if (!p) return send(res, 403, 'This login link is not valid. Ask for a new one.', { 'Content-Type': 'text/plain' });
      return redirect(res, '/', { 'Set-Cookie': sessionCookie(p.id) });
    }
    if (route === 'logout') return redirect(res, '/', { 'Set-Cookie': 'rb=; Path=/; Max-Age=0' });
    if (route === 'cron') {
      if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) throw fail(401, 'no');
      return send(res, 200, { finalized: await finalizeExpired(), retried: await retryWaiting(10) });
    }
    if (route === 'admin/person' && M === 'POST') return await addPerson(req, res);
    if (route === 'push/key') return send(res, 200, { key: process.env.VAPID_PUBLIC_KEY || null });

    // ---------- everything else needs a person
    const me = await personFromRequest(req);
    if (!me) throw fail(401, 'Not signed in');

    if (route === 'state' && M === 'GET') { bg(finalizeExpired().then(() => retryWaiting())); return send(res, 200, await state(me)); }
    if (parts[0] === 'dish' && M === 'GET') return send(res, 200, await dish(me, decodeURIComponent(parts[1] || '')));

    if (route === 'upload-url' && M === 'POST') {
      const { mime: m, name } = await readJson(req);
      const mime = guessMime(name, m);
      if (!kindForMime(mime)) throw fail(400, 'Unsupported file type');
      const key = `media/${me.id}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${extFor(mime)}`;
      return send(res, 200, { key, url: await signedPutUrl(key, mime), mime });
    }
    if ((route === 'share' || route === 'share-target') && M === 'POST') return await share(req, res, me, route === 'share-target');

    if (parts[0] === 'batch') {
      const id = Number(parts[1]);
      const b = await q1('SELECT * FROM batches WHERE id=$1 AND person_id=$2', [id, me.id]);
      if (!b) throw fail(404, 'Not found');
      if (M === 'GET') return send(res, 200, await batchView(b));
      if (parts[2] === 'done' && M === 'POST') { bg(finalizeBatch(id)); return send(res, 200, { ok: true }); }
      if (parts[2] === 'hint' && M === 'POST') {
        if (b.status !== 'open' && b.status !== 'error') throw fail(409, 'This one is already being written.');
        const body = await readJson(req);
        const hint = body.hint === 'screen' ? 'screen' : null;
        const s = await q1(`UPDATE sources SET hint=$3, status='pending', error=NULL WHERE id=$1 AND batch_id=$2 AND (kind='video' OR kind='link') RETURNING id`, [Number(body.source_id), id, hint]);
        if (!s) throw fail(404, 'Not found');
        await q('UPDATE batches SET updated_at=now() WHERE id=$1', [id]);
        bg(extractPending(id));
        return send(res, 200, await batchView(await q1('SELECT * FROM batches WHERE id=$1', [id])));
      }
      if ((parts[2] === 'order' || parts[2] === 'remove') && M === 'POST') {
        if (b.status !== 'open' && b.status !== 'error') throw fail(409, 'This one is already being written.');
        const body = await readJson(req);
        if (parts[2] === 'order') {
          const ids = (body.ids || []).map(Number).filter(Number.isFinite);
          for (let i = 0; i < ids.length; i++) await q('UPDATE sources SET position=$3 WHERE id=$1 AND batch_id=$2', [ids[i], id, i + 1]);
        } else {
          const s = await q1('DELETE FROM sources WHERE id=$1 AND batch_id=$2 RETURNING media_key', [Number(body.source_id), id]);
          if (s?.media_key) bg(deleteObject(s.media_key).catch(() => {}));
        }
        await q('UPDATE batches SET updated_at=now() WHERE id=$1', [id]);
        return send(res, 200, await batchView(await q1('SELECT * FROM batches WHERE id=$1', [id])));
      }
      if (parts[2] === 'retry' && M === 'POST') {
        if (b.status !== 'error') throw fail(409, 'Nothing to try again.');
        await q(`UPDATE sources SET status='pending', error=NULL WHERE batch_id=$1 AND status IN ('error','extracting')`, [id]);
        await q(`UPDATE batches SET status='open', error=NULL, updated_at=now() WHERE id=$1`, [id]);
        bg(finalizeBatch(id));
        return send(res, 200, { ok: true });
      }
      if (parts[2] === 'dismiss' && M === 'POST') {
        await q(`UPDATE batches SET status='done', updated_at=now() WHERE id=$1 AND status='error'`, [id]);
        return send(res, 200, { ok: true });
      }
      if (M === 'POST') {
        const body = await readJson(req);
        if ('whose' in body) await q('UPDATE batches SET whose=$2 WHERE id=$1', [id, (body.whose || '').trim().slice(0, 40) || null]);
        return send(res, 200, await batchView(await q1('SELECT * FROM batches WHERE id=$1', [id])));
      }
    }

    if (route === 'fav' && M === 'POST') {
      const { dish_id, version_id } = await readJson(req);
      if (version_id) await q(`INSERT INTO favs(person_id, dish_id, version_id) VALUES ($1,$2,$3) ON CONFLICT (person_id, dish_id) DO UPDATE SET version_id=EXCLUDED.version_id`, [me.id, dish_id, version_id]);
      else await q('DELETE FROM favs WHERE person_id=$1 AND dish_id=$2', [me.id, dish_id]);
      return send(res, 200, { ok: true });
    }
    if (route === 'star' && M === 'POST') {
      const { version_id } = await readJson(req);
      const had = await q1('SELECT 1 FROM stars WHERE person_id=$1 AND version_id=$2', [me.id, version_id]);
      if (had) { await q('DELETE FROM stars WHERE person_id=$1 AND version_id=$2', [me.id, version_id]); return send(res, 200, { starred: false }); }
      const n = await q1(`SELECT COUNT(*)::int AS n FROM stars s JOIN versions v ON v.id=s.version_id
                          WHERE s.person_id=$1 AND v.dish_id=(SELECT dish_id FROM versions WHERE id=$2)`, [me.id, version_id]);
      if (n.n >= 3) throw fail(409, 'You can star up to 3 versions of a dish.');
      await q('INSERT INTO stars(person_id, version_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [me.id, version_id]);
      return send(res, 200, { starred: true });
    }
    if (route === 'note' && M === 'POST') {
      const { version_id, text } = await readJson(req);
      await q(`INSERT INTO notes(person_id, version_id, text) VALUES ($1,$2,$3) ON CONFLICT (person_id, version_id) DO UPDATE SET text=EXCLUDED.text`, [me.id, version_id, String(text || '').slice(0, 5000)]);
      return send(res, 200, { ok: true });
    }
    if (route === 'amount' && M === 'POST') {
      const { version_id, k, v } = await readJson(req);
      await q(`INSERT INTO amounts(person_id, version_id, k, v) VALUES ($1,$2,$3,$4) ON CONFLICT (person_id, version_id, k) DO UPDATE SET v=EXCLUDED.v`, [me.id, version_id, String(k).slice(0, 120), String(v || '').slice(0, 60)]);
      return send(res, 200, { ok: true });
    }
    if (parts[0] === 'photo' && M === 'POST') {
      const vid = Number(parts[1]);
      const mime = guessMime('', req.headers['content-type']);
      if (!mime.startsWith('image/')) throw fail(400, 'Send an image');
      const key = `photos/v${vid}-${Date.now()}.${extFor(mime)}`;
      await putObject(key, await readRaw(req, 4.4 * 1024 * 1024), mime);
      await q('UPDATE versions SET photo_key=$2, photo_by=$3, updated_at=now() WHERE id=$1', [vid, key, me.id]);
      return send(res, 200, { photo: `/api/photo/${vid}?t=${Date.now()}` });
    }
    if (parts[0] === 'photo' && M === 'GET') {
      const v = await q1('SELECT photo_key, photo_url FROM versions WHERE id=$1', [Number(parts[1])]);
      if (!v || (!v.photo_key && !v.photo_url)) throw fail(404, 'No photo');
      return redirect(res, v.photo_key ? await signedGetUrl(v.photo_key) : v.photo_url, { 'Cache-Control': 'private, max-age=1800' });
    }
    if (parts[0] === 'media' && M === 'GET') {
      const s = await q1('SELECT media_key FROM sources WHERE id=$1', [Number(parts[1])]);
      if (!s?.media_key) throw fail(404, 'No file');
      return redirect(res, await signedGetUrl(s.media_key), { 'Cache-Control': 'private, max-age=1800' });
    }
    if (route === 'me/shortcut' && M === 'GET') {
      const p = await q1('SELECT token FROM people WHERE id=$1', [me.id]);
      const base = process.env.PUBLIC_URL || `https://${req.headers.host}`;
      return send(res, 200, { token: p.token, share_url: `${base}/api/share` });
    }
    if (parts[0] === 'dish' && parts[2] === 'rename' && M === 'POST') {
      const dishId = Number(parts[1]);
      if (!(await q1('SELECT 1 FROM versions WHERE dish_id=$1 AND added_by=$2', [dishId, me.id]))) throw fail(403, 'Only people who added a version of this dish can rename it.');
      const body = await readJson(req);
      const title = String(body.title || '').trim().slice(0, 80);
      if (!title) throw fail(400, 'Give it a name.');
      await q('UPDATE dishes SET title=$2, title_roman=COALESCE($3, title_roman), updated_at=now() WHERE id=$1', [dishId, title, body.title_roman != null ? String(body.title_roman).trim().slice(0, 80) || null : null]);
      return send(res, 200, { ok: true });
    }
    if (parts[0] === 'version' && M === 'POST') return await editVersion(req, res, me, Number(parts[1]), parts[2], parts.slice(3));
    if (parts[0] === 'rebuild' && M === 'POST') { bg(composeVersion(Number(parts[1]))); return send(res, 200, { ok: true }); }
    if (route === 'push/test' && M === 'POST') return send(res, 200, await testPush(me.id));
    if (route === 'push/subscribe' && M === 'POST') {
      const { sub } = await readJson(req);
      if (!sub?.endpoint) throw fail(400, 'Bad subscription');
      await q(`INSERT INTO push_subs(person_id, endpoint, sub) VALUES ($1,$2,$3) ON CONFLICT (endpoint) DO UPDATE SET person_id=EXCLUDED.person_id, sub=EXCLUDED.sub`, [me.id, sub.endpoint, JSON.stringify(sub)]);
      return send(res, 200, { ok: true });
    }
    throw fail(404, 'Unknown route ' + route);
  } catch (e) {
    if (!e.status) console.error(e);
    return send(res, e.status || 500, { error: e.message || 'Something went wrong' });
  }
}

// ------------------------------------------------------------------ handlers

// Voice notes, photos, links and text, sent as a form (small files) or as JSON (big files already in storage).
async function readItems(req, me) {
  const items = [], opts = {};
  const ct = req.headers['content-type'] || '';
  if (ct.startsWith('multipart/form-data')) {
    const { fields, files } = await readMultipart(req);
    const f = n => (fields[n] || []).join('\n');
    for (const k of ['batch_id', 'dish_id', 'position']) opts[k] = Number(f(k)) || null;
    const { links, text } = splitShared({ title: f('title'), text: f('text'), url: f('url') + '\n' + f('link') });
    links.forEach(u => items.push({ kind: 'link', url: u }));
    if (text) items.push({ kind: 'text', text });
    for (const file of files) {
      if (file.truncated) throw fail(413, 'That file is too big to send this way. Use the Add button in the app.');
      const mime = guessMime(file.name, file.mime);
      const kind = kindForMime(mime);
      if (!kind || !file.data.length) continue;
      const key = `media/${me.id}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${extFor(mime)}`;
      await putObject(key, file.data, mime);
      items.push({ kind, media_key: key, mime, name: file.name });
    }
  } else {
    const body = await readJson(req);
    for (const k of ['batch_id', 'dish_id', 'position']) opts[k] = Number(body[k]) || null;
    for (const it of body.items || []) {
      if (it.kind === 'file') {
        if (!String(it.key || '').startsWith(`media/${me.id}/`)) throw fail(400, 'Bad file key');
        const mime = guessMime(it.name, it.mime);
        items.push({ kind: kindForMime(mime) || 'document', media_key: it.key, mime, name: it.name });
      } else if (it.kind === 'link' || it.kind === 'text') {
        const { links, text } = splitShared({ text: it.text || '', url: it.url || '' });
        links.forEach(u => items.push({ kind: 'link', url: u }));
        if (text) items.push({ kind: 'text', text });
      }
    }
  }
  return { items, opts };
}

async function share(req, res, me, fromShareTarget) {
  const { items, opts } = await readItems(req, me);
  const batchId = opts.batch_id, dishId = opts.dish_id;
  if (!items.length) throw fail(400, 'Nothing to add: share a voice note, video, photo, link or text.');
  if (dishId && !(await q1('SELECT 1 FROM dishes WHERE id=$1', [dishId]))) throw fail(404, 'That recipe no longer exists.');
  const batch = await openBatch(me.id, batchId, dishId);
  await addSources(batch, me.id, items);
  bg(extractPending(batch.id));
  if (fromShareTarget) return redirect(res, `/#got/${batch.id}`);
  return send(res, 200, { batch_id: batch.id, added: items.length });
}

async function batchView(b) {
  const srcs = await q('SELECT id, kind, url, text, mime, name, status, error, extracted, media_key, hint FROM sources WHERE batch_id=$1 ORDER BY position, id', [b.id]);
  const dish = b.dish_id ? await q1('SELECT title FROM dishes WHERE id=$1', [b.dish_id]) : null;
  const left = Math.max(0, BATCH_MINUTES * 60 - (Date.now() - new Date(b.updated_at).getTime()) / 1000);
  return {
    id: b.id, status: b.status, whose: b.whose, dish_title: dish?.title || null, result: b.result, error: b.error, seconds_left: Math.round(left),
    items: srcs.map(s => ({ id: s.id, kind: s.kind, url: s.url, name: s.name, status: s.status, error: s.error,
      media: s.media_key ? `/api/media/${s.id}` : null, hint: s.hint || null,
      can_screen: s.kind === 'video' || (s.kind === 'link' && /youtu\.?be/.test(s.url || '')),
      text: s.kind === 'text' ? (s.text || '').slice(0, 140) : null,
      duration: s.extracted?.duration || null, title: s.extracted?.title || null, dish_guess: s.extracted?.dish_guess || null })),
  };
}

async function state(me) {
  const [people, dishes, versions, favs, stars, batches] = await Promise.all([
    q('SELECT id, name, color FROM people ORDER BY id'),
    q('SELECT id, slug, title, title_roman, aliases FROM dishes ORDER BY updated_at DESC'),
    q(`SELECT id, dish_id, kind, label, added_by, duration, (photo_key IS NOT NULL OR photo_url IS NOT NULL) AS has_photo, status FROM versions ORDER BY id`),
    q('SELECT person_id, dish_id, version_id FROM favs'),
    q('SELECT person_id, version_id FROM stars'),
    q(`SELECT b.id, b.status, b.updated_at, (SELECT COUNT(*)::int FROM sources s WHERE s.batch_id=b.id) AS items
       FROM batches b WHERE b.person_id=$1 AND (b.status IN ('open','finalizing') OR (b.status='error' AND b.updated_at > now() - interval '1 day')) ORDER BY b.id DESC LIMIT 5`, [me.id]),
  ]);
  const byDish = {};
  for (const v of versions) (byDish[v.dish_id] ||= []).push({ id: v.id, kind: v.kind, label: v.label, by: v.added_by, duration: v.duration,
    photo: v.has_photo ? `/api/photo/${v.id}` : null, status: v.status });
  return {
    app_version: APP_VERSION, me, people, favs, stars, batches,
    dishes: dishes.map(d => ({ ...d, versions: byDish[d.id] || [] })).filter(d => d.versions.length),
  };
}

async function dish(me, slug) {
  const d = await q1('SELECT * FROM dishes WHERE slug=$1', [slug]);
  if (!d) throw fail(404, 'Dish not found');
  const versions = await q(`SELECT id, kind, label, whose, added_by, url, duration, data, photo_by, status,
      (photo_key IS NOT NULL OR photo_url IS NOT NULL) AS has_photo, (photo_key IS NULL AND photo_url IS NOT NULL) AS auto_photo
      FROM versions WHERE dish_id=$1 ORDER BY id`, [d.id]);
  const vids = versions.map(v => v.id);
  const srcs = vids.length ? await q(`SELECT id, version_id, kind, url, text, mime, name, media_key, extracted, position, hint FROM sources
      WHERE version_id = ANY($1) AND status='done' ORDER BY position, id`, [vids]) : [];
  const notes = vids.length ? await q('SELECT version_id, text FROM notes WHERE person_id=$1 AND version_id = ANY($2)', [me.id, vids]) : [];
  const amounts = vids.length ? await q('SELECT version_id, k, v FROM amounts WHERE person_id=$1 AND version_id = ANY($2)', [me.id, vids]) : [];
  const sources = {};
  for (const s of srcs) {
    const e = s.extracted || {};
    sources[s.id] = {
      id: s.id, version_id: s.version_id, kind: s.kind, mime: s.mime, url: s.url, name: s.name, position: s.position, hint: s.hint || null,
      media: s.kind === 'audio' || s.kind === 'video' ? `/api/media/${s.id}` : null,
      img: s.kind === 'image' && s.media_key ? `/api/media/${s.id}` : null,
      read_en: s.kind === 'image' || s.kind === 'document' ? e.english || null : null,
      read_roman: s.kind === 'image' || s.kind === 'document' ? e.original || null : null,
      youtube_id: e.youtube_id || null, title: e.title || null, duration: e.duration || null,
      seconds: e.duration_seconds || e.segments?.at(-1)?.end || null,
      segments: (e.segments || []).map(g => [Math.round(g.start || 0), g.original, g.english]),
      text: s.kind === 'text' ? s.text : s.kind === 'link' ? (e.description || '').slice(0, 600) : null,
    };
  }
  return {
    dish: d,
    versions: versions.map(v => ({ ...v, photo: v.has_photo ? `/api/photo/${v.id}` : null })),
    sources,
    notes: Object.fromEntries(notes.map(n => [n.version_id, n.text])),
    amounts: amounts.reduce((a, r) => ((a[r.version_id] ||= {})[r.k] = r.v, a), {}),
  };
}

// Edit or delete a version. Only the person who added it may.
async function editVersion(req, res, me, vid, action, sub = []) {
  const v = await q1('SELECT * FROM versions WHERE id=$1', [vid]);
  if (!v) throw fail(404, 'Version not found');
  if (v.added_by !== me.id) {
    const who = await q1('SELECT name FROM people WHERE id=$1', [v.added_by]);
    throw fail(403, `Only ${who?.name || 'the person who added it'} can change this version.`);
  }
  if (action === 'delete') {
    const keys = new Set([v.photo_key, ...(await q('SELECT media_key FROM sources WHERE version_id=$1', [vid])).map(s => s.media_key)].filter(Boolean));
    await q('DELETE FROM sources WHERE version_id=$1', [vid]);
    await q('DELETE FROM versions WHERE id=$1', [vid]);
    const left = await q1('SELECT MIN(id) AS id FROM versions WHERE dish_id=$1', [v.dish_id]);
    if (!left?.id) await q('DELETE FROM dishes WHERE id=$1', [v.dish_id]);
    else await q('UPDATE favs SET version_id=$2 WHERE dish_id=$1 AND version_id IS NULL', [v.dish_id, left.id]);
    bg(Promise.all([...keys].map(k => deleteObject(k).catch(e => console.error('delete file', k, e.message)))));
    return send(res, 200, { ok: true, dish_gone: !left?.id });
  }
  if (action === 'rebuild') {
    if (!(await q1(`SELECT 1 FROM sources WHERE version_id=$1 AND status='done'`, [vid]))) throw fail(400, 'This version has nothing left to write it from.');
    if (v.status === 'waiting' || v.status === 'error') {
      try { await retryVersion(vid); } catch (e) { throw fail(aiLater(e) ? 503 : 500, e.message); }
      return send(res, 200, { ok: true });
    }
    await composeVersion(vid); return send(res, 200, { ok: true });
  }
  if (action === 'source') {
    const sid = Number(sub[0]);
    const src = await q1('SELECT * FROM sources WHERE id=$1 AND version_id=$2', [sid, vid]);
    if (!src) throw fail(404, 'Not found');
    if (sub[1] === 'delete') {
      await q('DELETE FROM sources WHERE id=$1', [sid]);
      if (src.media_key && src.media_key !== v.photo_key) bg(deleteObject(src.media_key).catch(() => {}));
      return send(res, 200, { ok: true });
    }
    if (sub[1] === 'hint') {
      const hint = (await readJson(req)).hint === 'screen' ? 'screen' : null;
      await q('UPDATE sources SET hint=$2 WHERE id=$1', [sid, hint]);
      try {
        const ex = await extractSource({ ...src, hint });
        await q(`UPDATE sources SET extracted=$2, error=NULL WHERE id=$1`, [sid, JSON.stringify(ex)]);
      } catch (e) { throw fail(aiLater(e) ? 503 : 500, e.message); }
      return send(res, 200, { ok: true });
    }
    if (src.kind !== 'text') throw fail(400, 'Only messages can be edited. Replace the file instead.');
    const text = String((await readJson(req)).text || '').slice(0, 20000);
    await q('UPDATE sources SET text=$2, extracted=$3 WHERE id=$1', [sid, text, JSON.stringify({ page_text: text })]);
    return send(res, 200, { ok: true });
  }
  if (action === 'add') {   // new voice notes / photos / messages, read straight away
    const { items, opts } = await readItems(req, me);
    if (!items.length) throw fail(400, 'Nothing to add.');
    let pos = opts.position || Number((await q1('SELECT COALESCE(MAX(position),0) AS p FROM sources WHERE version_id=$1', [vid])).p) + 1;
    const errors = [];
    for (const it of items) {
      const src = await q1(`INSERT INTO sources(version_id, person_id, kind, url, text, media_key, mime, name, position, status)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'extracting') RETURNING *`,
        [vid, me.id, it.kind, it.url || null, it.text || null, it.media_key || null, it.mime || null, it.name || null, opts.position ? pos : pos++]);
      try {
        const ex = await extractSource(src);
        await q(`UPDATE sources SET extracted=$2, status='done' WHERE id=$1`, [src.id, JSON.stringify(ex)]);
      } catch (e) {
        await q(`UPDATE sources SET status='error', error=$2 WHERE id=$1`, [src.id, String(e.message || e).slice(0, 500)]);
        errors.push(`${it.name || it.kind}: ${e.message || e}`);
      }
    }
    return send(res, 200, { ok: true, errors });
  }

  const body = await readJson(req);
  const s = (x, n = 300) => String(x ?? '').trim().slice(0, n);
  const data = { ...(v.data || {}) };
  if (Array.isArray(body.ingredients)) data.ingredients = body.ingredients.slice(0, 100).map(i => ({
    name_en: s(i.name_en, 120), name_roman: s(i.name_roman, 120), qty: s(i.qty, 40), unit: s(i.unit, 30),
    ...(i.group ? { group: s(i.group, 60) } : {}), ...(i.vague ? { vague: true, note_en: s(i.note_en), note_roman: s(i.note_roman) } : {}),
  })).filter(i => i.name_en || i.name_roman);
  if (Array.isArray(body.steps)) data.steps = body.steps.slice(0, 80).map(st => ({
    en: s(st.en, 1000), roman: s(st.roman, 1000),
    ...(st.tip_en || st.tip_roman ? { tip_en: s(st.tip_en, 500), tip_roman: s(st.tip_roman, 500) } : {}),
    refs: (Array.isArray(st.refs) ? st.refs : []).slice(0, 10).map(r => ({ source_id: Number(r.source_id), t: r.t == null ? null : Number(r.t) }))
      .filter(r => Number.isFinite(r.source_id)),
  })).filter(st => st.en || st.roman);
  const label = body.label != null ? s(body.label, 60) || v.label : v.label;
  await q('UPDATE versions SET data=$2, label=$3, updated_at=now() WHERE id=$1', [vid, JSON.stringify(data), label]);
  if (body.dish_title != null && s(body.dish_title, 80)) {
    await q('UPDATE dishes SET title=$2, title_roman=$3, updated_at=now() WHERE id=$1', [v.dish_id, s(body.dish_title, 80), s(body.dish_title_roman, 80) || null]);
  }
  return send(res, 200, { ok: true });
}

async function addPerson(req, res) {
  if (!process.env.ADMIN_KEY || req.headers['x-admin-key'] !== process.env.ADMIN_KEY) throw fail(401, 'Admin key required');
  const { name, color } = await readJson(req);
  if (!name) throw fail(400, 'name required');
  const token = crypto.randomBytes(18).toString('base64url');
  const p = await q1(`INSERT INTO people(name, color, token) VALUES ($1,$2,$3)
      ON CONFLICT (name) DO UPDATE SET token=EXCLUDED.token RETURNING id, name`, [name.trim(), color || '#c62d1f', token]);
  const base = process.env.PUBLIC_URL || `https://${req.headers.host}`;
  return send(res, 200, { ...p, token, login_link: `${base}/api/login?t=${token}` });
}
