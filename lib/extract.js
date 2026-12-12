// Turn one source (voice note, video file, photo, text, link) into text + timestamps.
// To support a new kind of source, add a branch to extractSource().
import * as ai from './ai.js';
import { getBytes, putObject } from './storage.js';

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
export const YT_RE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/;

export function linkKind(url) {
  const host = (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
  if (YT_RE.test(url)) return 'yt';
  if (host.includes('instagram.com')) return 'ig';
  if (host.includes('tiktok.com')) return 'tt';
  return 'web';
}

export function normalizeUrl(url) {
  const m = url.match(YT_RE);
  if (m) return `https://www.youtube.com/watch?v=${m[1]}`;
  try { const u = new URL(url); u.search = ''; u.hash = ''; return u.toString().replace(/\/$/, ''); } catch { return url; }
}

const fmtDur = s => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : null);

export async function extractSource(src) {
  if (src.kind === 'text') return { page_text: src.text };

  if (src.kind === 'audio' || src.kind === 'video') {
    const bytes = await getBytes(src.media_key);
    const out = await ai.transcribe(await ai.mediaPart(bytes, src.mime || 'audio/ogg'), src.text || '');
    out.duration = fmtDur(out.duration_seconds || out.segments.at(-1)?.end);
    return out;
  }

  if (src.kind === 'image' || src.kind === 'document') {
    const bytes = await getBytes(src.media_key);
    return ai.readDocument(await ai.mediaPart(bytes, src.mime || 'image/jpeg'));
  }

  if (src.kind === 'link') {
    const kind = linkKind(src.url);
    if (kind === 'yt') {
      const id = src.url.match(YT_RE)[1];
      const watch = `https://www.youtube.com/watch?v=${id}`;
      let title = null;
      try {
        const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`, { signal: AbortSignal.timeout(8000) });
        if (r.ok) title = (await r.json()).title;
      } catch {}
      const out = await ai.transcribe(ai.youtubePart(watch), `Video title: ${title || ''}`);
      out.title = title || out.title;
      out.youtube_id = id;
      out.thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
      out.duration = fmtDur(out.duration_seconds || out.segments.at(-1)?.end);
      return out;
    }
    // Instagram, TikTok, blogs: read what the page shares publicly (title, caption, recipe data, preview image).
    return readWebPage(src);
  }
  throw new Error('Unknown source kind ' + src.kind);
}

async function readWebPage(src) {
  let html = '';
  try {
    const r = await fetch(src.url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (r.ok) html = await r.text();
  } catch {}
  const meta = name => {
    const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']`, 'i'))
      || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, 'i'));
    return m ? decode(m[1]) : null;
  };
  const out = {
    title: meta('og:title') || (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? null),
    description: meta('og:description') || meta('description') || '',
    page_text: jsonLdRecipe(html) || stripHtml(html).slice(0, 30000),
    caption_only: linkKind(src.url) !== 'web',
  };
  const img = meta('og:image');
  if (img) {
    try {
      const r = await fetch(img, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      if (r.ok) {
        const key = `photos/src-${src.id}.jpg`;
        await putObject(key, Buffer.from(await r.arrayBuffer()), r.headers.get('content-type') || 'image/jpeg');
        out.image_key = key;
      }
    } catch {}
  }
  if (!out.title && !out.description && !out.page_text) throw new Error("Couldn't read that link (the site may need a login).");
  return out;
}

const decode = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const stripHtml = h => decode(h.replace(/<(script|style|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function jsonLdRecipe(html) {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data; try { data = JSON.parse(m[1]); } catch { continue; }
    const stack = [data];
    while (stack.length) {
      const n = stack.pop();
      if (Array.isArray(n)) stack.push(...n);
      else if (n && typeof n === 'object') {
        const t = n['@type'];
        if (t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'))) {
          const steps = [];
          const walk = x => { if (typeof x === 'string') steps.push(x); else if (Array.isArray(x)) x.forEach(walk); else if (x?.itemListElement) walk(x.itemListElement); else if (x?.text) steps.push(x.text); };
          walk(n.recipeInstructions);
          return [`Recipe: ${n.name || ''}`, n.description || '', 'Ingredients:', ...(n.recipeIngredient || []).map(i => `- ${i}`), 'Instructions:', ...steps.map(s => `- ${s}`)].join('\n');
        }
        stack.push(...Object.values(n).filter(v => v && typeof v === 'object'));
      }
    }
  }
  return null;
}
