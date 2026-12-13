-- Recipe Box schema (Postgres). Safe to run more than once.
CREATE TABLE IF NOT EXISTS people (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  color       TEXT NOT NULL DEFAULT '#c62d1f',
  token       TEXT NOT NULL UNIQUE,              -- personal login / Shortcut key
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dishes (
  id          SERIAL PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  title_roman TEXT,
  aliases     JSONB NOT NULL DEFAULT '[]',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One version = one way of making a dish: family voice notes+messages, or one video.
CREATE TABLE IF NOT EXISTS versions (
  id          SERIAL PRIMARY KEY,
  dish_id     INT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,                     -- fam | yt | ig | tt | web
  label       TEXT NOT NULL DEFAULT '',
  whose       TEXT,                              -- "Ammi", "Nani"… (family versions)
  added_by    INT REFERENCES people(id),
  url         TEXT,                              -- original link for video/web versions
  duration    TEXT,
  data        JSONB NOT NULL DEFAULT '{}',       -- composed recipe (ingredients, steps…)
  photo_key   TEXT,                              -- R2 key of the dish photo
  photo_url   TEXT,                              -- or an external thumbnail (YouTube)
  photo_by    INT REFERENCES people(id),
  status      TEXT NOT NULL DEFAULT 'ready',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS versions_dish ON versions(dish_id);

-- Everything shared within ~2 minutes by one person is one batch ("Got it" screen).
CREATE TABLE IF NOT EXISTS batches (
  id          SERIAL PRIMARY KEY,
  person_id   INT NOT NULL REFERENCES people(id),
  status      TEXT NOT NULL DEFAULT 'open',      -- open | finalizing | done | error
  whose       TEXT,
  result      JSONB,
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- "Add a new version" from a recipe page: the batch goes straight to that dish.
ALTER TABLE batches ADD COLUMN IF NOT EXISTS dish_id INT REFERENCES dishes(id) ON DELETE SET NULL;
-- dish named before Gemini could (daily limit): renamed when the recipe is written
ALTER TABLE dishes ADD COLUMN IF NOT EXISTS provisional BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS sources (
  id          SERIAL PRIMARY KEY,
  batch_id    INT REFERENCES batches(id) ON DELETE SET NULL,
  version_id  INT REFERENCES versions(id) ON DELETE SET NULL,
  person_id   INT REFERENCES people(id),
  kind        TEXT NOT NULL,                     -- audio | video | image | document | text | link
  url         TEXT,
  text        TEXT,
  media_key   TEXT,                              -- R2 key of the uploaded file
  mime        TEXT,
  name        TEXT,
  extracted   JSONB,
  status      TEXT NOT NULL DEFAULT 'pending',   -- pending | extracting | extracted | done | duplicate | ignored | error
  error       TEXT,
  position    INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sources_batch ON sources(batch_id);
CREATE INDEX IF NOT EXISTS sources_version ON sources(version_id);

CREATE TABLE IF NOT EXISTS favs (        -- the heart: one saved version per dish per person
  person_id  INT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  dish_id    INT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  version_id INT REFERENCES versions(id) ON DELETE SET NULL,
  PRIMARY KEY (person_id, dish_id)
);
CREATE TABLE IF NOT EXISTS stars (       -- up to 3 preferred versions per dish per person
  person_id  INT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  version_id INT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (person_id, version_id)
);
CREATE TABLE IF NOT EXISTS notes (
  person_id  INT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  version_id INT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  text       TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (person_id, version_id)
);
CREATE TABLE IF NOT EXISTS amounts (     -- "my amount" for andaze-se ingredients
  person_id  INT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  version_id INT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  k          TEXT NOT NULL,
  v          TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (person_id, version_id, k)
);
CREATE TABLE IF NOT EXISTS push_subs (
  id         SERIAL PRIMARY KEY,
  person_id  INT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  sub        JSONB NOT NULL
);

-- 'screen': the video has only music, read the text on screen
ALTER TABLE sources ADD COLUMN IF NOT EXISTS hint TEXT;
