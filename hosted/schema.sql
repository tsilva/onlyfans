-- Only the isolated game database may own this schema. No portrait files,
-- browser cookies, IP addresses or raw device identifiers are stored here.
CREATE SCHEMA IF NOT EXISTS fan_game;
CREATE TABLE IF NOT EXISTS fan_game.registry (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  salt uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO fan_game.registry DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS fan_game.players (
  owner text PRIMARY KEY,
  seed bigint NOT NULL CHECK (seed BETWEEN 0 AND 4294967295),
  progress jsonb NOT NULL DEFAULT '{}',
  session jsonb,
  touched timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS players_touched ON fan_game.players(touched);
CREATE TABLE IF NOT EXISTS fan_game.claims (
  id integer PRIMARY KEY CHECK (id > 0),
  owner text UNIQUE NOT NULL REFERENCES fan_game.players(owner),
  device text UNIQUE NOT NULL,
  slot integer UNIQUE CHECK (slot > 0),
  portrait text NOT NULL,
  unread boolean NOT NULL DEFAULT true,
  message text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS claimed_portrait ON fan_game.claims(portrait) WHERE slot IS NOT NULL;
CREATE TABLE IF NOT EXISTS fan_game.usernames (
  id integer PRIMARY KEY REFERENCES fan_game.claims(id),
  username text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS unique_username ON fan_game.usernames(lower(username));
CREATE TABLE IF NOT EXISTS fan_game.interactions (
  owner text REFERENCES fan_game.claims(owner),
  item text,
  step integer NOT NULL,
  PRIMARY KEY(owner,item)
);
CREATE TABLE IF NOT EXISTS fan_game.limits (
  bucket text PRIMARY KEY,
  expires timestamptz NOT NULL,
  hits integer NOT NULL
);
