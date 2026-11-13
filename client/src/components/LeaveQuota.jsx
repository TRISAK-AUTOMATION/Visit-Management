// client/src/components/LeaveQuota.jsx - แสดงวันลาคงเหลือ (สิทธิ์ / ใช้ไป / รออนุมัติ / คงเหลือ)
// ตัวเลขมาจาก GET /api/leave-requests/quota/me (คำนวณแบบเดียวกับตอนระบบตรวจโควต้าตอนส่งคำขอ) จึงตรงกันทุกที่
import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';

const HOURS_PER_DAY = 8;
// 2.5 -> "2 วัน 4 ชม." / 0.125 -> "1 ชม." / 3 -> "3 วัน" (ลารายชั่วโมงหักเป็นเศษวัน 8 ชม. = 1 วัน)
export function fmtLeaveDays(n) {
  const v = Math.max(0, Number(n) || 0);
  let d = Math.floor(v + 1e-9);
  let h = Math.round((v - d) * HOURS_PER_DAY * 10) / 10;
  if (h >= HOURS_PER_DAY) { d += 1; h = 0; }
  if (!d && !h) return '0 วัน';
  return [d ? `${d} วัน` : '', h ? `${h} ชม.` : ''].filter(Boolean).join(' ');
}

// refreshKey: เปลี่ยนค่าเมื่อต้องการโหลดยอดใหม่ (เช่น หลังส่ง/ยกเลิกคำขอ)
export function useLeaveQuota(date, exclude, refreshKey = 0) {
  const [quotas, setQuotas] = useState(null);
  useEffect(() => {
    let alive = true;
    const qs = new URLSearchParams();
    if (date) qs.set('date', date);
    if (exclude) qs.set('exclude', exclude);
    api.get(`/api/leave-requests/quota/me?${qs}`).then(r => { if (alive) setQuotas(r.quotas); }).catch(() => { if (alive) setQuotas([]); });
    return () => { alive = false; };
  }, [date, exclude, refreshKey]);
  return quotas;
}

// บรรทัดเดียวใต้ช่องประเภทการลาในฟอร์ม: "คงเหลือ 4 วัน จากสิทธิ์ 6 วัน (รออนุมัติ 1 วัน)"
export function QuotaLine({ q, charge = 0, forApprover = false }) {
  if (!q) return null;
  const after = q.remaining - (charge || 0);
  const over = charge > 0 && after < -1e-9;
  const overBy = Math.min(charge, -after); // วันที่เกินสิทธิ์ (ถ้าคงเหลือติดลบอยู่แล้ว = ทั้งใบ)
  return (
    <div className={`lq-line ${over ? 'over' : q.remaining <= 0 ? 'zero' : ''}`}>
      คงเหลือ <b>{fmtLeaveDays(q.remaining)}</b> จากสิทธิ์ {fmtLeaveDays(q.total)}
      {q.reserved > 0 && <> · รออนุมัติอยู่ {fmtLeaveDays(q.reserved)}</>}
      {q.label && <span className="muted">{q.label}</span>}
      {charge > 0 && (over
        ? <div>⚠️ ใบนี้ใช้ {fmtLeaveDays(charge)} — <b>เกินสิทธิ์ที่กำหนด {fmtLeaveDays(overBy)}</b> {forApprover ? ' — พิจารณาตามเหตุผลที่แจ้ง' : ' (ยังส่งได้ ผู้อนุมัติจะเห็นว่าเกินสิทธิ์)'}</div>
        : <div className="muted">ถ้าอนุมัติใบนี้ ({fmtLeaveDays(charge)}) จะเหลือ {fmtLeaveDays(after)}</div>)}
    </div>
  );
}

// แถบสรุป 3 ประเภท (หน้าลาของฉัน)
export function QuotaStrip({ quotas }) {
  if (!quotas || !quotas.length) return null;
  return (
    <div className="lq-strip">
      {quotas.map(q => (
        <div key={q.leave_type} className={`lq-card ${q.remaining <= 0 ? 'zero' : ''}`}>
          <span>{q.leave_type}คงเหลือ</span>
          <b>{fmtLeaveDays(q.remaining)}</b>
          <small>สิทธิ์ {fmtLeaveDays(q.total)} · ใช้ไป {fmtLeaveDays(q.used)}{q.reserved > 0 ? ` · รออนุมัติ ${fmtLeaveDays(q.reserved)}` : ''}</small>
        </div>
      ))}
    </div>
  );
}
