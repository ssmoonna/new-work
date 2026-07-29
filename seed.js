// seed.js — ใส่ข้อมูลตัวอย่างเริ่มต้น (รันครั้งเดียว: npm run seed)
const db = require('./db');

const mats = [
  ['เม็ดพลาสติก PP', 'PP Homopolymer', 'kg', 500],
  ['เรซินอีพ็อกซี่', 'Epoxy Resin A', 'kg', 100],
  ['ผงสีขาว TiO2', 'Titanium Dioxide', 'kg', 50],
];
const sups = ['บริษัท เอ แมททีเรียล', 'Siam Chemical Co.', 'Global Resin Ltd.'];

const insM = db.prepare('INSERT INTO materials (name,spec,unit,reorder_point) VALUES (?,?,?,?)');
const insS = db.prepare('INSERT INTO suppliers (name) VALUES (?)');

const count = db.prepare('SELECT COUNT(*) c FROM materials').get().c;
if (count === 0) {
  mats.forEach(m => insM.run(...m));
  sups.forEach(s => insS.run(s));
  console.log('ใส่ข้อมูลตัวอย่างเรียบร้อย');
} else {
  console.log('มีข้อมูลอยู่แล้ว ข้ามการ seed');
}
