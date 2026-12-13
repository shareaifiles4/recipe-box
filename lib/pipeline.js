// Batches: everything one person shares until they tap Done (or stop for BATCH_MINUTES) is collected on the "Got it" screen,
// then filed into dishes and versions:
//   - voice notes, videos, photos and messages together  -> one family version
//   - each YouTube / Instagram / TikTok / web link        -> its own version
import * as ai from './ai.js';
import { q, q1, slugify, uniqueSlug } from './db.js';
import { extractSource, linkKind, normalizeUrl } from './extract.js';
import { notify } from './push.js';

// How long a batch stays open with nothing new shared before it is finished automatically.
export const BATCH_MINUTES = Number(process.env.COLLECT_MINUTES || 30);
const FAMILY = new Set(['audio', 'video', 'image', 'document', 'text']);

/** The person's open batch (shared to within the last few minutes), or a new one. */
export async function openBatch(personId, batchId, dishId = null) {
  if (batchId) {
    const b = await q1(`SELECT * FROM batches WHERE id=$1 AND person_id=$2 AND status='open'`, [batchId, personId]);
    if (b && (!dishId || b.dish_id === dishId)) return b;
  }
  // "Add a new version" from a recipe page always starts its own batch for that dish
  if (dishId) return q1(`INSERT INTO batches(person_id, dish_id) VALUES ($1,$2) RETURNING *`, [personId, dishId]);
  const b = await q1(`SELECT * FROM batches WHERE person_id=$1 AND status='open' AND dish_id IS NULL
      AND updated_at > now() - ($2 || ' minutes')::interval ORDER BY id DESC LIMIT 1`, [personId, String(BATCH_MINUTES)]);
  return b || q1(`INSERT INTO batches(person_id) VALUES ($1) RETURNING *`, [personId]);
}

export async function addSources(batch, personId, items) {
  const pos0 = (await q1('SELECT COALESCE(MAX(position),0) AS p FROM sources WHERE batch_id=$1', [batch.id])).p;
  let pos = Number(pos0);
  for (const it of items) {
    await q(`INSERT INTO sources(batch_id, person_id, kind, url, text, media_key, mime, name, position)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [batch.id, personId, it.kind, it.url || null, it.text || null, it.media_key || null, it.mime || null, it.name || null, ++pos]);
  }
  await q('UPDATE batches SET updated_at=now() WHERE id=$1', [batch.id]);
}

// Gemini can't do it right now (daily limit, too busy) but will later: save what we have and finish it then.
export const aiLater = e => !!e && (e.later || (e.friendly && /daily limit|too many requests|busy or down/i.test(e.message || '')));

/** Read every pending source of a batch (safe to call repeatedly). */
export async function extractPending(batchId) {
  for (;;) {
    const src = await q1(`UPDATE sources SET status='extracting' WHERE id = (
        SELECT id FROM sources WHERE batch_id=$1 AND status='pending' ORDER BY position LIMIT 1
      ) RETURNING *`, [batchId]);
    if (!src) return;
    try {
      const ex = await extractSource(src);
      // (if the person changed a setting meanwhile it went back to 'pending': keep that, it's read again)
      await q(`UPDATE sources SET extracted=$2, status='extracted', error=NULL WHERE id=$1 AND status='extracting'`, [src.id, JSON.stringify(ex)]);
    } catch (e) {
      const text = e.friendly ? e.message : /R2|credential|NoSuchKey|AccessDenied/i.test(e.message || '') ? 'The file could not be loaded from storage: ' + e.message : e.message || String(e);
      const ex = { ...(e.partial || {}), ...(aiLater(e) ? { needs_ai: true } : {}) };
      await q(`UPDATE sources SET status='error', error=$2, extracted=$3 WHERE id=$1 AND status='extracting'`, [src.id, String(text).slice(0, 500), JSON.stringify(ex)]);
    }
  }
}

const snippet = (s, n = 1500) => {
  const e = s.extracted || {};
  return [e.title, e.dish_guess, e.description, e.english, (e.segments || []).map(x => x.english).join(' '),
    e.on_screen_text, e.page_text, s.text].filter(Boolean).join(' | ').slice(0, n);
};

function composeInput(srcs) {
  return srcs.map(s => {
    const e = s.extracted || {};
    return {
      source_id: s.id,
      type: s.kind === 'link' ? linkKind(s.url) : s.kind,
      from_family: s.kind !== 'link',
      title: e.title || null,
      caption_or_description: (e.description || '').slice(0, 3000),
      transcript: (e.segments || []).map(g => ({ t: Math.round(g.start || 0), said: g.original, english: g.english })),
      on_screen_text: e.on_screen_text || null,
      text: (e.original || e.page_text || s.text || '').slice(0, 12000),
      text_english: e.english || null,
    };
  });
}

/** Claim a batch and turn it into dishes/versions. Returns a summary. */
export async function finalizeBatch(batchId) {
  const batch = await q1(`UPDATE batches SET status='finalizing', updated_at=now() WHERE id=$1 AND status='open' RETURNING *`, [batchId]);
  if (!batch) return null; // someone else is on it, or it's done
  try {
    await extractPending(batchId);
    // another invocation may still be reading some of them: wait for it (up to ~3 minutes)
    for (let i = 0; i < 90 && (await q1(`SELECT 1 FROM sources WHERE batch_id=$1 AND status='extracting'`, [batchId])); i++) {
      await new Promise(r => setTimeout(r, 2000));
    }
    // something couldn't be read: stop, so the recipe isn't written with a voice note missing
    const all = await q(`SELECT kind, url, status, error, extracted FROM sources WHERE batch_id=$1 ORDER BY position, id`, [batchId]);
    const bad = all.findIndex(s => s.status === 'error' && !s.extracted?.needs_ai);
    if (bad >= 0) {
      const s = all[bad], kindOf = x => x.kind === 'link' ? linkKind(x.url) : x.kind;
      const same = all.filter(x => kindOf(x) === kindOf(s)), nth = same.indexOf(s) + 1;
      const name = { audio: 'voice note', video: 'video', image: 'photo', document: 'PDF', text: 'message', yt: 'YouTube video', ig: 'Instagram post', tt: 'TikTok video', web: 'web page' }[kindOf(s)] || 'item';
      throw new Error(`Couldn't read ${name}${same.length > 1 ? ' ' + nth : ''}: ${s.error || 'unknown error'}`);
    }
    const srcs = await q(`SELECT * FROM sources WHERE batch_id=$1 AND (status='extracted' OR (status='error' AND extracted->>'needs_ai'='true')) ORDER BY position, id`, [batchId]);
    const waitReason = all.find(s => s.extracted?.needs_ai)?.error || null;
    const result = { versions: [], duplicates: [], skipped: 0, failed: (await q1(`SELECT COUNT(*)::int AS n FROM sources WHERE batch_id=$1 AND status='error'`, [batchId])).n };

    // 1. groups: all family material together, each link on its own
    const groups = [];
    const fam = srcs.filter(s => FAMILY.has(s.kind));
    if (fam.length) groups.push({ gid: 'fam', kind: 'fam', srcs: fam });
    for (const s of srcs.filter(s => s.kind === 'link')) {
      const norm = normalizeUrl(s.url);
      const dup = await q1(`SELECT v.id, v.dish_id, d.title FROM versions v JOIN dishes d ON d.id=v.dish_id WHERE v.url=$1`, [norm]);
      if (dup) {   // same video already in Recipe Box: just save it to this person's list
        await q(`UPDATE sources SET status='duplicate', version_id=$2 WHERE id=$1`, [s.id, dup.id]);
        await q(`INSERT INTO favs(person_id, dish_id, version_id) VALUES ($1,$2,$3)
                 ON CONFLICT (person_id, dish_id) DO UPDATE SET version_id=EXCLUDED.version_id`, [batch.person_id, dup.dish_id, dup.id]);
        result.duplicates.push({ version_id: dup.id, title: dup.title });
        continue;
      }
      groups.push({ gid: `l${s.id}`, kind: linkKind(s.url), url: norm, srcs: [s] });
    }

    // 2. which dish does each group belong to?
    if (groups.length) {
      const dishes = (await q('SELECT id, title, title_roman, aliases FROM dishes ORDER BY updated_at DESC LIMIT 300'));
      let routed, provisional = false;
      if (batch.dish_id) routed = { groups: groups.map(g => ({ gid: g.gid, is_recipe: true, dish_id: batch.dish_id })) };   // added from a recipe page
      else {
        try { routed = await ai.route(dishes, groups.map(g => ({ gid: g.gid, type: g.kind, content: g.srcs.map(s => snippet(s)).join(' || ').slice(0, 3000) }))); }
        catch (e) {
          if (!aiLater(e)) throw e;
          // Gemini is out for now: give each group a temporary dish named after what we know; renamed later
          provisional = true; routed = { groups: [] };
          for (const g of groups) g.srcs.forEach(s => { s.extracted = { ...(s.extracted || {}), needs_ai: true }; });
        }
      }
      const byGid = Object.fromEntries((routed.groups || []).map(r => [r.gid, r]));
      const madeNow = {};   // two groups in one batch with the same new dish name -> one dish

      for (const g of groups) {
        const r = byGid[g.gid] || { is_recipe: true, dish_id: null, new_title: null };
        if (r.is_recipe === false) {
          await q(`UPDATE sources SET status='ignored' WHERE id = ANY($1)`, [g.srcs.map(s => s.id)]);
          result.skipped += g.srcs.length; continue;
        }
        let dish = r.dish_id ? await q1('SELECT * FROM dishes WHERE id=$1', [r.dish_id]) : null;
        let isNewDish = false;
        if (!dish) {
          const title = r.new_title || g.srcs.map(s => s.extracted?.dish_guess || s.extracted?.title).find(Boolean) || 'New recipe';
          const k = title.trim().toLowerCase();
          if (madeNow[k]) dish = madeNow[k];
          else {
            dish = madeNow[k] = await q1(`INSERT INTO dishes(slug, title, provisional) VALUES ($1,$2,$3) RETURNING *`, [await uniqueSlug(slugify(title)), title, provisional]);
            isNewDish = true;
          }
        }

        // 3. the version: reuse this person's family version of the same dish (same "whose"), else create one
        let version = null;
        if (g.kind === 'fam' && !batch.dish_id) {
          version = await q1(`SELECT * FROM versions WHERE dish_id=$1 AND kind='fam' AND added_by=$2 AND COALESCE(whose,'')=COALESCE($3,'') ORDER BY id LIMIT 1`,
            [dish.id, batch.person_id, batch.whose]);
        }
        if (!version) {
          const first = g.srcs[0].extracted || {};
          version = await q1(`INSERT INTO versions(dish_id, kind, whose, added_by, url, duration, photo_url, status)
                              VALUES ($1,$2,$3,$4,$5,$6,$7,'building') RETURNING *`,
            [dish.id, g.kind, g.kind === 'fam' ? batch.whose : null, batch.person_id, g.url || null,
             g.kind === 'fam' ? null : first.duration || null, g.kind === 'yt' ? first.thumbnail || null : null]);
        }
        await q(`UPDATE sources SET version_id=$2, status='done' WHERE id = ANY($1)`, [g.srcs.map(s => s.id), version.id]);
        for (const s of g.srcs) if (s.extracted?.needs_ai) await q(`UPDATE sources SET extracted=$2 WHERE id=$1`, [s.id, JSON.stringify(s.extracted)]);
        let waiting = g.srcs.some(s => s.extracted?.needs_ai);
        if (!waiting) {
          try { await composeVersion(version.id, isNewDish); }
          catch (e) { if (!aiLater(e)) throw e; waiting = true; result.wait = result.wait || e.message; }
        }
        if (waiting) await markWaiting(version.id, g, waitReason || result.wait);
        await q(`INSERT INTO favs(person_id, dish_id, version_id) VALUES ($1,$2,$3) ON CONFLICT (person_id, dish_id) DO NOTHING`,
          [batch.person_id, dish.id, version.id]);
        const v = await q1(`SELECT v.id, v.label, v.status, d.title, d.slug FROM versions v JOIN dishes d ON d.id=v.dish_id WHERE v.id=$1`, [version.id]);
        result.versions.push({ ...v, new_dish: isNewDish, waiting: v.status === 'waiting' });
        if (v.status === 'waiting') result.wait = result.wait || waitReason;
      }
    }

    // a retried batch: also list the versions it had already made before it failed
    const prior = await q(`SELECT DISTINCT v.id, v.label, d.title, d.slug FROM sources s JOIN versions v ON v.id=s.version_id
                           JOIN dishes d ON d.id=v.dish_id WHERE s.batch_id=$1 AND s.status='done'`, [batchId]);
    for (const p of prior) if (!result.versions.some(x => x.id === p.id)) result.versions.push({ ...p, new_dish: false });
    await q(`UPDATE batches SET status='done', result=$2, updated_at=now() WHERE id=$1`, [batchId, JSON.stringify(result)]);
    const first = result.versions[0];
    if (first && result.versions.every(v => v.waiting)) {
      await notify(batch.person_id, {
        title: `${first.title} is saved`,
        body: `${waitText(result.wait) || 'Gemini is not available right now.'} Ingredients and steps will be added automatically then.`.slice(0, 220),
        url: `/#r/${first.slug}/${first.id}`,
      });
    } else if (first) {
      await notify(batch.person_id, {
        title: `${first.title} is ready`,
        body: [first.label, result.versions.length > 1 ? `+${result.versions.length - 1} more` : '',
          result.skipped ? `${result.skipped} item${result.skipped > 1 ? 's' : ''} didn't look like a recipe and ${result.skipped > 1 ? 'were' : 'was'} skipped` : ''].filter(Boolean).join(' · '),
        url: `/#r/${first.slug}/${first.id}`,
      });
    } else if (result.duplicates.length) {
      await notify(batch.person_id, { title: 'Already in Recipe Box', body: `Saved ${result.duplicates[0].title} to your list`, url: '/' });
    } else {
      await notify(batch.person_id, { title: 'No recipe found', body: "Nothing you shared looked like a recipe, so nothing was added. Tap to see what was shared.", url: `/#got/${batchId}` });
    }
    return result;
  } catch (e) {
    const text = e.friendly || /^Couldn't read/.test(e.message || '') ? e.message : ai.explainAiError(e).text;
    await q(`UPDATE batches SET status='error', error=$2, updated_at=now() WHERE id=$1`, [batchId, String(text).slice(0, 500)]);
    await notify(batch.person_id, { title: "Couldn't finish your recipe", body: String(text).slice(0, 180) + ' Tap to try again.', url: `/#got/${batchId}` });
    throw e;
  }
}

/** (Re)write a version's recipe from all of its sources. */
export async function composeVersion(versionId, isNewDish = false) {
  const v = await q1('SELECT * FROM versions WHERE id=$1', [versionId]);
  const srcs = await q(`SELECT * FROM sources WHERE version_id=$1 AND status='done' ORDER BY position, id`, [versionId]);
  if (!srcs.length) { await q('DELETE FROM versions WHERE id=$1', [versionId]); return; }
  const hints = { whose: v.whose, kind: v.kind, current_label: v.label || null };
  let data = await ai.compose(composeInput(srcs), hints);
  // Gemini sometimes answers with an empty recipe: ask once more, firmly
  const empty = d => !(d.ingredients || []).length && !(d.steps || []).length;
  if (empty(data)) data = await ai.compose(composeInput(srcs), { ...hints, note: 'Your previous answer had EMPTY ingredients and steps. The sources do describe how to cook this: write every ingredient and every step you can find in them.' });
  if (empty(data)) {
    await q(`UPDATE versions SET status='error', data=$2, updated_at=now() WHERE id=$1`,
      [versionId, JSON.stringify({ error: "Gemini couldn't turn this into a recipe (it came back empty twice). Use ⋮ → Rewrite to try again, or add the steps yourself with Edit." })]);
    return;
  }
  const valid = new Set(srcs.map(s => s.id));
  for (const st of data.steps || []) st.refs = (st.refs || []).filter(r => valid.has(r.source_id));

  // photo: a food photo shared with it, or the link's preview image (YouTube thumbnails are set at creation)
  let photoKey = v.photo_key;
  if (!photoKey) {
    const pic = srcs.find(s => s.kind === 'image' && s.extracted?.is_food_photo) || srcs.find(s => s.extracted?.image_key);
    photoKey = pic ? (pic.extracted?.image_key || pic.media_key) : null;
  }
  const dur = v.duration || srcs.map(s => s.extracted?.duration).find(Boolean) || null;
  await q(`UPDATE versions SET data=$2, label=COALESCE(NULLIF(label,''), $3), photo_key=$4, duration=$5, status='ready', updated_at=now() WHERE id=$1`,
    [versionId, JSON.stringify(data), data.version_label || 'Recipe', photoKey, dur]);
  const dish = await q1('SELECT provisional FROM dishes WHERE id=$1', [v.dish_id]);
  if (dish?.provisional && data.title_en) {
    await q(`UPDATE dishes SET title=$2, slug=$3, provisional=false, updated_at=now() WHERE id=$1`, [v.dish_id, data.title_en, await uniqueSlug(slugify(data.title_en))]);
    isNewDish = true;
  }
  if (isNewDish || data.title_roman) {
    await q(`UPDATE dishes SET title_roman=COALESCE(title_roman,$2), aliases=CASE WHEN aliases='[]'::jsonb THEN $3::jsonb ELSE aliases END, updated_at=now() WHERE id=$1`,
      [v.dish_id, data.title_roman || null, JSON.stringify(data.aliases || [])]);
  }
}

const waitText = t => String(t || '').replace(/^Couldn't read [^:]+: /, '').replace(/\s*Tap Try again.*$/, '').trim();
async function markWaiting(versionId, g, reason) {
  const KIND_NAME = { fam: 'Family recipe', yt: 'YouTube video', ig: 'Instagram reel', tt: 'TikTok video', web: 'Web page' };
  await q(`UPDATE versions SET status='waiting', data=$2, label=COALESCE(NULLIF(label,''), $3), updated_at=now() WHERE id=$1`,
    [versionId, JSON.stringify({ wait_reason: waitText(reason) || null }), KIND_NAME[g.kind] || 'Recipe']);
}

/** Finish one waiting version: read what Gemini couldn't, then write the recipe. Throws if Gemini still can't. */
export async function retryVersion(id) {
  // the placeholder name ("YouTube video") makes way for the one Gemini gives
  await q(`UPDATE versions SET updated_at=now(), label=CASE WHEN label IN ('Family recipe','YouTube video','Instagram reel','TikTok video','Web page','Recipe') THEN '' ELSE label END WHERE id=$1`, [id]);
  for (const s of await q(`SELECT * FROM sources WHERE version_id=$1 AND status='done' AND extracted->>'needs_ai'='true' ORDER BY position, id`, [id])) {
    const ex = await extractSource(s);
    await q(`UPDATE sources SET extracted=$2, error=NULL WHERE id=$1`, [s.id, JSON.stringify(ex)]);
  }
  await composeVersion(id);
  const v = await q1(`SELECT v.id, v.label, v.added_by, v.status, d.title, d.slug FROM versions v JOIN dishes d ON d.id=v.dish_id WHERE v.id=$1`, [id]);
  if (v?.status === 'ready') await notify(v.added_by, { title: `${v.title} is ready`, body: `Ingredients and steps are written · ${v.label}`, url: `/#r/${v.slug}/${v.id}` });
}

/** Versions saved while Gemini was out: try them again (every 20 minutes at most each). */
export async function retryWaiting(limit = 2) {
  const rows = await q(`SELECT id FROM versions WHERE updated_at < now() - interval '20 minutes' AND (status='waiting'
      OR (status='ready' AND COALESCE(jsonb_array_length(data->'ingredients'),0)=0 AND COALESCE(jsonb_array_length(data->'steps'),0)=0 AND data->>'title_en' IS NOT NULL))
      ORDER BY updated_at LIMIT $1`, [limit]);
  for (const r of rows) {
    try { await retryVersion(r.id); }
    catch (e) {
      if (aiLater(e)) { await q(`UPDATE versions SET data=jsonb_set(data, '{wait_reason}', to_jsonb($2::text)) WHERE id=$1`, [r.id, waitText(e.message)]); break; }
      await q(`UPDATE versions SET status='error', data=$2 WHERE id=$1`, [r.id, JSON.stringify({ error: e.message || String(e) })]);
    }
  }
  return rows.length;
}

/** Batches nobody pressed Done on: finalize once the collecting window is over. */
export async function finalizeExpired() {
  const rows = await q(`SELECT id FROM batches WHERE status='open' AND updated_at < now() - ($1 || ' minutes')::interval ORDER BY id LIMIT 5`, [String(BATCH_MINUTES)]);
  for (const r of rows) { try { await finalizeBatch(r.id); } catch {} }
  // something crashed mid-way (function timeout): give it another go
  await q(`UPDATE batches SET status='open' WHERE status='finalizing' AND updated_at < now() - interval '10 minutes'`);
  await q(`UPDATE sources SET status='pending' WHERE status='extracting' AND created_at < now() - interval '10 minutes'`);
  return rows.length;
}
