// client/src/pages/AdminLeaveBalances.jsx - Admin จัดการสิทธิ์วันลารายบุคคล
import React, { useState, useEffect } from 'react';
import Layout from '../components/Layout';
import PageHero from '../components/PageHero';
import PopupModal from '../components/PopupModal';
import { api } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import { confirmDialog } from '../lib/ConfirmContext';

const LEAVE_TYPES = [
  { key: 'ลาพักร้อน', col: 'vacation_total', ico: '🏖️' },
  { key: 'ลากิจ', col: 'personal_total', ico: '💼' },
  { key: 'ลาป่วย', col: 'sick_total', ico: '🤒' }
];
// ----- ตัวช่วยของหน้าตั้งเงื่อนไขสิทธิ์ตามอายุงาน -----
const ruleMonths = (r) => Math.round(Number(r.value) * (r.unit === 'year' ? 12 : 1));
const fmtTenure = (r) => { const m = ruleMonths(r); return m === 0 ? 'วันแรก' : m % 12 === 0 ? `${m / 12} ปี` : `${m} เดือน`; };
const ruleIssues = (list) => {
  const seen = new Map(); const dup = new Set();
  let neg = false; let drop = false; let prevDays = null;
  list.forEach(r => {
    if (r.value === '' || r.days === '' || Number(r.value) < 0 || Number(r.days) < 0 || Number.isNaN(Number(r.value)) || Number.isNaN(Number(r.days))) neg = true;
    const m = ruleMonths(r);
    if (seen.has(m)) { dup.add(r.i); dup.add(seen.get(m)); } else seen.set(m, r.i);
  });
  [...list].sort((a, b) => ruleMonths(a) - ruleMonths(b)).forEach(r => { const d = Number(r.days); if (prevDays !== null && d < prevDays) drop = true; prevDays = d; });
  return { dup, neg, drop, hasZero: list.some(r => ruleMonths(r) === 0) };
};
// สรุปเป็นบรรทัดเดียว เช่น "1 ปี: 6 วัน · 2 ปี: 12 วัน"
const ladderText = (list) => (list.length
  ? [...list].sort((a, b) => ruleMonths(a) - ruleMonths(b)).map(r => `${fmtTenure(r)}: ${r.days || 0} วัน`).join(' · ')
  : 'ยังไม่ได้ตั้ง');
const todayBkk = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
// อายุงาน (เดือนเต็ม) — logic เดียวกับ utils/leaveEntitlement.js (ฝั่งเซิร์ฟเวอร์เป็นตัวตัดสินจริงตอนบันทึก)
const tenureMonths = (start) => {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start || ''); const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayBkk());
  if (!a || !b) return null;
  let m = (b[1] - a[1]) * 12 + (b[2] - a[2]); if (Number(b[3]) < Number(a[3])) m -= 1;
  return Math.max(0, m);
};
const tenureText = (m) => (m === null || m === undefined ? '-' : m < 1 ? 'ไม่ถึง 1 เดือน' : `${m >= 12 ? `${Math.floor(m / 12)} ปี ` : ''}${m % 12 ? `${m % 12} เดือน` : ''}`.trim());
// ตัวคูณสัดส่วนปีแรก — เหมือน utils/leaveEntitlement.js (เฉพาะรอบปฏิทิน + เริ่มงานในปีนี้)
const prorateFactor = (start, settings) => {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start || ''); const t = todayBkk();
  if (!settings.prorate_first_year || settings.cycle !== 'calendar' || !a || a[1] !== t.slice(0, 4)) return 1;
  const day = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;
  const y = Number(a[1]); const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return Math.min(1, Math.max(0, (day(y, 12, 31) - day(y, Number(a[2]), Number(a[3])) + 1) / (leap ? 366 : 365)));
};
const calcTotals = (rules, months, factor = 1) => {
  const out = {};
  LEAVE_TYPES.forEach(t => {
    let best = null;
    rules.forEach(r => { if (r.leave_type === t.key && r.min_months <= months && (!best || r.min_months >= best.min_months)) best = r; });
    const d = best ? best.days : 0;
    out[t.col] = factor >= 1 ? d : Math.round(d * factor * 2) / 2;
  });
  return out;
};
const fmtThai = (iso) => { if (!iso) return '-'; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

export default function AdminLeaveBalances() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    vacation_total: 6, vacation_used: 0,
    personal_total: 3, personal_used: 0,
    sick_total: 30, sick_used: 0,
    note: ''
  });
  const [q, setQ] = useState('');
  const [rules, setRules] = useState([]);
  const [startDate, setStartDate] = useState('');
  const [auto, setAuto] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [draftRules, setDraftRules] = useState([]);
  const [settings, setSettings] = useState({ cycle: 'calendar', prorate_first_year: false });
  const [draftSettings, setDraftSettings] = useState({ cycle: 'calendar', prorate_first_year: false });
  const [selected, setSelected] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = async () => {
    const { balances, rules: rl, settings: st } = await api.get('/api/leave-requests/balances/all');
    setRows(balances);
    setRules(rl || []);
    if (st) setSettings(st);
  };
  useEffect(() => { load(); }, []);

  const openEdit = (row) => {
    setEditing(row);
    setForm({
      vacation_total: row.balance.vacation_total, vacation_used: row.balance.vacation_used,
      personal_total: row.balance.personal_total, personal_used: row.balance.personal_used,
      sick_total: row.balance.sick_total, sick_used: row.balance.sick_used,
      note: row.balance.note || ''
    });
    setStartDate(row.start_date || '');
    setAuto(!!row.auto_entitlement);
  };

  // เปิดคำนวณอัตโนมัติ: ช่อง "สิทธิ์" แสดงค่าที่คำนวณจากอายุงานตามกติกา (แก้เองไม่ได้)
  const autoTotals = auto && startDate ? calcTotals(rules, tenureMonths(startDate) ?? 0, prorateFactor(startDate, settings)) : null;
  const shownTotal = (col) => (autoTotals ? autoTotals[col] : form[col]);

  // ----- กติกาสิทธิ์ตามอายุงาน -----
  const openRules = () => {
    setDraftRules([...rules].sort((a, b) => a.min_months - b.min_months).map(r => {
      const yearly = r.min_months > 0 && r.min_months % 12 === 0;
      return { leave_type: r.leave_type, value: yearly ? r.min_months / 12 : r.min_months, unit: yearly ? 'year' : 'month', days: r.days };
    }));
    setDraftSettings(settings);
    setRulesOpen(true);
  };
  const updRule = (i, patch) => setDraftRules(list => list.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  // ขั้นใหม่ = อายุงานถัดจากขั้นสูงสุด +1 ปี และวันเท่าขั้นสูงสุด (แก้ต่อได้ทันที)
  const addRule = (type) => setDraftRules(list => {
    const mine = list.filter(r => r.leave_type === type);
    if (!mine.length) return [...list, { leave_type: type, value: 0, unit: 'month', days: 0 }];
    const top = mine.reduce((a, b) => (ruleMonths(b) > ruleMonths(a) ? b : a));
    const next = Math.floor(ruleMonths(top) / 12) + 1;
    return [...list, { leave_type: type, value: next, unit: 'year', days: top.days }];
  });
  const delRule = (i) => setDraftRules(list => list.filter((_, idx) => idx !== i));
  // เรียงขั้นตามอายุงานเมื่อพิมพ์เสร็จ (ไม่เรียงระหว่างพิมพ์ จะได้ไม่กระโดด)
  const sortRules = () => setDraftRules(list => list
    .map((r, idx) => ({ r, idx }))
    .sort((a, b) => (a.r.leave_type === b.r.leave_type ? (ruleMonths(a.r) - ruleMonths(b.r)) || (a.idx - b.idx) : 0))
    .map(x => x.r));
  const hasRuleErrors = LEAVE_TYPES.some(t => {
    const iss = ruleIssues(draftRules.map((r, i) => ({ ...r, i })).filter(r => r.leave_type === t.key));
    return iss.dup.size > 0 || iss.neg;
  });
  const saveRules = async () => {
    if (hasRuleErrors) { toast('มีเงื่อนไขที่ยังไม่ถูกต้อง กรุณาแก้ส่วนที่มีเครื่องหมาย ⛔', 'error'); return; }
    try {
      const payload = draftRules.map(r => ({ leave_type: r.leave_type, min_months: Math.round(Number(r.value) * (r.unit === 'year' ? 12 : 1)), days: Number(r.days) }));
      const { updated_users } = await api.put('/api/leave-requests/balances/rules', { rules: payload, cycle: draftSettings.cycle, prorate_first_year: draftSettings.prorate_first_year });
      toast(`บันทึกกติกาแล้ว${updated_users ? ` — ปรับสิทธิ์พนักงาน ${updated_users} คน` : ''}`, 'success');
      setRulesOpen(false);
      load();
    } catch (err) { toast(err.message, 'error'); }
  };

  const setNum = (field) => (e) => setForm(f => ({ ...f, [field]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    try {
      await api.put(`/api/leave-requests/balances/${editing.id}`, { ...form, start_date: startDate, auto_entitlement: auto });
      toast('บันทึกสิทธิ์วันลาสำเร็จ', 'success');
      setEditing(null);
      load();
    } catch (err) { toast(err.message, 'error'); }
  };

  const filtered = rows.filter(r => !q.trim() || r.full_name.toLowerCase().includes(q.trim().toLowerCase()));

  // ----- เลือกหลายคน: เปิด/ปิดคำนวณอัตโนมัติพร้อมกัน -----
  const toggleSel = (id) => setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allShownSel = filtered.length > 0 && filtered.every(r => selected.has(r.id));
  const someShownSel = filtered.some(r => selected.has(r.id));
  const toggleAllShown = () => setSelected(s => { const n = new Set(s); filtered.forEach(r => (allShownSel ? n.delete(r.id) : n.add(r.id))); return n; });
  const selRows = rows.filter(r => selected.has(r.id));
  const selNoStart = selRows.filter(r => !r.start_date);
  const bulkAuto = async (auto) => {
    const target = auto ? selRows.filter(r => r.start_date) : selRows;
    if (!target.length) { toast('พนักงานที่เลือกยังไม่มีวันเริ่มทำงาน — ใส่วันเริ่มงานก่อนจึงเปิดคำนวณอัตโนมัติได้', 'error'); return; }
    const msg = auto
      ? `เปิดคำนวณสิทธิ์อัตโนมัติ ${target.length} คน?
สิทธิ์ลาพักร้อน/ลากิจ/ลาป่วยของคนกลุ่มนี้จะถูกแทนด้วยค่าตามอายุงานทันที (ไม่แตะยอด "ใช้ไป")${selNoStart.length ? `

ข้าม ${selNoStart.length} คนที่ยังไม่มีวันเริ่มงาน: ${selNoStart.slice(0, 5).map(r => r.full_name).join(', ')}${selNoStart.length > 5 ? ' ...' : ''}` : ''}`
      : `ปิดคำนวณสิทธิ์อัตโนมัติ ${target.length} คน?
สิทธิ์จะคงค่าล่าสุดไว้ และต่อไปต้องแก้เองรายคน`;
    if (!(await confirmDialog(msg, { tone: auto ? 'info' : 'warning', confirm: auto ? 'เปิดอัตโนมัติ' : 'ปิดอัตโนมัติ' }))) return;
    setBulkBusy(true);
    try {
      const { updated, skipped } = await api.put('/api/leave-requests/balances/bulk-auto', { user_ids: target.map(r => r.id), auto });
      toast(`${auto ? 'เปิด' : 'ปิด'}คำนวณอัตโนมัติแล้ว ${updated} คน${skipped && skipped.length ? ` (ข้าม ${skipped.length} คน)` : ''}`, 'success');
      setSelected(new Set());
      load();
    } catch (err) { toast(err.message, 'error'); }
    finally { setBulkBusy(false); }
  };

  return (
    <Layout title="จัดการสิทธิ์วันลา (Leave Balances)">
      <PageHero icon="umbrella" tone="green" title="จัดการสิทธิ์วันลา" desc="ปรับโควตาวันลาแต่ละประเภทรายบุคคล และตั้งเงื่อนไขสิทธิ์ตามอายุงาน" />
      <div className="flex between mb-16" style={{ flexWrap: 'wrap', gap: 10 }}>
        <input type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="ค้นหาพนักงาน..."
          style={{ width: 240, padding: '9px 12px', border: '1px solid var(--border)', borderRadius: 9 }} />
        <button className="btn btn-primary btn-sm" onClick={openRules}>ตั้งเงื่อนไขสิทธิ์ตามอายุงาน</button>
      </div>
      {selected.size > 0 && (
        <div className="lb-bulk" role="region" aria-label="จัดการหลายคน">
          <span className="lb-bulk-count">เลือกแล้ว <b>{selected.size}</b> คน{selNoStart.length ? <small> · {selNoStart.length} คนยังไม่มีวันเริ่มงาน</small> : null}</span>
          <button className="btn btn-primary btn-sm" disabled={bulkBusy} onClick={() => bulkAuto(true)}>⚙️ เปิดคำนวณอัตโนมัติ</button>
          <button className="btn btn-outline btn-sm" disabled={bulkBusy} onClick={() => bulkAuto(false)}>ปิดคำนวณอัตโนมัติ</button>
          {!allShownSel && <button className="btn btn-outline btn-sm" disabled={bulkBusy} onClick={toggleAllShown}>เลือกทั้งหมด ({filtered.length})</button>}
          <button className="btn btn-outline btn-sm" disabled={bulkBusy} onClick={() => setSelected(new Set())}>ล้างที่เลือก</button>
        </div>
      )}
      <div className="card">
        <div className="card-body" style={{ padding: 0, overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th rowSpan={2} className="lb-chk" style={{ verticalAlign: 'bottom' }}>
                  <input type="checkbox" aria-label="เลือกทั้งหมดที่แสดง" checked={allShownSel} ref={el => { if (el) el.indeterminate = !allShownSel && someShownSel; }} onChange={toggleAllShown} />
                </th>
                <th rowSpan={2} style={{ verticalAlign: 'bottom' }}>ชื่อ-นามสกุล</th>
                <th rowSpan={2} style={{ verticalAlign: 'bottom' }}>แผนก</th>
                <th rowSpan={2} style={{ verticalAlign: 'bottom' }}>วันเริ่มงาน / อายุงาน</th>
                <th colSpan={3} style={{ textAlign: 'center' }}>ลาพักร้อน (วัน)</th>
                <th colSpan={3} style={{ textAlign: 'center' }}>ลากิจ (วัน)</th>
                <th colSpan={3} style={{ textAlign: 'center' }}>ลาป่วย (วัน)</th>
                <th rowSpan={2} style={{ verticalAlign: 'bottom' }}>จัดการ</th>
              </tr>
              <tr>
                <th>สิทธิ์</th><th>ใช้ไป</th><th>คงเหลือ</th>
                <th>สิทธิ์</th><th>ใช้ไป</th><th>คงเหลือ</th>
                <th>สิทธิ์</th><th>ใช้ไป</th><th>คงเหลือ</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(r => (
                <tr key={r.id} className={selected.has(r.id) ? 'lb-sel' : undefined}>
                  <td data-label="เลือก" className="lb-chk"><input type="checkbox" aria-label={`เลือก ${r.full_name}`} checked={selected.has(r.id)} onChange={() => toggleSel(r.id)} /></td>
                  {/* หัวตาราง 2 ชั้น — ใส่ data-label เองทุกช่อง (ตัวเติมอัตโนมัติใน Layout ใช้กับหัวชั้นเดียวเท่านั้น) มือถือจะได้รู้ว่าเลขไหนคืออะไร */}
                  <td data-label="ชื่อ-นามสกุล">{r.full_name}{r.auto_entitlement && <span className="badge approved" style={{ marginLeft: 6, fontSize: 10 }} title="คำนวณสิทธิ์อัตโนมัติตามอายุงาน">อัตโนมัติ</span>}</td>
                  <td data-label="แผนก">{r.department || '-'}</td>
                  <td data-label="วันเริ่มงาน / อายุงาน">{r.start_date ? <>{fmtThai(r.start_date)}<br /><span className="muted" style={{ fontSize: 11.5 }}>{tenureText(r.tenure_months)}</span></> : <span className="muted">ยังไม่ระบุ</span>}</td>
                  <td data-label="ลาพักร้อน · สิทธิ์">{r.balance.vacation_total}</td>
                  <td data-label="ลาพักร้อน · ใช้ไป">{r.balance.vacation_used}</td>
                  <td data-label="ลาพักร้อน · คงเหลือ"><b>{Math.max(0, r.balance.vacation_total - r.balance.vacation_used)}</b></td>
                  <td data-label="ลากิจ · สิทธิ์">{r.balance.personal_total}</td>
                  <td data-label="ลากิจ · ใช้ไป">{r.balance.personal_used}</td>
                  <td data-label="ลากิจ · คงเหลือ"><b>{Math.max(0, r.balance.personal_total - r.balance.personal_used)}</b></td>
                  <td data-label="ลาป่วย · สิทธิ์">{r.balance.sick_total}</td>
                  <td data-label="ลาป่วย · ใช้ไป">{r.balance.sick_used}</td>
                  <td data-label="ลาป่วย · คงเหลือ"><b>{Math.max(0, r.balance.sick_total - r.balance.sick_used)}</b></td>
                  <td data-label=""><button className="btn btn-outline btn-sm" onClick={() => openEdit(r)}>แก้ไขสิทธิ์</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <div className="modal-bg" onClick={e => { if (e.target === e.currentTarget) setEditing(null); }}>
          <div className="modal">
            <div className="modal-head"><h3>แก้ไขสิทธิ์วันลา - {editing.full_name}</h3><button className="modal-close" onClick={() => setEditing(null)}>×</button></div>
            <div className="modal-body">
              <form onSubmit={save}>
                <div className="form-grid">
                  <div className="form-group">
                    <label>วันเริ่มทำงาน</label>
                    <input type="date" value={startDate} onChange={e => { setStartDate(e.target.value); if (!e.target.value) setAuto(false); }} />
                    {startDate && <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>อายุงานตอนนี้: {tenureText(tenureMonths(startDate))}</div>}
                    {editing && editing.cycle && <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>รอบสิทธิ์ปัจจุบัน: {fmtThai(editing.cycle.start)} - {fmtThai(editing.cycle.end)}</div>}
                  </div>
                  <div className="form-group" style={{ justifyContent: 'center' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 400 }}>
                      <input type="checkbox" style={{ width: 'auto' }} checked={auto} disabled={!startDate} onChange={e => setAuto(e.target.checked)} />
                      คำนวณสิทธิ์อัตโนมัติตามอายุงาน
                    </label>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>{startDate ? 'สิทธิ์ 3 ประเภทจะตามกติกา และเพิ่มเองเมื่อครบรอบ' : 'ใส่วันเริ่มทำงานก่อนจึงเปิดได้'}</div>
                  </div>
                </div>
                <div className="form-grid">
                  <div className="form-group">
                    <label>สิทธิ์ลาพักร้อนต่อปี (วัน)</label>
                    <input type="number" step="0.5" value={shownTotal('vacation_total')} onChange={setNum('vacation_total')} disabled={!!autoTotals} required />
                  </div>
                  <div className="form-group">
                    <label>ลาพักร้อนที่ใช้ไปแล้ว (วัน)</label>
                    <input type="number" step="0.5" value={form.vacation_used} onChange={setNum('vacation_used')} required />
                  </div>
                  <div className="form-group">
                    <label>สิทธิ์ลากิจต่อปี (วัน)</label>
                    <input type="number" step="0.5" value={shownTotal('personal_total')} onChange={setNum('personal_total')} disabled={!!autoTotals} required />
                  </div>
                  <div className="form-group">
                    <label>ลากิจที่ใช้ไปแล้ว (วัน)</label>
                    <input type="number" step="0.5" value={form.personal_used} onChange={setNum('personal_used')} required />
                  </div>
                  <div className="form-group">
                    <label>สิทธิ์ลาป่วยต่อปี (วัน)</label>
                    <input type="number" step="0.5" value={shownTotal('sick_total')} onChange={setNum('sick_total')} disabled={!!autoTotals} required />
                  </div>
                  <div className="form-group">
                    <label>ลาป่วยที่ใช้ไปแล้ว (วัน)</label>
                    <input type="number" step="0.5" value={form.sick_used} onChange={setNum('sick_used')} required />
                  </div>
                </div>
                <div className="muted" style={{ fontSize: 11.5, margin: '2px 0 10px' }}>
                  ค่าเริ่มต้น: ลาพักร้อน 6 วัน, ลากิจ 3 วัน (ตามนโยบายบริษัท ไม่มีขั้นต่ำตามกฎหมาย), ลาป่วยแบบได้ค่าจ้าง 30 วัน (สูงสุดตามกฎหมายแรงงาน) — ปรับได้ตามจริงของแต่ละคน
                  ระบบจะหักยอด "ใช้ไป" ให้อัตโนมัติเมื่อคำขอลาประเภทนั้นถูกอนุมัติ ปรับเองที่นี่ได้ในกรณีพิเศษ เช่น ยกยอดจากระบบเก่า
                </div>
                <div className="form-group">
                  <label>หมายเหตุ</label>
                  <textarea value={form.note} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} placeholder="เช่น เริ่มงานกลางปี ปรับสิทธิ์ตามสัดส่วน" />
                </div>
                <div className="form-actions">
                  <button type="button" className="btn btn-outline" onClick={() => setEditing(null)}>ยกเลิก</button>
                  <button type="submit" className="btn btn-primary">บันทึก</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
      {rulesOpen && (
        <PopupModal title="เงื่อนไขสิทธิ์วันลาตามอายุงาน" subtitle="ครบอายุงานเท่าไหร่ ได้สิทธิ์กี่วันต่อปี" icon="umbrella" tone="green" width={760} compact
          onClose={() => setRulesOpen(false)}
          footer={<>
            <span className="lr-foot-note">มีผลกับพนักงานที่เปิด “คำนวณอัตโนมัติ” <b>{rows.filter(r => r.auto_entitlement).length}</b> คน</span>
            <button type="button" className="btn btn-outline" onClick={() => setRulesOpen(false)}>ยกเลิก</button>
            <button type="button" className="btn btn-primary" onClick={saveRules} disabled={hasRuleErrors}>บันทึกเงื่อนไข</button>
          </>}>
          {/* ----- รอบสิทธิ์ ----- */}
          <section className="lr-card">
            <div className="lr-card-title"><span>🔄</span> รอบสิทธิ์วันลา</div>
            <div className="lr-cycles" role="radiogroup" aria-label="รอบสิทธิ์วันลา">
              {[
                { v: 'calendar', ico: '📅', t: 'ตามปีปฏิทิน', d: '1 ม.ค. – 31 ธ.ค. ทุกคนขึ้นรอบใหม่พร้อมกัน' },
                { v: 'anniversary', ico: '🎂', t: 'ตามวันครบรอบเริ่มงาน', d: 'แต่ละคนขึ้นรอบใหม่วันครบรอบของตัวเอง (ยังไม่ใส่วันเริ่มงาน = ใช้ปีปฏิทิน)' }
              ].map(o => (
                <button key={o.v} type="button" role="radio" aria-checked={draftSettings.cycle === o.v}
                  className={`lr-cycle${draftSettings.cycle === o.v ? ' on' : ''}`}
                  onClick={() => setDraftSettings(d => ({ ...d, cycle: o.v }))}>
                  <span className="lr-cycle-ico">{o.ico}</span>
                  <span className="lr-cycle-txt"><b>{o.t}</b><small>{o.d}</small></span>
                  <span className="lr-radio" aria-hidden="true" />
                </button>
              ))}
            </div>
            {draftSettings.cycle === 'calendar' && (
              <label className="lr-switch-row">
                <span className="lr-switch-txt"><b>คิดตามสัดส่วนในปีที่เริ่มงาน</b><small>เช่น เริ่มงานกลางปี ได้สิทธิ์ประมาณครึ่งหนึ่ง (ปัดเป็น 0.5 วัน)</small></span>
                <input type="checkbox" className="lr-switch" checked={!!draftSettings.prorate_first_year} onChange={e => setDraftSettings(d => ({ ...d, prorate_first_year: e.target.checked }))} />
              </label>
            )}
            <div className="lr-hint">ℹ️ ขึ้นรอบใหม่ ยอด “ใช้ไป” จะเริ่มที่ 0 (ไม่ยกยอด) และเก็บยอดรอบก่อนไว้ในประวัติ — เปลี่ยนชนิดรอบตรงนี้ไม่ล้างยอดของรอบปัจจุบัน</div>
          </section>

          {/* ----- ขั้นสิทธิ์แต่ละประเภท ----- */}
          {LEAVE_TYPES.map(t => {
            const list = draftRules.map((r, i) => ({ ...r, i })).filter(r => r.leave_type === t.key);
            const issues = ruleIssues(list);
            return (
              <section key={t.key} className={`lr-card lr-type lr-${t.col}`}>
                <div className="lr-type-head">
                  <span className="lr-type-ico">{t.ico}</span>
                  <div className="lr-type-name"><b>{t.key}</b><small>{ladderText(list)}</small></div>
                </div>
                {list.length > 0 && (
                  <div className="lr-tiers">
                    <div className="lr-tier lr-tier-head" aria-hidden="true"><span>เมื่ออายุงานครบ</span><span /><span>ได้สิทธิ์</span><span /></div>
                    {list.map(r => (
                      <div key={r.i} className={`lr-tier${issues.dup.has(r.i) ? ' bad' : ''}`}>
                        <div className="lr-field">
                          <input type="number" min="0" step="1" inputMode="numeric" value={r.value} aria-label={`${t.key}: อายุงาน`}
                            onChange={e => updRule(r.i, { value: e.target.value })} onBlur={sortRules} />
                          <select value={r.unit} onChange={e => { updRule(r.i, { unit: e.target.value }); setTimeout(sortRules); }} aria-label="หน่วย">
                            <option value="year">ปี</option><option value="month">เดือน</option>
                          </select>
                        </div>
                        <span className="lr-arrow">→</span>
                        <div className="lr-field">
                          <input type="number" min="0" step="0.5" inputMode="decimal" value={r.days} aria-label={`${t.key}: จำนวนวัน`}
                            onChange={e => updRule(r.i, { days: e.target.value })} />
                          <span className="lr-unit">วัน/ปี</span>
                        </div>
                        <button type="button" className="lr-del" onClick={() => delRule(r.i)} aria-label="ลบขั้นนี้" title="ลบขั้นนี้">✕</button>
                      </div>
                    ))}
                  </div>
                )}
                {list.length === 0 && <div className="lr-empty">ยังไม่มีเงื่อนไข — ทุกคนได้สิทธิ์ {t.key} 0 วัน</div>}
                {issues.dup.size > 0 && <div className="lr-msg err">⛔ มีอายุงานซ้ำกัน — แต่ละขั้นต้องใช้อายุงานไม่เท่ากัน</div>}
                {issues.neg && <div className="lr-msg err">⛔ ตัวเลขต้องไม่ติดลบและห้ามเว้นว่าง</div>}
                {list.length > 0 && !issues.hasZero && <div className="lr-msg warn">⚠️ พนักงานที่อายุงานยังไม่ถึง {fmtTenure(list[0])} จะยังไม่มีสิทธิ์{t.key} (เพิ่มขั้น “0 เดือน” ถ้าต้องการให้ได้ตั้งแต่วันแรก)</div>}
                {issues.drop && <div className="lr-msg warn">⚠️ มีขั้นที่อายุงานมากกว่าแต่ได้วันน้อยกว่าขั้นก่อนหน้า — ตรวจสอบอีกครั้ง</div>}
                <button type="button" className="lr-add" onClick={() => addRule(t.key)}>＋ เพิ่มขั้น</button>
              </section>
            );
          })}

          <details className="lr-help">
            <summary>ระบบคิดสิทธิ์อย่างไร?</summary>
            <ul>
              <li>ใช้ขั้นที่<b>อายุงานถึงแล้วและสูงที่สุด</b>ของแต่ละประเภท เช่น ตั้ง 1 ปี = 6 วัน, 3 ปี = 10 วัน คนอายุงาน 2 ปีจะได้ 6 วัน</li>
              <li>อายุงาน <b>0 เดือน</b> = ได้ตั้งแต่วันแรกที่เริ่มงาน · ถ้ายังไม่ถึงขั้นไหนเลย สิทธิ์ประเภทนั้นเป็น 0 วัน</li>
              <li>ใช้กับพนักงานที่ใส่วันเริ่มทำงานและเปิด “คำนวณสิทธิ์อัตโนมัติ” เท่านั้น คนอื่นยังเป็นค่าที่กรอกเอง</li>
              <li>กดบันทึกแล้วสิทธิ์ของพนักงานกลุ่มนี้ปรับทันที โดยไม่แตะยอด “ใช้ไป”</li>
            </ul>
          </details>
        </PopupModal>
      )}
      <HolidaysPanel />
    </Layout>
  );
}

// วันหยุดนักขัตฤกษ์/วันหยุดบริษัท: วันที่อยู่ในรายการนี้จะไม่ถูกนับเป็นวันลา (ลาเต็มวันหลายวัน)
function HolidaysPanel() {
  const toast = useToast();
  const [year, setYear] = useState(todayBkk().slice(0, 4));
  const [rows, setRows] = useState([]);
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api.get(`/api/holidays?year=${year}`).then(d => setRows(d.holidays || [])).catch(e => toast(e.message, 'error'));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [year]);
  const add = async () => {
    if (!date || !name.trim()) { toast('กรุณาเลือกวันที่และกรอกชื่อวันหยุด', 'error'); return; }
    setBusy(true);
    try { await api.post('/api/holidays', { holiday_date: date, name: name.trim() }); setName(''); toast('เพิ่มวันหยุดแล้ว', 'success'); if (date.slice(0, 4) !== year) setYear(date.slice(0, 4)); else load(); setDate(''); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const del = async (h) => {
    if (!(await confirmDialog(`ลบวันหยุด "${h.name}" (${fmtThai(h.holiday_date)}) หรือไม่?\n(ไม่กระทบใบลาที่ยื่นไปแล้ว)`, { tone: 'danger', confirm: 'ลบวันหยุด' }))) return;
    try { await api.del(`/api/holidays/${h.id}`); load(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div className="card" style={{ marginTop: 20 }}>
      <div className="card-body">
        <div className="flex between" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>วันหยุดนักขัตฤกษ์ / วันหยุดบริษัท</h3>
          <label style={{ fontSize: 14 }}>ปี (ค.ศ.){' '}
            <input type="number" value={year} min="2000" max="2100" onChange={e => setYear(e.target.value)} style={{ width: 90, padding: '6px 8px', border: '1px solid var(--border)', borderRadius: 8 }} />
          </label>
        </div>
        <p className="muted" style={{ fontSize: 13 }}>วันที่อยู่ในรายการนี้จะไม่ถูกนับเป็นวันลา เมื่อพนักงานลาเต็มวันหลายวันคร่อมวันหยุด (เสาร์-อาทิตย์ยังนับตามเดิม)</p>
        <div className="flex" style={{ gap: 8, flexWrap: 'wrap', margin: '10px 0' }}>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} aria-label="วันที่หยุด" style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8 }} />
          <input type="text" value={name} maxLength={100} placeholder="ชื่อวันหยุด เช่น วันสงกรานต์" onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add(); }}
            style={{ flex: '1 1 220px', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8 }} />
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={add}>เพิ่มวันหยุด</button>
        </div>
        {rows.length === 0 ? <div className="muted" style={{ fontSize: 14 }}>ยังไม่มีวันหยุดในปี {year}</div> : (
          <table>
            <thead><tr><th style={{ width: 130 }}>วันที่</th><th>ชื่อวันหยุด</th><th style={{ width: 80 }} /></tr></thead>
            <tbody>{rows.map(h => (
              <tr key={h.id}><td>{fmtThai(h.holiday_date)}</td><td>{h.name}</td>
                <td><button type="button" className="btn btn-danger btn-sm" onClick={() => del(h)}>ลบ</button></td></tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}
