// Loads environment variables for the local scripts.
// .env.db is your own file (Vercel never touches it): put DATABASE_URL there.
// .env / .env.local come from `vercel env pull`; Sensitive variables arrive there empty, so empty values are ignored.
import { existsSync, readFileSync } from 'node:fs';
for (const f of ['.env.db', '.env.local', '.env']) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const value = m[2].replace(/^["']|["']$/g, '');
    if (value && !process.env[m[1]]) process.env[m[1]] = value;
  }
}
