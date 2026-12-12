// Postgres access. Uses Neon's serverless driver on Vercel; PGlite (in-memory Postgres)
// when DATABASE_URL starts with "pglite:" (local dev and tests).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let run = null;

async function connect() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  if (url.startsWith('pglite:')) {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = url.slice('pglite:'.length) || undefined;
    const db = new PGlite(dir || undefined);
    await db.exec(readFileSync(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8'));
    return async (text, params) => (await db.query(text, params)).rows;
  }
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url);
  return async (text, params) => await sql.query(text, params);
}

export async function q(text, params = []) {
  if (!run) run = await connect();
  return run(text, params);
}
export async function q1(text, params = []) {
  return (await q(text, params))[0] || null;
}
export function schemaSql() {
  return readFileSync(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8');
}

export function slugify(s) {
  return (s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'recipe';
}
export async function uniqueSlug(base) {
  let slug = base, n = 2;
  while (await q1('SELECT 1 FROM dishes WHERE slug=$1', [slug])) slug = `${base}-${n++}`;
  return slug;
}
