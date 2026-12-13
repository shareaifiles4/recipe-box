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
    const out = await ai.transcribe(await ai.mediaPart(bytes, src.mime || 'audio/ogg'), src.text || '', { screen: src.hint === 'screen' && src.kind === 'video' });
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
      if (!title) {   // oEmbed knows nothing about private / deleted videos
        const chk = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
        if (chk && (chk.status === 401 || chk.status === 403)) throw new Error('This YouTube video is private or restricted, so it can\'t be watched. Use a public video, or paste the recipe as text.');
        if (chk && (chk.status === 404 || chk.status === 400)) throw new Error('This YouTube video doesn\'t exist (deleted, or the link is incomplete).');
      }
      const base = { title, youtube_id: id, thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
      let out;
      try { out = await ai.transcribe(ai.youtubePart(watch), `Video title: ${title || ''}`, { screen: src.hint === 'screen' }); }
      catch (e) {
        const m = String(e.message || e);
        let err;
        if (e.friendly && /daily limit|too many requests|busy or down|model/i.test(m)) err = e;
        else if (/token|too long|exceeds|duration/i.test(m)) err = new Error('This YouTube video is too long for the free Gemini plan. Try a shorter video, or paste the recipe from the description as text.');
        else err = new Error('Gemini couldn\'t watch this YouTube video (it may be private, age-restricted, live or a premiere). Try again later, or paste the recipe as text.');
        err.partial = base;
        throw err;
      }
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
  let html = '', why = '';
  const site = { ig: 'Instagram', tt: 'TikTok' }[linkKind(src.url)] || 'The website';
  try {
    const r = await fetch(src.url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (r.ok) html = await r.text();
    else why = r.status === 404 ? `${site} says this page doesn't exist (deleted or wrong link).`
      : r.status === 401 || r.status === 403 || r.status === 429 ? `${site} refused to share this page (it blocks apps like this one, or needs a login).`
      : `${site} answered with an error (${r.status}).`;
  } catch (e) { why = /timeout|abort/i.test(e.name + e.message) ? `${site} took too long to answer.` : `Couldn't connect to ${site.toLowerCase() === 'the website' ? 'the website' : site}.`; }
  if (why) throw new Error(why + ' Try again later, or paste the caption/recipe as text.');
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
  // Instagram / TikTok often answer with a login page instead of the post
  const loginWall = /^(login|log in|instagram|tiktok)\b/i.test((out.title || '').trim()) && !out.description;
  if (out.caption_only && (loginWall || !out.description))
    throw new Error(`${site} didn't share this post's caption (it may be private, or ${site} asked for a login). Open it, copy the caption, and add it as a message.`);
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
