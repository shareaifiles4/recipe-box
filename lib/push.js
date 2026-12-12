// Web Push ("Chicken Karahi is ready"). Needs VAPID keys: run `npm run vapid` once.
import webpush from 'web-push';
import { q } from './db.js';

let ready = false;
function setup() {
  if (ready) return true;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false;
  webpush.setVapidDetails(VAPID_SUBJECT || 'mailto:recipes@example.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  return (ready = true);
}

export async function notify(personId, payload) {
  if (process.env.PUSH_LOG) { (globalThis.__pushes ||= []).push({ personId, payload }); return; }
  if (!setup()) return;
  for (const row of await q('SELECT id, sub FROM push_subs WHERE person_id=$1', [personId])) {
    try { await webpush.sendNotification(row.sub, JSON.stringify(payload)); }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await q('DELETE FROM push_subs WHERE id=$1', [row.id]); }
  }
}
