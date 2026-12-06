"""Controllo locale dello schema nuovo, seed catalogo e migrazioni legacy."""
import pathlib, sqlite3, sys
ROOT = pathlib.Path(__file__).parent

def run():
    db = sqlite3.connect(':memory:')
    db.executescript((ROOT/'schema.sql').read_text(encoding='utf-8'))
    tables = db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table'").fetchone()[0]
    assert tables >= 10, f'Schema incompleto: {tables} tabelle'
    db.executescript((ROOT/'catalogo_roly_seed.sql').read_text(encoding='utf-8'))
    products = db.execute('SELECT COUNT(*) FROM products').fetchone()[0]
    variants = db.execute('SELECT COUNT(*) FROM variants').fetchone()[0]
    assert products > 0 and variants > 0, 'Seed catalogo vuoto'
    print(f'NUOVA INSTALLAZIONE: OK ({tables} tabelle; {products} prodotti; {variants} varianti)')

    legacy = sqlite3.connect(':memory:')
    legacy.executescript('''
      CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,email TEXT,password_hash TEXT,password_salt TEXT,role TEXT,created_at TEXT);
      CREATE TABLE quotes(id TEXT PRIMARY KEY,user_id TEXT,customer_name TEXT,customer_email TEXT,customer_phone TEXT,status TEXT,subtotal REAL,discount REAL,total REAL,price_pending INTEGER,notes TEXT,payment_method TEXT,created_at TEXT);
      CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    ''')
    for name in ['0002_quote_payment_tracking.sql','0003_quote_acceptance.sql','0004_notifications.sql','0005_promo_spesa.sql','0006_customer_profile.sql','0007_email_security.sql','0008_order_fulfillment.sql']:
        legacy.executescript((ROOT/'migrations'/name).read_text(encoding='utf-8'))
    cols = {r[1] for r in legacy.execute('PRAGMA table_info(quotes)')}
    assert {'payment_status','accepted_at','discount_label','fulfillment_status','tracking_code'} <= cols
    ucols = {r[1] for r in legacy.execute('PRAGMA table_info(users)')}
    assert {'phone','address','email_verified_at'} <= ucols
    assert legacy.execute("SELECT value FROM settings WHERE key='spend_discount_threshold'").fetchone()[0] == '150'
    print('MIGRAZIONI DATABASE ESISTENTE: OK (0002–0008)')

if __name__ == '__main__':
    try: run()
    except Exception as exc:
        print('ERRORE:', exc, file=sys.stderr); sys.exit(1)
