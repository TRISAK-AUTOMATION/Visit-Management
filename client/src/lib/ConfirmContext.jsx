// client/src/lib/ConfirmContext.jsx - กล่องยืนยันกลางจอใช้ได้ทั้งระบบ (แทน window.confirm ของเบราว์เซอร์)
// ใช้: import { confirmDialog } from '../lib/ConfirmContext';
//      if (!(await confirmDialog('ลบรายการนี้?', { tone: 'danger', confirm: 'ลบ' }))) return;
// tone: danger = ลบ/ย้อนกลับไม่ได้ (แดง) · warning = ยกเลิก/รีเซ็ต (ส้ม) · info = เตือนทั่วไป (น้ำเงิน, ค่าเริ่มต้น)
// บรรทัดแรกของข้อความ = หัวข้อ (ถ้าไม่ได้ส่ง title มา) ที่เหลือเป็นคำอธิบาย
// ConfirmProvider ครอบทั้งแอปไว้ใน main.jsx แล้ว จึงเรียก confirmDialog() จากไฟล์ไหนก็ได้ไม่ต้องใช้ hook
import React, { useCallback, useEffect } from 'react';
import { useNoteDialog } from '../components/NoteDialog';

const ICONS = { danger: '!', warning: '!', info: '?', success: '✓' };
let current = null; // ฟังก์ชันของ Provider ที่ mount อยู่

export function confirmDialog(message, opts) {
  if (!current) return Promise.resolve(window.confirm(message)); // กันกรณียังไม่มี Provider
  return current(message, opts);
}

export function ConfirmProvider({ children }) {
  const { askNote, noteDialog } = useNoteDialog();
  const ask = useCallback(async (message, opts = {}) => {
    const tone = opts.tone || 'info';
    let title = opts.title; let body = String(message || '');
    if (!title) {
      const [first, ...rest] = body.split('\n');
      title = first; body = rest.join('\n').trim();
    }
    const r = await askNote('x', {
      icon: opts.icon || ICONS[tone] || '?', tone, title, subtitle: opts.subtitle,
      message: body, input: 'none', confirm: opts.confirm || 'ยืนยัน'
    });
    return r !== null;
  }, [askNote]);
  useEffect(() => { current = ask; return () => { if (current === ask) current = null; }; }, [ask]);
  return <>{children}{noteDialog}</>;
}
