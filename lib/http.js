// Small request/response helpers that work the same on Vercel and in the local dev server.
import Busboy from 'busboy';

export function send(res, status, body, headers = {}) {
  res.statusCode = status;
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  if (body === undefined || body === null) return res.end();
  if (typeof body === 'string' || Buffer.isBuffer(body)) return res.end(body);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}
export const redirect = (res, to, headers = {}) => send(res, 303, null, { Location: to, ...headers });

export async function readRaw(req, limit = 6 * 1024 * 1024) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Upload too large'), { status: 413 }); chunks.push(c); }
  return Buffer.concat(chunks);
}
export async function readJson(req) {
  const raw = await readRaw(req, 1024 * 1024);
  if (!raw.length) return {};
  try { return JSON.parse(raw.toString('utf8')); } catch { throw Object.assign(new Error('Bad JSON'), { status: 400 }); }
}

/** multipart/form-data → { fields: {name: [values]}, files: [{field, name, mime, data}] } */
export function readMultipart(req, maxFile = 4.4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const fields = {}, files = [];
    let bb;
    try { bb = Busboy({ headers: req.headers, limits: { fileSize: maxFile, files: 20 } }); } catch (e) { return reject(Object.assign(e, { status: 400 })); }
    bb.on('field', (n, v) => (fields[n] ||= []).push(v));
    bb.on('file', (field, stream, info) => {
      const chunks = []; let truncated = false;
      stream.on('data', c => chunks.push(c));
      stream.on('limit', () => { truncated = true; });
      stream.on('end', () => files.push({ field, name: info.filename, mime: info.mimeType, data: Buffer.concat(chunks), truncated }));
    });
    bb.on('error', e => reject(Object.assign(e, { status: 400 })));
    bb.on('close', () => resolve({ fields, files }));
    req.pipe(bb);
  });
}

const EXT_MIME = { opus: 'audio/ogg', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', mp3: 'audio/mpeg', aac: 'audio/aac', amr: 'audio/amr',
  wav: 'audio/wav', mp4: 'video/mp4', '3gp': 'video/3gpp', mov: 'video/quicktime', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  png: 'image/png', webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf' };
export function guessMime(name, mime) {
  if (mime && mime !== 'application/octet-stream') return mime.split(';')[0].trim();
  const ext = (name || '').split('.').pop().toLowerCase();
  return EXT_MIME[ext] || 'application/octet-stream';
}
export function kindForMime(mime) {
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf') return 'document';
  return null;
}
export const extFor = mime => (Object.entries(EXT_MIME).find(([, m]) => m === mime)?.[0]) || 'bin';

/** Shared text often contains a link plus junk ("Check this out https://…"). */
export function splitShared({ title = '', text = '', url = '' }) {
  const all = [url, text, title].filter(Boolean).join('\n');
  const links = [...new Set((all.match(/https?:\/\/[^\s<>"']+/g) || []).map(u => u.replace(/[).,!?;:'"]+$/, '')))];
  let rest = text.replace(/https?:\/\/[^\s<>"']+/g, '').trim();
  if (links.length && rest.length < 25) rest = '';        // just a caption around a link
  return { links, text: rest };
}
