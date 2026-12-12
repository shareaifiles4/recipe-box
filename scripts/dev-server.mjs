// Local development without Vercel: serves /public and the API on http://localhost:3000.
// Uses whatever is in .env / .env.local. Set DATABASE_URL=pglite: and STORAGE=memory and AI_MOCK=1
// to run with no accounts at all.
import './env.mjs';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import handler from '../api/index.js';
import { _mem } from '../lib/storage.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const port = Number(process.env.PORT || 3000);
http.createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.startsWith('/api/') || path === '/share-target') {
    if (path === '/share-target') req.url = '/api/share-target';
    return handler(req, res);
  }
  if (path.startsWith('/__mem/')) { const o = _mem.get(path.slice(7)); if (!o) { res.statusCode = 404; return res.end(); } res.setHeader('Content-Type', o.mime); return res.end(o.body); }
  if (path.startsWith('/__mem-put/') && req.method === 'PUT') { const c = []; for await (const x of req) c.push(x); _mem.set(path.slice(11), { body: Buffer.concat(c), mime: req.headers['content-type'] }); return res.end(); }
  const file = normalize(join('public', path === '/' ? 'index.html' : path)).replace(/^(\.\.[/\\])+/, '');
  try { const body = await readFile(file); res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream'); res.end(body); }
  catch { res.statusCode = 404; res.end('Not found'); }
}).listen(port, () => console.log(`Recipe Box on http://localhost:${port}`));
