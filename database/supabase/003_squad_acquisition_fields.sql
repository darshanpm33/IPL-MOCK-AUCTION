-- 003_squad_acquisition_fields.sql
-- Ensure team_players explicitly tracks acquisition_type and status in Supabase PostgreSQL

ALTER TABLE public.team_players ADD COLUMN IF NOT EXISTS acquisition_type TEXT NOT NULL DEFAULT 'AUCTION';
ALTER TABLE public.team_players ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'SOLD';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_team_players_acquisition_type'
  ) THEN
    ALTER TABLE public.team_players
      ADD CONSTRAINT chk_team_players_acquisition_type
      CHECK (acquisition_type IN ('AUCTION', 'RETAINED', 'TRADED', 'MANUAL'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_team_players_status'
  ) THEN
    ALTER TABLE public.team_players
      ADD CONSTRAINT chk_team_players_status
      CHECK (status IN ('SOLD', 'REVERSED', 'RETAINED', 'TRADED'));
  END IF;
END $$;

-- Backfill any existing reversed rows so status is always consistent with is_reversed
UPDATE public.team_players
SET status = 'REVERSED'
WHERE is_reversed = TRUE AND status <> 'REVERSED';
