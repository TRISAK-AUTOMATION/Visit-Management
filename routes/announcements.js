// routes/announcements.js - ประกาศ (ป๊อปอัปตอนเข้าระบบ) + สรุป "วันนี้ใครลา / ใครไป Visit ที่ไหน"
// - Admin สร้าง/แก้/ปิด/ลบประกาศ (หัวข้อ + ข้อความ + รูปแนบ + ช่วงวันที่แสดง)
// - ผู้ใช้แต่ละคนเห็นประกาศแต่ละอันครั้งเดียว (จำใน announcement_reads) — Admin กด "แสดงซ้ำให้ทุกคน" ได้
// - สรุปประจำวันขึ้นวันละครั้งต่อคน (จำใน daily_summary_seen) เปิด/ปิดได้ที่หน้าจัดการประกาศ
// - ความเป็นส่วนตัว: สรุปวันนี้ไม่แสดงเหตุผลการลา และไม่แสดงประเภทการลา (เว้นแต่ Admin เปิด "แสดงประเภทการลา")
const express = require('express');
const db = require('../db/database');
const { requireAuth, requireRole } = require('./middleware');
const { logAction } = require('../utils/systemLog');

const router = express.Router();

db.exec(`
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  image TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  starts_on TEXT,
  ends_on TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (announcement_id, user_id)
);
CREATE TABLE IF NOT EXISTS daily_summary_seen (
  user_id INTEGER NOT NULL, day TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);
`);
db.prepare(`INSERT OR IGNORE INTO system_settings (key, value) VALUES ('ann_daily_summary', '1')`).run();
db.prepare(`INSERT OR IGNORE INTO system_settings (key, value) VALUES ('ann_show_leave_type', '0')`).run();

const setting = (k) => (db.prepare('SELECT value FROM system_settings WHERE key = ?').get(k) || {}).value;
const today = () => db.prepare(`SELECT date('now','localtime') AS d`).get().d;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MODE_TH = { full_day: 'เต็มวัน', half_day_morning: 'ครึ่งวันเช้า', half_day_afternoon: 'ครึ่งวันบ่าย' };

// ใครลา / ใครไป Visit วันนี้ (เฉพาะที่อนุมัติแล้ว)
function todaySummary() {
  const d = today();
  const showType = setting('ann_show_leave_type') === '1';
  const leaves = db.prepare(`
    SELECT u.full_name AS name, u.department, l.leave_type, l.leave_mode, l.date_from, l.date_to, l.time_from, l.time_to
    FROM leave_requests l JOIN users u ON u.id = l.requester_id
    WHERE l.status = 'approved' AND l.date_from <= ? AND COALESCE(NULLIF(l.date_to, ''), l.date_from) >= ?
    ORDER BY u.full_name
  `).all(d, d).map(l => ({
    name: l.name, department: l.department || '',
    what: showType ? l.leave_type : 'ลา',
    when: l.leave_mode === 'hours' ? `${l.time_from} - ${l.time_to} น.` : (MODE_TH[l.leave_mode] || 'เต็มวัน'),
    until: l.date_to && l.date_to !== l.date_from && l.date_to !== d ? l.date_to : null
  }));
  const visits = db.prepare(`
    SELECT u.full_name AS name, u.department, c.name AS customer, vr.location, vr.time_from, vr.time_to, vr.participants
    FROM visit_requests vr JOIN users u ON u.id = vr.requester_id LEFT JOIN customers c ON c.id = vr.customer_id
    WHERE vr.status = 'approved' AND vr.visit_date = ?
    ORDER BY vr.time_from, u.full_name
  `).all(d).map(v => {
    let with_ = '';
    try { const p = JSON.parse(v.participants || '[]'); if (Array.isArray(p)) with_ = p.map(x => (typeof x === 'string' ? x : x && (x.name || x.full_name))).filter(Boolean).join(', '); }
    catch { with_ = String(v.participants || ''); }
    return { name: v.name, department: v.department || '', customer: v.customer || '-', location: v.location || '', when: v.time_from ? `${v.time_from}${v.time_to ? ' - ' + v.time_to : ''} น.` : '', with: with_ };
  });
  return { date: d, leaves, visits };
}

const activeWhere = `a.is_active = 1 AND (a.starts_on IS NULL OR a.starts_on = '' OR a.starts_on <= date('now','localtime'))
  AND (a.ends_on IS NULL OR a.ends_on = '' OR a.ends_on >= date('now','localtime'))`;

// ---------- ผู้ใช้ทุกคน ----------
// สิ่งที่ต้องขึ้นป๊อปอัปตอนนี้: ประกาศที่ยังไม่เคยเห็น + สรุปวันนี้ (ถ้ายังไม่เห็นวันนี้)
router.get('/popup', requireAuth, (req, res) => {
  const uid = req.session.userId;
  const announcements = db.prepare(`
    SELECT a.id, a.title, a.body, a.image, a.created_at FROM announcements a
    WHERE ${activeWhere} AND NOT EXISTS (SELECT 1 FROM announcement_reads r WHERE r.announcement_id = a.id AND r.user_id = ?)
    ORDER BY a.id DESC LIMIT 10
  `).all(uid);
  let summary = null;
  if (setting('ann_daily_summary') === '1' && !db.prepare('SELECT 1 FROM daily_summary_seen WHERE user_id = ? AND day = ?').get(uid, today())) {
    const s = todaySummary();
    if (s.leaves.length || s.visits.length) summary = s;
  }
  res.json({ announcements, summary });
});

// ปิดป๊อปอัป = ถือว่าเห็นแล้ว
router.post('/popup/seen', requireAuth, (req, res) => {
  const uid = req.session.userId;
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger).slice(0, 50);
  const mark = db.prepare('INSERT OR IGNORE INTO announcement_reads (announcement_id, user_id) VALUES (?, ?)');
  db.transaction(() => {
    ids.forEach(id => mark.run(id, uid));
    if (req.body.summary) db.prepare('INSERT OR IGNORE INTO daily_summary_seen (user_id, day) VALUES (?, ?)').run(uid, today());
  })();
  db.prepare(`DELETE FROM daily_summary_seen WHERE day < date('now','localtime','-30 days')`).run();
  res.json({ ok: true });
});

// ดูประกาศที่ยังแสดงอยู่ทั้งหมด + สรุปวันนี้ (เปิดดูย้อนหลังได้ทุกเมื่อ)
router.get('/current', requireAuth, (req, res) => {
  const announcements = db.prepare(`SELECT a.id, a.title, a.body, a.image, a.created_at FROM announcements a WHERE ${activeWhere} ORDER BY a.id DESC LIMIT 20`).all();
  res.json({ announcements, summary: setting('ann_daily_summary') === '1' ? todaySummary() : null });
});

// ---------- Admin ----------
const validate = (b) => {
  const title = String(b.title || '').trim();
  if (!title) return { error: 'กรุณาใส่หัวข้อประกาศ' };
  if (title.length > 200) return { error: 'หัวข้อยาวเกินไป (ไม่เกิน 200 ตัวอักษร)' };
  const body = String(b.body || '');
  if (body.length > 5000) return { error: 'ข้อความยาวเกินไป (ไม่เกิน 5,000 ตัวอักษร)' };
  const image = b.image ? String(b.image) : null;
  if (image && (!/^data:image\/(png|jpe?g|gif|webp);base64,/.test(image) || image.length > 6_000_000)) return { error: 'รูปไม่ถูกต้องหรือใหญ่เกินไป (ไม่เกิน 4MB)' };
  const starts_on = b.starts_on || null, ends_on = b.ends_on || null;
  if ((starts_on && !DATE_RE.test(starts_on)) || (ends_on && !DATE_RE.test(ends_on))) return { error: 'รูปแบบวันที่ไม่ถูกต้อง' };
  if (starts_on && ends_on && ends_on < starts_on) return { error: 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม' };
  return { title, body, image, starts_on, ends_on, is_active: b.is_active === false || b.is_active === 0 ? 0 : 1 };
};

router.get('/', requireAuth, requireRole('Admin'), (req, res) => {
  const total = db.prepare('SELECT COUNT(*) c FROM users WHERE is_active = 1').get().c;
  const rows = db.prepare(`
    SELECT a.*, u.full_name AS created_by_name,
           (SELECT COUNT(*) FROM announcement_reads r JOIN users x ON x.id = r.user_id AND x.is_active = 1 WHERE r.announcement_id = a.id) AS seen_count
    FROM announcements a LEFT JOIN users u ON u.id = a.created_by ORDER BY a.id DESC
  `).all();
  res.json({ announcements: rows, active_users: total, settings: { daily_summary: setting('ann_daily_summary') === '1', show_leave_type: setting('ann_show_leave_type') === '1' } });
});

router.post('/', requireAuth, requireRole('Admin'), (req, res) => {
  const v = validate(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const info = db.prepare(`INSERT INTO announcements (title, body, image, is_active, starts_on, ends_on, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(v.title, v.body, v.image, v.is_active, v.starts_on, v.ends_on, req.session.userId);
  logAction(req.session.userId, 'create_announcement', `สร้างประกาศ "${v.title}"`);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put('/:id', requireAuth, requireRole('Admin'), (req, res) => {
  const v = validate(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  const r = db.prepare(`UPDATE announcements SET title = ?, body = ?, image = ?, is_active = ?, starts_on = ?, ends_on = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .run(v.title, v.body, v.image, v.is_active, v.starts_on, v.ends_on, req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'ไม่พบประกาศ' });
  logAction(req.session.userId, 'update_announcement', `แก้ไขประกาศ #${req.params.id} "${v.title}"`);
  res.json({ ok: true });
});

// แสดงซ้ำให้ทุกคน (ล้างประวัติว่าใครเห็นแล้ว) — ใช้เมื่อแก้เนื้อหาสำคัญแล้วอยากให้ทุกคนเห็นอีกรอบ
router.post('/:id/reshow', requireAuth, requireRole('Admin'), (req, res) => {
  db.prepare('DELETE FROM announcement_reads WHERE announcement_id = ?').run(req.params.id);
  logAction(req.session.userId, 'reshow_announcement', `ให้ประกาศ #${req.params.id} แสดงซ้ำให้ทุกคน`);
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, requireRole('Admin'), (req, res) => {
  db.transaction(() => {
    db.prepare('DELETE FROM announcement_reads WHERE announcement_id = ?').run(req.params.id);
    db.prepare('DELETE FROM announcements WHERE id = ?').run(req.params.id);
  })();
  logAction(req.session.userId, 'delete_announcement', `ลบประกาศ #${req.params.id}`);
  res.json({ ok: true });
});

router.put('/settings/all', requireAuth, requireRole('Admin'), (req, res) => {
  const up = db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  if (req.body.daily_summary !== undefined) up.run('ann_daily_summary', req.body.daily_summary ? '1' : '0');
  if (req.body.show_leave_type !== undefined) up.run('ann_show_leave_type', req.body.show_leave_type ? '1' : '0');
  res.json({ ok: true });
});

module.exports = router;
