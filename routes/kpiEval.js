// routes/kpiEval.js - API ระบบประเมิน KPI แบบใหม่ (ดูรายละเอียดหลักการที่ utils/kpiEval.js)
//   หัวข้อ/รอบ: ทุกคนที่ล็อกอินอ่านได้, แก้ไขได้เฉพาะ Admin
//   ผลประเมินรายคน: ดูได้ = เจ้าตัว/Admin/ผู้มีสิทธิ์ดูแลโปรไฟล์ · ประเมินได้ = ผู้มีสิทธิ์ดูแลโปรไฟล์ + พนักงาน Active + รอบยังเปิด
const express = require('express');
const db = require('../db/database');
const { requireAuth, requireRole } = require('./middleware');
const { canEditProfile } = require('../utils/profilePermissions');
const { logAction } = require('../utils/systemLog');
const K = require('../utils/kpiEval');

const router = express.Router();
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const clean = (v, max) => String(v === undefined || v === null ? '' : v).trim().slice(0, max);

const canView = (req, id) => Number(req.session.userId) === Number(id) || req.session.role === 'Admin' || canEditProfile(req.session.userId, id);

// ---------- ค่าคงที่สำหรับหน้าเว็บ ----------
router.get('/meta', requireAuth, (req, res) => {
  res.json({ levels: K.LEVELS, common: K.COMMON, current_round: K.currentRound() });
});

// ---------- หัวข้อประเมิน ----------
function listTopics() {
  return db.prepare(`
    SELECT t.*, (SELECT COUNT(*) FROM kpi_evaluation_items i WHERE i.topic_id = t.id) AS used_count
    FROM kpi_topics t WHERE t.is_active = 1 ORDER BY t.scope, t.sort_order, t.id`).all();
}
router.get('/topics', requireAuth, (req, res) => res.json({ topics: listTopics() }));

function topicBody(b) {
  const name = clean(b.name, 120);
  if (!name) return { error: 'กรุณากรอกชื่อหัวข้อ' };
  const scope = clean(b.scope, 100);
  if (!scope) return { error: 'ไม่ระบุว่าเป็นหัวข้อของแผนกใด' };
  if (scope === K.DEFAULT) return { error: 'หัวข้อทั่วไปถูกรวมเข้าหัวข้อกลางแล้ว กรุณาเพิ่มที่หัวข้อกลาง' };
  const weight = b.weight === undefined || b.weight === '' ? 1 : Number(b.weight);
  if (!(weight > 0 && weight <= 100)) return { error: 'น้ำหนักต้องมากกว่า 0 และไม่เกิน 100' };
  return { v: { name, scope, description: clean(b.description, 500), weight } };
}

router.post('/topics', requireAuth, requireRole('Admin'), (req, res) => {
  const t = topicBody(req.body);
  if (t.error) return res.status(400).json({ error: t.error });
  const n = db.prepare('SELECT COUNT(*) c FROM kpi_topics WHERE scope = ? AND is_active = 1').get(t.v.scope).c;
  if (n >= 12) return res.status(400).json({ error: 'หัวข้อในชุดนี้มีครบ 12 หัวข้อแล้ว (แนะนำไม่เกิน 8 หัวข้อ เพื่อให้ประเมินได้ละเอียด)' });
  const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) m FROM kpi_topics WHERE scope = ?').get(t.v.scope).m;
  db.prepare('INSERT INTO kpi_topics (scope, name, description, weight, sort_order) VALUES (?, ?, ?, ?, ?)')
    .run(t.v.scope, t.v.name, t.v.description, t.v.weight, max + 1);
  logAction(req.session.userId, 'kpi_topic_add', `เพิ่มหัวข้อประเมิน "${t.v.name}" (${t.v.scope})`);
  res.status(201).json({ topics: listTopics() });
});

router.put('/topics/:id', requireAuth, requireRole('Admin'), (req, res) => {
  const cur = db.prepare('SELECT * FROM kpi_topics WHERE id = ? AND is_active = 1').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'ไม่พบหัวข้อนี้' });
  const t = topicBody({ ...req.body, scope: cur.scope });
  if (t.error) return res.status(400).json({ error: t.error });
  db.prepare('UPDATE kpi_topics SET name = ?, description = ?, weight = ? WHERE id = ?').run(t.v.name, t.v.description, t.v.weight, cur.id);
  logAction(req.session.userId, 'kpi_topic_update', `แก้ไขหัวข้อประเมิน "${t.v.name}" (${cur.scope})`);
  res.json({ topics: listTopics() });
});

// เลื่อนลำดับขึ้น/ลง ภายในชุดเดียวกัน
router.post('/topics/:id/move', requireAuth, requireRole('Admin'), (req, res) => {
  const cur = db.prepare('SELECT * FROM kpi_topics WHERE id = ? AND is_active = 1').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'ไม่พบหัวข้อนี้' });
  const list = db.prepare('SELECT id FROM kpi_topics WHERE scope = ? AND is_active = 1 ORDER BY sort_order, id').all(cur.scope).map(r => r.id);
  const i = list.indexOf(cur.id), j = i + (req.body.dir === 'up' ? -1 : 1);
  if (j >= 0 && j < list.length) {
    [list[i], list[j]] = [list[j], list[i]];
    const up = db.prepare('UPDATE kpi_topics SET sort_order = ? WHERE id = ?');
    db.transaction(() => list.forEach((id, k) => up.run(k + 1, id)))();
  }
  res.json({ topics: listTopics() });
});

// ลบ: ถ้าเคยใช้ประเมินแล้ว = เลิกใช้ (เก็บไว้ในประวัติ) / ยังไม่เคยใช้ = ลบจริง
router.delete('/topics/:id', requireAuth, requireRole('Admin'), (req, res) => {
  const cur = db.prepare('SELECT * FROM kpi_topics WHERE id = ? AND is_active = 1').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'ไม่พบหัวข้อนี้' });
  const used = db.prepare('SELECT 1 FROM kpi_evaluation_items WHERE topic_id = ? LIMIT 1').get(cur.id);
  if (used) db.prepare('UPDATE kpi_topics SET is_active = 0 WHERE id = ?').run(cur.id);
  else db.prepare('DELETE FROM kpi_topics WHERE id = ?').run(cur.id);
  logAction(req.session.userId, 'kpi_topic_delete', `ลบหัวข้อประเมิน "${cur.name}" (${cur.scope})`);
  res.json({ topics: listTopics() });
});

// ---------- รอบการประเมิน ----------
function listRounds() {
  const total = db.prepare('SELECT COUNT(*) c FROM users WHERE is_active = 1').get().c;
  return db.prepare(`SELECT r.*, (SELECT COUNT(*) FROM kpi_evaluations e WHERE e.round_id = r.id) AS evaluated FROM kpi_rounds r ORDER BY r.start_date DESC, r.id DESC`)
    .all().map(r => ({ ...r, active_users: total }));
}
router.get('/rounds', requireAuth, (req, res) => res.json({ rounds: listRounds() }));

function roundBody(b) {
  const name = clean(b.name, 60);
  if (!name) return { error: 'กรุณากรอกชื่อรอบ เช่น ไตรมาส 1/2027' };
  if (!DATE_RE.test(b.start_date || '') || !DATE_RE.test(b.end_date || '')) return { error: 'กรุณาระบุวันที่เริ่มและสิ้นสุดของรอบ' };
  if (b.end_date < b.start_date) return { error: 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม' };
  return { v: { name, start_date: b.start_date, end_date: b.end_date } };
}
router.post('/rounds', requireAuth, requireRole('Admin'), (req, res) => {
  const r = roundBody(req.body);
  if (r.error) return res.status(400).json({ error: r.error });
  db.prepare(`INSERT INTO kpi_rounds (name, start_date, end_date, status) VALUES (?, ?, ?, 'open')`).run(r.v.name, r.v.start_date, r.v.end_date);
  logAction(req.session.userId, 'kpi_round_add', `เปิดรอบประเมิน ${r.v.name}`);
  res.status(201).json({ rounds: listRounds() });
});
router.put('/rounds/:id', requireAuth, requireRole('Admin'), (req, res) => {
  const cur = db.prepare('SELECT * FROM kpi_rounds WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'ไม่พบรอบนี้' });
  const r = roundBody({ name: cur.name, start_date: cur.start_date, end_date: cur.end_date, ...req.body });
  if (r.error) return res.status(400).json({ error: r.error });
  const status = req.body.status === 'closed' ? 'closed' : req.body.status === 'open' ? 'open' : cur.status;
  db.prepare('UPDATE kpi_rounds SET name = ?, start_date = ?, end_date = ?, status = ? WHERE id = ?').run(r.v.name, r.v.start_date, r.v.end_date, status, cur.id);
  logAction(req.session.userId, 'kpi_round_update', `${status !== cur.status ? (status === 'closed' ? 'ปิด' : 'เปิด') : 'แก้ไข'}รอบประเมิน ${r.v.name}`);
  res.json({ rounds: listRounds() });
});

// ---------- ผลประเมินรายคน ----------
function autoStats(userId, round) {
  if (!round) return null;
  const a = [userId, round.start_date, round.end_date];
  return {
    visits: db.prepare(`SELECT COUNT(*) c FROM visit_requests WHERE requester_id = ? AND status = 'approved' AND visit_date BETWEEN ? AND ?`).get(...a).c,
    leave_days: db.prepare(`SELECT COALESCE(SUM(duration_days), 0) d FROM leave_requests WHERE requester_id = ? AND status = 'approved' AND date_from BETWEEN ? AND ?`).get(...a).d,
    ot_hours: db.prepare(`SELECT COALESCE(SUM(hours), 0) h FROM ot_requests WHERE requester_id = ? AND status = 'approved' AND ot_date BETWEEN ? AND ?`).get(...a).h
  };
}

router.get('/user/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!canView(req, id)) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ดูข้อมูลนี้' });
  const user = db.prepare('SELECT id, full_name, position, department, avatar_url, is_active FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'ไม่พบพนักงาน' });

  const rounds = db.prepare('SELECT * FROM kpi_rounds ORDER BY start_date DESC, id DESC').all();
  const round = (req.query.round_id && rounds.find(r => r.id === Number(req.query.round_id))) || K.currentRound() || rounds[0] || null;
  const ev = round ? db.prepare('SELECT * FROM kpi_evaluations WHERE round_id = ? AND user_id = ?').get(round.id, id) : null;
  let items;
  let topicChanges = null; // ใบเดิมในรอบที่เปิดอยู่ แต่หัวข้อของแผนกเปลี่ยนไปหลังประเมิน
  const current = () => K.topicsFor(user.department).map(t => ({ topic_id: t.id, name: t.name, description: t.description, scope: t.scope, weight: t.weight, rating: null }));
  if (ev && round.status !== 'open') {
    // รอบปิดแล้ว: แสดงตามที่บันทึกไว้ตอนนั้น
    items = db.prepare('SELECT topic_id, topic_name AS name, weight, rating FROM kpi_evaluation_items WHERE evaluation_id = ? ORDER BY sort_order, id').all(ev.id);
    const desc = db.prepare('SELECT description, scope FROM kpi_topics WHERE id = ?');
    items = items.map(it => ({ ...it, ...(it.topic_id ? desc.get(it.topic_id) : {}) }));
  } else if (ev) {
    // รอบยังเปิด: ใช้หัวข้อชุดปัจจุบัน คะแนนที่เคยให้ไว้ติดมาด้วย หัวข้อที่เพิ่มใหม่รอให้คะแนน
    const saved = db.prepare('SELECT topic_id, topic_name AS name, rating FROM kpi_evaluation_items WHERE evaluation_id = ?').all(ev.id);
    const byId = new Map(saved.filter(s => s.topic_id).map(s => [s.topic_id, s.rating]));
    items = current().map(t => ({ ...t, rating: byId.has(t.topic_id) ? byId.get(t.topic_id) : null, is_new: !byId.has(t.topic_id) }));
    const ids = new Set(items.map(t => t.topic_id));
    const added = items.filter(t => t.is_new).map(t => t.name);
    const removed = saved.filter(s => !s.topic_id || !ids.has(s.topic_id)).map(s => s.name);
    if (added.length || removed.length) topicChanges = { added, removed };
  } else {
    items = current();
  }
  const evaluator = ev && ev.evaluator_id ? db.prepare('SELECT full_name FROM users WHERE id = ?').get(ev.evaluator_id) : null;
  const history = db.prepare(`
    SELECT r.id AS round_id, r.name AS round_name, r.end_date, e.total_score FROM kpi_evaluations e JOIN kpi_rounds r ON r.id = e.round_id
    WHERE e.user_id = ? ORDER BY r.end_date DESC`).all(id);

  res.json({
    user: { ...user, is_active: !!user.is_active },
    rounds, round,
    evaluation: ev ? { ...ev, evaluator_name: evaluator ? evaluator.full_name : '', label: K.scoreLabel(ev.total_score) } : null,
    items,
    levels: K.LEVELS,
    stats: autoStats(id, round),
    history: history.map(h => ({ ...h, label: K.scoreLabel(h.total_score) })),
    topic_changes: topicChanges,
    can_edit: !!round && round.status === 'open' && K.canEvaluate(req.session.userId, id)
  });
});

router.put('/user/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!K.canEvaluate(req.session.userId, id)) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ประเมินพนักงานคนนี้ (หรือพนักงานเป็น Inactive แล้ว)' });
  const round = db.prepare('SELECT * FROM kpi_rounds WHERE id = ?').get(Number(req.body.round_id));
  if (!round) return res.status(400).json({ error: 'ไม่พบรอบการประเมิน' });
  if (round.status !== 'open') return res.status(400).json({ error: `รอบ ${round.name} ปิดแล้ว แก้ไขผลประเมินไม่ได้` });
  const user = db.prepare('SELECT id, full_name, department FROM users WHERE id = ?').get(id);
  const ev = db.prepare('SELECT * FROM kpi_evaluations WHERE round_id = ? AND user_id = ?').get(round.id, id);

  // ชุดหัวข้อ = ชุดปัจจุบันของแผนกเสมอ (บันทึกได้เฉพาะรอบที่เปิดอยู่ — รอบที่ปิดแล้วถูกล็อกตามที่บันทึกไว้)
  // ใบเดิมที่ถูกแก้หลังเพิ่ม/ลบหัวข้อ จะได้ชุดหัวข้อใหม่ตอนบันทึก (หัวข้อใหม่ต้องให้คะแนนก่อน)
  const set = K.topicsFor(user.department).map(t => ({ id: t.id, name: t.name, weight: t.weight }));
  if (!set.length) return res.status(400).json({ error: 'ยังไม่มีหัวข้อประเมินสำหรับแผนกนี้ กรุณาให้ Admin ตั้งค่าก่อน' });
  const ratings = new Map((Array.isArray(req.body.ratings) ? req.body.ratings : []).map(r => [Number(r.topic_id), Number(r.rating)]));
  const items = set.map((t, i) => ({ ...t, rating: ratings.get(Number(t.id)), sort_order: i }));
  const missing = items.find(it => !(Number.isInteger(it.rating) && it.rating >= 1 && it.rating <= 5));
  if (missing) return res.status(400).json({ error: `กรุณาให้คะแนนหัวข้อ "${missing.name}" (1–5)` });
  const total = K.computeTotal(items);
  const comment = clean(req.body.comment, 2000);

  db.transaction(() => {
    let evId = ev && ev.id;
    if (ev) {
      db.prepare(`UPDATE kpi_evaluations SET total_score = ?, comment = ?, evaluator_id = ?, updated_at = datetime('now') WHERE id = ?`).run(total, comment, req.session.userId, ev.id);
      db.prepare('DELETE FROM kpi_evaluation_items WHERE evaluation_id = ?').run(ev.id);
    } else {
      evId = db.prepare('INSERT INTO kpi_evaluations (round_id, user_id, department, evaluator_id, total_score, comment) VALUES (?, ?, ?, ?, ?, ?)')
        .run(round.id, id, user.department || '', req.session.userId, total, comment).lastInsertRowid;
    }
    const ins = db.prepare('INSERT INTO kpi_evaluation_items (evaluation_id, topic_id, topic_name, weight, rating, sort_order) VALUES (?, ?, ?, ?, ?, ?)');
    items.forEach(it => ins.run(evId, it.id || null, it.name, it.weight > 0 ? it.weight : 1, it.rating, it.sort_order));
  })();
  logAction(req.session.userId, 'kpi_evaluate', `ประเมิน KPI ${user.full_name} รอบ ${round.name}: ${Math.round(total)} คะแนน`);
  res.json({ ok: true, total_score: total, label: K.scoreLabel(total) });
});

// ---------- รายงาน KPI ย้อนหลัง (คะแนนแต่ละคน แยกตามรอบ) ----------
// GET /api/kpi-eval/report?from=<round id>&to=<round id>&department=&q=
router.get('/report', requireAuth, (req, res) => {
  try { res.json(require('../utils/kpiReport').build(req.session.userId, req.query)); }
  catch (err) { console.error('[kpi-report]', err.message); res.status(500).json({ error: 'โหลดรายงาน KPI ไม่สำเร็จ' }); }
});
// GET /api/kpi-eval/report/export?format=xlsx|pdf&<ตัวกรองเดียวกัน>
router.get('/report/export', requireAuth, async (req, res) => {
  try {
    const X = require('../utils/reportExport');
    const R = require('../utils/kpiReport').build(req.session.userId, req.query);
    const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
    const columns = [
      { key: 'full_name', label: 'Employee', w: 14, type: 'text' },
      { key: 'department', label: 'Department', w: 8, type: 'text' },
      ...R.rounds.map(r => ({ key: 'r' + r.id, label: r.name, w: 5, type: 'number' })),
      { key: 'avg', label: 'Average', w: 5, type: 'number' },
      { key: 'trend', label: 'Trend', w: 5, type: 'number' }
    ];
    const rows = R.rows.map(x => {
      const o = { full_name: x.full_name + (x.is_active ? '' : ' (Inactive)'), department: x.department, avg: x.avg, trend: x.trend };
      R.rounds.forEach(r => { o['r' + r.id] = x.scores[r.id]; });
      return o;
    });
    const avgRow = { full_name: 'ค่าเฉลี่ย', department: '', _total: true };
    R.rounds.forEach(r => { avgRow['r' + r.id] = R.averages[r.id].avg; });
    rows.push(avgRow);
    const me = db.prepare('SELECT full_name n FROM users WHERE id = ?').get(req.session.userId);
    const meta = [
      ['Rounds', R.rounds.length ? R.rounds[0].name + (R.rounds.length > 1 ? ' - ' + R.rounds[R.rounds.length - 1].name : '') : '-'],
      ['Department', req.query.department || 'ทั้งหมดที่คุณดูแล'],
      ['Score', 'คะแนนรวม เต็ม 100 · ว่าง = ยังไม่ได้ประเมินในรอบนั้น · Trend = รอบล่าสุดเทียบรอบก่อนหน้าที่มีคะแนน'],
      ['Generated By', me ? me.n : ''],
      ['Generated At', X.nowBangkokText()]
    ];
    const title = 'KPI Report';
    const buf = format === 'pdf' ? await X.buildPdf({ title, columns, rows, meta, totals: [] }) : await X.buildXlsx({ title, columns, rows, meta, totals: [] });
    res.setHeader('Content-Type', format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', (format === 'pdf' ? 'inline' : 'attachment') + '; filename="KPI_Report_' + X.nowBangkok().slice(0, 10) + '.' + format + '"');
    res.setHeader('Cache-Control', 'no-store');
    logAction(req.session.userId, 'export_report', 'kpi ' + format + ' rows=' + R.rows.length);
    res.send(buf);
  } catch (err) { console.error('[kpi-report]', err.message); res.status(500).json({ error: 'สร้างไฟล์รายงาน KPI ไม่สำเร็จ' }); }
});

// DELETE /api/kpi-eval/user/:id?round_id=  ลบผลประเมินของคนนี้ในรอบนี้ (กลับเป็น "ยังไม่ได้ประเมิน")
// สิทธิ์เดียวกับการประเมิน (หัวหน้าที่ดูแล / Admin) และลบได้เฉพาะรอบที่ยังเปิด — รอบที่ปิดแล้วเป็นประวัติ ห้ามลบ
router.delete('/user/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!K.canEvaluate(req.session.userId, id)) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ลบผลประเมินของพนักงานคนนี้' });
  const round = db.prepare('SELECT * FROM kpi_rounds WHERE id = ?').get(Number(req.query.round_id));
  if (!round) return res.status(400).json({ error: 'ไม่พบรอบการประเมิน' });
  if (round.status !== 'open') return res.status(400).json({ error: `รอบ ${round.name} ปิดแล้ว ลบผลประเมินไม่ได้` });
  const ev = db.prepare('SELECT id, total_score FROM kpi_evaluations WHERE round_id = ? AND user_id = ?').get(round.id, id);
  if (!ev) return res.status(404).json({ error: 'ไม่พบผลประเมินในรอบนี้ (อาจถูกลบไปแล้ว)' });
  const user = db.prepare('SELECT full_name FROM users WHERE id = ?').get(id);
  db.transaction(() => {
    db.prepare('DELETE FROM kpi_evaluation_items WHERE evaluation_id = ?').run(ev.id);
    db.prepare('DELETE FROM kpi_evaluations WHERE id = ?').run(ev.id);
  })();
  logAction(req.session.userId, 'kpi_evaluation_delete', `ลบผลประเมิน KPI ${user ? user.full_name : '#' + id} รอบ ${round.name} (เดิม ${Math.round(ev.total_score)} คะแนน)`);
  res.json({ ok: true });
});

module.exports = router;
