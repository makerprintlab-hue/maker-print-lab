-- Categorie catalogo Maker Print Lab (migrazione additiva e ripetibile)
-- Non modifica né elimina le categorie già presenti.
INSERT OR IGNORE INTO categories(id,name,slug,sort_order,active) VALUES
 ('cat-casual','Abbigliamento casual','abbigliamento-casual',10,1),
 ('cat-lavoro','Abbigliamento da lavoro','abbigliamento-da-lavoro',11,1),
 ('cat-tshirt-polo-felpe','T-shirt, polo e felpe','t-shirt-polo-felpe',12,1);
