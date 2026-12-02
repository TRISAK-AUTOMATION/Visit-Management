// ปุ่ม "← ย้อนกลับ" — กลับไปหน้าที่กดเข้ามา (ประวัติในแอป) ถ้าเปิดหน้านี้ตรง ๆ (ไม่มีหน้าก่อนหน้า) ไปที่ fallback แทน
import React from 'react';
import { useNavigate } from 'react-router-dom';

export default function BackButton({ fallback = '/', label = 'ย้อนกลับ' }) {
  const navigate = useNavigate();
  const goBack = () => {
    const idx = window.history.state && typeof window.history.state.idx === 'number' ? window.history.state.idx : 0;
    if (idx > 0) navigate(-1); else navigate(fallback, { replace: true });
  };
  return (
    <button type="button" className="back-btn" onClick={goBack}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6" /></svg>
      {label}
    </button>
  );
}
