// utils/kpiReport.js - รายงาน KPI ย้อนหลัง: คะแนนรวมของแต่ละคน แยกตามรอบ (คนละแถว รอบละคอลัมน์)
// เห็นเฉพาะคนที่ผู้ดูมีสิทธิ์ประเมิน (canEditProfile: Admin = ทุกคน, หัวหน้า = แผนกที่ดูแล, สิทธิ์พิเศษที่ Admin มอบ)
// คะแนนมาจาก kpi_evaluations ที่บันทึกไว้ (รอบที่ปิดแล้วถูกล็อก จึงเป็นประวัติที่เชื่อถือได้)
const db = require('../db/database');
const { canEditProfile } = require('./profilePermissions');

const MAX_ROUNDS = 12;
const round1 = (v) => Math.round(v * 10) / 10;

function allRounds() {
  return db.prepare('SELECT id, name, start_date, end_date, status FROM kpi_rounds ORDER BY start_date, id').all();
}

// q: { from, to (round id), department, q (ค้นหาชื่อ), all ('1' = รวมคนที่ยังไม่มีคะแนนในช่วงนี้) }
function build(viewerId, q = {}) {
  const rounds = allRounds();
  if (!rounds.length) return { rounds: [], all_rounds: [], rows: [], averages: {}, departments: [] };

  // ช่วงรอบ: ค่าเริ่มต้น = 4 รอบล่าสุด
  const idx = (id) => rounds.findIndex(r => r.id === Number(id));
  let to = idx(q.to); if (to < 0) to = rounds.length - 1;
  let from = idx(q.from); if (from < 0) from = Math.max(0, to - 3);
  if (from > to) [from, to] = [to, from];
  if (to - from + 1 > MAX_ROUNDS) from = to - MAX_ROUNDS + 1;
  const shown = rounds.slice(from, to + 1);
  const ids = shown.map(r => r.id);

  const scores = db.prepare(`SELECT user_id, round_id, total_score FROM kpi_evaluations WHERE round_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  const byUser = new Map();
  scores.forEach(s => { if (!byUser.has(s.user_id)) byUser.set(s.user_id, {}); byUser.get(s.user_id)[s.round_id] = round1(s.total_score); });

  // คนที่ผู้ดูมีสิทธิ์: Active ทุกคน + Inactive ที่มีคะแนนในช่วงที่เลือก (ประวัติไม่หายเมื่อลาออก)
  const people = db.prepare('SELECT id, full_name, department, position, is_active FROM users WHERE id != ? ORDER BY full_name').all(viewerId)
    .filter(u => (u.is_active || byUser.has(u.id)) && canEditProfile(viewerId, u.id));
  const departments = [...new Set(people.map(u => u.department || '').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));

  let rows = people;
  if (q.department) rows = rows.filter(u => (u.department || '') === q.department);
  if (q.q) { const k = String(q.q).toLowerCase(); rows = rows.filter(u => [u.full_name, u.position].some(v => (v || '').toLowerCase().includes(k))); }

  rows = rows.map(u => {
    const sc = byUser.get(u.id) || {};
    const seq = ids.map(id => sc[id]).filter(v => v !== undefined);
    const trend = seq.length >= 2 ? round1(seq[seq.length - 1] - seq[seq.length - 2]) : null;
    const avg = seq.length ? round1(seq.reduce((a, b) => a + b, 0) / seq.length) : null;
    return { id: u.id, full_name: u.full_name, department: u.department || '', position: u.position || '', is_active: !!u.is_active, scores: sc, trend, avg, evaluated: seq.length };
  });
  const total = rows.length; // จำนวนคนทั้งหมดตามตัวกรอง (รวมคนที่ยังไม่มีคะแนน)
  if (String(q.all) !== '1') rows = rows.filter(r => r.evaluated > 0);
  rows.sort((a, b) => (a.department || '~').localeCompare(b.department || '~', 'th') || a.full_name.localeCompare(b.full_name, 'th'));

  // ค่าเฉลี่ยต่อรอบ (เฉพาะคนที่ถูกประเมินในรอบนั้น) + จำนวนที่ประเมิน/ทั้งหมด
  const averages = {};
  shown.forEach(r => {
    const v = rows.map(x => x.scores[r.id]).filter(s => s !== undefined);
    averages[r.id] = { avg: v.length ? round1(v.reduce((a, b) => a + b, 0) / v.length) : null, count: v.length };
  });
  return { rounds: shown, all_rounds: rounds, rows, total_people: total, averages, departments, range: { from: shown[0].id, to: shown[shown.length - 1].id } };
}

module.exports = { build, MAX_ROUNDS };
