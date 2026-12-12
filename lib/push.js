// Web Push ("Chicken Karahi is ready"). Needs VAPID keys: run `npm run vapid` once.
// A notification problem must never break adding a recipe, so everything here fails quietly.
import webpush from 'web-push';
import { q } from './db.js';

let ready = null;
function setup() {
  if (ready !== null) return ready;
  try {
    const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return (ready = false);
    let subject = (process.env.VAPID_SUBJECT || 'mailto:recipes@example.com').trim();
    if (!/^(mailto:|https?:\/\/)/i.test(subject)) subject = subject.includes('@') ? `mailto:${subject}` : 'mailto:recipes@example.com';
    webpush.setVapidDetails(subject, VAPID_PUBLIC_KEY.trim(), VAPID_PRIVATE_KEY.trim());
    ready = true;
  } catch (e) {
    console.error('Push notifications are not configured correctly:', e.message);
    ready = false;
  }
  return ready;
}

/** For the "Send a test notification" button: says what happened instead of failing quietly. */
export async function testPush(personId) {
  if (!setup()) return { ok: false, reason: 'Notifications are not set up on the server (VAPID keys missing or wrong).' };
  const rows = await q('SELECT id, sub FROM push_subs WHERE person_id=$1', [personId]);
  if (!rows.length) return { ok: false, reason: 'This account has no phone signed up for notifications yet. Tap "Turn on notifications" on your phone first.' };
  let sent = 0; const errors = [];
  for (const row of rows) {
    try { await webpush.sendNotification(row.sub, JSON.stringify({ title: 'Recipe Box test', body: 'Notifications work 🎉', url: '/' })); sent++; }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await q('DELETE FROM push_subs WHERE id=$1', [row.id]);
      errors.push(`${e.statusCode || ''} ${e.body || e.message}`.trim().slice(0, 200));
    }
  }
  return { ok: sent > 0, devices: rows.length, sent, errors };
}

export async function notify(personId, payload) {
  try {
    if (process.env.PUSH_LOG) { (globalThis.__pushes ||= []).push({ personId, payload }); return; }
    if (!setup()) return;
    for (const row of await q('SELECT id, sub FROM push_subs WHERE person_id=$1', [personId])) {
      try { await webpush.sendNotification(row.sub, JSON.stringify(payload)); }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await q('DELETE FROM push_subs WHERE id=$1', [row.id]); }
    }
  } catch (e) {
    console.error('notify failed:', e.message);
  }
}
