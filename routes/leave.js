// routes/leave.js - ระบบลา (Leave Management)
const express = require('express');
const db = require('../db/database');
const { requireAuth, requireRole } = require('./middleware');
const { sendMail, escapeHtml } = require('../utils/mailer');
const { toThaiDate } = require('../utils/dateFormat');
const { logAction } = require('../utils/systemLog');
const { approverIdsForDepartments } = require('../utils/userDepartments');
const { canEditProfile } = require('../utils/profilePermissions');
const approvalEngine = require('../utils/approvalEngine');
const { notifyUpcomingApprovers } = require('../utils/upcomingNotify');
const { canViewAll } = require('../utils/viewScope');
const entitlement = require('../utils/leaveEntitlement');
const checks = require('../utils/inputChecks');
const { leavePaperData } = require('../utils/paperForms');
const { countDaysExcluding, holidaySetBetween } = require('../utils/holidays');

const router = express.Router();

const LEAVE_TYPES = ['ลากิจ', 'ลาป่วย', 'ลาพักร้อน'];
const LEAVE_MODES = ['full_day', 'half_day_morning', 'half_day_afternoon', 'hours'];
// ไม่รวม 'pending' เพราะคำขอที่กำลังอยู่ระหว่างอนุมัติ (อาจผ่านบาง State ไปแล้วในกรณี multi-stage)
// ห้ามแก้ไขข้อมูลตรงๆ โดยไม่ reset workflow — ถ้าจะแก้ ผู้ขอต้องรอถูก "ส่งกลับแก้ไข" (revision) ก่อน
// ซึ่งตอน resubmit จะ reset workflow กลับไป State แรกให้เองอยู่แล้ว
const EDITABLE_STATUSES = ['draft', 'revision'];

function isValidLeaveType(t) { return LEAVE_TYPES.includes(t); }

// ยอดโควต้าวันลา (นับคำขอที่รออนุมัติอยู่แล้วเป็นวันที่ถูกจองไว้ด้วย)
// นโยบาย: ลาเกินสิทธิ์ "ส่งได้" ทุกประเภท — ระบบแจ้งเตือนผู้ขอ และผู้อนุมัติเห็นว่าเกินกี่วัน (จ่าย/ไม่จ่ายพิจารณาตามเหตุผล)
// enforce: ใช้แค่เลือกโทนข้อความในหน้าเว็บ (ไม่ได้บล็อกการส่งแล้ว)
const QUOTA_RULES = {
  'ลาพักร้อน': { total: 'vacation_total', used: 'vacation_used', enforce: true },
  'ลากิจ':     { total: 'personal_total', used: 'personal_used', enforce: true },
  'ลาป่วย':    { total: 'sick_total',     used: 'sick_used',     enforce: false }
};
// แสดงจำนวนวันลาพร้อมหน่วย: 2.5 -> '2 วัน 4 ชม.', 0.125 -> '1 ชม.' (8 ชม. = 1 วัน — ตรงกับหน้าเว็บ components/LeaveQuota.jsx)
const fmtDays = (n) => {
  const v = Math.max(0, Number(n) || 0);
  let d = Math.floor(v + 1e-9); let h = Math.round((v - d) * 8 * 10) / 10;
  if (h >= 8) { d += 1; h = 0; }
  return (!d && !h) ? '0 วัน' : [d ? d + ' วัน' : '', h ? h + ' ชม.' : ''].filter(Boolean).join(' ');
};
// ลารายชั่วโมงหักสิทธิ์เป็นวัน: 8 ชม. = 1 วัน (ตรงกับรายงาน routes/report.js, utils/reportQueries.js)
const HOURS_PER_DAY = 8;
function chargeDays(r) {
  return (Number(r.duration_days) || 0) + (Number(r.duration_hours) || 0) / HOURS_PER_DAY;
}

// ใบลาต้องมีข้อมูลครบก่อนเข้าสู่การอนุมัติ (ฉบับร่างบันทึกโดยไม่มีวันที่/รูปแบบได้ จึงต้องตรวจซ้ำตอน submit/resubmit)
function leaveCompleteError(lr) {
  if (!isValidLeaveType(lr.leave_type)) return 'กรุณาเลือกประเภทการลาให้ถูกต้อง';
  if (!isValidLeaveMode(lr.leave_mode)) return 'กรุณาเลือกรูปแบบการลาให้ถูกต้อง';
  if (!lr.date_from) return 'กรุณาระบุวันที่ลา';
  if (!lr.reason || !String(lr.reason).trim()) return 'กรุณาระบุเหตุผลการลา';
  if (lr.leave_mode === 'hours' && (!lr.time_from || !lr.time_to || !(lr.duration_hours > 0))) return 'กรุณาระบุเวลาเริ่มต้นและสิ้นสุด';
  return null;
}

// ใบลาหักสิทธิ์ตาม "รอบของวันที่ลา" ไม่ใช่วันที่อนุมัติ — คืน { start, end, row (มี *_total/*_used), apply(col, delta) }
//   รอบปัจจุบัน -> หักที่ leave_balances
//   รอบหน้า     -> ยังไม่หักตอนนี้ (apply ไม่ทำอะไร) เพราะ entitlement.rollCycle จะหักให้ตอนขึ้นรอบใหม่
//                  โควตาเทียบกับสิทธิ์ที่คาดว่าจะได้ในรอบนั้น ลบใบที่อนุมัติไว้ล่วงหน้าแล้ว
//   รอบก่อน     -> (ลาย้อนหลังข้ามรอบ) หักที่ leave_balance_history ของรอบนั้น ถ้าไม่มีประวัติรอบนั้นให้หักรอบปัจจุบันแทน
function balanceTarget(userId, dateFrom) {
  const bal = ensureBalance(userId);
  const settings = entitlement.getSettings();
  const u = db.prepare('SELECT start_date FROM users WHERE id = ?').get(userId) || {};
  const cur = entitlement.cycleFor(u.start_date, settings);
  const cyc = checks.dateNum(dateFrom) === null ? cur : entitlement.cycleFor(u.start_date, settings, dateFrom);
  const current = {
    start: cur.start, end: cur.end, row: bal,
    apply: (col, delta) => db.prepare(`UPDATE leave_balances SET ${col} = MAX(0, ${col} + ?), updated_at = datetime('now') WHERE user_id = ?`).run(delta, userId)
  };
  if (cyc.key === cur.key) return current;
  if (cyc.start > cur.start) {
    const row = { ...bal };
    if (bal.auto_entitlement && u.start_date) {
      Object.assign(row, entitlement.computeTotals(entitlement.tenureMonths(u.start_date, cyc.start), undefined, entitlement.prorateFactor(u.start_date, settings, cyc.start)));
    }
    Object.assign(row, entitlement.approvedUsedInRange(userId, cyc.start, cyc.end));
    return { start: cyc.start, end: cyc.end, row, label: ` (รอบ ${cyc.start} ถึง ${cyc.end}) `, apply: () => {} };
  }
  const hist = db.prepare('SELECT * FROM leave_balance_history WHERE user_id = ? AND cycle_key = ? ORDER BY id DESC LIMIT 1').get(userId, cyc.key);
  if (!hist) return { ...current, start: cyc.start };
  return {
    start: cyc.start, end: cyc.end, row: hist, label: ` (รอบ ${cyc.start} ถึง ${cyc.end}) `,
    apply: (col, delta) => db.prepare(`UPDATE leave_balance_history SET ${col} = MAX(0, ${col} + ?) WHERE id = ?`).run(delta, hist.id)
  };
}
const USED_COL = entitlement.USED_COL;

// ยอดสิทธิ์ของประเภทการลาหนึ่ง ในรอบของวันที่ลา: สิทธิ์ / ใช้ไป / รออนุมัติ (จองไว้) / คงเหลือ
// ใช้ทั้งตอนตรวจโควต้า และแสดงยอดคงเหลือในฟอร์มลา / หน้าลาของฉัน / หน้าอนุมัติ (ตัวเลขจึงตรงกันทุกที่)
function quotaInfo(userId, leaveType, dateFrom, excludeRequestId) {
  const rule = QUOTA_RULES[leaveType];
  if (!rule) return null;
  const t = balanceTarget(userId, dateFrom);
  const reserved = db.prepare(`SELECT COALESCE(SUM(duration_days + duration_hours / ${HOURS_PER_DAY}.0), 0) AS d FROM leave_requests
    WHERE requester_id = ? AND leave_type = ? AND status = 'pending' AND id != ? AND date_from BETWEEN ? AND ?`)
    .get(userId, leaveType, excludeRequestId || 0, t.start, t.end).d;
  const total = t.row[rule.total] || 0, used = t.row[rule.used] || 0;
  return { leave_type: leaveType, total, used, reserved, remaining: total - used - reserved, enforce: rule.enforce, cycle_start: t.start, cycle_end: t.end, label: t.label || '' };
}

// จำนวนวันที่ใบนี้ "เกินสิทธิ์" (0 = ไม่เกิน) — ไม่บล็อกการส่ง ใช้บันทึกประวัติ/แจ้งผู้ขอ
function quotaOver(userId, leaveType, days, excludeRequestId, dateFrom) {
  if (!QUOTA_RULES[leaveType] || !(days > 0)) return 0;
  const q = quotaInfo(userId, leaveType, dateFrom, excludeRequestId);
  const over = days - Math.max(0, q.remaining);
  return over > 1e-9 ? Math.round(over * 1000) / 1000 : 0;
}
const submitAction = (base, over) => (over > 0 ? `${base} (เกินสิทธิ์ ${fmtDays(over)})` : base);
function isValidLeaveMode(m) { return LEAVE_MODES.includes(m); }

// เช็คว่าผู้ใช้นี้มี Template อนุมัติของโมดูล "leave" ที่เปิดใช้งานอยู่ (is_active=1) และเลือกเขาไว้เป็น Requester จริงหรือไม่
// เขียนแยกไว้ในไฟล์นี้เอง (ไม่เรียกผ่าน approvalEngine.js) กันปัญหาไฟล์คนละเวอร์ชันกันแล้วฟังก์ชันหาย ทำให้ server พังตอน restart
// เงื่อนไข: ต้องมี Template ที่ active + มีเขาอยู่ใน Requester + Template นั้นต้องมีอย่างน้อย 1 State ที่มีผู้อนุมัติจริง (ไม่งั้นถือว่ายังตั้งค่าไม่ครบ ไม่นับว่ามีสิทธิ์)
function isEligibleLeaveRequester(userId) {
  const tpl = db.prepare(`
    SELECT t.id FROM approval_templates t
    JOIN template_requesters tr ON tr.template_id = t.id
    WHERE t.module = 'leave' AND t.is_active = 1 AND tr.user_id = ?
    LIMIT 1
  `).get(userId);
  if (!tpl) return false;
  const stateCount = db.prepare(`
    SELECT COUNT(*) AS c FROM template_states ts
    WHERE ts.template_id = ? AND EXISTS (SELECT 1 FROM template_state_approvers a WHERE a.state_id = ts.id)
  `).get(tpl.id).c;
  return stateCount > 0;
}
const NOT_ELIGIBLE_MSG = 'คุณยังไม่มีสิทธิ์ส่งคำขอลา กรุณาติดต่อผู้ดูแลระบบเพื่อเพิ่มชื่อคุณในรายชื่อผู้มีสิทธิ์ (Requester) ของ Template อนุมัติก่อน';

// นับจำนวนวันปฏิทินระหว่าง date_from - date_to (รวมทั้งสองวัน) โดยตัด "วันหยุดที่ Admin กรอกไว้" (ตาราง holidays) ออก
// หมายเหตุ: เสาร์-อาทิตย์ยังนับเหมือนเดิม (ถ้าต้องการไม่นับ ให้เพิ่มเป็นวันหยุดหรือแจ้งปรับกติกา)
function countCalendarDays(dateFrom, dateTo) {
  const a = new Date(dateFrom), b = new Date(dateTo);
  const diff = Math.round((b - a) / (1000 * 60 * 60 * 24)) + 1;
  if (!(diff > 0)) return 1;
  const net = countDaysExcluding(dateFrom, dateTo, holidaySetBetween(db, dateFrom, dateTo));
  return net;   // 0 = ช่วงที่เลือกเป็นวันหยุดทั้งหมด (ผู้เรียกจะแจ้งผู้ใช้)
}

function hoursBetween(timeFrom, timeTo) {
  const [fh, fm] = (timeFrom || '0:0').split(':').map(Number);
  const [th, tm] = (timeTo || '0:0').split(':').map(Number);
  const mins = (th * 60 + tm) - (fh * 60 + fm);
  return mins > 0 ? Math.round((mins / 60) * 100) / 100 : 0;
}

function generateCode() {
  const year = new Date().getFullYear();
  const prefix = `LV-${year}-`;
  const row = db.prepare(`
    SELECT MAX(CAST(SUBSTR(code, LENGTH(?) + 1) AS INTEGER)) AS maxSeq
    FROM leave_requests WHERE code LIKE ?
  `).get(prefix, `${prefix}%`);
  const nextSeq = (row.maxSeq || 0) + 1;
  return `${prefix}${nextSeq.toString().padStart(5, '0')}`;
}

function ensureBalance(userId) {
  let existing = db.prepare('SELECT * FROM leave_balances WHERE user_id = ?').get(userId);
  if (!existing) {
    db.prepare('INSERT INTO leave_balances (user_id) VALUES (?)').run(userId);
    existing = db.prepare('SELECT * FROM leave_balances WHERE user_id = ?').get(userId);
  }
  // ขึ้นรอบสิทธิ์ใหม่ (ปีใหม่/วันครบรอบ) -> รีเซ็ตยอดใช้ไป แล้วปรับสิทธิ์ตามอายุงานสำหรับคนที่เปิดอัตโนมัติ (ทำทุกครั้งที่อ่าน ไม่ต้องมีใครกด)
  const rolled = entitlement.rollCycle(userId);
  const synced = existing.auto_entitlement && entitlement.syncUser(userId);
  if (rolled || synced) existing = db.prepare('SELECT * FROM leave_balances WHERE user_id = ?').get(userId);
  return existing;
}

// คำนวณ duration_days / duration_hours จากโหมดที่เลือก
function computeDuration(body) {
  const { leave_mode, date_from, date_to, time_from, time_to } = body;
  if (leave_mode === 'full_day') {
    return { duration_days: countCalendarDays(date_from, date_to || date_from), duration_hours: 0, date_to: date_to || date_from, time_from: '', time_to: '' };
  }
  if (leave_mode === 'half_day_morning' || leave_mode === 'half_day_afternoon') {
    return { duration_days: 0.5, duration_hours: 0, date_to: date_from, time_from: '', time_to: '' };
  }
  // hours (รวมกรณีลาเป็นนาที เช่น 30 นาที = 0.5 ชม. ให้กรอกเป็นทศนิยมในช่วงเวลา)
  return { duration_days: 0, duration_hours: hoursBetween(time_from, time_to), date_to: date_from, time_from, time_to };
}

// รายการคำขอลา: scope=mine (ของฉัน) | scope=pending (รออนุมัติ - Approver/Admin)
router.get('/', requireAuth, (req, res) => {
  const { scope = 'mine', status } = req.query;
  if (scope === 'mine') {
    const rows = db.prepare(`
      SELECT lr.*, u.full_name AS requester_name, u.department AS requester_department
      FROM leave_requests lr JOIN users u ON u.id = lr.requester_id
      WHERE lr.requester_id = ? ORDER BY lr.created_at DESC, lr.id DESC
    `).all(req.session.userId);
    return res.json({ requests: rows });
  }
  if (scope === 'pending') {
    if (!['Approver', 'Admin'].includes(req.session.role) && !approvalEngine.hasEverBeenApprover(req.session.userId)) {
      return res.status(403).json({ error: 'คุณไม่มีสิทธิ์เข้าถึงส่วนนี้' });
    }
    const wantedStatus = status || 'pending';
    let rows;
    // ผู้มีสิทธิ์อนุมัติ (ผ่านด่านด้านบนแล้ว) เห็นคำขอของทุกคนตามสถานะ เพื่อให้ตรงกับตัวเลขบน Dashboard
    // ฉบับร่างของคนอื่นยังเป็นส่วนตัว (เฉพาะ Admin ที่เห็นได้เหมือนเดิม)
    if (wantedStatus === 'draft' && req.session.role !== 'Admin') return res.json({ requests: [] });
    rows = db.prepare(`
      SELECT lr.*, u.full_name AS requester_name, u.department AS requester_department
      FROM leave_requests lr JOIN users u ON u.id = lr.requester_id
      WHERE lr.status = ? ORDER BY lr.created_at DESC, lr.id DESC
    `).all(wantedStatus);
    // บอกหน้าเว็บว่าคนนี้ "กดอนุมัติใบนี้ได้จริงไหม" + ให้ Admin รีเซ็ตสายอนุมัติได้เมื่อใบที่ค้างอยู่ใช้รายชื่อเก่า
    for (const r of rows) {
      if (r.status !== 'pending') continue;
      r.can_act = approvalEngine.canActOn('leave', r.id, req.session.userId);
      r.upcoming = !r.can_act && approvalEngine.isUpcomingFor('leave', r.id, req.session.userId); // อยู่ขั้นถัดไป ยังไม่ถึงคิว
      r.waiting_for = approvalEngine.currentApproverNames('leave', r.id).join(', ');
      r.can_resync = req.session.role === 'Admin' && approvalEngine.canResync('leave', r.id);
      // "ส่งใหม่หลังแก้ไข" (Updated) แยกจากคำขอใหม่ (New): ดูรายการล่าสุดในประวัติ
      const last = db.prepare(`SELECT action FROM leave_history WHERE leave_request_id = ? AND action LIKE 'ส่งคำขอ%' ORDER BY id DESC LIMIT 1`).get(r.id);
      r.is_update = !!(last && last.action.startsWith('ส่งคำขอใหม่'));
    }
    return res.json({ requests: rows });
  }
  res.status(400).json({ error: 'scope ไม่ถูกต้อง' });
});

// ข้อมูลการลาสำหรับหน้าปฏิทิน: แสดงเฉพาะคำขอที่ยัง "รออนุมัติ" หรือ "อนุมัติแล้ว" (ไม่รวมฉบับร่าง/ส่งกลับแก้ไข/ไม่อนุมัติ/ยกเลิก)
// สิทธิ์การมองเห็น: Admin เห็นทุกคน | คนอื่นเห็นของตัวเอง + คำขอที่ตัวเองอยู่ในสายอนุมัติ (ใช้ workflow engine เหมือนหน้าอนุมัติ)
// ต้องวางก่อน '/:id' ไม่งั้น "calendar" จะถูกตีเป็น id
router.get('/calendar/events', requireAuth, (req, res) => {
  const { userId, role } = req.session;
  const baseSql = `
    SELECT lr.id, lr.code, lr.requester_id, lr.leave_type, lr.leave_mode, lr.date_from, lr.date_to,
           lr.time_from, lr.time_to, lr.duration_days, lr.duration_hours, lr.reason, lr.status, lr.approval_note,
           (lr.attachment IS NOT NULL AND lr.attachment != '') AS has_attachment,
           u.full_name AS requester_name, u.department AS requester_department,
           a.full_name AS approver_name
    FROM leave_requests lr JOIN users u ON u.id = lr.requester_id
    LEFT JOIN users a ON a.id = lr.approver_id
    WHERE lr.status IN ('pending', 'approved')`;
  const rows = db.prepare(`${baseSql} ORDER BY lr.date_from ASC`).all();
  const full = role === 'Admin' || canViewAll(req.session);
  for (const r of rows) {
    r.has_attachment = !!r.has_attachment;
    if (!full && r.requester_id !== userId) { // ทุกคนเห็นว่าใครลา/ลาประเภทไหน แต่เหตุผลและไฟล์แนบ (เช่น ใบรับรองแพทย์) เห็นเฉพาะเจ้าของ/ผู้อนุมัติ
      r.reason = null; r.approval_note = null; r.has_attachment = false;
    }
    if (r.status === 'pending') r.waiting_for = approvalEngine.currentApproverNames('leave', r.id).join(', ');
  }
  res.json({ requests: rows });
});

// GET /api/leave-requests/my-status-counts -> จำนวนคำขอของฉันแยกตามขั้นตอน (ตัวเลขที่เมนูข้างซ้าย) — ต้องอยู่ก่อน '/:id'
router.get('/my-status-counts', requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT status AS st, COUNT(*) AS c FROM leave_requests WHERE requester_id = ? GROUP BY status`).all(req.session.userId);
  const counts = { draft: 0, pending: 0, revision: 0, approved: 0, rejected: 0 };
  rows.forEach(r => { if (r.st in counts) counts[r.st] = r.c; });
  res.json({ counts });
});

router.get('/:id', requireAuth, (req, res) => {
  const lr = db.prepare(`
    SELECT lr.*, u.full_name AS requester_name, u.department AS requester_department, a.full_name AS approver_name
    FROM leave_requests lr
    JOIN users u ON u.id = lr.requester_id
    LEFT JOIN users a ON a.id = lr.approver_id
    WHERE lr.id = ?
  `).get(req.params.id);
  if (!lr) return res.status(404).json({ error: 'ไม่พบคำขอลา' });
  const isRequester = lr.requester_id === req.session.userId;
  const isAdmin = req.session.role === 'Admin';
  const isParticipant = approvalEngine.isWorkflowParticipant('leave', lr.id, req.session.userId);
  const isViewer = canViewAll(req.session) && lr.status !== 'draft'; // ผู้มีสิทธิ์อนุมัติดูได้ทุกคำขอ (ยกเว้นฉบับร่างของคนอื่น)
  if (!isRequester && !isAdmin && !isParticipant && !isViewer) {
    return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ดูคำขอนี้' });
  }
  const history = db.prepare(`
    SELECT h.*, u.full_name AS actor_name FROM leave_history h
    LEFT JOIN users u ON u.id = h.action_by
    WHERE h.leave_request_id = ? ORDER BY h.created_at ASC, h.id ASC
  `).all(req.params.id);
  const workflow = approvalEngine.getWorkflow('leave', lr.id);
  res.json({
    request: lr, history, workflow,
    paper: leavePaperData(lr, workflow, require('./pdfSettings').readSettings().docs.leave), // หน้าต่างรายละเอียดแสดงเป็นใบลาแบบเดียวกับ PDF
    can_act: lr.status === 'pending' && approvalEngine.canActOn('leave', lr.id, req.session.userId),
    upcoming: lr.status === 'pending' && approvalEngine.isUpcomingFor('leave', lr.id, req.session.userId),
    waiting_for: lr.status === 'pending' ? approvalEngine.currentApproverNames('leave', lr.id).join(', ') : '',
    can_resync: isAdmin && lr.status === 'pending' && approvalEngine.canResync('leave', lr.id),
    // ใบที่รออนุมัติ: ยอดคงเหลือของผู้ขอ (ไม่นับใบนี้) + วันที่ใบนี้จะหัก — ผู้อนุมัติเห็นว่าอนุมัติแล้วจะเหลือเท่าไหร่
    quota: lr.status === 'pending' ? { ...quotaInfo(lr.requester_id, lr.leave_type, lr.date_from, lr.id), charge: chargeDays(lr) } : null
  });
});

// GET /api/leave-requests/quota/me?date=YYYY-MM-DD&exclude=<id> -> ยอดสิทธิ์คงเหลือทุกประเภทของฉัน ในรอบของวันที่ลา
// (ใช้แสดงใต้ช่องประเภทการลาในฟอร์ม และแถบสรุปที่หน้าลาของฉัน) — ต้องอยู่ก่อน '/:id' แต่ path มี 2 ท่อนจึงไม่ชนกัน
router.get('/quota/me', requireAuth, (req, res) => {
  const date = checks.dateNum(req.query.date) === null ? null : String(req.query.date);
  const exclude = Number(req.query.exclude) || 0;
  res.json({ quotas: LEAVE_TYPES.map(t => quotaInfo(req.session.userId, t, date, exclude)), hours_per_day: HOURS_PER_DAY });
});

// GET /api/leave-requests/quota/charge?type=&mode=&from=&to=&tf=&tt=&exclude= -> วันที่ใบนี้จะใช้จริง (หักวันหยุดแล้ว) + เกินสิทธิ์กี่วัน
// ใช้ในฟอร์มลาเพื่อเตือน "ลาเกินสิทธิ์" ก่อนกดส่ง (ลาหลายวันฝั่งหน้าเว็บนับวันหยุดเองไม่ได้)
router.get('/quota/charge', requireAuth, (req, res) => {
  const type = String(req.query.type || ''); const mode = String(req.query.mode || '');
  const from = String(req.query.from || ''); const to = String(req.query.to || '') || from;
  if (!isValidLeaveType(type) || !isValidLeaveMode(mode) || checks.dateNum(from) === null) return res.json({ charge: 0, over_days: 0 });
  if (mode === 'full_day' && (checks.dateNum(to) === null || to < from || checks.dateNum(to) - checks.dateNum(from) > 400)) return res.json({ charge: 0, over_days: 0 });
  const dur = computeDuration({ leave_mode: mode, date_from: from, date_to: to, time_from: String(req.query.tf || ''), time_to: String(req.query.tt || '') });
  const charge = chargeDays(dur);
  const exclude = Number(req.query.exclude) || 0;
  res.json({ charge, over_days: quotaOver(req.session.userId, type, charge, exclude, from) });
});

// สร้างคำขอลา (save_as: 'draft' หรือส่งเลย)
// ไฟล์แนบเป็น Data URL ที่หน้าเว็บอ่านจากไฟล์ (≤ 4MB → base64 ≈ 5.4 ล้านตัวอักษร) ต้องขึ้นต้นด้วย data: เท่านั้น
// กันค่าอื่น (เช่น javascript:) ที่จะถูกนำไปใส่ใน href ของลิงก์ดาวน์โหลด
function isValidAttachment(v) {
  if (v === undefined || v === null || v === '') return true;
  return typeof v === 'string' && v.startsWith('data:') && v.length <= 7000000;
}

router.post('/', requireAuth, (req, res) => {
  const { leave_type, leave_mode, date_from, reason, attachment, save_as } = req.body;
  const isDraft = save_as === 'draft';
  if (!isValidAttachment(attachment)) return res.status(400).json({ error: 'ไฟล์แนบไม่ถูกต้องหรือมีขนาดใหญ่เกินไป' });
  { const bad = checks.leaveInputError(req.body); if (bad) return res.status(400).json({ error: bad }); }

  if (!isDraft) {
    if (!isValidLeaveType(leave_type)) return res.status(400).json({ error: 'กรุณาเลือกประเภทการลาให้ถูกต้อง' });
    if (!isValidLeaveMode(leave_mode)) return res.status(400).json({ error: 'กรุณาเลือกรูปแบบการลาให้ถูกต้อง' });
    if (!date_from) return res.status(400).json({ error: 'กรุณาระบุวันที่ลา' });
    if (!reason || !reason.trim()) return res.status(400).json({ error: 'กรุณาระบุเหตุผลการลา' });
    if (leave_mode === 'hours' && (!req.body.time_from || !req.body.time_to)) {
      return res.status(400).json({ error: 'กรุณาระบุเวลาเริ่มต้นและสิ้นสุด' });
    }
    // ยังไม่มี Template อนุมัติไหนเซ็ตชื่อผู้ใช้นี้ไว้เป็น Requester เลย -> บล็อกตอนส่งคำขอ (ฟอร์มกรอก/บันทึกร่างได้ปกติ แต่ส่งจริงไม่ได้)
    if (!isEligibleLeaveRequester(req.session.userId)) {
      return res.status(403).json({ error: NOT_ELIGIBLE_MSG });
    }
    {
      const noApprover = approvalEngine.checkCanSubmit('leave', req.session.userId);
      if (noApprover) return res.status(400).json({ error: noApprover });
    }
  }

  const dur = (leave_mode && date_from) ? computeDuration(req.body) : { duration_days: 0, duration_hours: 0, date_to: date_from || '', time_from: req.body.time_from || '', time_to: req.body.time_to || '' };
  if (!isDraft && leave_mode === 'full_day' && dur.duration_days === 0) return res.status(400).json({ error: 'ช่วงวันที่เลือกเป็นวันหยุดทั้งหมด ไม่ต้องยื่นลา' });
  if (!isDraft) {
    const ovErr = checks.leaveOverlapError(db, req.session.userId, { leave_mode, date_from, date_to: dur.date_to, time_from: dur.time_from, time_to: dur.time_to });
    if (ovErr) return res.status(400).json({ error: ovErr });
  }
  const overDays = isDraft ? 0 : quotaOver(req.session.userId, leave_type, chargeDays(dur), 0, date_from);
  const status = isDraft ? 'draft' : 'pending';

  let code, info;
  const insertStmt = db.prepare(`
    INSERT INTO leave_requests (code, requester_id, leave_type, leave_mode, date_from, date_to, time_from, time_to, duration_days, duration_hours, reason, attachment, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (let attempt = 0; attempt < 5; attempt++) {
    code = generateCode();
    try {
      info = insertStmt.run(code, req.session.userId, leave_type || '', leave_mode || '', date_from || '', dur.date_to || date_from || '',
        dur.time_from || '', dur.time_to || '', dur.duration_days, dur.duration_hours, reason || '', attachment || null, status);
      break;
    } catch (err) {
      const isDup = err.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed: leave_requests\.code/.test(err.message);
      if (isDup && attempt < 4) continue;
      throw err;
    }
  }

  const lrId = info.lastInsertRowid;
  if (isDraft) {
    db.prepare(`INSERT INTO leave_history (leave_request_id, action_by, action) VALUES (?, ?, 'บันทึกฉบับร่าง')`).run(lrId, req.session.userId);
    logAction(req.session.userId, 'create_leave_draft', `บันทึกฉบับร่างคำขอลา #${code}`);
    return res.status(201).json({ id: lrId, code, status });
  }

  db.prepare(`INSERT INTO leave_history (leave_request_id, action_by, action) VALUES (?, ?, ?)`).run(lrId, req.session.userId, submitAction('ส่งคำขอ', overDays));
  logAction(req.session.userId, 'submit_leave_request', `ส่งคำขอลา #${code}${overDays ? ` (เกินสิทธิ์ ${fmtDays(overDays)})` : ''}`);
  approvalEngine.createWorkflow('leave', lrId, req.session.userId);
  notifyLeaveSubmitted(lrId);
  res.status(201).json({ id: lrId, code, status, over_days: overDays });
});

router.put('/:id', requireAuth, (req, res) => {
  const lr = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
  if (!lr) return res.status(404).json({ error: 'ไม่พบคำขอลา' });
  if (lr.requester_id !== req.session.userId) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์แก้ไขคำขอนี้' });
  if (!EDITABLE_STATUSES.includes(lr.status)) return res.status(400).json({ error: 'ไม่สามารถแก้ไขคำขอนี้ได้แล้ว' });

  const { leave_type, leave_mode, date_from, reason, attachment } = req.body;
  if (!isValidAttachment(attachment)) return res.status(400).json({ error: 'ไฟล์แนบไม่ถูกต้องหรือมีขนาดใหญ่เกินไป' });
  { const bad = checks.leaveInputError(req.body); if (bad) return res.status(400).json({ error: bad }); }
  const dur = computeDuration(req.body);
  db.prepare(`
    UPDATE leave_requests SET leave_type = ?, leave_mode = ?, date_from = ?, date_to = ?, time_from = ?, time_to = ?,
      duration_days = ?, duration_hours = ?, reason = ?, attachment = ?
    WHERE id = ?
  `).run(leave_type || '', leave_mode || '', date_from || '', dur.date_to, dur.time_from, dur.time_to,
    dur.duration_days, dur.duration_hours, reason || '', attachment || null, req.params.id);
  res.json({ ok: true });
});

router.post('/:id/submit', requireAuth, (req, res) => {
  const lr = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
  if (!lr) return res.status(404).json({ error: 'ไม่พบคำขอลา' });
  if (lr.requester_id !== req.session.userId) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ส่งคำขอนี้' });
  if (!['draft'].includes(lr.status)) return res.status(400).json({ error: 'คำขอนี้ถูกส่งไปแล้ว' });
  { const incomplete = leaveCompleteError(lr); if (incomplete) return res.status(400).json({ error: incomplete }); }
  if (!isEligibleLeaveRequester(req.session.userId)) {
    return res.status(403).json({ error: NOT_ELIGIBLE_MSG });
  }
  {
    const noApprover = approvalEngine.checkCanSubmit('leave', req.session.userId);
    if (noApprover) return res.status(400).json({ error: noApprover });
  }
  {
    const bad = checks.leaveInputError(lr) || checks.leaveOverlapError(db, lr.requester_id, lr, lr.id);
    if (bad) return res.status(400).json({ error: bad });
  }
  {
    if (lr.leave_mode === 'full_day' && lr.duration_days === 0) return res.status(400).json({ error: 'ช่วงวันที่เลือกเป็นวันหยุดทั้งหมด ไม่ต้องยื่นลา' });
  }
  const overDays = quotaOver(lr.requester_id, lr.leave_type, chargeDays(lr), lr.id, lr.date_from);
  db.prepare(`UPDATE leave_requests SET status = 'pending' WHERE id = ?`).run(req.params.id);
  db.prepare(`INSERT INTO leave_history (leave_request_id, action_by, action) VALUES (?, ?, ?)`).run(req.params.id, req.session.userId, submitAction('ส่งคำขอ', overDays));
  logAction(req.session.userId, 'submit_leave_request', `ส่งคำขอลา #${lr.code}`);
  approvalEngine.createWorkflow('leave', lr.id, req.session.userId);
  notifyLeaveSubmitted(lr.id);
  res.json({ ok: true, over_days: overDays });
});

// ส่งใหม่หลังถูกส่งกลับให้แก้ไข (revision) - แก้ไขข้อมูลผ่าน PUT /:id ก่อนแล้วค่อยเรียกอันนี้ เพื่อรีเซ็ต workflow กลับไปเริ่มที่ State แรก
router.post('/:id/resubmit', requireAuth, (req, res) => {
  const lr = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
  if (!lr) return res.status(404).json({ error: 'ไม่พบคำขอลา' });
  if (lr.requester_id !== req.session.userId) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ส่งคำขอนี้' });
  if (lr.status !== 'revision') return res.status(400).json({ error: 'คำขอนี้ไม่ได้อยู่ในสถานะรอแก้ไข' });
  { const incomplete = leaveCompleteError(lr); if (incomplete) return res.status(400).json({ error: incomplete }); }
  if (!isEligibleLeaveRequester(req.session.userId)) {
    return res.status(403).json({ error: NOT_ELIGIBLE_MSG });
  }
  {
    const noApprover = approvalEngine.checkCanSubmit('leave', req.session.userId);
    if (noApprover) return res.status(400).json({ error: noApprover });
  }
  {
    const bad = checks.leaveInputError(lr) || checks.leaveOverlapError(db, lr.requester_id, lr, lr.id);
    if (bad) return res.status(400).json({ error: bad });
  }
  {
    if (lr.leave_mode === 'full_day' && lr.duration_days === 0) return res.status(400).json({ error: 'ช่วงวันที่เลือกเป็นวันหยุดทั้งหมด ไม่ต้องยื่นลา' });
  }
  const overDays = quotaOver(lr.requester_id, lr.leave_type, chargeDays(lr), lr.id, lr.date_from);
  db.prepare(`UPDATE leave_requests SET status = 'pending', approver_id = NULL, approved_at = NULL, approval_note = '' WHERE id = ?`).run(req.params.id);
  db.prepare(`INSERT INTO leave_history (leave_request_id, action_by, action) VALUES (?, ?, ?)`).run(req.params.id, req.session.userId, submitAction('ส่งคำขอใหม่หลังแก้ไข', overDays));
  logAction(req.session.userId, 'resubmit_leave_request', `ส่งคำขอลาใหม่หลังแก้ไข #${lr.code}`);
  approvalEngine.createWorkflow('leave', lr.id, req.session.userId); // เริ่ม workflow ใหม่จาก State แรกเสมอ (ดึง Template ล่าสุด ณ ตอนนี้)
  notifyLeaveSubmitted(lr.id);
  res.json({ ok: true, over_days: overDays });
});

router.post('/:id/cancel', requireAuth, (req, res) => {
  const lr = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
  if (!lr) return res.status(404).json({ error: 'ไม่พบคำขอลา' });
  const wasApproved = lr.status === 'approved';
  // ผู้ขอยกเลิกเองได้เฉพาะก่อนอนุมัติ; ใบที่อนุมัติแล้วยกเลิกได้เฉพาะ Admin (และคืนวันลาให้)
  if (wasApproved) {
    if (req.session.role !== 'Admin') return res.status(403).json({ error: 'ใบลาที่อนุมัติแล้วยกเลิกเองไม่ได้ กรุณาติดต่อผู้ดูแลระบบ' });
  } else {
    if (lr.requester_id !== req.session.userId) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ยกเลิกคำขอนี้' });
    if (!['draft', 'pending', 'revision'].includes(lr.status)) return res.status(400).json({ error: 'ไม่สามารถยกเลิกคำขอนี้ได้แล้ว' });
  }
  const note = String((req.body && req.body.note) || '').slice(0, 300);
  db.transaction(() => {
    db.prepare(`UPDATE leave_requests SET status = 'cancelled' WHERE id = ?`).run(lr.id);
    approvalEngine.closeWorkflow('leave', lr.id);
    if (wasApproved) {
      // คืนวันลาเข้ารอบของวันที่ลา (ที่เดียวกับที่หักไว้ตอนอนุมัติ) — ใบของรอบหน้ายังไม่ถูกหัก จึงไม่ต้องคืน
      const col = USED_COL[lr.leave_type];
      if (col && chargeDays(lr) > 0) balanceTarget(lr.requester_id, lr.date_from).apply(col, -chargeDays(lr));
      db.prepare(`INSERT INTO notifications (user_id, type, message, related_id) VALUES (?, 'leave_cancelled', ?, ?)`)
        .run(lr.requester_id, `คำขอลา #${lr.code} (${lr.leave_type}) ถูกยกเลิกโดยผู้ดูแลระบบ${note ? ' · ' + note : ''}`, lr.id);
      // แจ้งหัวหน้า/ผู้อนุมัติทุกคนที่อนุมัติใบนี้ไว้ ให้รู้ว่าใบลาถูกยกเลิก (พนักงานกลับมาทำงานตามปกติ)
      const approverIds = new Set(db.prepare(`
        SELECT DISTINCT a.user_id FROM request_workflows w
        JOIN request_workflow_states s ON s.workflow_id = w.id
        JOIN request_workflow_approvers a ON a.workflow_state_id = s.id
        WHERE w.module = 'leave' AND w.request_id = ? AND a.decision = 'approve'
      `).all(lr.id).map(r => r.user_id));
      if (lr.approver_id) approverIds.add(lr.approver_id); // ใบที่อนุมัติแบบระบบเดิม (ไม่มี workflow)
      approverIds.delete(lr.requester_id);
      approverIds.delete(req.session.userId); // คนที่กดยกเลิกเองไม่ต้องแจ้งตัวเอง
      if (approverIds.size) {
        const who = (db.prepare('SELECT full_name FROM users WHERE id = ?').get(lr.requester_id) || {}).full_name || 'พนักงาน';
        const range = lr.date_to && lr.date_to !== lr.date_from ? `${toThaiDate(lr.date_from)} ถึง ${toThaiDate(lr.date_to)}` : toThaiDate(lr.date_from);
        const msg = `ใบลา #${lr.code} ของ ${who} (${lr.leave_type} ${range}) ที่คุณอนุมัติไว้ ถูกยกเลิกโดยผู้ดูแลระบบ${note ? ' · ' + note : ''}`;
        const ins = db.prepare(`INSERT INTO notifications (user_id, type, message, related_id) VALUES (?, 'leave_cancelled', ?, ?)`);
        approverIds.forEach(uid => ins.run(uid, msg, lr.id));
      }
    }
    db.prepare(`INSERT INTO leave_history (leave_request_id, action_by, action, note) VALUES (?, ?, ?, ?)`)
      .run(lr.id, req.session.userId, wasApproved ? 'ยกเลิกโดยผู้ดูแลระบบ' : 'ยกเลิก', note);
  })();
  logAction(req.session.userId, 'cancel_leave_request', `${wasApproved ? 'ผู้ดูแลระบบยกเลิกใบลาที่อนุมัติแล้ว' : 'ยกเลิกคำขอลา'} #${lr.code}`);
  res.json({ ok: true });
});

// Admin รีเซ็ตสายอนุมัติของใบลาที่ยังรออยู่ ให้ใช้รายชื่อผู้อนุมัติ "ล่าสุด" ตาม Template (เฉพาะใบที่ยังไม่มีใครตัดสินใจ)
router.post('/:id/resync-workflow', requireAuth, requireRole('Admin'), (req, res) => {
  const lr = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
  if (!lr) return res.status(404).json({ error: 'ไม่พบคำขอลา' });
  if (lr.status !== 'pending') return res.status(400).json({ error: 'รีเซ็ตสายอนุมัติได้เฉพาะคำขอที่รออนุมัติอยู่' });
  try {
    db.transaction(() => {
      approvalEngine.resyncWorkflow('leave', lr.id, lr.requester_id);
      db.prepare(`INSERT INTO leave_history (leave_request_id, action_by, action) VALUES (?, ?, 'รีเซ็ตสายอนุมัติตามรายชื่อผู้อนุมัติล่าสุด')`).run(lr.id, req.session.userId);
      logAction(req.session.userId, 'resync_workflow', `รีเซ็ตสายอนุมัติคำขอลา #${lr.code}`);
    })();
  } catch (err) {
    if (err instanceof approvalEngine.ApprovalError) return res.status(400).json({ error: err.message });
    throw err;
  }
  notifyLeaveSubmitted(lr.id, true); // แจ้งผู้อนุมัติชุดใหม่ (ไม่แจ้ง Admin ซ้ำ)
  res.json({ ok: true, waiting_for: approvalEngine.currentApproverNames('leave', lr.id) });
});

function requireApproverOrAdmin(req, res, next) {
  // อนุญาตทั้งหัวหน้า/Admin โดยตำแหน่ง และคนที่ Admin ตั้งเป็นผู้อนุมัติผ่าน Template (ไม่ว่า role จะเป็นอะไร)
  // การตรวจว่าเป็นผู้อนุมัติของ "คำขอนี้ใน state ปัจจุบัน" จริงหรือไม่ ทำอีกชั้นใน approvalEngine.decide() อยู่แล้ว
  if (!['Approver', 'Admin'].includes(req.session.role) && !approvalEngine.hasEverBeenApprover(req.session.userId)) {
    return res.status(403).json({ error: 'คุณไม่มีสิทธิ์เข้าถึงส่วนนี้' });
  }
  next();
}

router.post('/:id/approve', requireAuth, requireApproverOrAdmin, (req, res) => {
  decide(req, res, 'approve', 'อนุมัติ');
});
router.post('/:id/reject', requireAuth, requireApproverOrAdmin, (req, res) => {
  decide(req, res, 'reject', 'ไม่อนุมัติ');
});
// ส่งกลับให้ผู้ขอแก้ไข (revision) แทนที่จะ reject จบเลย - ผู้ขอแก้ไขแล้ว resubmit วนกลับไปเริ่มที่ State แรกใหม่
router.post('/:id/revision', requireAuth, requireApproverOrAdmin, (req, res) => {
  decide(req, res, 'revision', 'ส่งกลับแก้ไข');
});

function decide(req, res, action, actionLabel) {
  const lr = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
  if (!lr) return res.status(404).json({ error: 'ไม่พบคำขอลา' });
  if (lr.status !== 'pending') return res.status(400).json({ error: 'คำขอนี้ถูกดำเนินการไปแล้ว' });

  const note = typeof req.body.note === 'string' ? req.body.note.slice(0, 1000) : ''; // ค่าที่ไม่ใช่ข้อความ = ไม่มีหมายเหตุ (กัน SQLite bind error 500)
  const wfBefore = approvalEngine.getWorkflow('leave', lr.id);
  const stateName = wfBefore && wfBefore.states[wfBefore.currentStateIndex] ? wfBefore.states[wfBefore.currentStateIndex].name : '';
  let result;
  try {
    // ทุกขั้นตอนที่เขียนฐานข้อมูล (workflow + ประวัติ + สถานะใบลา + หักวันลา) อยู่ใน transaction เดียว: สำเร็จครบหรือย้อนกลับทั้งหมด
    result = db.transaction(() => {
      const r = approvalEngine.decide('leave', lr.id, req.session.userId, action, note, lr.requester_id);
      db.prepare(`INSERT INTO leave_history (leave_request_id, action_by, action, note) VALUES (?, ?, ?, ?)`)
        .run(req.params.id, req.session.userId, `${actionLabel}${stateName ? ` (${stateName})` : ''}${lr.requester_id === req.session.userId ? ' · โดยผู้ขอเอง' : ''}`, note || '');
      logAction(req.session.userId, `leave_${action}`, `${actionLabel}คำขอลา #${lr.code}`);

      if (r.finalStatus) {
        // workflow จบแล้ว (approved / rejected / revision) - sync กลับไปที่ leave_requests.status
        db.prepare(`UPDATE leave_requests SET status = ?, approver_id = ?, approved_at = datetime('now'), approval_note = ? WHERE id = ?`)
          .run(r.finalStatus, req.session.userId, note || '', req.params.id);

        if (r.finalStatus === 'approved' && chargeDays(lr) > 0) {
          // หักเข้ารอบของวันที่ลา (ใบของรอบหน้าจะถูกหักตอนขึ้นรอบใหม่)
          const col = USED_COL[lr.leave_type];
          if (col) balanceTarget(lr.requester_id, lr.date_from).apply(col, chargeDays(lr));
        }
      }
      return r;
    })();
  } catch (err) {
    if (err instanceof approvalEngine.ApprovalError) return res.status(400).json({ error: err.message });
    throw err;
  }

  // แจ้งเตือน/อีเมลทำหลัง commit แล้วเท่านั้น (ถ้าส่งอีเมลพลาดก็ไม่กระทบข้อมูลที่บันทึกไปแล้ว)
  if (result.finalStatus) {
    notifyLeaveDecision(lr.id, result.finalStatus, req.session.userId, note);
  } else if (result.advanced) {
    // ผ่าน state นี้แล้ว ไปรอ state ถัดไป - แจ้งเตือนผู้อนุมัติ state ถัดไปว่าถึงคิวแล้ว
    notifyLeaveSubmitted(lr.id, true);
  }
  // result.finalStatus === null && !advanced -> ยังรอคนอื่นใน state เดียวกัน (โหมด ALL) ไม่ต้องแจ้งอะไรเพิ่ม

  res.json({ ok: true });
}

// isAdvance = true เมื่อเรียกตอน state เลื่อนไปคนถัดไป (ไม่ใช่ตอนส่งคำขอครั้งแรก) - แจ้งเฉพาะผู้อนุมัติของ state ปัจจุบัน ไม่ต้องแจ้ง Admin ซ้ำทุกรอบ
function notifyLeaveSubmitted(lrId, isAdvance = false) {
  const lr = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(lrId);
  const requester = db.prepare('SELECT full_name, department, email FROM users WHERE id = ?').get(lr.requester_id);
  const currentApproverIds = approvalEngine.getCurrentApproverIds('leave', lrId);
  const admins = isAdvance ? [] : db.prepare(`SELECT id FROM users WHERE is_active = 1 AND role = 'Admin'`).all().map(r => r.id);
  const ids = Array.from(new Set([...currentApproverIds, ...admins]));
  if (!ids.length) return;
  const approvers = db.prepare(`SELECT id, full_name, email, email_notify FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  const msg = isAdvance
    ? `คำขอลาของ ${requester.full_name} (${lr.leave_type}) วันที่ ${toThaiDate(lr.date_from)}${lr.date_to !== lr.date_from ? ' ถึง ' + toThaiDate(lr.date_to) : ''} ถึงคิวที่ต้องให้คุณอนุมัติแล้ว`
    : `มีคำขอลาใหม่จาก ${requester.full_name} (${lr.leave_type}) วันที่ ${toThaiDate(lr.date_from)}${lr.date_to !== lr.date_from ? ' ถึง ' + toThaiDate(lr.date_to) : ''}`;
  const notifStmt = db.prepare(`INSERT INTO notifications (user_id, type, message, related_id) VALUES (?, 'leave_new_request', ?, ?)`);
  for (const a of approvers) {
    notifStmt.run(a.id, msg, lrId);
    if (a.email && a.email_notify) {
      sendMail({
        to: a.email,
        subject: `[TRISAK] คำขอลาใหม่ #${lr.code}`,
        html: `<p>${escapeHtml(msg)}</p><p>เหตุผล: ${escapeHtml(lr.reason || '-')}</p><p><a href="${process.env.APP_BASE_URL || 'http://localhost:3000'}/approve-leave?id=${lrId}">เปิดดูคำขอ</a></p>`
      }).catch(err => console.error('[leave] send mail error:', err.message));
    }
  }
  // ส่งคำขอครั้งแรก/ส่งใหม่: แจ้งผู้อนุมัติขั้นถัดไปให้รู้ล่วงหน้าด้วย (ยังกดอนุมัติไม่ได้จนกว่าจะถึงคิว)
  if (!isAdvance) notifyUpcomingApprovers('leave', lrId, msg, { requesterId: lr.requester_id, skipIds: ids });
}

function notifyLeaveDecision(lrId, status, approverId, note) {
  const lr = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(lrId);
  const requester = db.prepare('SELECT full_name, email, email_notify FROM users WHERE id = ?').get(lr.requester_id);
  const approver = db.prepare('SELECT full_name FROM users WHERE id = ?').get(approverId);
  const label = status === 'approved' ? 'อนุมัติ' : status === 'revision' ? 'ส่งกลับให้แก้ไข' : 'ไม่อนุมัติ';
  const msg = `คำขอลา #${lr.code} (${lr.leave_type}) ของคุณถูก${label}โดย ${approver ? approver.full_name : '-'}${note ? ' · ' + note : ''}`;
  const notifType = status === 'approved' ? 'leave_approved' : status === 'revision' ? 'leave_revision' : 'leave_rejected';
  db.prepare(`INSERT INTO notifications (user_id, type, message, related_id) VALUES (?, ?, ?, ?)`)
    .run(lr.requester_id, notifType, msg, lrId);
  if (requester && requester.email && requester.email_notify) {
    sendMail({
      to: requester.email,
      subject: `[TRISAK] คำขอลา #${lr.code} ถูก${label}`,
      html: `<p>${escapeHtml(msg)}</p>`
    }).catch(err => console.error('[leave] send mail error:', err.message));
  }
}

// ===== สรุปวันลา (สำหรับหน้า Profile/Dashboard ของตัวเอง) =====
function buildLeaveSummary(userId) {
  const bal = ensureBalance(userId);
  const approvedThisYear = db.prepare(`
    SELECT leave_type, COUNT(*) AS cnt, SUM(duration_days) AS days, SUM(duration_hours) AS hours
    FROM leave_requests
    WHERE requester_id = ? AND status = 'approved' AND strftime('%Y', date_from) = strftime('%Y', 'now', '+7 hours')
    GROUP BY leave_type
  `).all(userId);
  const byType = { 'ลากิจ': { cnt: 0, days: 0, hours: 0 }, 'ลาป่วย': { cnt: 0, days: 0, hours: 0 }, 'ลาพักร้อน': { cnt: 0, days: 0, hours: 0 } };
  approvedThisYear.forEach(r => { byType[r.leave_type] = { cnt: r.cnt, days: r.days || 0, hours: r.hours || 0 }; });
  const totalDays = approvedThisYear.reduce((s, r) => s + (r.days || 0), 0);
  const totalHours = approvedThisYear.reduce((s, r) => s + (r.hours || 0), 0);
  return {
    vacation_total: bal.vacation_total,
    vacation_used: bal.vacation_used,
    vacation_remaining: Math.max(0, bal.vacation_total - bal.vacation_used),
    personal_total: bal.personal_total,
    personal_used: bal.personal_used,
    personal_remaining: Math.max(0, bal.personal_total - bal.personal_used),
    sick_total: bal.sick_total,
    sick_used: bal.sick_used,
    sick_remaining: Math.max(0, bal.sick_total - bal.sick_used),
    by_type: byType,
    total_days_used: totalDays,
    total_hours_used: totalHours
  };
}

router.get('/summary/me', requireAuth, (req, res) => {
  res.json(buildLeaveSummary(req.session.userId));
});

// ให้หัวหน้า/คนที่มีสิทธิ์แก้ไขโปรไฟล์ดูสรุปวันลาของคนอื่นได้ (ใช้ในหน้าทีมของฉัน)
router.get('/summary/:userId', requireAuth, (req, res) => {
  const targetId = req.params.userId;
  if (Number(req.session.userId) !== Number(targetId) && req.session.role !== 'Admin' && !canEditProfile(req.session.userId, targetId)) {
    return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ดูข้อมูลนี้' });
  }
  res.json(buildLeaveSummary(targetId));
});

// ===== Admin: จัดการสิทธิ์วันลารายบุคคล =====
router.get('/balances/all', requireAuth, requireRole('Admin'), (req, res) => {
  const users = db.prepare(`SELECT id, full_name, username, department, start_date FROM users ORDER BY full_name`).all();
  const rules = entitlement.getRules();
  const settings = entitlement.getSettings();
  const rows = users.map(u => {
    const balance = ensureBalance(u.id);
    const months = u.start_date ? entitlement.tenureMonths(u.start_date) : null;
    return {
      ...u, balance,
      auto_entitlement: !!balance.auto_entitlement,
      tenure_months: months,
      entitlement: months === null ? null : entitlement.computeTotals(months, rules, entitlement.prorateFactor(u.start_date, settings)),
      cycle: entitlement.cycleFor(u.start_date, settings)
    };
  });
  res.json({ balances: rows, rules, settings });
});

// กติกาสิทธิ์วันลาตามอายุงาน — ต้องอยู่ก่อน PUT /balances/:userId
router.get('/balances/rules', requireAuth, requireRole('Admin'), (req, res) => {
  res.json({ rules: entitlement.getRules(), settings: entitlement.getSettings() });
});

router.put('/balances/rules', requireAuth, requireRole('Admin'), (req, res) => {
  const list = Array.isArray(req.body.rules) ? req.body.rules : null;
  if (!list) return res.status(400).json({ error: 'ข้อมูลกติกาไม่ถูกต้อง' });
  const seen = new Set();
  const clean = [];
  for (const r of list) {
    const type = String(r.leave_type || '');
    const months = Number(r.min_months);
    const days = Number(r.days);
    if (!entitlement.LEAVE_TYPES.includes(type)) return res.status(400).json({ error: 'ประเภทการลาไม่ถูกต้อง' });
    if (!Number.isInteger(months) || months < 0 || months > 1200) return res.status(400).json({ error: 'อายุงานต้องเป็นจำนวนเดือนที่ไม่ติดลบ' });
    if (!Number.isFinite(days) || days < 0 || days > 366) return res.status(400).json({ error: 'จำนวนวันต้องอยู่ระหว่าง 0 - 366' });
    const key = `${type}|${months}`;
    if (seen.has(key)) return res.status(400).json({ error: `มีกติกา "${type}" ที่อายุงานเท่ากันซ้ำกัน` });
    seen.add(key);
    clean.push([type, months, days]);
  }
  // ตัวเลือกรอบสิทธิ์ (ไม่ส่งมา = คงค่าเดิม)
  const cur = entitlement.getSettings();
  const cycle = req.body.cycle === undefined ? cur.cycle : String(req.body.cycle);
  if (!entitlement.CYCLES.includes(cycle)) return res.status(400).json({ error: 'ชนิดรอบสิทธิ์ไม่ถูกต้อง' });
  const prorate = req.body.prorate_first_year === undefined ? cur.prorate_first_year : !!req.body.prorate_first_year;
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM leave_entitlement_rules').run();
    const ins = db.prepare('INSERT INTO leave_entitlement_rules (leave_type, min_months, days) VALUES (?, ?, ?)');
    clean.forEach(r => ins.run(...r));
  });
  tx();
  entitlement.saveSettings({ cycle, prorate_first_year: prorate });
  // เปลี่ยนชนิดรอบ -> จัดรอบใหม่ให้ทุกคนโดยไม่รีเซ็ตยอดใช้ไป (เปลี่ยนการตั้งค่าไม่ควรล้างยอดโดยไม่ตั้งใจ)
  if (cycle !== cur.cycle) entitlement.rekeyAll();
  const changed = entitlement.syncAll();
  logAction(req.session.userId, 'update_leave_entitlement_rules', `แก้กติกาสิทธิ์วันลาตามอายุงาน (${clean.length} กติกา, ปรับสิทธิ์พนักงาน ${changed} คน)`);
  res.json({ ok: true, updated_users: changed });
});

// เปิด/ปิด "คำนวณสิทธิ์อัตโนมัติตามอายุงาน" ทีละหลายคน — ต้องอยู่ก่อน PUT /balances/:userId
// เปิด: เฉพาะคนที่มีวันเริ่มงาน (คนที่ไม่มีจะถูกข้ามและแจ้งกลับ) · ปิด: คงค่าสิทธิ์ล่าสุดไว้เป็นค่ากรอกเอง
router.put('/balances/bulk-auto', requireAuth, requireRole('Admin'), (req, res) => {
  const ids = Array.isArray(req.body.user_ids) ? [...new Set(req.body.user_ids.map(Number).filter(n => Number.isInteger(n) && n > 0))] : [];
  if (!ids.length) return res.status(400).json({ error: 'กรุณาเลือกพนักงานอย่างน้อย 1 คน' });
  if (ids.length > 2000) return res.status(400).json({ error: 'เลือกพนักงานมากเกินไป' });
  const auto = req.body.auto ? 1 : 0;
  const getUser = db.prepare('SELECT id, full_name, start_date FROM users WHERE id = ?');
  const setAuto = db.prepare(`UPDATE leave_balances SET auto_entitlement = ?, updated_at = datetime('now') WHERE user_id = ?`);
  const updated = []; const skipped = [];
  db.transaction(() => {
    ids.forEach(id => {
      const u = getUser.get(id);
      if (!u) return;
      if (auto && !u.start_date) { skipped.push(u.full_name); return; }
      ensureBalance(id);
      setAuto.run(auto, id);
      if (auto) entitlement.syncUser(id);
      updated.push(id);
    });
  })();
  logAction(req.session.userId, 'bulk_leave_auto_entitlement', `${auto ? 'เปิด' : 'ปิด'}คำนวณสิทธิ์วันลาอัตโนมัติ ${updated.length} คน${skipped.length ? ` (ข้าม ${skipped.length} คนที่ยังไม่มีวันเริ่มงาน)` : ''}`);
  res.json({ ok: true, updated: updated.length, skipped });
});

router.put('/balances/:userId', requireAuth, requireRole('Admin'), (req, res) => {
  const { vacation_total, vacation_used, personal_total, personal_used, sick_total, sick_used, note, start_date, auto_entitlement } = req.body;
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(req.params.userId)) return res.status(404).json({ error: 'ไม่พบพนักงาน' });
  const startDate = start_date === undefined || start_date === null ? '' : String(start_date).trim();
  if (startDate && (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || isNaN(new Date(`${startDate}T00:00:00Z`)))) {
    return res.status(400).json({ error: 'รูปแบบวันเริ่มทำงานไม่ถูกต้อง' });
  }
  const auto = auto_entitlement ? 1 : 0;
  if (auto && !startDate) return res.status(400).json({ error: 'ต้องระบุวันเริ่มทำงานก่อน จึงจะเปิดคำนวณสิทธิ์อัตโนมัติได้' });
  ensureBalance(req.params.userId);
  db.prepare("UPDATE users SET start_date = ?, start_date_approx = CASE WHEN COALESCE(start_date, '') = ? THEN start_date_approx ELSE 0 END WHERE id = ?").run(startDate || null, startDate || '', req.params.userId);
  db.prepare(`
    UPDATE leave_balances SET vacation_total = ?, vacation_used = ?, personal_total = ?, personal_used = ?,
      sick_total = ?, sick_used = ?, note = ?, auto_entitlement = ?, updated_at = datetime('now')
    WHERE user_id = ?
  `).run(
    Number(vacation_total) || 0, Number(vacation_used) || 0,
    Number(personal_total) || 0, Number(personal_used) || 0,
    Number(sick_total) || 0, Number(sick_used) || 0,
    note || '', auto, req.params.userId
  );
  entitlement.rekeyUser(req.params.userId); // แก้วันเริ่มงานอาจเปลี่ยนรอบ (แบบครบรอบ) — จัดรอบให้ตรงโดยไม่รีเซ็ตยอดที่ Admin เพิ่งกรอก
  if (auto) entitlement.syncUser(req.params.userId); // ค่าสิทธิ์ที่ส่งมาถูกแทนที่ด้วยค่าที่คำนวณจากอายุงาน
  logAction(req.session.userId, 'update_leave_balance', `ปรับสิทธิ์วันลาของ user #${req.params.userId}${auto ? ' (คำนวณอัตโนมัติตามอายุงาน)' : ''}`);
  res.json({ ok: true });
});

router.notifySubmitted = notifyLeaveSubmitted;
router.buildLeaveSummary = buildLeaveSummary;
module.exports = router;