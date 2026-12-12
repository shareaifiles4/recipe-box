// Who is calling? A signed cookie set by the personal login link, or a Bearer token (iPhone Shortcut).
import crypto from 'node:crypto';
import { q1 } from './db.js';

const secret = () => {
  const s = process.env.APP_SECRET;
  if (!s) throw new Error('APP_SECRET is not set');
  return s;
};
const sign = v => crypto.createHmac('sha256', secret()).update(String(v)).digest('base64url');

export function sessionCookie(personId) {
  const val = `${personId}.${sign(personId)}`;
  return `rb=${val}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${60 * 60 * 24 * 400}`;
}

export function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

export async function personFromRequest(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return q1('SELECT id, name, color FROM people WHERE token=$1', [auth.slice(7).trim()]);
  }
  const c = readCookie(req, 'rb');
  if (c) {
    const [id, mac] = c.split('.');
    if (id && mac) {
      const good = sign(id);
      if (good.length === mac.length && crypto.timingSafeEqual(Buffer.from(good), Buffer.from(mac))) {
        return q1('SELECT id, name, color FROM people WHERE id=$1', [Number(id)]);
      }
    }
  }
  return null;
}

export const newToken = () => crypto.randomBytes(18).toString('base64url');
