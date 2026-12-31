CREATE TABLE IF NOT EXISTS stored_files (
 file_key TEXT PRIMARY KEY,
 content_type TEXT NOT NULL,
 data BLOB NOT NULL,
 size_bytes INTEGER NOT NULL CHECK(size_bytes > 0 AND size_bytes <= 1048576),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
