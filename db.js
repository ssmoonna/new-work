// db.js — ใช้ SQLite ที่ติดมากับ Node.js (node:sqlite) ไม่ต้องติดตั้ง native module
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const db = new DatabaseSync(path.join(__dirname, 'stock.db'));
db.exec('PRAGMA journal_mode = WAL;');   // รองรับอ่าน/เขียนพร้อมกันได้ดีขึ้น

db.exec(`
CREATE TABLE IF NOT EXISTS materials (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  spec          TEXT,
  unit          TEXT DEFAULT 'kg',
  reorder_point REAL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS suppliers (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS transactions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  lot_code    TEXT NOT NULL,
  material_id INTEGER NOT NULL,
  supplier_id INTEGER,
  direction   TEXT NOT NULL CHECK (direction IN ('IN','OUT')),
  weight      REAL NOT NULL,
  txn_date    TEXT NOT NULL,
  note        TEXT,
  created_at  TEXT DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
);

CREATE INDEX IF NOT EXISTS idx_txn_lot ON transactions(lot_code);
CREATE INDEX IF NOT EXISTS idx_txn_mat ON transactions(material_id);
`);

module.exports = db;
