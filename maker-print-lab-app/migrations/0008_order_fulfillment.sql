-- Avanzamento ordine e dati spedizione per database già esistenti.
ALTER TABLE quotes ADD COLUMN fulfillment_status TEXT NOT NULL DEFAULT 'in_attesa';
ALTER TABLE quotes ADD COLUMN shipping_carrier TEXT NOT NULL DEFAULT '';
ALTER TABLE quotes ADD COLUMN tracking_code TEXT NOT NULL DEFAULT '';
ALTER TABLE quotes ADD COLUMN shipped_at TEXT;
ALTER TABLE quotes ADD COLUMN delivered_at TEXT;
ALTER TABLE quotes ADD COLUMN fulfillment_updated_at TEXT;
CREATE INDEX IF NOT EXISTS idx_quotes_fulfillment ON quotes(fulfillment_status, created_at DESC);
