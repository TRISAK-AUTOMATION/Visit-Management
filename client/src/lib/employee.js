// client/src/lib/employee.js - คำนวณ/จัดรูปแบบข้อมูลพนักงานฝั่งหน้าเว็บ
// ใช้สูตรเดียวกับ utils/employeeInfo.js ฝั่ง server (ใช้แสดงตัวอย่างทันทีตอน Admin แก้วันที่ในฟอร์ม)
export const RETIRE_AGE = 60;

function parse(d) {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(String(d))) return null;
  const [y, m, day] = String(d).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== day) return null;
  return { y, m, d: day };
}

export function todayLocalISO() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

export function diffYMD(from, to = todayLocalISO()) {
  const a = parse(from), b = parse(to);
  if (!a || !b) return null;
  const end = Date.UTC(b.y, b.m - 1, b.d);
  if (end < Date.UTC(a.y, a.m - 1, a.d)) return null;
  let total = (b.y - a.y) * 12 + (b.m - a.m);
  if (b.d < a.d) total -= 1;
  const ay = a.y + Math.floor((a.m - 1 + total) / 12), am = (a.m - 1 + total) % 12;
  const lastDay = new Date(Date.UTC(ay, am + 1, 0)).getUTCDate();
  const anchor = Date.UTC(ay, am, Math.min(a.d, lastDay));
  return { years: Math.floor(total / 12), months: total % 12, days: Math.round((end - anchor) / 86400000) };
}

export function ageYears(birth, today) {
  const r = diffYMD(birth, today);
  return r ? r.years : null;
}

export function ageFlag(birth, today) {
  const a = ageYears(birth, today);
  return a === null ? null : (a >= RETIRE_AGE ? 'Y' : 'N');
}

// { years, months, days } -> "2 ปี 5 เดือน 12 วัน" (ข้ามหน่วยที่เป็น 0 ยกเว้นทั้งหมดเป็น 0)
export function tenureText(t) {
  if (!t) return '-';
  const parts = [];
  if (t.years) parts.push(`${t.years} ปี`);
  if (t.months) parts.push(`${t.months} เดือน`);
  if (t.days || !parts.length) parts.push(`${t.days} วัน`);
  return parts.join(' ');
}

const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
// "1990-04-15" -> "15 เม.ย. 2533"
// วันเริ่มงานที่ทราบแค่เดือน/ปี
export function thaiMonthYear(d) {
  const p = parse(d);
  return p ? `${TH_MONTHS[p.m - 1]} ${p.y + 543}` : '-';
}
export function startDateText(d, approx) {
  return approx ? `${thaiMonthYear(d)} (ไม่ทราบวันที่)` : thaiDate(d);
}
// อายุงานแบบประมาณ (ไม่แสดงจำนวนวัน เพราะวันที่เริ่มงานเป็นค่าสมมติวันที่ 1)
export function tenureTextApprox(t, approx) {
  if (!t) return '-';
  if (!approx) return tenureText(t);
  const parts = [];
  if (t.years) parts.push(`${t.years} ปี`);
  if (t.months || !parts.length) parts.push(`${t.months} เดือน`);
  return 'ประมาณ ' + parts.join(' ');
}
export function thaiDate(d) {
  const p = parse(d);
  return p ? `${p.d} ${TH_MONTHS[p.m - 1]} ${p.y + 543}` : '-';
}
