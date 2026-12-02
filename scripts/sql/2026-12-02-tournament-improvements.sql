ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS table_count integer NOT NULL DEFAULT 1;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS default_match_minutes integer NOT NULL DEFAULT 30;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS round_durations text;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS prize_breakdown text;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS public_visible boolean NOT NULL DEFAULT true;
ALTER TABLE tournament_registrations ADD COLUMN IF NOT EXISTS display_name text;
ALTER TABLE tournament_registrations ADD COLUMN IF NOT EXISTS photo_url text;
ALTER TABLE tournament_registrations ADD COLUMN IF NOT EXISTS category text;
