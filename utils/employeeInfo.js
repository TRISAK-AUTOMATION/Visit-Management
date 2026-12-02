// utils/employeeInfo.js - คำนวณข้อมูลพนักงานจากวันที่จริง (ไม่เก็บค่าที่คำนวณลงฐานข้อมูล จึงอัปเดตเองทุกวัน)
//   อายุงาน = วันที่เริ่มงาน -> วันนี้ (ปี/เดือน/วัน)
//   อายุ     = วันเกิด -> วันนี้ (ปีเต็ม)
//   สถานะอายุ N/Y: N = อายุยังไม่ถึง 60 ปี, Y = อายุ 60 ปีขึ้นไป (ไม่มีวันเกิด = null)
// "วันนี้" ใช้เวลาไทย (UTC+7) ไม่ขึ้นกับเขตเวลาของเครื่อง server
const RETIRE_AGE = 60;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function todayBangkok() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function parse(d) {
  if (!d || !DATE_RE.test(String(d))) return null;
  const [y, m, day] = String(d).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== day) return null; // กัน 2026-02-31
  return { y, m, d: day };
}

function isValidDate(d) { return parse(d) !== null; }

// ผลต่างแบบปฏิทิน: นับเดือนเต็มก่อน (วันที่เกินสิ้นเดือนให้ชิดสิ้นเดือน) แล้วนับวันที่เหลือ
//   2024-06-18 -> 2026-11-30 = 2 ปี 5 เดือน 12 วัน / 2024-01-31 -> 2024-03-01 = 1 เดือน 1 วัน
function diffYMD(from, to = todayBangkok()) {
  const a = parse(from), b = parse(to);
  if (!a || !b) return null;
  const end = Date.UTC(b.y, b.m - 1, b.d);
  if (end < Date.UTC(a.y, a.m - 1, a.d)) return null; // ยังไม่ถึงวันนั้น
  let total = (b.y - a.y) * 12 + (b.m - a.m);
  if (b.d < a.d) total -= 1;
  const ay = a.y + Math.floor((a.m - 1 + total) / 12), am = (a.m - 1 + total) % 12;
  const lastDay = new Date(Date.UTC(ay, am + 1, 0)).getUTCDate();
  const anchor = Date.UTC(ay, am, Math.min(a.d, lastDay));
  return { years: Math.floor(total / 12), months: total % 12, days: Math.round((end - anchor) / 86400000) };
}

function ageYears(birth, today = todayBangkok()) {
  const r = diffYMD(birth, today);
  return r ? r.years : null;
}

function ageFlag(birth, today = todayBangkok()) {
  const a = ageYears(birth, today);
  return a === null ? null : (a >= RETIRE_AGE ? 'Y' : 'N');
}

// ข้อมูลสรุปที่แนบไปกับแต่ละคน (หน้า Admin / หน้าโปรไฟล์)
function computed(u, today = todayBangkok()) {
  return {
    tenure: diffYMD(u.start_date, today),
    age: ageYears(u.birth_date, today),
    age_flag: ageFlag(u.birth_date, today)
  };
}

module.exports = { RETIRE_AGE, todayBangkok, isValidDate, diffYMD, ageYears, ageFlag, computed };
