# Recipe Box

A family recipe app. Share WhatsApp voice notes, messages, photos, YouTube/Instagram links to **Recipe Box** from your phone's Share menu, and get clean recipes in **English and Roman Urdu**. Every step links to the exact second in the voice note or video where it's explained.

- **Family material** (voice notes + messages + photos shared together) becomes one version of a dish.
- **Each YouTube / Instagram / TikTok / web link** becomes its own version.
- Everyone has their own ❤ list, up to 3 ★ preferred versions per dish (those become your tabs), notes and "my amount" for *andaze se* ingredients.

Version **1.00**.

---

## How it's built (all free tiers)

| Piece | Service | Free allowance (Dec 2026) |
|---|---|---|
| Website + API | **Vercel** Hobby (one serverless function, 5-min limit) | Personal, non-commercial use |
| Database | **Neon Postgres** (via the Vercel Marketplace) | 1 GB per project |
| Audio + photos | **Cloudflare R2** | 10 GB, free downloads |
| Transcribe + translate | **Google Gemini API** | Free tier (see privacy note) |
| Notifications | Web Push (built in) | Free |

```
Phone Share menu ──► /share-target ──► "Got it" screen ──► /api/share
                                                             │ saves files to R2
                                                             │ Gemini reads each item
             2 min later or "Done" ──► dish + version(s) ◄───┘ Gemini writes the recipe
                                   └─► push: "Chicken Karahi is ready"
```

### Where files are stored
- Voice notes, videos, photos: **R2 bucket**, under `media/<person>/…` and `photos/…`. Kept exactly as shared (WhatsApp voice notes stay as small `.opus` files).
- YouTube: **nothing is downloaded**. Gemini watches the public video by link; only the transcript and timestamps are saved.
- Instagram / TikTok / blogs: the public caption, any recipe data on the page, and the preview image.
- Everything else (people, dishes, versions, transcripts, likes, stars, notes): **Neon Postgres**.

---

## Setup (about 30 minutes, once)

You need accounts on GitHub, Vercel, Cloudflare and Google AI Studio. None needs a paid plan.

### 1. Put the code on GitHub
Create a new **private** repository and upload this folder (everything except `node_modules`).

### 2. Create the Vercel project
1. vercel.com → **Add New → Project** → import the repository.
2. Framework preset: **Other**. Leave build/output settings empty. Deploy.
3. Note your address, e.g. `https://recipe-box-xyz.vercel.app`.

### 3. Add the database (Neon)
Vercel project → **Storage** → **Create Database** → **Neon** (free plan) → connect it to the project.
This adds `DATABASE_URL` to the project's environment variables automatically.

### 4. Create the file storage (Cloudflare R2)
1. Cloudflare dashboard → **R2** → **Create bucket** → name `recipe-box`.
2. **R2 → Manage API tokens → Create API token** → permission *Object Read & Write*, limited to that bucket.
   Copy the **Access Key ID**, **Secret Access Key** and your **Account ID**.
3. Bucket → **Settings → CORS policy** → paste (with your address), so big videos can upload straight from the phone:
   ```json
   [{ "AllowedOrigins": ["https://recipe-box-xyz.vercel.app"], "AllowedMethods": ["PUT", "GET"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
   ```

### 5. Get a Gemini key
aistudio.google.com → **Get API key**.

### 6. Make the secrets
On your computer, in this folder:
```bash
npm install
npm run vapid          # prints VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY for notifications
node -e "for (const n of ['APP_SECRET','ADMIN_KEY','CRON_SECRET']) console.log(n+'='+require('crypto').randomBytes(32).toString('hex'))"
```

### 7. Set the environment variables
Vercel project → **Settings → Environment Variables**. Add everything from `.env.example`:
`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `GEMINI_API_KEY`, `GEMINI_MODEL`,
`APP_SECRET`, `ADMIN_KEY`, `CRON_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUBLIC_URL`.
Then **Deployments → ⋯ → Redeploy**.

### 8. Create the tables
```bash
npx vercel link            # once, pick the project
npx vercel env pull .env   # copies the variables (incl. DATABASE_URL) to .env
npm run db:setup
```

### 9. Add the family
```bash
npm run add-person -- "Mohsin"
npm run add-person -- "Wahaj"
npm run add-person -- "Waleed"
```
Each prints a **login link**. Send each person their own link (e.g. on WhatsApp). Running it again for someone gives them a new link and the old one stops working.

(Without a computer you can also call `POST /api/admin/person` with header `x-admin-key: <ADMIN_KEY>` and body `{"name":"Sana"}`.)

### 10. On each phone
- **Android:** open the login link in **Chrome** → menu **⋮ → Add to Home screen / Install app**. Recipe Box now appears in the **Share** menu of WhatsApp, YouTube, Instagram, Gallery… Open the app once and tap your name → **Turn on notifications**.
- **iPhone:** open the login link in **Safari** → Share → **Add to Home Screen** (needed for notifications). Then in the app: your name → **Set up sharing on iPhone**, and build the Shortcut it describes (2 minutes, once).

---

## Using it
1. In WhatsApp: long-press a voice note → **Share** → **Recipe Box**. (iPhone: long-press → Forward → Share icon → Recipe Box.)
2. The **Got it** screen shows what was received. Share more within 2 minutes and it joins the same dish. Optionally tap whose recipe it is (Ammi, Nani…).
3. Tap **Done** (or just leave it). About 30 seconds later: a notification, and the recipe is in the app.

---

## Good to know
- **Instagram/TikTok:** on Vercel the app can't download the reel's audio, so it reads the caption and preview only. For a reel whose recipe is spoken, save the video to your phone and share the **video file** instead.
- **4 MB per item from the share menu.** Voice notes and photos are far below that. Longer videos upload directly to R2 from the app's **Add** button (needs the CORS step above).
- **iPhone playback of WhatsApp voice notes**: they're Opus audio; very old iOS versions may not play them.
- **Gemini privacy:** on the free tier, Google may use what you send to improve its products and human reviewers may see it, except for people in the EEA, Switzerland and the UK, where paid-tier terms apply to free use too. If the family is in Pakistan and you'd rather avoid that, turn on billing for the Gemini key (a few cents per recipe).
- **Gemini model:** set `GEMINI_MODEL` to change it (default `gemini-3.7-flash`).
- **Daily cleanup:** a Vercel Cron job (`/api/cron`, once a day) finishes any batch nobody tapped Done on. Batches are also finished whenever someone opens the app.

---

## Local development (no accounts needed)
```bash
npm install
DATABASE_URL=pglite: STORAGE=memory AI_MOCK=1 APP_SECRET=dev ADMIN_KEY=admin npm run dev
# another terminal:
curl -X POST localhost:3000/api/admin/person -H 'x-admin-key: admin' -H 'content-type: application/json' -d '{"name":"Mohsin"}'
# open the login_link it prints, with http://localhost:3000 in front
npm test      # API tests (in-memory database, storage and AI)
```
On Windows PowerShell set the variables with `$env:DATABASE_URL="pglite:"` etc. before `npm run dev`.

## Files
```
api/index.js        the whole API (one Vercel function)
lib/pipeline.js     batches → dishes → versions; the "family vs. video" rule
lib/extract.js      reads each kind of source (add new kinds here)
lib/ai.js           Gemini prompts
lib/db.js, schema.sql   Postgres (Neon) / PGlite for local
lib/storage.js      Cloudflare R2
lib/auth.js, push.js, http.js
public/             the app (index.html, app.js, service worker, manifest, icons)
scripts/            setup-db, add-person, vapid, dev-server
test/               API tests
vercel.json         routing, 5-minute function limit, daily cron
```
