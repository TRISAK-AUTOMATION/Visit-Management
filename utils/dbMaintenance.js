// utils/dbMaintenance.js - สร้าง index ที่ยังไม่มี (ปลอดภัยรันซ้ำได้ ใช้ IF NOT EXISTS)
// เรียกตอนสตาร์ท server: ไม่แตะข้อมูล ไม่แก้โครงสร้างตาราง แค่เพิ่ม index ให้ query ที่ใช้บ่อยเร็วขึ้นเมื่อข้อมูลโตขึ้น
// ถ้า index ใดสร้างไม่ได้ (เช่น ตารางยังไม่มี) จะข้ามไปและแจ้งเตือนใน console โดยไม่ทำให้ server ล้ม
const INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_leave_requests_requester ON leave_requests(requester_id)',
  'CREATE INDEX IF NOT EXISTS idx_leave_requests_status ON leave_requests(status)',
  'CREATE INDEX IF NOT EXISTS idx_ot_requests_requester ON ot_requests(requester_id)',
  'CREATE INDEX IF NOT EXISTS idx_ot_requests_status ON ot_requests(status)',
  'CREATE INDEX IF NOT EXISTS idx_ot_requests_customer ON ot_requests(customer_id)',
  'CREATE INDEX IF NOT EXISTS idx_system_logs_user_created ON system_logs(user_id, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_request_workflows_request ON request_workflows(module, request_id)',
  'CREATE INDEX IF NOT EXISTS idx_request_workflow_states_wf ON request_workflow_states(workflow_id, state_index)',
  'CREATE INDEX IF NOT EXISTS idx_request_workflow_approvers_user ON request_workflow_approvers(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_request_workflow_approvers_state ON request_workflow_approvers(workflow_state_id)',
  'CREATE INDEX IF NOT EXISTS idx_template_state_approvers_user ON template_state_approvers(user_id)'
];

// ตารางที่เพิ่มภายหลัง (ปลอดภัยรันซ้ำได้)
function ensureTables(db) {
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS holidays (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      holiday_date TEXT UNIQUE NOT NULL,   -- YYYY-MM-DD
      name         TEXT NOT NULL,
      created_at   TEXT DEFAULT (datetime('now'))
    )`);
  } catch (err) { console.warn('[db] สร้างตาราง holidays ไม่สำเร็จ:', err.message); }
  // ตำแหน่งงาน + Job Description ของตำแหน่ง (แก้ที่เดียว ทุกคนในตำแหน่งนั้นเห็นตาม)
  // ผูกกับ users.position ด้วย "ชื่อตำแหน่ง" (ข้อมูลเดิมเป็นข้อความอยู่แล้ว ไม่ต้องย้ายข้อมูล)
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS positions (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      name            TEXT UNIQUE NOT NULL,
      department      TEXT DEFAULT '',
      job_description TEXT DEFAULT '',
      created_at      TEXT DEFAULT (datetime('now')),
      updated_at      TEXT DEFAULT (datetime('now'))
    )`);
    // ครั้งแรก: ดึงชื่อตำแหน่งที่พนักงานใช้อยู่แล้วมาเป็นรายการตั้งต้น (ไม่ซ้ำ ไม่ทับของที่มี)
    db.exec(`INSERT OR IGNORE INTO positions (name, department)
             SELECT TRIM(position), MIN(COALESCE(department, '')) FROM users
             WHERE position IS NOT NULL AND TRIM(position) != '' GROUP BY TRIM(position)`);
  } catch (err) { console.warn('[db] สร้างตาราง positions ไม่สำเร็จ:', err.message); }
  // Job Type "Project" (ใช้แยกยอดในรายงานสรุป Visit / Service / Project) เพิ่มครั้งเดียว
  // ถ้า Admin ลบทิ้งภายหลังจะไม่ถูกเพิ่มกลับ (จำไว้ใน system_settings)
  try {
    const done = db.prepare("SELECT 1 FROM system_settings WHERE key = 'seed_job_type_project'").get();
    if (!done) {
      db.transaction(() => {
        const has = db.prepare("SELECT 1 FROM form_options WHERE group_key = 'job_type' AND LOWER(TRIM(value)) = 'project'").get();
        if (!has) {
          // วางไว้ก่อน "อื่นๆ" ถ้ามี ไม่มีก็ต่อท้าย
          const other = db.prepare("SELECT sort_order FROM form_options WHERE group_key = 'job_type' AND value = 'อื่นๆ'").get();
          let at;
          if (other) {
            db.prepare("UPDATE form_options SET sort_order = sort_order + 1 WHERE group_key = 'job_type' AND sort_order >= ?").run(other.sort_order);
            at = other.sort_order;
          } else {
            at = db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 m FROM form_options WHERE group_key = 'job_type'").get().m;
          }
          db.prepare("INSERT INTO form_options (group_key, value, sort_order) VALUES ('job_type', 'Project', ?)").run(at);
        }
        db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('seed_job_type_project', '1')").run();
      })();
    }
  } catch (err) { console.warn('[db] เพิ่ม Job Type Project ไม่สำเร็จ:', err.message); }
  // ปิดสายอนุมัติที่ค้างสถานะ pending ของคำขอที่ถูกยกเลิกไปแล้ว (ข้อมูลจากเวอร์ชันเก่าที่ยกเลิกแล้วไม่ปิด workflow)
  // ถ้าค้างไว้ ผู้อนุมัติในสายนั้นจะถูกนับว่า "เป็นผู้อนุมัติอยู่" และเห็นคำขอของทุกคนได้ (viewScope.canViewAll)
  try {
    const tables = { visit: 'visit_requests', leave: 'leave_requests', ot: 'ot_requests' };
    for (const [m, t] of Object.entries(tables)) {
      db.prepare(`UPDATE request_workflows SET status = 'cancelled'
        WHERE module = ? AND status = 'pending'
          AND request_id IN (SELECT id FROM ${t} WHERE status = 'cancelled')`).run(m);
    }
  } catch (err) { console.warn('[db] ปิดสายอนุมัติที่ค้างไม่สำเร็จ:', err.message); }
}

function ensureIndexes(db) {
  for (const sql of INDEXES) {
    try { db.exec(sql); }
    catch (err) { console.warn('[db] สร้าง index ไม่สำเร็จ (ข้ามไป):', err.message, '-', sql); }
  }
}

// เพิ่มคอลัมน์ที่ยังไม่มี (ปลอดภัยรันซ้ำได้: เช็คก่อนว่ามีหรือยัง ไม่แตะข้อมูลเดิม)
//   customers.level = ระดับลูกค้า (L1 Strategic ... L5 Low Priority) แก้ไขทีหลังได้จากหน้า Customer
const COLUMNS = [
  { table: 'customers', column: 'level', ddl: 'ALTER TABLE customers ADD COLUMN level TEXT' },
  { table: 'customers', column: 'level_updated_at', ddl: 'ALTER TABLE customers ADD COLUMN level_updated_at TEXT' },
  // ข้อมูลพนักงาน: วันเกิด (YYYY-MM-DD) และหน้าที่เพิ่มเติมเฉพาะบุคคล (นอกเหนือจาก JD ของตำแหน่ง)
  { table: 'users', column: 'birth_date', ddl: 'ALTER TABLE users ADD COLUMN birth_date TEXT' },
  { table: 'users', column: 'job_description', ddl: "ALTER TABLE users ADD COLUMN job_description TEXT DEFAULT ''" },
  // ที่อยู่ปัจจุบันของพนักงาน (ข้อมูลส่วนบุคคล: เจ้าตัว/Admin/หัวหน้าที่มีสิทธิ์เท่านั้นที่เห็น)
  { table: 'users', column: 'address', ddl: "ALTER TABLE users ADD COLUMN address TEXT DEFAULT ''" },
  // วันเริ่มงานที่ทราบแค่ เดือน/ปี (เก็บเป็นวันที่ 1 ของเดือน ใช้คำนวณได้ตามปกติ แต่หน้าจอแสดงเป็น "เม.ย. 2550 (ไม่ทราบวันที่)")
  { table: 'users', column: 'start_date_approx', ddl: 'ALTER TABLE users ADD COLUMN start_date_approx INTEGER NOT NULL DEFAULT 0' }
];
function ensureColumns(db) {
  for (const c of COLUMNS) {
    try {
      const has = db.prepare(`PRAGMA table_info(${c.table})`).all().some(r => r.name === c.column);
      if (!has) db.exec(c.ddl);
    } catch (err) { console.warn('[db] เพิ่มคอลัมน์ไม่สำเร็จ (ข้ามไป):', err.message, '-', c.ddl); }
  }
}

module.exports = { ensureIndexes, ensureColumns, ensureTables, INDEXES };
