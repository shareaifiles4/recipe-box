// Adds a family member and prints their personal login link and Shortcut key.
//   npm run add-person -- "Mohsin" "#c62d1f"
// Running it again for the same name gives them a new link (the old one stops working).
import './env.mjs';
import crypto from 'node:crypto';
import { q1 } from '../lib/db.js';
const [name, color] = process.argv.slice(2);
if (!name) { console.log('Usage: npm run add-person -- "Name" ["#color"]'); process.exit(1); }
const COLORS = ['#c62d1f', '#1f6b45', '#2d5bd7', '#8a4b0f', '#b0306a', '#6b46c1', '#0f766e', '#b45309', '#334155', '#9d174d'];
const token = crypto.randomBytes(18).toString('base64url');
const n = (await q1('SELECT COUNT(*)::int AS n FROM people')).n;
const p = await q1(`INSERT INTO people(name, color, token) VALUES ($1,$2,$3)
  ON CONFLICT (name) DO UPDATE SET token=EXCLUDED.token RETURNING id, name`, [name, color || COLORS[n % COLORS.length], token]);
const base = process.env.PUBLIC_URL || 'https://YOUR-APP.vercel.app';
console.log(`\n${p.name}\n  Login link:   ${base}/api/login?t=${token}\n  Shortcut key: ${token}\n`);
