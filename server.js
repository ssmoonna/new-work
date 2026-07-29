// server.js — Backend API (Express + SQLite)
const express = require('express');
const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx');
const multer = require('multer');
const db = require('./db');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// กำหนดโฟลเดอร์เก็บไฟล์ชั่วคราว
const upload = multer({ dest: 'uploads/' });

// ---------- helpers ----------
const todayISO = () => new Date().toISOString().slice(0, 10);

// ---------- Materials ----------
app.get('/api/materials', (req, res) => {
  try {
    res.json(db.prepare('SELECT * FROM materials ORDER BY name').all());
  } catch (err) {
    res.status(500).json({ error: 'ไม่สามารถดึงข้อมูลวัตถุดิบได้' });
  }
});

app.post('/api/materials', (req, res) => {
  const { name, spec, unit, reorder_point } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'ต้องระบุชื่อ material' });
  }
  try {
    const info = db.prepare(
      'INSERT INTO materials (name, spec, unit, reorder_point) VALUES (?,?,?,?)'
    ).run(name.trim(), spec || '', unit || 'kg', Number(reorder_point) || 0);
    res.json({ id: info.lastInsertRowid });
  } catch (err) {
    res.status(500).json({ error: 'ไม่สามารถเพิ่มข้อมูลได้' });
  }
});

// ---------- Suppliers ----------
app.get('/api/suppliers', (req, res) => {
  try {
    res.json(db.prepare('SELECT * FROM suppliers ORDER BY name').all());
  } catch (err) {
    res.status(500).json({ error: 'ไม่สามารถดึงข้อมูลซัพพลายเออร์ได้' });
  }
});

app.post('/api/suppliers', (req, res) => {
  const { name } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'ต้องระบุชื่อ supplier' });
  }
  try {
    const info = db.prepare('INSERT INTO suppliers (name) VALUES (?)').run(name.trim());
    res.json({ id: info.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: 'มีชื่อซัพพลายเออร์นี้อยู่ในระบบแล้ว' });
  }
});

// ---------- รับเข้า (Stock IN) ----------
app.post('/api/receive', (req, res) => {
  const { material_id, supplier_id, weight, txn_date, note } = req.body;
  if (!material_id || !weight || Number(weight) <= 0)
    return res.status(400).json({ error: 'ต้องระบุ material และน้ำหนักที่มากกว่า 0' });

  try {
    const d = todayISO().replace(/-/g, '');
    const prefix = `LOT-${d}-`;

    const row = db.prepare(
      `SELECT lot_code FROM transactions WHERE lot_code LIKE ? ORDER BY lot_code DESC LIMIT 1`
    ).get(`${prefix}%`);

    let nextSeq = 1;
    if (row && row.lot_code) {
      const parts = row.lot_code.split('-');
      const currentSeq = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(currentSeq)) nextSeq = currentSeq + 1;
    }
    const lot_code = `${prefix}${String(nextSeq).padStart(3, '0')}`;

    db.prepare(
      `INSERT INTO transactions (lot_code, material_id, supplier_id, direction, weight, txn_date, note)
       VALUES (?, ?, ?, 'IN', ?, ?, ?)`
    ).run(lot_code, material_id, supplier_id || null, Number(weight), txn_date || todayISO(), note || '');

    res.json({ lot_code });
  } catch (err) {
    res.status(500).json({ error: 'ไม่สามารถสร้างรายการรับเข้าได้ กรุณาลองใหม่อีกครั้ง' });
  }
});

// ---------- ค้นหาล็อต (ตอนสแกน QR) ----------
app.get('/api/lot/:code', (req, res) => {
  try {
    const row = db.prepare(`
      SELECT t.lot_code, t.material_id, m.name AS material_name, m.unit,
             s.name AS supplier_name, t.txn_date,
             (SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN weight ELSE -weight END),0)
                FROM transactions WHERE lot_code = t.lot_code) AS remaining
      FROM transactions t
      JOIN materials m ON m.id = t.material_id
      LEFT JOIN suppliers s ON s.id = t.supplier_id
      WHERE t.lot_code = ? AND t.direction='IN'
      LIMIT 1`).get(req.params.code);
      
    if (!row) return res.status(404).json({ error: 'ไม่พบล็อตนี้' });
    res.json(row);
  } catch (err) {
    res.status(500).json({ error: 'เกิดข้อผิดพลาดในการดึงข้อมูลล็อต' });
  }
});

// ---------- เบิกออก (Stock OUT) ----------
app.post('/api/issue', (req, res) => {
  const { lot_code, weight, note } = req.body;
  if (!lot_code || !weight || Number(weight) <= 0)
    return res.status(400).json({ error: 'ต้องระบุรหัสล็อตและน้ำหนักเบิกที่มากกว่า 0' });

  try {
    const lot = db.prepare(
      `SELECT material_id FROM transactions WHERE lot_code=? AND direction='IN' LIMIT 1`
    ).get(lot_code);
    
    if (!lot) return res.status(404).json({ error: 'ไม่พบล็อตนี้' });

    const remaining = db.prepare(
      `SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN weight ELSE -weight END),0) AS r
         FROM transactions WHERE lot_code=?`).get(lot_code).r;
         
    if (Number(weight) > remaining + 1e-9) {
      return res.status(400).json({ error: `เบิกเกินคงเหลือ (เหลือ ${Number(remaining).toFixed(2)})` });
    }

    db.prepare(
      `INSERT INTO transactions (lot_code, material_id, direction, weight, txn_date, note)
       VALUES (?,?, 'OUT', ?,?,?)`
    ).run(lot_code, lot.material_id, Number(weight), todayISO(), note || '');

    res.json({ ok: true, remaining: Math.max(0, remaining - Number(weight)) });
  } catch (e) {
    res.status(500).json({ error: 'เกิดข้อผิดพลาดของระบบคลังสินค้า' });
  }
});

// ---------- ยอดคงเหลือรวมต่อ material ----------
app.get('/api/balance', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT m.id, m.name, m.spec, m.unit, m.reorder_point,
             COALESCE(SUM(CASE WHEN t.direction='IN' THEN t.weight ELSE -t.weight END),0) AS balance
      FROM materials m
      LEFT JOIN transactions t ON t.material_id = m.id
      GROUP BY m.id
      ORDER BY m.name`).all();
    rows.forEach(r => r.low = r.reorder_point > 0 && r.balance <= r.reorder_point);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'ไม่สามารถดึงข้อมูลยอดคงเหลือได้' });
  }
});

// ---------- คงเหลือแยกตามล็อต (FIFO) ----------
app.get('/api/lots', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT t.lot_code, m.name AS material_name, m.unit, s.name AS supplier_name,
             MIN(t.txn_date) AS received,
             COALESCE(SUM(CASE WHEN t.direction='IN' THEN t.weight ELSE -t.weight END),0) AS remaining
      FROM transactions t
      JOIN materials m ON m.id=t.material_id
      LEFT JOIN suppliers s ON s.id=t.supplier_id
      GROUP BY t.lot_code
      HAVING remaining > 0
      ORDER BY received ASC`).all();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'ไม่สามารถดึงข้อมูลล็อตได้' });
  }
});

// ---------- ประวัติรายการ ----------
app.get('/api/transactions', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT t.id, t.lot_code, t.direction, t.weight, t.txn_date, t.note,
             m.name AS material_name, m.unit, s.name AS supplier_name, t.created_at
      FROM transactions t
      JOIN materials m ON m.id=t.material_id
      LEFT JOIN suppliers s ON s.id=t.supplier_id
      ORDER BY t.id DESC LIMIT 200`).all();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'ไม่สามารถดึงประวัติรายการได้' });
  }
});

// ---------- นำเข้าไฟล์ Excel (แก้ไข: ถอด db.transaction ออก ป้องกัน Error) ----------
app.post('/api/materials/import', upload.single('excel'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'กรุณาแนบไฟล์ Excel' });
  }

  const filePath = req.file.path;

  try {
    const workbook = XLSX.readFile(filePath, { 
      cellDates: true, 
      cellStyles: false, 
      cellFormulas: false,
      sheetRows: 10000 
    });

    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, dateNF: 'yyyy-mm-dd' });

    let insertedCount = 0;
    let receiveCount = 0;

    const checkMat = db.prepare('SELECT id FROM materials WHERE name = ? LIMIT 1');
    const insertMat = db.prepare('INSERT INTO materials (name, spec, unit, reorder_point) VALUES (?, ?, ?, ?)');
    const insertTxn = db.prepare(
      `INSERT INTO transactions (lot_code, material_id, supplier_id, direction, weight, txn_date, note)
       VALUES (?, ?, NULL, 'IN', ?, ?, 'นำเข้าจาก Excel')`
    );

    const dPrefix = `LOT-${todayISO().replace(/-/g, '')}-`;
    let currentSeqRow = db.prepare(
      `SELECT lot_code FROM transactions WHERE lot_code LIKE ? ORDER BY lot_code DESC LIMIT 1`
    ).get(`${dPrefix}%`);

    let seqCounter = 1;
    if (currentSeqRow && currentSeqRow.lot_code) {
      const parts = currentSeqRow.lot_code.split('-');
      const currentSeq = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(currentSeq)) seqCounter = currentSeq + 1;
    }

    // วนลูปบันทึกทีละรายการโดยตรง
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.length === 0) continue;

      // คอลัมน์ C (index 2), D (index 3), E (index 4)
      const rawDate = row[2];
      const rawWeight = row[3];
      const codeName = String(row[4] || '').trim();

      if (!codeName || codeName === 'undefined' || codeName === '') continue;

      const weight = Number(String(rawWeight).replace(/,/g, '')) || 0;
      let txnDate = todayISO();

      if (rawDate) {
        const d = new Date(rawDate);
        if (!isNaN(d.getTime())) txnDate = d.toISOString().slice(0, 10);
      }

      // 1. เช็ก/เพิ่มวัตถุดิบ
      let mat = checkMat.get(codeName);
      if (!mat) {
        const info = insertMat.run(codeName, '', 'kg', 0);
        mat = { id: info.lastInsertRowid };
        insertedCount++;
      }

      // 2. บันทึกเข้าสต็อก
      if (weight > 0) {
        const lotCode = `${dPrefix}${String(seqCounter).padStart(3, '0')}`;
        seqCounter++;
        insertTxn.run(lotCode, mat.id, weight, txnDate);
        receiveCount++;
      }
    }

    // ลบไฟล์ชั่วคราวทิ้ง
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

    res.json({ 
      ok: true, 
      inserted: insertedCount, 
      receiveCount: receiveCount 
    });

  } catch (err) {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    console.error('Import Error:', err);
    res.status(500).json({ error: 'เกิดข้อผิดพลาดในการประมวลผลไฟล์ Excel: ' + err.message });
  }
});

// ---------- Export Excel ----------
app.get('/api/export', async (req, res) => {
  try {
    const wb = XLSX.utils.book_new();
    const mats = db.prepare(`
      SELECT m.name, m.spec, m.unit, m.reorder_point,
        COALESCE(SUM(CASE WHEN t.direction='IN' THEN t.weight ELSE -t.weight END),0) AS balance
      FROM materials m LEFT JOIN transactions t ON t.material_id=m.id
      GROUP BY m.id ORDER BY m.name`).all();

    const ws = XLSX.utils.json_to_sheet(mats);
    XLSX.utils.book_append_sheet(wb, ws, 'คงเหลือ');

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="stock-report-${todayISO()}.xlsx"`);
    res.send(buf);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ error: 'ไม่สามารถส่งออกไฟล์ Excel ได้' });
    }
  }
});

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => console.log(`Stock MVP running: http://localhost:${PORT}`));

process.on('SIGINT', () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
});
