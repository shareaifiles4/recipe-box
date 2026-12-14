// Every Gemini call lives here. Set AI_MOCK=1 to get canned answers (tests / offline dev).
import { GoogleGenAI } from '@google/genai';

let _ai = null;
const ai = () => {
  if (!_ai) {
    if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set');
    _ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return _ai;
};

const ROMAN = `Roman Urdu means Urdu written in English letters the way Pakistanis text each other, e.g. "Sab se pehle pyaz ko golden brown hone tak bhuno". NEVER output Urdu/Arabic script or Devanagari: transliterate it to Roman Urdu instead.`;

export const PROMPTS = {
  transcribe: `You transcribe cooking audio/video for a family recipe app. Speech is usually Urdu, Hindi or Punjabi mixed with English.
Return JSON:
{"is_recipe": bool, "dish_guess": "dish name, English-first, e.g. 'Chicken Karahi', or ''",
 "title": "the video's title if visible/known, else ''",
 "duration_seconds": number,
 "segments": [{"start": seconds, "end": seconds, "original": "what was said, in Roman Urdu (or the original language if Latin script)", "english": "faithful English translation"}],
 "on_screen_text": "recipe text visible on screen or in the caption (ingredients, amounts), in English, or ''"}
Rules:
- ${ROMAN}
- Segments of roughly 5-15 seconds covering the whole recording; timestamps are seconds from the start.
- Keep quantities exactly as spoken ("aadha chamach", "1 pao", "andaze se") in both fields.
- If there is no speech (only music or silence) but text appears on screen, read the on-screen text instead: one segment per text overlay, start/end = when it is shown, original = the text exactly as shown (Roman Urdu if it is in Urdu script), english = English translation. Also put the full recipe you can read in on_screen_text.
- If there is neither speech nor text, return an empty segments list and describe what is shown in on_screen_text.`,

  read: `You read a photo, screenshot or PDF for a family recipe app.
Return JSON: {"is_recipe": bool, "dish_guess": str, "is_food_photo": bool,
 "original": "all recipe text, transliterated to Roman Urdu if written in Urdu script", "english": "English translation"}
is_food_photo is true when the picture mainly shows a cooked dish (good as a thumbnail) rather than text.
${ROMAN}`,

  route: `You file incoming recipe material into a family recipe collection.
Input: existing dishes (id, title, aliases) and groups of new material (gid, type, content snippet).
Return JSON: {"groups": [{"gid": str, "is_recipe": bool, "dish_id": existing dish id or null, "new_title": "dish name if new, else null"}]}
Rules:
- Every gid appears exactly once.
- Reuse an existing dish only when it is clearly the same dish ("Aloo Gosht" == "Potato Mutton Curry"). A different main ingredient is a different dish (chicken karahi vs mutton karahi).
- is_recipe=false only for material with no cooking content at all (greetings, unrelated links).
- new_title: the common name, keeping desi dish names untranslated ("Gajar ka Halwa", "Chicken Karahi").`,

  compose: `You write ONE clean, cookable recipe version from its sources (voice notes, videos, messages, web pages, photos).
The reader understands spoken Urdu but cannot read Urdu script, so text comes in English (en) and Roman Urdu (roman).
Return JSON exactly in this shape:
{"title_en": str, "title_roman": str, "aliases": [str],
 "version_label": "short name for THIS version (2-4 words)",
 "ingredients": [{"group": str|null, "name_en": str, "name_roman": str, "qty": str|null, "unit": str|null, "note_en": str|null, "note_roman": str|null, "vague": bool}],
 "steps": [{"en": str, "roman": str, "refs": [{"source_id": int, "t": number|null}], "tip_en": str|null, "tip_roman": str|null}]}
Rules:
- ${ROMAN} Keep it casual and natural, the way an aunty would explain it.
- version_label: for family material use the person it came from + wala/wali (e.g. "Ammi wali", "Nani wala") if a "whose" is given, otherwise a short descriptive name ("Weeknight", "Eid wala"). For a video use a short description of its style ("Restaurant style", "Lahori karahi", "15-minute karahi").
- name_en is the plain English ingredient ("cumin seeds"), name_roman the desi name ("zeera").
- qty/unit: exactly what the sources say. If vague ("thoda sa", "andaze se", "to taste", or missing), set vague=true and put a typical amount in note_en/note_roman ("usually ~1 tsp").
- Steps: short, one action each, in cooking order, with heat level, time and visual cues ("until the oil separates" / "jab tak oil alag na ho jaye").
- refs: which sources each step comes from. For audio/video sources, t = the second in THAT source where this step is explained (use its transcript timestamps). For text/web/photo sources, t = null. Only use source_id values from the input.
- When sources disagree, prefer family voice notes/messages over internet material.
- Within one video, if what is said and the text on screen disagree on an amount or step, use the on-screen text for exact amounts (captions are usually the precise or corrected version) and keep the spoken one as a tip ("she says 'thora sa', the video shows 1 tsp").
- Don't invent steps none of the sources imply (obvious ones like "serve hot" are fine).`,
};

function parseJson(text) {
  let t = (text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { return JSON.parse(t); } catch {
    const m = t.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('AI returned invalid JSON');
  }
}

// What went wrong with Gemini, in words a person can act on, and whether waiting a bit could help.
export function explainAiError(e) {
  const msg = String(e?.message || e || '');
  const code = Number(e?.status || e?.code || (msg.match(/\b(400|401|403|404|429|500|503|504)\b/) || [])[1]) || 0;
  if (code === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    if (/per ?day|PerDay|daily/i.test(msg)) return { text: "Gemini's free daily limit is used up. It resets at 9:00 in the morning (German time). Tap Try again after that.", wait: false };
    return { text: 'Gemini is getting too many requests right now (free plan limit per minute). Try again in a minute.', wait: true };
  }
  if (code === 503 || code === 500 || code === 504 || /UNAVAILABLE|overloaded|INTERNAL|DEADLINE/i.test(msg)) return { text: 'Gemini is busy or down right now. Try again in a few minutes.', wait: true };
  if (code === 401 || code === 403 || /API key|PERMISSION_DENIED/i.test(msg)) return { text: 'The Gemini key is not valid. Check GEMINI_API_KEY in Vercel.', wait: false };
  if (code === 404 || /not found.*model|model.*not found/i.test(msg)) return { text: `None of the Gemini models in the list were found. Run "npm run models" and put the right names in GEMINI_MODELS in Vercel.`, wait: false };
  if (/invalid JSON/i.test(msg)) return { text: 'Gemini gave an answer the app could not understand. Try again.', wait: true };
  if (/fetch failed|ECONNRESET|ETIMEDOUT|network/i.test(msg)) return { text: 'Could not reach Gemini. Try again in a minute.', wait: true };
  return { text: 'Gemini failed: ' + msg.slice(0, 200), wait: true };
}

// Each Gemini model has its own free limits, so the app uses a chain: when one is used up or busy,
// the next one takes over straight away.
//   GEMINI_MODELS       for voice notes, videos, photos (best first)
//   GEMINI_TEXT_MODELS  for choosing which dish something belongs to (easy: the big-limit Lite models first)
// Writing the recipe uses GEMINI_MODELS too, because quality matters there.
const list = v => (v || '').split(',').map(x => x.trim()).filter(Boolean);
const uniq = a => [...new Set(a)];
// Tested on our own recipes (Dec 2026): 3.8/3.7, 3.6 and 3.5 Flash were all as good as each other.
// Flash Lite dropped steps from Urdu voice notes, made up text and skipped typical amounts, so it is NOT used
// for listening or writing: if all Flash models are used up, the recipe waits for the next day instead.
const DEFAULT_MEDIA = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash'];
const DEFAULT_TEXT = [];   // choosing the dish uses the same Flash chain
export const mediaModels = () => uniq(list(process.env.GEMINI_MODELS).length ? list(process.env.GEMINI_MODELS) : [...list(process.env.GEMINI_MODEL), ...DEFAULT_MEDIA]);
export const textModels = () => uniq(list(process.env.GEMINI_TEXT_MODELS).length ? [...list(process.env.GEMINI_TEXT_MODELS), ...mediaModels()] : [...DEFAULT_TEXT, ...mediaModels()]);

// model -> time until which we don't try it (this server instance only; a wrong guess costs one refused call)
const restUntil = new Map();
const rest = (model, ms) => restUntil.set(model, Date.now() + ms);
const resting = model => (restUntil.get(model) || 0) > Date.now();

async function jsonCall(parts, system, temperature = 0.2, models = mediaModels()) {
  let last = null, lastModel = null;
  for (let round = 0; round < 2; round++) {          // round 2: everyone was busy for a minute, wait and try again
    const ready = models.filter(m => !resting(m));
    for (const model of ready) {
      try {
        const r = await ai().models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: { systemInstruction: system, responseMimeType: 'application/json', temperature },
        });
        return parseJson(r.text);
      } catch (e) {
        last = e; lastModel = model;
        const msg = String(e?.message || e), why = explainAiError(e);
        const code = Number(e?.status || e?.code) || 0;
        if (code === 404 || /not found.*model|model.*not found|is not supported/i.test(msg)) { rest(model, 24 * 3600e3); continue; }   // no such model: skip it
        if (/daily limit/i.test(why.text)) { rest(model, 3600e3); continue; }          // used up today: look again in an hour
        if (/too many requests/i.test(why.text)) { rest(model, 61e3); continue; }      // per-minute limit: next model
        if (/busy or down|invalid JSON|reach Gemini/i.test(why.text)) { rest(model, 30e3); continue; }
        break;                                                                          // bad key, bad input: another model won't help
      }
    }
    const why = last ? explainAiError(last) : null;
    if (!why || !/too many requests|busy or down|invalid JSON|reach Gemini/i.test(why.text) || round === 1) break;
    await new Promise(r => setTimeout(r, 30000));
    for (const m of models) if ((restUntil.get(m) || 0) - Date.now() < 62e3) restUntil.delete(m);   // the minute is over
  }
  if (!last) last = new Error('429 RESOURCE_EXHAUSTED quota per day');                 // every model is resting (used up today)
  const why = explainAiError(last);
  const err = new Error(models.length > 1 && /daily limit/i.test(why.text)
    ? "Gemini's free daily limit is used up on all models. It resets at 9:00 in the morning (German time). Tap Try again after that."
    : why.text);
  err.friendly = true; err.model = lastModel;
  throw err;
}

/** A media part: small files inline, big ones through the Files API. */
export async function mediaPart(bytes, mime) {
  if (process.env.AI_MOCK === '1') return { mock: true, mime };
  if (bytes.length < 15 * 1024 * 1024) return { inlineData: { mimeType: mime, data: Buffer.from(bytes).toString('base64') } };
  let f = await ai().files.upload({ file: new Blob([bytes], { type: mime }), config: { mimeType: mime } });
  for (let i = 0; i < 60 && f.state === 'PROCESSING'; i++) {
    await new Promise(r => setTimeout(r, 2000));
    f = await ai().files.get({ name: f.name });
  }
  return { fileData: { fileUri: f.uri, mimeType: mime } };
}
export const youtubePart = url => ({ fileData: { fileUri: url } });

// tests: AI_MOCK_QUOTA=1 makes the fake Gemini behave as if the daily limit is used up
const mockQuota = () => { if (process.env.AI_MOCK_QUOTA === '1') { const e = new Error(explainAiError(new Error('429 RESOURCE_EXHAUSTED quota per day')).text); e.friendly = true; throw e; } };
const SCREEN = `IMPORTANT: this video has only background music; the recipe is shown as TEXT ON SCREEN (captions, labels, ingredient cards).
Ignore the audio completely. Watch every frame and read all text overlays in order, including small labels with amounts ("2 tbsp", "1 cup", "180°C, 15 min").
Make one segment per text overlay or recipe step shown: start/end = seconds when it is on screen, original = the text exactly as shown (Roman Urdu if in Urdu script), english = English translation (same as original if already English).
If an ingredient is shown only as a picture without a label (e.g. eggs being cracked), add a segment describing it in plain words, e.g. "Add 2 eggs (shown, not written)".
Put the complete ingredient list with amounts in on_screen_text.`;
export async function transcribe(part, context = '', opts = {}) {
  if (process.env.AI_MOCK === '1') { mockQuota(); return MOCK.transcribe(context); }
  const text = (opts.screen ? SCREEN + '\n\n' : '') + 'Transcribe and translate this cooking recording.' + (context ? `\nCaption/description that came with it:\n${context.slice(0, 4000)}` : '');
  const out = await jsonCall([part, { text }], PROMPTS.transcribe);
  out.segments ||= [];
  return out;
}
export async function readDocument(part) {
  if (process.env.AI_MOCK === '1') return MOCK.read();
  return jsonCall([part, { text: 'Read this.' }], PROMPTS.read);
}
export async function route(dishes, groups) {
  if (process.env.AI_MOCK === '1') { mockQuota(); return MOCK.route(dishes, groups); }
  return jsonCall([{ text: JSON.stringify({ existing_dishes: dishes, new_groups: groups }) }], PROMPTS.route, 0, textModels());
}
export async function compose(sources, hints) {
  if (process.env.AI_MOCK === '1') { mockQuota(); const m = MOCK.compose(sources, hints); return process.env.AI_MOCK_EMPTY === '1' ? { ...m, ingredients: [], steps: [] } : m; }
  return jsonCall([{ text: JSON.stringify({ hints, sources }) }], PROMPTS.compose, 0.3, mediaModels());   // quality matters here: Flash first
}

// ---------------------------------------------------------------- canned answers for tests
const MOCK = {
  transcribe: () => ({
    is_recipe: true, dish_guess: 'Chicken Karahi', title: '', duration_seconds: 40,
    segments: [
      { start: 0, end: 10, original: 'Pehle tel garam karo', english: 'First heat the oil' },
      { start: 10, end: 25, original: 'Phir chicken daalo aur bhuno', english: 'Then add the chicken and fry' },
      { start: 25, end: 40, original: 'Tamatar daal ke dhak do', english: 'Add tomatoes and cover' },
    ],
    on_screen_text: '',
  }),
  read: () => ({ is_recipe: true, dish_guess: 'Chicken Karahi', is_food_photo: true, original: '1 kg chicken', english: '1 kg chicken' }),
  route: (dishes, groups) => ({
    groups: groups.map(g => ({ gid: g.gid, is_recipe: true, dish_id: dishes[0]?.id ?? null, new_title: dishes[0] ? null : 'Chicken Karahi' })),
  }),
  compose: (sources, hints) => ({
    title_en: 'Chicken Karahi', title_roman: 'Murgh karahi', aliases: ['karahi'],
    version_label: hints.whose ? `${hints.whose} wali` : (hints.kind === 'fam' ? 'Family recipe' : 'Restaurant style'),
    ingredients: [
      { group: 'Main', name_en: 'Chicken', name_roman: 'murghi', qty: '1', unit: 'kg', vague: false },
      { group: 'Main', name_en: 'Salt', name_roman: 'namak', qty: null, unit: null, note_en: 'usually ~1½ tsp', note_roman: 'aam tor pe ~1½ chamach', vague: true },
    ],
    steps: sources.slice(0, 3).map((s, i) => ({
      en: ['Heat the oil', 'Add the chicken and fry', 'Add tomatoes and cover'][i], roman: ['Tel garam karein', 'Chicken daal ke bhunein', 'Tamatar daal ke dhak dein'][i],
      refs: [{ source_id: s.source_id, t: s.transcript?.length ? s.transcript[Math.min(i, s.transcript.length - 1)].t : null }],
    })),
  }),
};
