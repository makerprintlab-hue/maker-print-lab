PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
 phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', email_verified_at TEXT,
 role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('admin','customer')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS auth_tokens (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE,
 purpose TEXT NOT NULL CHECK(purpose IN ('password_reset','email_verify')),
 expires_at INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_purpose ON auth_tokens(user_id,purpose,expires_at);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS categories (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
 image_key TEXT, active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS products (
 id TEXT PRIMARY KEY, category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
 code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT DEFAULT '', image_key TEXT,
 price REAL, active INTEGER NOT NULL DEFAULT 1, featured INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS variants (
 id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
 color TEXT NOT NULL DEFAULT '', size TEXT NOT NULL DEFAULT '', stock INTEGER,
 image_key TEXT, UNIQUE(product_id,color,size)
);
CREATE TABLE IF NOT EXISTS quotes (
 id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
 customer_name TEXT NOT NULL, customer_email TEXT NOT NULL, customer_phone TEXT DEFAULT '',
 status TEXT NOT NULL DEFAULT 'Nuovo', subtotal REAL NOT NULL, discount REAL NOT NULL DEFAULT 0,
 total REAL NOT NULL, price_pending INTEGER NOT NULL DEFAULT 0, notes TEXT DEFAULT '', payment_method TEXT NOT NULL DEFAULT 'da_concordare', payment_status TEXT NOT NULL DEFAULT 'non_richiesto' CHECK(payment_status IN ('non_richiesto','in_attesa','segnalato_cliente','verificato','rifiutato','rimborsato')), payment_reference TEXT DEFAULT '', payment_verified_at TEXT, accepted_at TEXT, fulfillment_status TEXT NOT NULL DEFAULT 'in_attesa' CHECK(fulfillment_status IN ('in_attesa','in_lavorazione','in_preparazione','spedito','consegnato','annullato')), shipping_carrier TEXT DEFAULT '', tracking_code TEXT DEFAULT '', shipped_at TEXT, delivered_at TEXT, fulfillment_updated_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS quote_items (
 id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
 product_id TEXT REFERENCES products(id) ON DELETE SET NULL, product_code TEXT NOT NULL,
 product_name TEXT NOT NULL, color TEXT DEFAULT '', size TEXT DEFAULT '', quantity INTEGER NOT NULL,
 unit_price REAL, print_front INTEGER NOT NULL DEFAULT 0, print_back INTEGER NOT NULL DEFAULT 0,
 artwork_key TEXT, notes TEXT DEFAULT '', line_total REAL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS auth_attempts (attempt_key TEXT PRIMARY KEY, hits INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notifications (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 type TEXT NOT NULL, title TEXT NOT NULL, message TEXT NOT NULL,
 quote_id TEXT REFERENCES quotes(id) ON DELETE CASCADE,
 is_read INTEGER NOT NULL DEFAULT 0 CHECK(is_read IN (0,1)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id,active);
CREATE INDEX IF NOT EXISTS idx_quotes_user ON quotes(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_created ON quotes(created_at DESC);
INSERT OR IGNORE INTO categories(id,name,slug,sort_order) VALUES
 ('cat-abbigliamento','Abbigliamento','abbigliamento',1),
 ('cat-sport','Sport','sport',2),
 ('cat-gadget','Gadget','gadget',3),
 ('cat-kit','Kit','kit',4);
INSERT OR IGNORE INTO settings(key,value) VALUES
 ('business_name','MAKER PRINT LAB'),('promo_amount_threshold','150'),('promo_amount_percent','10'),('snow_enabled','1'),('business_phone',''),('business_address',''),('business_tax_id',''),('business_email','makerprintlab@gmail.com'),('whatsapp_number',''),('discount_threshold','5'),('discount_percent','5'),('bank_beneficiary',''),('bank_name',''),('bank_iban',''),('bank_reason','Preventivo MAKER PRINT LAB'),('paypal_url','');
