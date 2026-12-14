// Lists the Gemini models your key can use, and the chains the app will try.
//   npm run models
// Put names from this list in GEMINI_MODELS / GEMINI_TEXT_MODELS (comma separated) in Vercel if you want a different order.
import './env.mjs';
import { GoogleGenAI } from '@google/genai';
import { mediaModels, textModels } from '../lib/ai.js';

if (!process.env.GEMINI_API_KEY) { console.log('GEMINI_API_KEY is not set (put it in .env).'); process.exit(1); }
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const have = new Set();
console.log('\nModels your key can use for this app:');
const pager = await ai.models.list({ config: { pageSize: 200 } });
for await (const m of pager) {
  if (!(m.supportedActions || []).includes('generateContent')) continue;
  const id = m.name.replace(/^models\//, '');
  if (!/gemini|gemma/i.test(id)) continue;
  have.add(id);
  console.log(`  ${id.padEnd(34)} ${m.displayName || ''}`);
}
const show = (label, chain) => console.log(`\n${label}:\n  ` + chain.map(id => have.has(id) ? id : `${id} (not available, skipped)`).join('\n  '));
show('Voice notes, videos, photos, writing the recipe (tried in this order)', mediaModels());
show('Choosing which dish it belongs to (tried in this order)', textModels());
console.log('');
