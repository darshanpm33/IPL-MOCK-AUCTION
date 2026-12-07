-- 003_squad_acquisition_fields.sql
-- Explicitly track acquisition_type and status on purchases for audit clarity

ALTER TABLE purchases ADD COLUMN acquisition_type TEXT NOT NULL DEFAULT 'AUCTION';
ALTER TABLE purchases ADD COLUMN status TEXT NOT NULL DEFAULT 'SOLD';
