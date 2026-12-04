CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS apps (
  id SERIAL PRIMARY KEY,
  apple_id BIGINT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  developer TEXT,
  category TEXT,
  pricing_type TEXT NOT NULL DEFAULT 'free' CHECK (pricing_type IN ('free', 'one-time', 'freemium')),
  price_label TEXT NOT NULL DEFAULT 'Free',
  is_open_source BOOLEAN NOT NULL DEFAULT FALSE,
  rating NUMERIC(2,1) NOT NULL DEFAULT 0,
  description TEXT,
  icon_url TEXT,
  store_url TEXT,
  embedding vector(768),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS apps_embedding_idx ON apps USING hnsw (embedding vector_cosine_ops);
