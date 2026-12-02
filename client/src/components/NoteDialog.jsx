// client/src/components/NoteDialog.jsx - หน้าต่างกลางจอ (แบบ Bootstrap modal) สำหรับใส่ความคิดเห็น/เหตุผล ตอนอนุมัติ / ไม่อนุมัติ / ส่งกลับแก้ไข / ยกเลิก
// ใช้แทน prompt() ของเบราว์เซอร์ (ที่ขึ้นเป็นกล่องเทาบนสุดของจอ พร้อมชื่อเว็บ)
// ใช้: const { askNote, noteDialog } = useNoteDialog();
//      const note = await askNote('approve');   // ได้ข้อความ (อาจเป็น '') หรือ null ถ้ากดยกเลิก/ปิด
//      ...  {noteDialog}
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// ค่าเริ่มต้นของแต่ละการกระทำ (ส่ง options เพิ่มเพื่อเปลี่ยนข้อความได้)
const PRESETS = {
  approve: { icon: '✓', tone: 'success', title: 'ยืนยันการอนุมัติ', label: 'ความคิดเห็น (ถ้ามี)', placeholder: 'เช่น อนุมัติตามที่ขอ', confirm: 'อนุมัติ', required: false },
  reject: { icon: '✕', tone: 'danger', title: 'ไม่อนุมัติคำขอนี้', label: 'เหตุผลที่ไม่อนุมัติ', placeholder: 'ระบุเหตุผลให้ผู้ขอทราบ', confirm: 'ไม่อนุมัติ', required: false },
  revision: { icon: '↺', tone: 'warning', title: 'ส่งกลับให้แก้ไข', label: 'สิ่งที่ต้องการให้ผู้ขอแก้ไข', placeholder: 'เช่น แก้เวลาเริ่มให้ตรงกับใบงาน', confirm: 'ส่งกลับแก้ไข', required: true },
  cancel: { icon: '!', tone: 'danger', title: 'ยกเลิกใบลาที่อนุมัติแล้ว', label: 'เหตุผล (ถ้ามี)', placeholder: '', confirm: 'ยืนยันยกเลิก', required: false }
};

export function useNoteDialog() {
  const [cfg, setCfg] = useState(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const resolver = useRef(null);
  const areaRef = useRef(null);

  const askNote = useCallback((action, opts = {}) => new Promise((resolve) => {
    resolver.current = resolve;
    setText(opts.defaultValue ? String(opts.defaultValue) : ''); setErr(''); // defaultValue = เติมค่าเดิมไว้ให้ (เช่น เปลี่ยนชื่อ)
    setCfg({ ...(PRESETS[action] || PRESETS.approve), ...opts });
  }), []);

  const close = (value) => {
    setCfg(null);
    const r = resolver.current; resolver.current = null;
    if (r) r(value);
  };
  const submit = () => {
    if (cfg.input === 'none') { close(''); return; } // แบบยืนยันอย่างเดียว -> '' = ยืนยัน, null = ยกเลิก
    const v = cfg.input === 'password' ? text : text.trim();
    if (cfg.required && !v) { setErr(`กรุณาระบุ${cfg.label}`); areaRef.current && areaRef.current.focus(); return; }
    if (cfg.minLength && v.length < cfg.minLength) { setErr(`ต้องมีอย่างน้อย ${cfg.minLength} ตัวอักษร`); areaRef.current && areaRef.current.focus(); return; }
    close(v);
  };

  // Esc = ยกเลิก / Ctrl+Enter = ยืนยัน + โฟกัสช่องพิมพ์ทันทีที่เปิด + ล็อกการเลื่อนหน้าข้างหลัง
  useEffect(() => {
    if (!cfg) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } }; // capture + หยุดไม่ให้ป๊อปอัปข้างหลังปิดตาม
    window.addEventListener('keydown', onKey, true);
    const t = setTimeout(() => areaRef.current && areaRef.current.focus(), 60);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey, true); clearTimeout(t); document.body.style.overflow = prev; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg]);

  const noteDialog = cfg ? createPortal(
    <div className="nd-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(null); }}>
      <div className={`nd-dialog nd-${cfg.tone}`} role="dialog" aria-modal="true" aria-labelledby="nd-title">
        <div className="nd-header">
          <span className="nd-icon" aria-hidden="true">{cfg.icon}</span>
          <div className="nd-head-text">
            <h5 id="nd-title">{cfg.title}</h5>
            {cfg.subtitle && <div className="nd-sub">{cfg.subtitle}</div>}
          </div>
          <button type="button" className="nd-x" aria-label="ปิด" onClick={() => close(null)}>×</button>
        </div>
        {(cfg.message || cfg.input !== 'none') && <div className="nd-body">
          {cfg.message && <p className="nd-msg">{cfg.message}</p>}
          {cfg.input !== 'none' && <>
            <label className="nd-label" htmlFor="nd-text">{cfg.label}{cfg.required && <span className="nd-req"> *</span>}</label>
            {cfg.input === 'password' || cfg.input === 'text' ? (
              <input
                id="nd-text" ref={areaRef} type="text" autoComplete="off" maxLength={200}
                className={`nd-input ${err ? 'is-invalid' : ''}`}
                value={text} placeholder={cfg.placeholder}
                onChange={(e) => { setText(e.target.value); if (err) setErr(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
              />
            ) : (
              <textarea
                id="nd-text" ref={areaRef} rows={3} maxLength={500}
                className={`nd-input ${err ? 'is-invalid' : ''}`}
                value={text} placeholder={cfg.placeholder}
                onChange={(e) => { setText(e.target.value); if (err) setErr(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); } }}
              />
            )}
            {err ? <div className="nd-err">{err}</div> : cfg.hint ? <div className="nd-hint">{cfg.hint}</div> : (cfg.input ? null : <div className="nd-hint">{text.length}/500 · กด Ctrl+Enter เพื่อยืนยัน</div>)}
          </>}
        </div>}
        <div className="nd-footer">
          <button type="button" className="btn btn-outline" onClick={() => close(null)}>ยกเลิก</button>
          <button type="button" ref={cfg.input === 'none' ? areaRef : undefined} className={`btn nd-ok nd-ok-${cfg.tone}`} onClick={submit}>{cfg.confirm}</button>
        </div>
      </div>
    </div>,
    document.body
  ) : null;

  return { askNote, noteDialog };
}
