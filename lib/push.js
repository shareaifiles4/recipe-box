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
