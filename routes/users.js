// routes/users.js
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db/database');
const { requireAuth, requireRole } = require('./middleware');
const { logAction } = require('../utils/systemLog');
const { isValidDepartment } = require('../utils/departments');
const { getDepartmentsForUser, setDepartmentsForUser } = require('../utils/userDepartments');
const signature = require('../utils/signature');
const { isValidEmail } = require('../utils/mailer');
const employeeInfo = require('../utils/employeeInfo');
const entitlement = require('../utils/leaveEntitlement');
const { canEditProfile } = require('../utils/profilePermissions');

const router = express.Router();

const VALID_ROLES = ['Employee', 'Approver', 'Admin'];
const MIN_PASSWORD_LENGTH = 6;
// อีเมลว่างได้ (ไม่รับแจ้งเตือนทางอีเมล) แต่ถ้ากรอกต้องเป็นรูปแบบที่ส่งได้จริง (กันกรอกแค่ "@trisak.co.th")
const emailError = (email) => (email && String(email).trim() && !isValidEmail(email) ? 'อีเมลไม่ถูกต้อง กรุณากรอกให้ครบ เช่น name@trisak.co.th' : null);

// ชื่อภาษาอังกฤษ: ไม่ได้ส่งมา (เช่น client เก่า) = null -> คงค่าเดิมไว้ (COALESCE) / ส่งมา = ตัดช่องว่างหัวท้าย
const enName = (v) => (v === undefined || v === null ? null : String(v).trim().slice(0, 200));

function sanitize(u) {
  const { password_hash, ...rest } = u;
  return rest;
}

// ข้อมูลพนักงาน (วันเกิด/วันเริ่มงาน/หน้าที่เฉพาะบุคคล) ที่ Admin ส่งมาในฟอร์มจัดการพนักงาน
// ไม่ได้ส่งฟิลด์นั้นมา (undefined) = คงค่าเดิม / ส่งค่าว่าง = ล้างค่า
const addressError = (v) => (v !== null && v !== undefined && (typeof v !== 'string' || v.length > 500) ? 'ที่อยู่ยาวเกินไป (ไม่เกิน 500 ตัวอักษร)' : null);
function employeeFields(body) {
  const out = {};
  for (const k of ['birth_date', 'start_date']) {
    if (body[k] === undefined) continue;
    const v = String(body[k] || '').trim();
    if (v && !employeeInfo.isValidDate(v)) return { error: k === 'birth_date' ? 'รูปแบบวันเกิดไม่ถูกต้อง' : 'รูปแบบวันที่เริ่มงานไม่ถูกต้อง' };
    out[k] = v || null;
  }
  if (out.birth_date && out.birth_date > employeeInfo.todayBangkok()) return { error: 'วันเกิดต้องไม่เป็นวันในอนาคต' };
  // ทราบแค่เดือน/ปี: เก็บเป็นวันที่ 1 + ทำเครื่องหมาย / ส่งวันเริ่มงานมาโดยไม่ติ๊ก = วันที่จริง (เครื่องหมายหายไป)
  if (body.start_date !== undefined) {
    const approx = !!body.start_date_approx && !!out.start_date;
    if (approx) out.start_date = out.start_date.slice(0, 8) + '01';
    out.start_date_approx = approx ? 1 : 0;
  }
  if (body.address !== undefined) {
    const e = addressError(body.address); if (e) return { error: e };
    out.address = String(body.address || '').trim();
  }
  if (body.job_description !== undefined) {
    if (typeof body.job_description !== 'string' || body.job_description.length > 5000) return { error: 'หน้าที่เพิ่มเติมยาวเกินไป (ไม่เกิน 5,000 ตัวอักษร)' };
    out.job_description = body.job_description.trim();
  }
  return { fields: out };
}
function saveEmployeeFields(userId, fields, oldStart) {
  const keys = Object.keys(fields);
  if (keys.length) db.prepare(`UPDATE users SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => fields[k]), userId);
  // วันเริ่มงานเป็นค่าเดียวกับหน้า "สิทธิ์วันลา": เปลี่ยนแล้วจัดรอบ/สิทธิ์วันลาให้ตรงด้วย เหมือนแก้จากหน้านั้น
  if ('start_date' in fields && fields.start_date !== (oldStart || null)) {
    entitlement.rekeyUser(userId);
    entitlement.syncUser(userId);
  }
}
// ตำแหน่งที่ยังไม่อยู่ในรายการตำแหน่งงาน: เพิ่มให้อัตโนมัติ เพื่อให้ไปตั้ง Job Description ได้
function ensurePosition(name, department) {
  const n = String(name || '').trim();
  if (n) db.prepare('INSERT OR IGNORE INTO positions (name, department) VALUES (?, ?)').run(n, department || '');
}
const withInfo = (u) => ({ ...u, ...employeeInfo.computed(u) });

// โปรไฟล์ของตัวเอง
router.put('/me', requireAuth, (req, res) => {
  const { full_name, full_name_en, email, phone, position, department, email_notify, avatar_url, address } = req.body;
  if (typeof full_name !== 'string' || !full_name.trim()) {
    return res.status(400).json({ error: 'กรุณากรอกชื่อ-นามสกุล' });
  }
  const textOk = (v) => v === undefined || v === null || (typeof v === 'string' && v.length <= 200);
  if (![email, phone, position, full_name_en].every(textOk)) {
    return res.status(400).json({ error: 'ข้อมูลโปรไฟล์ไม่ถูกต้องหรือยาวเกินไป' });
  }
  if (emailError(email)) return res.status(400).json({ error: emailError(email) });
  if (addressError(address)) return res.status(400).json({ error: addressError(address) });
  if (avatar_url && (typeof avatar_url !== 'string' || avatar_url.length > 3_000_000 || !/^(data:image\/|\/|https?:\/\/)/.test(avatar_url))) {
    return res.status(400).json({ error: 'รูปโปรไฟล์ไม่ถูกต้องหรือมีขนาดใหญ่เกินไป' });
  }
  // แผนกมีผลต่อสิทธิ์ (เช่น เมนู Visit ของแผนก Engineer และสายอนุมัติ) จึงให้เฉพาะ Admin เปลี่ยนได้ — พนักงานแก้ได้แค่ข้อมูลส่วนตัว
  const cur = db.prepare('SELECT department, position FROM users WHERE id = ?').get(req.session.userId);
  // ตรวจแผนกเฉพาะเมื่อ Admin เปลี่ยนเป็นค่าใหม่ — ถ้าแผนกเดิมถูกลบ/เปลี่ยนชื่อออกจากรายการ ผู้ใช้ยังบันทึกโปรไฟล์ส่วนอื่นได้
  if (req.session.role === 'Admin' && department !== (cur ? cur.department : '') && !isValidDepartment(department)) {
    return res.status(400).json({ error: 'แผนกไม่ถูกต้อง กรุณาเลือกจากรายการ' });
  }
  const newDept = req.session.role === 'Admin' ? department : (cur ? cur.department : '');
  // ตำแหน่งงานผูกกับ Job Description -> ให้ Admin เปลี่ยนเหมือนแผนก (พนักงานแก้เองไม่ได้)
  const newPos = req.session.role === 'Admin' ? (position || '') : (cur ? cur.position || '' : '');
  db.prepare(`
    UPDATE users SET full_name = ?, full_name_en = COALESCE(?, full_name_en), email = ?, phone = ?, position = ?, department = ?, email_notify = ?, avatar_url = ?
    WHERE id = ?
  `).run(full_name.trim(), enName(full_name_en), String(email || '').trim(), phone || '', newPos, newDept, email_notify ? 1 : 0, avatar_url || null, req.session.userId);
  // ที่อยู่ปัจจุบัน: พนักงานแก้ของตัวเองได้ (ไม่ได้ส่งมา = คงค่าเดิม)
  if (address !== undefined) db.prepare('UPDATE users SET address = ? WHERE id = ?').run(String(address || '').trim(), req.session.userId);
  res.json({ ok: true });
});

// ลายเซ็นของตัวเอง (ใช้ฝังในเอกสาร PDF ที่อนุมัติแล้ว) — ดู/แก้ได้เฉพาะของตัวเองเท่านั้น
router.get('/me/signature', requireAuth, (req, res) => {
  res.json({ data_url: signature.getDataUrl(req.session.userId) });
});
router.put('/me/signature', requireAuth, (req, res) => {
  const r = signature.save(req.session.userId, req.body && req.body.data_url);
  if (r.error) return res.status(400).json({ error: r.error });
  logAction(req.session.userId, 'update_signature', 'อัปโหลด/เปลี่ยนลายเซ็น');
  res.json({ ok: true });
});
router.delete('/me/signature', requireAuth, (req, res) => {
  signature.remove(req.session.userId);
  logAction(req.session.userId, 'delete_signature', 'ลบลายเซ็น');
  res.json({ ok: true });
});

router.put('/me/password', requireAuth, (req, res) => {
  const { current_password, new_password } = req.body;
  if (typeof current_password !== 'string' || !current_password) {
    return res.status(400).json({ error: 'กรุณากรอกรหัสผ่านปัจจุบัน' });
  }
  if (typeof new_password !== 'string' || new_password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `รหัสผ่านใหม่ต้องมีอย่างน้อย ${MIN_PASSWORD_LENGTH} ตัวอักษร` });
  }
  if (new_password.length > 200) {
    return res.status(400).json({ error: 'รหัสผ่านใหม่ยาวเกินไป' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  if (!bcrypt.compareSync(current_password, user.password_hash)) {
    return res.status(400).json({ error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' });
  }
  const newHash = bcrypt.hashSync(new_password, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.session.userId);
  res.json({ ok: true });
});

// รายชื่อผู้ใช้ในแผนกหนึ่งๆ (สำหรับ dropdown เลือกคน เช่น เชิญ Engineer ร่วมทีมไป Visit) - ทุกคนที่ login แล้วดูได้ ไม่ใช่แค่ Admin
router.get('/by-department/:dept', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT DISTINCT u.id, u.full_name FROM users u
    JOIN user_departments ud ON ud.user_id = u.id
    WHERE ud.department = ? AND u.is_active = 1
    ORDER BY u.full_name
  `).all(req.params.dept);
  res.json({ users: rows });
});

// รายชื่อพนักงานทุกแผนก (เฉพาะชื่อ + แผนก) สำหรับช่อง "ผู้ร่วมงาน" เมื่อต้องการเลือกคนนอกแผนก Engineer - ทุกคนที่ login แล้วดูได้
router.get('/directory', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT id, full_name, department FROM users WHERE is_active = 1 ORDER BY full_name
  `).all();
  res.json({ users: rows });
});

// ข้อมูลพนักงานสำหรับหน้าโปรไฟล์ (ข้อมูลส่วนตัว / การจ้างงาน / Job Description / สถานะ)
// ดูได้: เจ้าตัว, Admin, และคนที่มีสิทธิ์ดูแลโปรไฟล์คนนั้น (สิทธิ์เดียวกับดู KPI) — วันเกิด/อายุเป็นข้อมูลส่วนบุคคล คนอื่นดูไม่ได้
router.get('/:id/employee-info', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const allowed = id === Number(req.session.userId) || req.session.role === 'Admin' || canEditProfile(req.session.userId, id);
  if (!allowed) return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ดูข้อมูลนี้' });
  const u = db.prepare(`SELECT id, full_name, full_name_en, position, department, is_active, start_date, start_date_approx, birth_date, job_description, address FROM users WHERE id = ?`).get(id);
  if (!u) return res.status(404).json({ error: 'ไม่พบพนักงาน' });
  const pos = u.position ? db.prepare('SELECT name, department, job_description, updated_at FROM positions WHERE name = ?').get(String(u.position).trim()) : null;
  res.json({
    employee: { ...u, is_active: !!u.is_active, departments: getDepartmentsForUser(u.id), ...employeeInfo.computed(u) },
    position: pos || null,
    today: employeeInfo.todayBangkok(),
    retire_age: employeeInfo.RETIRE_AGE
  });
});

// ---------- ADMIN: จัดการผู้ใช้ ----------
router.get('/', requireAuth, requireRole('Admin'), (req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY id').all();
  res.json({ users: rows.map(u => withInfo({ ...sanitize(u), departments: getDepartmentsForUser(u.id) })) });
});

router.post('/', requireAuth, requireRole('Admin'), (req, res) => {
  const { username, password, full_name, full_name_en, email, phone, position, departments, role } = req.body;
  if (!username || !password || !full_name) {
    return res.status(400).json({ error: 'กรุณากรอกข้อมูลให้ครบถ้วน' });
  }
  if (emailError(email)) return res.status(400).json({ error: emailError(email) });
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `รหัสผ่านต้องมีอย่างน้อย ${MIN_PASSWORD_LENGTH} ตัวอักษร` });
  }
  if (role !== undefined && role !== null && role !== '' && !VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: 'ตำแหน่ง (role) ไม่ถูกต้อง' });
  }
  const deptList = Array.isArray(departments) ? departments.filter(Boolean) : [];
  const invalidDept = deptList.find(d => !isValidDepartment(d));
  if (invalidDept) {
    return res.status(400).json({ error: `แผนก "${invalidDept}" ไม่ถูกต้อง กรุณาเลือกจากรายการ` });
  }
  const emp = employeeFields(req.body);
  if (emp.error) return res.status(400).json({ error: emp.error });
  const dup = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (dup) return res.status(400).json({ error: 'ชื่อผู้ใช้นี้มีอยู่แล้ว' });

  const info = db.prepare(`
    INSERT INTO users (username, password_hash, full_name, full_name_en, email, phone, position, department, role)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(username, bcrypt.hashSync(password, 10), full_name, enName(full_name_en) || '',String(email || '').trim(), phone || '', position || '', deptList[0] || '', role || 'Employee');
  setDepartmentsForUser(info.lastInsertRowid, deptList);
  saveEmployeeFields(info.lastInsertRowid, emp.fields, null);
  ensurePosition(position, deptList[0]);
  logAction(req.session.userId, 'create_user', `สร้างผู้ใช้ใหม่ ${username} (${full_name})`);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put('/:id', requireAuth, requireRole('Admin'), (req, res) => {
  const { full_name, full_name_en, email, phone, position, departments, role } = req.body;
  const exists = db.prepare('SELECT id, role, is_active, start_date FROM users WHERE id = ?').get(req.params.id);
  if (!exists) return res.status(404).json({ error: 'ไม่พบผู้ใช้' });
  if (!VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: 'ตำแหน่ง (role) ไม่ถูกต้อง' });
  }
  if (typeof full_name !== 'string' || !full_name.trim()) {
    return res.status(400).json({ error: 'กรุณากรอกชื่อ-นามสกุล' });
  }
  if (![email, phone, position, full_name_en].every((v) => v === undefined || v === null || (typeof v === 'string' && v.length <= 200))) {
    return res.status(400).json({ error: 'ข้อมูลผู้ใช้ไม่ถูกต้องหรือยาวเกินไป' });
  }
  if (emailError(email)) return res.status(400).json({ error: emailError(email) });
  const emp = employeeFields(req.body);
  if (emp.error) return res.status(400).json({ error: emp.error });
  // กันระบบไม่มี Admin เหลือเลย: ห้ามลดสิทธิ์ Admin คนสุดท้ายที่ยังใช้งานอยู่
  if (exists.role === 'Admin' && role !== 'Admin' && exists.is_active) {
    const otherAdmins = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'Admin' AND is_active = 1 AND id != ?`).get(req.params.id).c;
    if (otherAdmins === 0) {
      return res.status(400).json({ error: 'ไม่สามารถลดสิทธิ์ผู้ดูแลระบบคนสุดท้ายได้ ต้องมี Admin อย่างน้อย 1 คน' });
    }
  }
  const deptList = Array.isArray(departments) ? departments.filter(Boolean) : [];
  const invalidDept = deptList.find(d => !isValidDepartment(d));
  if (invalidDept) {
    return res.status(400).json({ error: `แผนก "${invalidDept}" ไม่ถูกต้อง กรุณาเลือกจากรายการ` });
  }
  db.prepare(`
    UPDATE users SET full_name = ?, full_name_en = COALESCE(?, full_name_en), email = ?, phone = ?, position = ?, role = ?
    WHERE id = ?
  `).run(full_name, enName(full_name_en), String(email || '').trim(), phone || '', position || '', role, req.params.id);
  setDepartmentsForUser(req.params.id, deptList);
  saveEmployeeFields(req.params.id, emp.fields, exists.start_date);
  ensurePosition(position, deptList[0]);
  logAction(req.session.userId, 'update_user', `แก้ไขข้อมูลผู้ใช้ #${req.params.id} (${full_name})`);
  res.json({ ok: true });
});

// เปิด/ปิดการใช้งานบัญชี
router.patch('/:id/active', requireAuth, requireRole('Admin'), (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'ไม่พบผู้ใช้' });
  if (Number(req.params.id) === req.session.userId) {
    return res.status(400).json({ error: 'ไม่สามารถระงับบัญชีของตัวเองได้' });
  }
  const isActive = req.body.is_active ? 1 : 0;
  db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(isActive, req.params.id);
  logAction(req.session.userId, isActive ? 'enable_user' : 'disable_user',
    `${isActive ? 'เปิดใช้งาน' : 'ระงับการใช้งาน'}บัญชี ${target.username} (${target.full_name})`);
  res.json({ ok: true, is_active: !!isActive });
});

// Admin รีเซ็ตรหัสผ่านให้ผู้ใช้ (ใช้กรณีพนักงานลืมรหัสผ่าน)
router.put('/:id/password', requireAuth, requireRole('Admin'), (req, res) => {
  const { new_password } = req.body;
  if (!new_password || String(new_password).length < 6) {
    return res.status(400).json({ error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' });
  }
  const target = db.prepare('SELECT username, full_name FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'ไม่พบผู้ใช้' });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(new_password), 10), req.params.id);
  // ไม่ใส่รหัสผ่านลงใน log
  logAction(req.session.userId, 'reset_password', `รีเซ็ตรหัสผ่านให้ ${target.username} (${target.full_name})`);
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, requireRole('Admin'), (req, res) => {
  if (Number(req.params.id) === req.session.userId) {
    return res.status(400).json({ error: 'ไม่สามารถลบบัญชีของตัวเองได้' });
  }
  const target = db.prepare('SELECT username, full_name FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'ไม่พบผู้ใช้' });
  try {
    db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  } catch (err) {
    // ผู้ใช้รายนี้มีข้อมูลเชื่อมโยงอยู่ในระบบ (เคยส่งคำขอ Visit, อนุมัติ, มี log ฯลฯ)
    // ลบไม่ได้เพราะจะทำให้ข้อมูลเก่าเสียหาย (ประวัติ Visit ไม่รู้ว่าใครเป็นคนขอ) — ให้ระงับการใช้งานแทน
    if (err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || err.code === 'SQLITE_CONSTRAINT') {
      return res.status(400).json({
        error: `ไม่สามารถลบผู้ใช้ "${target.full_name}" ได้ เนื่องจากมีข้อมูลเชื่อมโยงอยู่ในระบบ (เคยส่งคำขอ Visit / อนุมัติ / มีประวัติการใช้งาน) กรุณากด "ระงับการใช้งาน" แทนการลบ เพื่อไม่ให้ข้อมูลเก่าเสียหาย`
      });
    }
    throw err;
  }
  logAction(req.session.userId, 'delete_user', `ลบผู้ใช้ ${target.username} (${target.full_name})`);
  res.json({ ok: true });
});

module.exports = router;