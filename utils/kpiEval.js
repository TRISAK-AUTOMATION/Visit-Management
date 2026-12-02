// utils/kpiEval.js - ระบบประเมิน KPI แบบใหม่: หัวข้อแยกตามแผนก + ให้คะแนน 1–5 + รอบการประเมิน
//
// หัวข้อ (kpi_topics.scope):
//   '__common__'  = หัวข้อกลาง ใช้กับทุกแผนก
//   '__default__' = (เลิกใช้แล้ว) เดิมเป็นหัวข้อสำรองของแผนกที่ยังไม่มีหัวข้อเฉพาะ — ย้ายรวมเข้าหัวข้อกลางอัตโนมัติตอนสตาร์ท
//   '<ชื่อแผนก>'   = หัวข้อเฉพาะแผนกนั้น
// ลบหัวข้อที่เคยถูกใช้ประเมินแล้ว = "เลิกใช้" (is_active = 0) ไม่ลบจริง
// ผลประเมินเก็บสำเนาชื่อ/น้ำหนักหัวข้อไว้ในแต่ละใบ (kpi_evaluation_items) -> แก้/ลบหัวข้อทีหลัง ประวัติเดิมไม่เพี้ยน
//
// คะแนนรวม (เต็ม 100) = ค่าเฉลี่ยถ่วงน้ำหนักของ (ระดับ 1–5 × 20); น้ำหนักเป็นค่าสัมพัทธ์ (ทุกหัวข้อ = 1 คือเท่ากัน)
const db = require('../db/database');
const { canEditProfile } = require('./profilePermissions');

const COMMON = '__common__';
const DEFAULT = '__default__';

const LEVELS = [
  { value: 1, label: 'ต้องปรับปรุง', desc: 'ต่ำกว่าเป้าหมายมาก' },
  { value: 2, label: 'ต่ำกว่าเป้าหมาย', desc: 'ยังไม่ถึงเป้าหมาย' },
  { value: 3, label: 'ตามเป้าหมาย', desc: 'ทำได้ตามที่คาดหวัง' },
  { value: 4, label: 'ดี', desc: 'เกินเป้าหมาย' },
  { value: 5, label: 'ดีเยี่ยม', desc: 'เกินเป้าหมายชัดเจน เป็นแบบอย่างได้' }
];

function scoreLabel(score) {
  if (score === null || score === undefined) return 'ยังไม่ประเมิน';
  if (score >= 90) return 'ดีเยี่ยม';
  if (score >= 75) return 'ดี';
  if (score >= 60) return 'ตามเป้าหมาย';
  if (score >= 40) return 'ต่ำกว่าเป้าหมาย';
  return 'ต้องปรับปรุง';
}

function todayBangkok() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function quarterOf(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  const q = Math.floor((m - 1) / 3) + 1;
  const sm = (q - 1) * 3 + 1, em = sm + 2;
  const last = new Date(Date.UTC(y, em, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  return { name: `ไตรมาส ${q}/${y}`, start_date: `${y}-${pad(sm)}-01`, end_date: `${y}-${pad(em)}-${pad(last)}` };
}

const SEED_TOPICS = [
  [COMMON, 'การมาทำงาน', 'มาตรงเวลา ไม่ขาดงาน และลาตามระเบียบ'],
  [COMMON, 'ระเบียบวินัย', 'ปฏิบัติตามกฎระเบียบและนโยบายบริษัท'],
  [COMMON, 'การทำงานเป็นทีม', 'ประสานงาน ช่วยเหลือเพื่อนร่วมงาน และสื่อสารได้ดี'],
  [COMMON, 'ผลงานตามหน้าที่', 'ผลงานตามหน้าที่ความรับผิดชอบของตำแหน่ง'],
  [COMMON, 'ความรับผิดชอบ', 'ทำงานที่ได้รับมอบหมายครบถ้วน ตรงเวลา'],
  ['Sales', 'ยอดขายเทียบเป้า', 'ยอดขายจริงเทียบกับเป้าหมายของรอบ'],
  ['Sales', 'จำนวน Visit ลูกค้า', 'ความสม่ำเสมอในการเข้าพบลูกค้า (ดูจำนวน Visit ประกอบ)'],
  ['Sales', 'ลูกค้าใหม่', 'จำนวนและคุณภาพของลูกค้าใหม่ที่หาได้'],
  ['Sales', 'ติดตามใบเสนอราคา', 'ติดตามใบเสนอราคาจนปิดการขายหรือได้ข้อสรุป'],
  ['Engineer', 'งานเสร็จตามกำหนด', 'งานติดตั้ง/ซ่อมเสร็จตามแผนที่ตกลงกับลูกค้า'],
  ['Engineer', 'คุณภาพงาน', 'งานถูกต้อง ไม่ต้องกลับไปแก้ซ้ำ'],
  ['Engineer', 'ความปลอดภัยหน้างาน', 'ปฏิบัติตามมาตรฐานความปลอดภัย ไม่มีอุบัติเหตุ'],
  ['Engineer', 'รายงานหลังติดตั้ง/ซ่อม', 'ส่งรายงานหน้างานครบถ้วนและตรงเวลา'],
  ['บัญชี/Accounting', 'ปิดบัญชีตรงเวลา', 'ปิดงบ/งานบัญชีตามกำหนด'],
  ['บัญชี/Accounting', 'ความถูกต้องของเอกสาร', 'เอกสารบัญชีและภาษีถูกต้อง ไม่ต้องแก้ไข'],
  ['Purchase', 'จัดซื้อทันกำหนด', 'สินค้า/วัสดุมาถึงทันตามที่ต้องการใช้'],
  ['Purchase', 'ต้นทุนที่ประหยัดได้', 'ต่อรองราคาและเงื่อนไขได้ดี']
];

// สร้างตาราง + ข้อมูลตั้งต้น (ปลอดภัยรันซ้ำได้) — เรียกตอนสตาร์ท server
function ensureSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS kpi_topics (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      scope       TEXT NOT NULL,
      name        TEXT NOT NULL,
      description TEXT DEFAULT '',
      weight      REAL NOT NULL DEFAULT 1,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      is_active   INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS kpi_rounds (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date   TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'open',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS kpi_evaluations (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      round_id     INTEGER NOT NULL REFERENCES kpi_rounds(id),
      user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      department   TEXT DEFAULT '',
      evaluator_id INTEGER REFERENCES users(id),
      total_score  REAL NOT NULL DEFAULT 0,
      comment      TEXT DEFAULT '',
      created_at   TEXT DEFAULT (datetime('now')),
      updated_at   TEXT DEFAULT (datetime('now')),
      UNIQUE (round_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS kpi_evaluation_items (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      evaluation_id INTEGER NOT NULL REFERENCES kpi_evaluations(id) ON DELETE CASCADE,
      topic_id      INTEGER,
      topic_name    TEXT NOT NULL,
      weight        REAL NOT NULL DEFAULT 1,
      rating        INTEGER NOT NULL,
      sort_order    INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_kpi_eval_user ON kpi_evaluations(user_id);
    CREATE INDEX IF NOT EXISTS idx_kpi_items_eval ON kpi_evaluation_items(evaluation_id);
  `);
  if (!db.prepare('SELECT 1 FROM kpi_topics LIMIT 1').get()) {
    const ins = db.prepare('INSERT INTO kpi_topics (scope, name, description, sort_order) VALUES (?, ?, ?, ?)');
    db.transaction(() => SEED_TOPICS.forEach(([scope, name, desc], i) => ins.run(scope, name, desc, i + 1)))();
  }
  // รวมหัวข้อทั่วไป (__default__) เข้าหัวข้อกลาง ต่อท้ายลำดับเดิม (รันซ้ำได้ ถ้าไม่มีแล้วก็ไม่ทำอะไร)
  const leftovers = db.prepare('SELECT id FROM kpi_topics WHERE scope = ? ORDER BY is_active DESC, sort_order, id').all(DEFAULT);
  if (leftovers.length) {
    db.transaction(() => {
      let at = db.prepare('SELECT COALESCE(MAX(sort_order), 0) m FROM kpi_topics WHERE scope = ?').get(COMMON).m;
      const mv = db.prepare('UPDATE kpi_topics SET scope = ?, sort_order = ? WHERE id = ?');
      leftovers.forEach((t) => mv.run(COMMON, ++at, t.id));
    })();
    console.log(`[kpi] รวมหัวข้อทั่วไป ${leftovers.length} ข้อ เข้าหัวข้อกลางแล้ว`);
  }
  if (!db.prepare('SELECT 1 FROM kpi_rounds LIMIT 1').get()) {
    const q = quarterOf(todayBangkok());
    db.prepare(`INSERT INTO kpi_rounds (name, start_date, end_date, status) VALUES (?, ?, ?, 'open')`).run(q.name, q.start_date, q.end_date);
  }
}

// หัวข้อที่ใช้ประเมินคนในแผนกนี้ = หัวข้อกลาง (ทุกคน) + หัวข้อเฉพาะแผนก (ถ้ามี)
function topicsFor(department) {
  const q = db.prepare('SELECT id, scope, name, description, weight FROM kpi_topics WHERE scope = ? AND is_active = 1 ORDER BY sort_order, id');
  const own = department ? q.all(department) : [];
  return [...q.all(COMMON), ...own];
}

function computeTotal(items) {
  let sw = 0, s = 0;
  for (const it of items) { const w = it.weight > 0 ? it.weight : 1; sw += w; s += it.rating * 20 * w; }
  return sw ? Math.round((s / sw) * 10) / 10 : 0;
}

function currentRound() {
  return db.prepare(`SELECT * FROM kpi_rounds WHERE status = 'open' ORDER BY start_date DESC, id DESC LIMIT 1`).get() || null;
}

// ผลประเมินล่าสุดของคนหนึ่ง (รอบล่าสุดที่มีผล) — ใช้ในหน้าโปรไฟล์/การ์ด KPI
function latestEvaluation(userId) {
  const e = db.prepare(`
    SELECT e.*, r.name AS round_name, r.start_date, r.end_date FROM kpi_evaluations e JOIN kpi_rounds r ON r.id = e.round_id
    WHERE e.user_id = ? ORDER BY r.end_date DESC, e.updated_at DESC LIMIT 1`).get(userId);
  if (!e) return null;
  e.items = db.prepare('SELECT topic_id, topic_name, weight, rating FROM kpi_evaluation_items WHERE evaluation_id = ? ORDER BY sort_order, id').all(e.id);
  return e;
}

// แก้ผลประเมินได้: มีสิทธิ์ดูแลโปรไฟล์คนนั้น + คนนั้นยัง Active
function canEvaluate(editorId, targetId) {
  const t = db.prepare('SELECT is_active FROM users WHERE id = ?').get(targetId);
  return !!(t && t.is_active) && canEditProfile(editorId, targetId);
}

module.exports = {
  COMMON, DEFAULT, LEVELS, scoreLabel, quarterOf, todayBangkok,
  ensureSchema, topicsFor, computeTotal, currentRound, latestEvaluation, canEvaluate
};
