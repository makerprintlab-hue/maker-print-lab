-- Aggiunge l'etichetta promozionale al preventivo e la soglia per lo sconto sul valore ordine.
ALTER TABLE quotes ADD COLUMN discount_label TEXT NOT NULL DEFAULT '';
INSERT OR IGNORE INTO settings(key,value) VALUES
 ('spend_discount_threshold','150'),
 ('spend_discount_percent','10');
