-- Maker Print Lab: categoria cappelli e berretti
-- Migrazione additiva e ripetibile: non elimina né modifica categorie esistenti.
INSERT OR IGNORE INTO categories(id,name,slug,sort_order,active)
VALUES ('cat-cappelli','Cappelli e berretti','cappelli-e-berretti',13,1);
