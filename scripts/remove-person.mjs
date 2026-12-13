// Removes a family member. Their login link and Shortcut key stop working at once
// (any phone signed in as them is signed out on its next request).
//
//   npm run remove-person                                   list everyone
//   npm run remove-person -- "Wahaj"                        remove; keep their recipes (shown as "Someone")
//   npm run remove-person -- "Wahaj" --give-to "Mohsin"     remove; their recipes now belong to Mohsin
//   npm run remove-person -- "Wahaj" --delete-recipes       remove them AND every version they added
//
// Their hearts, stars, notes, amounts and notification sign-ups are always removed.
import './env.mjs';
import readline from 'node:readline/promises';
import { q, q1 } from '../lib/db.js';
import { deleteObject } from '../lib/storage.js';

const args = process.argv.slice(2);
const flag = f => args.includes(f);
const after = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const name = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--give-to');

const people = await q(`SELECT p.id, p.name, (SELECT COUNT(*)::int FROM versions v WHERE v.added_by=p.id) AS versions FROM people p ORDER BY p.id`);
if (!name) {
  console.log('\nPeople in Recipe Box:');
  for (const p of people) console.log(`  ${p.name}  (${p.versions} version${p.versions === 1 ? '' : 's'} added)`);
  console.log('\nUsage: npm run remove-person -- "Name" [--give-to "Other name" | --delete-recipes]\n');
  process.exit(0);
}
const person = people.find(p => p.name.toLowerCase() === name.toLowerCase());
if (!person) { console.log(`No one called "${name}". Run "npm run remove-person" to see everyone.`); process.exit(1); }
const giveTo = after('--give-to') && people.find(p => p.name.toLowerCase() === after('--give-to').toLowerCase());
if (after('--give-to') && !giveTo) { console.log(`No one called "${after('--give-to')}" to give the recipes to.`); process.exit(1); }
if (giveTo && giveTo.id === person.id) { console.log('Pick someone else to give the recipes to.'); process.exit(1); }
const del = flag('--delete-recipes');

const what = del ? `and DELETE the ${person.versions} version(s) they added (and their files)`
  : giveTo ? `and give their ${person.versions} version(s) to ${giveTo.name}`
  : `but keep their ${person.versions} version(s) (shown as added by "Someone", and no one can edit them)`;
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ok = (await rl.question(`Remove ${person.name} ${what}? Type yes: `)).trim().toLowerCase() === 'yes';
rl.close();
if (!ok) { console.log('Nothing changed.'); process.exit(0); }

const keys = new Set();
if (del) {
  const vs = await q('SELECT id, dish_id, photo_key FROM versions WHERE added_by=$1', [person.id]);
  for (const v of vs) {
    if (v.photo_key) keys.add(v.photo_key);
    for (const s of await q('SELECT media_key FROM sources WHERE version_id=$1 AND media_key IS NOT NULL', [v.id])) keys.add(s.media_key);
    await q('DELETE FROM sources WHERE version_id=$1', [v.id]);
    await q('DELETE FROM versions WHERE id=$1', [v.id]);
    const left = await q1('SELECT MIN(id) AS id FROM versions WHERE dish_id=$1', [v.dish_id]);
    if (!left?.id) await q('DELETE FROM dishes WHERE id=$1', [v.dish_id]);
    else await q('UPDATE favs SET version_id=$2 WHERE dish_id=$1 AND version_id IS NULL', [v.dish_id, left.id]);
  }
} else {
  await q('UPDATE versions SET added_by=$2 WHERE added_by=$1', [person.id, giveTo?.id ?? null]);
}
await q('UPDATE versions SET photo_by=NULL WHERE photo_by=$1', [person.id]);
// things they shared that never became a recipe
for (const s of await q('SELECT media_key FROM sources WHERE person_id=$1 AND version_id IS NULL AND media_key IS NOT NULL', [person.id])) keys.add(s.media_key);
await q('DELETE FROM sources WHERE person_id=$1 AND version_id IS NULL', [person.id]);
await q('UPDATE sources SET person_id=$2 WHERE person_id=$1', [person.id, giveTo?.id ?? null]);
await q('DELETE FROM batches WHERE person_id=$1', [person.id]);
await q('DELETE FROM people WHERE id=$1', [person.id]);   // hearts, stars, notes, amounts, notifications go with it
let gone = 0;
for (const k of keys) { try { await deleteObject(k); gone++; } catch {} }
console.log(`${person.name} was removed.${gone ? ` ${gone} file(s) deleted from storage.` : ''}`);
process.exit(0);
