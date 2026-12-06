-- Eseguire una sola volta su database già creati con la versione precedente.
ALTER TABLE quotes ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'non_richiesto' CHECK(payment_status IN ('non_richiesto','in_attesa','segnalato_cliente','verificato','rifiutato','rimborsato'));
ALTER TABLE quotes ADD COLUMN payment_reference TEXT NOT NULL DEFAULT '';
ALTER TABLE quotes ADD COLUMN payment_verified_at TEXT;
