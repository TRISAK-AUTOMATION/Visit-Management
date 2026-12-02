// ทดสอบการคำนวณอายุงาน / อายุ / สถานะอายุ N-Y (utils/employeeInfo.js)
const test = require('node:test');
const assert = require('node:assert');
const { diffYMD, ageYears, ageFlag, isValidDate } = require('../utils/employeeInfo');

test('อายุงาน: ปี เดือน วัน แบบปฏิทิน', () => {
  assert.deepStrictEqual(diffYMD('2024-06-18', '2026-11-30'), { years: 2, months: 5, days: 12 });
  assert.deepStrictEqual(diffYMD('2026-11-30', '2026-11-30'), { years: 0, months: 0, days: 0 });
  assert.deepStrictEqual(diffYMD('2025-11-30', '2026-11-30'), { years: 1, months: 0, days: 0 });
});

test('อายุงาน: ยืมวันจากเดือนก่อนหน้า (เดือนสั้น/ปีอธิกสุรทิน)', () => {
  assert.deepStrictEqual(diffYMD('2024-01-31', '2024-03-01'), { years: 0, months: 1, days: 1 }); // ก.พ. 2024 มี 29 วัน
  assert.deepStrictEqual(diffYMD('2023-01-31', '2023-03-01'), { years: 0, months: 1, days: 1 });
  assert.deepStrictEqual(diffYMD('2020-12-15', '2021-01-10'), { years: 0, months: 0, days: 26 });
});

test('อายุงาน: วันที่ในอนาคต/รูปแบบผิด = null', () => {
  assert.strictEqual(diffYMD('2027-01-01', '2026-11-30'), null);
  assert.strictEqual(diffYMD('', '2026-11-30'), null);
  assert.strictEqual(diffYMD('2026-02-31', '2026-11-30'), null);
  assert.strictEqual(isValidDate('2026-02-29'), false);
  assert.strictEqual(isValidDate('2024-02-29'), true);
});

test('อายุ และสถานะ N/Y (เกณฑ์ 60 ปี)', () => {
  assert.strictEqual(ageYears('1966-12-01', '2026-11-30'), 59);
  assert.strictEqual(ageFlag('1966-12-01', '2026-11-30'), 'N'); // อีก 1 วันครบ 60
  assert.strictEqual(ageFlag('1966-11-30', '2026-11-30'), 'Y'); // วันเกิดวันนี้ ครบ 60 พอดี
  assert.strictEqual(ageFlag('1950-01-01', '2026-11-30'), 'Y');
  assert.strictEqual(ageFlag('', '2026-11-30'), null);
});
