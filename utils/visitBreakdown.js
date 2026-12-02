// utils/visitBreakdown.js - สรุปจำนวน Visit แยกประเภท (Visit / Service / Project) รายบริษัท หรือ รายพนักงาน
// นิยามที่ตกลงกับผู้ใช้:
//   - Project = Job Type "Project", Service = Job Type "ติดตั้ง/บริการ", Visit = Job Type อื่นทั้งหมด
//   - นับเข้ายอด (Visit/Service/Project/Total) เฉพาะใบที่ "แจ้งเสร็จแล้ว" (status approved + completed_at)
//   - "รอแจ้งเสร็จ" = อนุมัติแล้วแต่ยังไม่แจ้งเสร็จ แสดงแยก ไม่รวมใน Total
//   - รายพนักงาน นับเฉพาะผู้สร้างคำขอ (requester) ยอดรวมจึงไม่ซ้ำ
//   - ช่วงวันที่ อิงวันที่ไป Visit (visit_date)
// สิทธิ์: Approver/Admin เห็นทุกคน, พนักงานทั่วไปเห็นเฉพาะใบที่ตัวเองเป็นผู้ขอ (บังคับที่นี่ ไม่เชื่อค่าจาก Frontend)
const db = require('../db/database');

const SERVICE = 'ติดตั้ง/บริการ';
const PROJECT = 'project'; // เทียบแบบไม่สนตัวพิมพ์เล็ก/ใหญ่
const CATS = ['visit', 'service', 'project'];

const CAT_EXPR = `CASE WHEN LOWER(TRIM(COALESCE(vr.job_type, ''))) = @project THEN 'project'
                       WHEN TRIM(COALESCE(vr.job_type, '')) = @service THEN 'service' ELSE 'visit' END`;
const DONE = `vr.completed_at IS NOT NULL`;

const BY = {
  company: {
    key: 'vr.customer_id',
    join: 'JOIN customers c ON c.id = vr.customer_id',
    select: `vr.customer_id AS id, c.name AS name, c.code AS code, c.level AS level`,
    group: 'vr.customer_id'
  },
  employee: {
    key: 'vr.requester_id',
    join: 'JOIN users u ON u.id = vr.requester_id',
    select: `vr.requester_id AS id, u.full_name AS name, u.department AS department`,
    group: 'vr.requester_id'
  }
};

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

// ตรวจ/แปลงค่าจาก query string -> { by, from, to, ids } หรือ { error }
function parse(q) {
  const by = q.by === 'employee' ? 'employee' : q.by === 'company' ? 'company' : null;
  if (!by) return { error: 'ไม่พบประเภทรายงาน (company / employee)' };
  const from = q.from || '', to = q.to || '';
  if ((from && !isDate(from)) || (to && !isDate(to))) return { error: 'รูปแบบวันที่ไม่ถูกต้อง' };
  if (from && to && from > to) return { error: 'วันที่เริ่มต้นต้องไม่มากกว่าวันที่สิ้นสุด' };
  const ids = [...new Set(String(q.ids || '').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number))];
  if (ids.length > 500) return { error: 'เลือกได้ไม่เกิน 500 รายการ' };
  return { by, from, to, ids };
}

// เงื่อนไขร่วม: อนุมัติแล้ว (ทั้งเสร็จและยังไม่แจ้งเสร็จ) + ช่วงวันที่ + สิทธิ์ + รายการที่เลือก
function where(p, sc) {
  const conds = [`vr.status = 'approved'`];
  const params = { project: PROJECT, service: SERVICE };
  if (p.from) { conds.push('vr.visit_date >= @from'); params.from = p.from; }
  if (p.to) { conds.push('vr.visit_date <= @to'); params.to = p.to; }
  if (!sc.mgr) { conds.push('vr.requester_id = @me'); params.me = sc.userId; }
  if (p.ids.length) {
    const names = p.ids.map((id, i) => { params['id' + i] = id; return '@id' + i; });
    conds.push(`${BY[p.by].key} IN (${names.join(',')})`);
  }
  return { sql: 'WHERE ' + conds.join(' AND '), params };
}

const blankRow = (r) => ({ ...r, visit: 0, service: 0, project: 0, total: 0, pending: 0 });

function breakdown(p, sc) {
  const d = BY[p.by];
  const w = where(p, sc);
  const rows = db.prepare(`
    SELECT ${d.select},
           SUM(CASE WHEN ${DONE} AND ${CAT_EXPR} = 'visit' THEN 1 ELSE 0 END)   AS visit,
           SUM(CASE WHEN ${DONE} AND ${CAT_EXPR} = 'service' THEN 1 ELSE 0 END) AS service,
           SUM(CASE WHEN ${DONE} AND ${CAT_EXPR} = 'project' THEN 1 ELSE 0 END) AS project,
           SUM(CASE WHEN ${DONE} THEN 1 ELSE 0 END)                             AS total,
           SUM(CASE WHEN ${DONE} THEN 0 ELSE 1 END)                             AS pending
    FROM visit_requests vr ${d.join}
    ${w.sql}
    GROUP BY ${d.group}`).all(w.params);

  // รายการที่ผู้ใช้เลือกแต่ไม่มี Visit ในช่วงนี้ -> แสดงเป็นแถว 0 (จะได้รู้ว่าไม่มี ไม่ใช่หายไป)
  if (p.ids.length) {
    const have = new Set(rows.map((r) => r.id));
    const miss = p.ids.filter((id) => !have.has(id));
    if (miss.length) {
      const ph = miss.map(() => '?').join(',');
      const extra = p.by === 'company'
        ? db.prepare(`SELECT id, name, code, level FROM customers WHERE id IN (${ph})`).all(...miss)
        : db.prepare(`SELECT id, full_name AS name, department FROM users WHERE id IN (${ph})`).all(...miss)
          .filter((u) => sc.mgr || u.id === sc.userId);
      extra.forEach((r) => rows.push(blankRow(r)));
    }
  }

  rows.sort((a, b) => b.total - a.total || b.pending - a.pending || String(a.name || '').localeCompare(String(b.name || ''), 'th'));
  const totals = { count: rows.length, visit: 0, service: 0, project: 0, total: 0, pending: 0 };
  rows.forEach((r) => { CATS.concat(['total', 'pending']).forEach((k) => { totals[k] += r[k] || 0; }); });
  return { rows, totals };
}

// รายการ Visit ที่อยู่เบื้องหลังตัวเลขในตาราง (กดตัวเลขเพื่อดู) cat = visit|service|project|total|pending ; id ว่าง = ทุกแถวที่เลือก
function visits(p, sc, { id, cat }) {
  const d = BY[p.by];
  const q = { ...p, ids: id ? [id] : p.ids };
  const w = where(q, sc);
  if (CATS.includes(cat)) w.sql += ` AND ${DONE} AND ${CAT_EXPR} = '${cat}'`; // cat มาจาก allowlist ด้านบนเท่านั้น
  else if (cat === 'pending') w.sql += ` AND NOT (${DONE})`;
  else w.sql += ` AND ${DONE}`;
  return db.prepare(`
    SELECT vr.id, vr.code, vr.visit_date, vr.job_type, u2.full_name AS employee, c2.name AS customer,
           CASE WHEN ${DONE} THEN 'completed' ELSE 'approved' END AS status
    FROM visit_requests vr
    JOIN users u2 ON u2.id = vr.requester_id
    LEFT JOIN customers c2 ON c2.id = vr.customer_id
    ${d.join}
    ${w.sql}
    ORDER BY vr.visit_date DESC, vr.id DESC LIMIT 500`).all(w.params);
}

// ตัวเลือกสำหรับช่องเลือกหลายรายการ
function pickerOptions(sc) {
  const own = sc.mgr ? '' : 'AND vr.requester_id = @me';
  const companies = db.prepare(`
    SELECT c.id, c.name, c.code, c.level, COUNT(*) AS n
    FROM visit_requests vr JOIN customers c ON c.id = vr.customer_id
    WHERE vr.status = 'approved' ${own}
    GROUP BY c.id ORDER BY c.name`).all(sc.mgr ? {} : { me: sc.userId });
  const employees = sc.mgr
    ? db.prepare(`SELECT id, full_name AS name, department FROM users WHERE is_active = 1
                  OR id IN (SELECT requester_id FROM visit_requests WHERE status = 'approved') ORDER BY full_name`).all()
    : db.prepare(`SELECT id, full_name AS name, department FROM users WHERE id = ?`).all(sc.userId);
  return { companies, employees };
}

module.exports = { parse, breakdown, visits, pickerOptions, SERVICE, CATS };
