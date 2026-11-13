// client/src/pages/LeaveRequest.jsx - ฟอร์มสร้าง/แก้ไขคำขอลา
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Layout from '../components/Layout';
import { api, todayLocal } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import { useSignatureGate } from '../components/SignatureGate';
import { useLeaveQuota, QuotaLine, fmtLeaveDays } from '../components/LeaveQuota';
import { confirmDialog } from '../lib/ConfirmContext';

const LEAVE_TYPES = ['ลากิจ', 'ลาป่วย', 'ลาพักร้อน'];
const MODES = [
  { v: 'full_day', label: 'ลาเต็มวัน' },
  { v: 'half_day_morning', label: 'ลาครึ่งวัน (เช้า)' },
  { v: 'half_day_afternoon', label: 'ลาครึ่งวัน (บ่าย)' },
  { v: 'hours', label: 'ลาตามชั่วโมง/นาที (ระบุเวลาเริ่ม-สิ้นสุด)' },
];

const initial = {
  leave_type: LEAVE_TYPES[0], leave_mode: 'full_day',
  date_from: todayLocal(), date_to: '',
  time_from: '09:00', time_to: '10:00',
  reason: '', attachment: ''
};

export default function LeaveRequest() {
  const navigate = useNavigate();
  const toast = useToast();
  const { ensureSignature, gate } = useSignatureGate(); // ยังไม่มีลายเซ็น -> ถามให้ตั้งก่อน (ข้ามได้)
  const [params] = useSearchParams();
  const id = params.get('id');
  const [form, setForm] = useState(initial);
  const [existing, setExisting] = useState(null);
  const [saving, setSaving] = useState(false);
  const warnedOver = useRef(false); // เตือนเกินสิทธิ์ไปแล้วก่อนส่ง -> ไม่ต้องเตือนซ้ำหลังส่ง

  useEffect(() => {
    if (!id) { setExisting(null); setForm(initial); return; }
    api.get(`/api/leave-requests/${id}`).then(({ request: r }) => {
      // แก้ไขได้เฉพาะ draft / revision (ถูกส่งกลับให้แก้) - pending อยู่ระหว่างอนุมัติจึงห้ามแก้ (ตรงกับ EDITABLE_STATUSES ฝั่ง server)
      if (!['draft', 'revision'].includes(r.status)) {
        toast('ไม่สามารถแก้ไขคำขอนี้ได้แล้ว', 'error');
        navigate('/my-leave');
        return;
      }
      setExisting(r);
      setForm({
        leave_type: r.leave_type, leave_mode: r.leave_mode,
        date_from: r.date_from, date_to: r.date_to || r.date_from,
        time_from: r.time_from || '09:00', time_to: r.time_to || '10:00',
        reason: r.reason || '', attachment: r.attachment || ''
      });
    }).catch(err => toast(err.message, 'error'));
  }, [id]);

  const set = (field) => (e) => setForm(f => ({ ...f, [field]: e.target.value }));

  const handleFile = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { toast('ไฟล์ต้องมีขนาดไม่เกิน 4MB', 'error'); return; }
    const reader = new FileReader();
    reader.onload = () => setForm(f => ({ ...f, attachment: reader.result }));
    reader.readAsDataURL(file);
  };

  const isHalfOrHours = form.leave_mode !== 'full_day';

  // วันลาคงเหลือของประเภทที่เลือก (ในรอบของวันที่ลา) — ไม่นับใบที่กำลังแก้อยู่
  const quotas = useLeaveQuota(form.date_from, existing ? existing.id : 0);
  const q = quotas && quotas.find(x => x.leave_type === form.leave_type);
  // วันที่ใบนี้จะใช้ (ประมาณจากฟอร์ม): ลาหลายวันไม่คำนวณเพราะระบบหักวันหยุดบริษัทออกให้ที่เซิร์ฟเวอร์ (ใช้ serverCharge แทน)
  const localCharge = (() => {
    if (form.leave_mode === 'half_day_morning' || form.leave_mode === 'half_day_afternoon') return 0.5;
    if (form.leave_mode === 'hours') {
      const [fh, fm] = (form.time_from || '0:0').split(':').map(Number), [th, tm] = (form.time_to || '0:0').split(':').map(Number);
      const mins = (th * 60 + tm) - (fh * 60 + fm);
      return mins > 0 ? mins / 60 / 8 : 0;
    }
    return !form.date_to || form.date_to === form.date_from ? 1 : 0;
  })();
  // ถามเซิร์ฟเวอร์ว่าใบนี้ใช้กี่วันจริง (หักวันหยุดแล้ว) — ลาหลายวันจะเห็นยอด/คำเตือนเกินสิทธิ์ก่อนส่ง
  const chargeQS = () => new URLSearchParams({
    type: form.leave_type, mode: form.leave_mode, from: form.date_from || '',
    to: form.leave_mode === 'full_day' ? (form.date_to || form.date_from || '') : (form.date_from || ''),
    tf: form.time_from || '', tt: form.time_to || '', exclude: existing ? existing.id : 0
  }).toString();
  const [serverCharge, setServerCharge] = useState(null);
  useEffect(() => {
    if (!form.date_from) { setServerCharge(null); return undefined; }
    let alive = true;
    const t = setTimeout(() => {
      api.get(`/api/leave-requests/quota/charge?${chargeQS()}`).then(r => { if (alive) setServerCharge(r.charge); }).catch(() => {});
    }, 250);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.leave_type, form.leave_mode, form.date_from, form.date_to, form.time_from, form.time_to, existing && existing.id]);
  const charge = serverCharge ?? localCharge;

  const save = async (isDraft) => {
    warnedOver.current = false;
    if (!isDraft) {
      if (!form.date_from) { toast('กรุณาระบุวันที่ลา', 'error'); return; }
      if (!form.reason.trim()) { toast('กรุณาระบุเหตุผลการลา', 'error'); return; }
      if (form.leave_mode === 'hours' && (!form.time_from || !form.time_to)) {
        toast('กรุณาระบุเวลาเริ่มต้น-สิ้นสุด', 'error'); return;
      }
      // ลาเกินสิทธิ์ส่งได้ แต่ต้องให้ผู้ขอยืนยันก่อน — ถามยอดล่าสุดจากเซิร์ฟเวอร์ตอนกดส่ง (กันยอดในฟอร์มเก่า/ยังโหลดไม่เสร็จ)
      let chk = null;
      try { chk = await api.get(`/api/leave-requests/quota/charge?${chargeQS()}`); } catch { chk = null; }
      const useCharge = chk ? chk.charge : charge;
      const overBy = chk ? chk.over_days : (q ? Math.max(0, useCharge - Math.max(0, q.remaining)) : 0);
      if (overBy > 1e-9) {
        const left = Math.max(0, useCharge - overBy);
        const ok = await confirmDialog(
          `ใช้สิทธิ์${form.leave_type}เกินที่กำหนด\n${form.leave_type}คงเหลือ ${fmtLeaveDays(left)} แต่ใบนี้ใช้ ${fmtLeaveDays(useCharge)} — เกินสิทธิ์ ${fmtLeaveDays(overBy)}\n\nยังส่งคำขอได้ ผู้อนุมัติจะเห็นว่าใบนี้เกินสิทธิ์และพิจารณาตามเหตุผลที่แจ้ง\nต้องการส่งคำขอต่อหรือไม่?`,
          { tone: 'warning', confirm: 'ยืนยัน ส่งคำขอ' });
        if (!ok) return;
        warnedOver.current = true;
      }
      if (!(await ensureSignature('submit'))) return;
    }
    setSaving(true);
    const payload = { ...form, date_to: form.leave_mode === 'full_day' ? (form.date_to || form.date_from) : form.date_from, save_as: isDraft ? 'draft' : undefined };
    try {
      let res = null;
      if (existing) {
        await api.put(`/api/leave-requests/${existing.id}`, payload);
        if (!isDraft && existing.status === 'draft') res = await api.post(`/api/leave-requests/${existing.id}/submit`);
        // ใบที่ถูกตีกลับ: บันทึกแล้วส่งใหม่เข้า workflow ทันที (เริ่มจาก State แรก)
        if (!isDraft && existing.status === 'revision') res = await api.post(`/api/leave-requests/${existing.id}/resubmit`);
        toast(!isDraft && existing.status === 'revision' ? 'แก้ไขและส่งคำขอใหม่สำเร็จ' : 'บันทึกสำเร็จ', 'success');
      } else {
        res = await api.post('/api/leave-requests', payload);
        toast(isDraft ? `บันทึกฉบับร่างสำเร็จ (${res.code})` : `ส่งคำขอลาสำเร็จ (${res.code})`, 'success');
      }
      if (res && res.over_days > 0 && !warnedOver.current) toast(`⚠️ ใบนี้ลาเกินสิทธิ์ที่กำหนด ${fmtLeaveDays(res.over_days)} — ผู้อนุมัติจะเห็นและพิจารณาตามเหตุผล`, 'warning');
      // สำเร็จแล้วคงปุ่มไว้ในสถานะ saving จนเปลี่ยนหน้า (กันกดซ้ำแล้วได้คำขอซ้ำ)
      setTimeout(() => navigate('/my-leave'), 600);
    } catch (err) { toast(err.message, 'error'); setSaving(false); }
  };

  return (
    <Layout title={existing ? `แก้ไขคำขอลา #${existing.code}` : 'สร้างคำขอลา (Leave Request)'}>
      {gate}
      <div className="card" style={{ maxWidth: 700 }}>
        <div className="card-head"><h3>ข้อมูลการลา</h3></div>
        <div className="card-body">
          <form onSubmit={e => { e.preventDefault(); save(false); }}>
            <div className="form-grid">
              <div className="form-group">
                <label>ประเภทการลา <span className="req">*</span></label>
                <select value={form.leave_type} onChange={set('leave_type')} required>
                  {LEAVE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <QuotaLine q={q} charge={charge} />
              </div>
              <div className="form-group">
                <label>รูปแบบการลา <span className="req">*</span></label>
                <select value={form.leave_mode} onChange={set('leave_mode')} required>
                  {MODES.map(m => <option key={m.v} value={m.v}>{m.label}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>วันที่เริ่มลา <span className="req">*</span></label>
                <input type="date" value={form.date_from} onChange={set('date_from')} required />
              </div>
              {form.leave_mode === 'full_day' && (
                <div className="form-group">
                  <label>วันที่สิ้นสุด (ถ้าลาหลายวัน) <span className="req">*</span></label>
                  <input type="date" value={form.date_to || form.date_from} onChange={set('date_to')} min={form.date_from} required />
                </div>
              )}
              {form.leave_mode === 'hours' && (
                <>
                  <div className="form-group">
                    <label>เวลาเริ่มต้น <span className="req">*</span></label>
                    <input type="time" value={form.time_from} onChange={set('time_from')} required />
                  </div>
                  <div className="form-group">
                    <label>เวลาสิ้นสุด <span className="req">*</span></label>
                    <input type="time" value={form.time_to} onChange={set('time_to')} required />
                  </div>
                </>
              )}
              <div className="form-group full">
                <label>เหตุผลการลา <span className="req">*</span></label>
                <textarea value={form.reason} onChange={set('reason')} placeholder="ระบุเหตุผลการลา" required />
              </div>
              <div className="form-group full">
                <label>แนบเอกสารประกอบ (ถ้ามี)</label>
                <input type="file" onChange={handleFile} />
                {form.attachment && <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>แนบไฟล์แล้ว ✓</div>}
              </div>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-outline" onClick={() => navigate('/my-leave')}>ยกเลิก</button>
              {(!existing || existing.status === 'draft') && (
                <button type="button" className="btn btn-outline" disabled={saving} onClick={() => save(true)}>บันทึกฉบับร่าง</button>
              )}
              <button type="submit" className="btn btn-primary" disabled={saving}>{existing && existing.status === 'revision' ? 'บันทึกและส่งใหม่' : 'ส่งคำขอ'}</button>
            </div>
          </form>
        </div>
      </div>
    </Layout>
  );
}
