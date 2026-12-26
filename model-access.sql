CREATE TABLE IF NOT EXISTS model_rules (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scope      text NOT NULL CHECK (scope IN ('global', 'team', 'key')),
  subject    text,
  effect     text NOT NULL CHECK (effect IN ('allow', 'deny')),
  pattern    text NOT NULL DEFAULT '*',
  match      jsonb NOT NULL DEFAULT '{}',
  dialect    text CHECK (dialect IN ('chat', 'responses', 'anthropic', 'gemini', 'embeddings', 'decisions')),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subject_matches_scope CHECK ((scope = 'global') = (subject IS NULL)),
  CONSTRAINT match_is_object CHECK (jsonb_typeof(match) = 'object'),
  CONSTRAINT known_attributes CHECK (match - ARRAY['lab', 'provider', 'family', 'open_weights', 'input',
    'output', 'tool_call', 'reasoning', 'max_input_price', 'max_output_price'] = '{}'::jsonb)
);

CREATE TABLE IF NOT EXISTS model_aliases (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name    text NOT NULL,
  dialect text NOT NULL CHECK (dialect IN ('chat', 'responses', 'anthropic', 'gemini', 'embeddings', 'decisions')),
  team    text,
  target  text NOT NULL,
  CHECK (name <> target)
);

CREATE UNIQUE INDEX IF NOT EXISTS model_aliases_name_idx ON model_aliases (name, dialect, coalesce(team, ''));
