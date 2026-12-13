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

// Small schema changes made after the first release; applied once per server start so
// nobody has to re-run db:setup after updating.
const MIGRATIONS = [
  'ALTER TABLE batches ADD COLUMN IF NOT EXISTS dish_id INT REFERENCES dishes(id) ON DELETE SET NULL',
  'ALTER TABLE dishes ADD COLUMN IF NOT EXISTS provisional BOOLEAN NOT NULL DEFAULT false',
  'ALTER TABLE sources ADD COLUMN IF NOT EXISTS hint TEXT',
];
let ready = null;
export async function q(text, params = []) {
  if (!ready) ready = (async () => { const r = await connect(); for (const m of MIGRATIONS) await r(m, []); run = r; })()
    .catch(e => { ready = null; throw e; });
  await ready;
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
