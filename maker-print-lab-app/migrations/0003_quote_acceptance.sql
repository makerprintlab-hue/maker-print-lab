-- Aggiunge la data di accettazione del preventivo. Eseguire una sola volta sui database esistenti.
ALTER TABLE quotes ADD COLUMN accepted_at TEXT;
