// Creates the tables. Run once after connecting the Neon database:  npm run db:setup
import './env.mjs';
import { q, schemaSql } from '../lib/db.js';
for (const stmt of schemaSql().split(/;\s*\n/).map(s => s.replace(/--.*$/gm, '').trim()).filter(Boolean)) await q(stmt);
console.log('Database ready.');
