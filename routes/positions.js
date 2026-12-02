// routes/positions.js - ตำแหน่งงาน + Job Description ของแต่ละตำแหน่ง
// ทุกคนที่ล็อกอินอ่านได้ (ใช้แสดง JD ในหน้าโปรไฟล์) / เพิ่ม-แก้-ลบได้เฉพาะ Admin
// เปลี่ยนชื่อตำแหน่ง = อัปเดตชื่อตำแหน่งของพนักงานทุกคนในตำแหน่งนั้นให้ด้วย (ไม่ต้องแก้ซ้ำทีละคน)
const express = require('express');
const db = require('../db/database');
const { requireAuth, requireRole } = require('./middleware');
const { logAction } = require('../utils/systemLog');

const router = express.Router();

const clean = (v, max) => String(v === undefined || v === null ? '' : v).trim().slice(0, max);

function listPositions() {
  return db.prepare(`
    SELECT p.id, p.name, p.department, p.job_description, p.updated_at,
           (SELECT COUNT(*) FROM users u WHERE TRIM(u.position) = p.name) AS user_count
    FROM positions p ORDER BY p.department, p.name
  `).all();
}

router.get('/', requireAuth, (req, res) => res.json({ positions: listPositions() }));

router.post('/', requireAuth, requireRole('Admin'), (req, res) => {
  const name = clean(req.body.name, 100);
  if (!name) return res.status(400).json({ error: 'กรุณากรอกชื่อตำแหน่ง' });
  if (db.prepare('SELECT 1 FROM positions WHERE LOWER(name) = LOWER(?)').get(name)) return res.status(400).json({ error: 'มีตำแหน่งนี้อยู่แล้ว' });
  db.prepare('INSERT INTO positions (name, department, job_description) VALUES (?, ?, ?)')
    .run(name, clean(req.body.department, 100), clean(req.body.job_description, 5000));
  logAction(req.session.userId, 'add_position', `เพิ่มตำแหน่งงาน: ${name}`);
  res.status(201).json({ positions: listPositions() });
});

router.put('/:id', requireAuth, requireRole('Admin'), (req, res) => {
  const cur = db.prepare('SELECT * FROM positions WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'ไม่พบตำแหน่งนี้' });
  const name = clean(req.body.name, 100);
  if (!name) return res.status(400).json({ error: 'กรุณากรอกชื่อตำแหน่ง' });
  if (db.prepare('SELECT 1 FROM positions WHERE LOWER(name) = LOWER(?) AND id != ?').get(name, cur.id)) {
    return res.status(400).json({ error: 'มีตำแหน่งชื่อนี้อยู่แล้ว' });
  }
  db.transaction(() => {
    db.prepare(`UPDATE positions SET name = ?, department = ?, job_description = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(name, clean(req.body.department, 100), clean(req.body.job_description, 5000), cur.id);
    if (name !== cur.name) db.prepare('UPDATE users SET position = ? WHERE TRIM(position) = ?').run(name, cur.name);
  })();
  logAction(req.session.userId, 'update_position', name !== cur.name ? `แก้ไขตำแหน่งงาน: ${cur.name} -> ${name}` : `แก้ไขตำแหน่งงาน/JD: ${name}`);
  res.json({ positions: listPositions() });
});

// ลบได้เฉพาะตำแหน่งที่ไม่มีพนักงานใช้อยู่ (กันโปรไฟล์ของพนักงานไม่มี JD โดยไม่รู้ตัว)
router.delete('/:id', requireAuth, requireRole('Admin'), (req, res) => {
  const cur = db.prepare('SELECT * FROM positions WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'ไม่พบตำแหน่งนี้' });
  const used = db.prepare('SELECT COUNT(*) c FROM users WHERE TRIM(position) = ?').get(cur.name).c;
  if (used) return res.status(400).json({ error: `ลบไม่ได้ ยังมีพนักงาน ${used} คนอยู่ในตำแหน่ง "${cur.name}" กรุณาย้ายตำแหน่งก่อน` });
  db.prepare('DELETE FROM positions WHERE id = ?').run(cur.id);
  logAction(req.session.userId, 'delete_position', `ลบตำแหน่งงาน: ${cur.name}`);
  res.json({ positions: listPositions() });
});

module.exports = router;
