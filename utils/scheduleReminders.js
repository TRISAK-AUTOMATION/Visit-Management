// utils/scheduleReminders.js - เตือนตามวันที่ของงาน (ตรวจทุกชั่วโมงพร้อมกับ approvalReminders)
// 1) visit_tomorrow   : ผู้ขอ - พรุ่งนี้มี Visit ที่อนุมัติแล้ว (ส่งตั้งแต่ REMIND_TOMORROW_HOUR น. ของวันก่อนหน้า)
// 2) pending_soon     : ผู้อนุมัติที่ยังไม่ตัดสินใจ - ใบ Visit / OT ยังรออนุมัติ แต่วันทำงานคือวันนี้หรือพรุ่งนี้
// 3) visit_unrecorded : ผู้ขอ - เลยวัน Visit มาแล้ว แต่ยังไม่กด "Visit Completed" (ส่งตั้งแต่ 09:00 ของวันถัดไป)
// แต่ละแบบเตือนครั้งเดียวต่อใบต่อคน (จำไว้ในตาราง schedule_reminder_log) — ขึ้นที่กระดิ่ง + อีเมล (ถ้าเปิดรับอีเมล)
// เวลา/วันที่ใช้เวลาเครื่องเซิร์ฟเวอร์ (localtime = Asia/Bangkok) แบบเดียวกับส่วนอื่นของระบบ
const { sendReminderEmail } = require('./mailer');
const { toThaiDate } = require('./dateFormat');

const REMIND_TOMORROW_HOUR = Math.min(23, Math.max(0, parseInt(process.env.REMIND_TOMORROW_HOUR, 10) || 16));
const REMIND_UNRECORDED_HOUR = 9;
const UNRECORDED_LOOKBACK_DAYS = 14; // ใบเก่ากว่านี้ไม่เตือน (กันเตือนย้อนหลังทีเดียวเยอะตอนเปิดใช้ฟีเจอร์ครั้งแรก)

function ensureTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schedule_reminder_log (
    kind TEXT NOT NULL, request_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (kind, request_id, user_id)
  )`);
}

const timeRange = (a, b) => (a && b ? `${a} - ${b} น.` : a ? `${a} น.` : '');

function runScheduleReminders(db, now = new Date()) {
  ensureTable(db);
  const hour = now.getHours();
  const mark = db.prepare(`INSERT OR IGNORE INTO schedule_reminder_log (kind, request_id, user_id) VALUES (?, ?, ?)`);
  const notify = db.prepare(`INSERT INTO notifications (user_id, type, message, related_id) VALUES (?, ?, ?, ?)`);
  const userOf = db.prepare(`SELECT id, full_name, email, email_notify, is_active FROM users WHERE id = ?`);
  let sent = 0;

  // ส่งครั้งเดียว: บันทึก log ก่อน (INSERT OR IGNORE) ถ้าเคยส่งแล้ว changes = 0 -> ข้าม
  const send = (kind, requestId, userId, type, message, email) => {
    const u = userOf.get(userId);
    if (!u || !u.is_active) return;
    if (mark.run(kind, requestId, userId).changes === 0) return;
    notify.run(userId, type, message, requestId);
    sent++;
    if (email && u.email && u.email_notify) sendReminderEmail({ to: u.email, name: u.full_name, ...email }).catch(() => {});
  };

  // ---------- 1) พรุ่งนี้มี Visit ----------
  if (hour >= REMIND_TOMORROW_HOUR) {
    const rows = db.prepare(`
      SELECT vr.id, vr.code, vr.requester_id, vr.visit_date, vr.time_from, vr.time_to, vr.location, c.name AS customer_name
      FROM visit_requests vr LEFT JOIN customers c ON c.id = vr.customer_id
      WHERE vr.status = 'approved' AND vr.completed_at IS NULL
        AND vr.visit_date = date('now', 'localtime', '+1 day')
    `).all();
    for (const r of rows) {
      const when = timeRange(r.time_from, r.time_to);
      send('visit_tomorrow', r.id, r.requester_id, 'visit_tomorrow',
        `📅 พรุ่งนี้มี Visit ที่ ${r.customer_name || '-'}${when ? ` เวลา ${when}` : ''} (${r.code})`,
        {
          title: 'พรุ่งนี้มีนัด Visit ลูกค้า', icon: '📅', code: r.code, url: `/my-requests?id=${r.id}`, cta: 'ดูรายละเอียด Visit',
          intro: `เตือนความจำ: พรุ่งนี้คุณมีนัดเข้าพบลูกค้าตามคำขอที่อนุมัติแล้ว`,
          rows: [{ label: 'ลูกค้า', value: r.customer_name }, { label: 'วันที่', value: toThaiDate(r.visit_date) }, { label: 'เวลา', value: when }, { label: 'สถานที่', value: r.location }]
        });
    }
  }

  // ---------- 2) ใบยังรออนุมัติ แต่ถึงวันทำงานแล้ว / พรุ่งนี้ ----------
  const pendingSources = [
    { module: 'visit', type: 'pending_soon', label: 'Visit', page: '/approve-requests', sql: `
      SELECT r.id, r.code, r.visit_date AS work_date, r.time_from, r.time_to, u.full_name AS requester_name, c.name AS what
      FROM visit_requests r JOIN users u ON u.id = r.requester_id LEFT JOIN customers c ON c.id = r.customer_id
      WHERE r.status = 'pending' AND r.visit_date BETWEEN date('now','localtime') AND date('now','localtime','+1 day')` },
    { module: 'ot', type: 'ot_pending_soon', label: 'OT', page: '/approve-ot', sql: `
      SELECT r.id, r.code, r.ot_date AS work_date, r.time_from, r.time_to, u.full_name AS requester_name, r.work_detail AS what
      FROM ot_requests r JOIN users u ON u.id = r.requester_id
      WHERE r.status = 'pending' AND r.ot_date BETWEEN date('now','localtime') AND date('now','localtime','+1 day')` }
  ];
  const today = db.prepare(`SELECT date('now','localtime') AS d`).get().d;
  const currentApprovers = db.prepare(`
    SELECT a.user_id FROM request_workflows w
    JOIN request_workflow_states s ON s.workflow_id = w.id AND s.state_index = w.current_state_index
    JOIN request_workflow_approvers a ON a.workflow_state_id = s.id
    WHERE w.module = ? AND w.request_id = ? AND w.status = 'pending' AND a.decision IS NULL
  `);
  for (const src of pendingSources) {
    for (const r of db.prepare(src.sql).all()) {
      const day = r.work_date === today ? 'วันนี้' : 'พรุ่งนี้';
      const when = timeRange(r.time_from, r.time_to);
      for (const a of currentApprovers.all(src.module, r.id)) {
        send(`pending_soon_${src.module}`, r.id, a.user_id, src.type,
          `⚠ คำขอ ${src.label} ${r.code} ของ ${r.requester_name} มีกำหนด${day}${when ? ` (${when})` : ''} แต่ยังรอคุณอนุมัติอยู่`,
          {
            title: `คำขอ ${src.label} ที่ถึงกำหนด${day} ยังรอคุณอนุมัติ`, icon: '⚠', color: '#d97706', code: r.code,
            url: `${src.page}?id=${r.id}`, cta: 'เปิดดูและอนุมัติ',
            intro: `คำขอนี้มีกำหนดทำงาน<b>${day}</b> แต่ยังรอการอนุมัติจากคุณอยู่ กรุณาพิจารณาก่อนถึงเวลา`,
            rows: [{ label: 'ผู้ขอ', value: r.requester_name }, { label: src.module === 'ot' ? 'งาน' : 'ลูกค้า', value: r.what }, { label: 'วันที่', value: toThaiDate(r.work_date) }, { label: 'เวลา', value: when }]
          });
      }
    }
  }

  // ---------- 3) เลยวัน Visit แล้วยังไม่บันทึกผล ----------
  if (hour >= REMIND_UNRECORDED_HOUR) {
    const rows = db.prepare(`
      SELECT vr.id, vr.code, vr.requester_id, vr.visit_date, c.name AS customer_name
      FROM visit_requests vr LEFT JOIN customers c ON c.id = vr.customer_id
      WHERE vr.status = 'approved' AND vr.completed_at IS NULL
        AND vr.visit_date <= date('now', 'localtime', '-1 day')
        AND vr.visit_date >= date('now', 'localtime', ?)
    `).all(`-${UNRECORDED_LOOKBACK_DAYS} days`);
    for (const r of rows) {
      send('visit_unrecorded', r.id, r.requester_id, 'visit_unrecorded',
        `📝 อย่าลืมบันทึกผลการเข้าพบ ${r.customer_name || '-'} เมื่อ ${toThaiDate(r.visit_date)} และกด "Visit Completed" (${r.code})`,
        {
          title: 'อย่าลืมบันทึกผลการเข้าพบลูกค้า', icon: '📝', color: '#0f766e', code: r.code, url: `/my-requests?id=${r.id}`, cta: 'บันทึกผล / Visit Completed',
          intro: `Visit นี้เลยวันนัดมาแล้ว แต่ยังไม่ได้บันทึกผลหลังเข้าพบ หรือยังไม่ได้กด "Visit Completed"`,
          rows: [{ label: 'ลูกค้า', value: r.customer_name }, { label: 'วันที่เข้าพบ', value: toThaiDate(r.visit_date) }]
        });
    }
  }

  // เก็บ log ไว้ 90 วันพอ (ใบที่เลยมานานไม่ถูกตรวจซ้ำอยู่แล้ว)
  db.prepare(`DELETE FROM schedule_reminder_log WHERE sent_at < datetime('now', '-90 days')`).run();
  return sent;
}

module.exports = { runScheduleReminders, REMIND_TOMORROW_HOUR };
