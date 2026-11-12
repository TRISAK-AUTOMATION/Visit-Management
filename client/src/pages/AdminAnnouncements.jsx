// client/src/pages/AdminAnnouncements.jsx - จัดการประกาศ (ป๊อปอัปตอนเข้าระบบ) + ตั้งค่าสรุปวันนี้ใครลา/ไป Visit (เฉพาะ Admin)
import React, { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import PageHero from '../components/PageHero';
import PopupModal from '../components/PopupModal';
import { AnnouncementView } from '../components/AnnouncementPopup';
import { api, fmtDate, fmtDateTime } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import { confirmDialog } from '../lib/ConfirmContext';

const empty = { title: '', body: '', image: '', starts_on: '', ends_on: '', is_active: true };

// ย่อรูปก่อนอัปโหลด (กว้างไม่เกิน 1400px, JPEG) — รูปจากมือถือมักใหญ่หลาย MB
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = reject;
    r.onload = () => {
      if (file.type === 'image/gif') { resolve(r.result); return; } // gif เคลื่อนไหว: ไม่แปลง
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const scale = Math.min(1, 1400 / img.width);
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.src = r.result;
    };
    r.readAsDataURL(file);
  });
}

function statusOf(a) {
  const today = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD ตามเวลาเครื่อง
  if (!a.is_active) return { cls: 'cancelled', text: 'ปิดอยู่' };
  if (a.starts_on && a.starts_on > today) return { cls: 'pending', text: `เริ่ม ${fmtDate(a.starts_on)}` };
  if (a.ends_on && a.ends_on < today) return { cls: 'cancelled', text: 'หมดเวลาแล้ว' };
  return { cls: 'approved', text: 'กำลังแสดง' };
}

export default function AdminAnnouncements() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null); // null = ปิดฟอร์ม, { ...empty, id? }
  const [preview, setPreview] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = () => api.get('/api/announcements').then(setData).catch(e => toast(e.message, 'error'));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const pickImage = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast('กรุณาเลือกไฟล์รูปภาพ', 'error'); return; }
    if (file.size > 15 * 1024 * 1024) { toast('ไฟล์รูปใหญ่เกินไป (ไม่เกิน 15MB)', 'error'); return; }
    try {
      const img = await shrinkImage(file);
      if (img.length > 5_500_000) { toast('รูปใหญ่เกินไปหลังย่อแล้ว กรุณาเลือกรูปที่เล็กกว่านี้', 'error'); return; }
      setForm(f => ({ ...f, image: img }));
    } catch { toast('อ่านไฟล์รูปไม่สำเร็จ', 'error'); }
  };

  const save = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) { toast('กรุณาใส่หัวข้อประกาศ', 'error'); return; }
    setSaving(true);
    try {
      const body = { title: form.title, body: form.body, image: form.image || null, starts_on: form.starts_on || null, ends_on: form.ends_on || null, is_active: form.is_active };
      if (form.id) await api.put(`/api/announcements/${form.id}`, body);
      else await api.post('/api/announcements', body);
      toast(form.id ? 'บันทึกประกาศแล้ว' : 'เผยแพร่ประกาศแล้ว — ทุกคนจะเห็นป๊อปอัปครั้งถัดไปที่เปิดระบบ', 'success');
      setForm(null); load();
    } catch (err) { toast(err.message, 'error'); }
    finally { setSaving(false); }
  };

  const toggle = async (a) => {
    try { await api.put(`/api/announcements/${a.id}`, { ...a, is_active: !a.is_active }); load(); }
    catch (err) { toast(err.message, 'error'); }
  };
  const reshow = async (a) => {
    if (!(await confirmDialog(`แสดงประกาศ "${a.title}" ซ้ำให้ทุกคน?\nทุกคนจะเห็นป๊อปอัปนี้อีกครั้งตอนเปิดระบบครั้งถัดไป (เหมาะกับตอนแก้เนื้อหาสำคัญ)`, { tone: 'warning', confirm: 'แสดงซ้ำ' }))) return;
    try { await api.post(`/api/announcements/${a.id}/reshow`); toast('ตั้งให้แสดงซ้ำแล้ว', 'success'); load(); }
    catch (err) { toast(err.message, 'error'); }
  };
  const remove = async (a) => {
    if (!(await confirmDialog(`ลบประกาศ "${a.title}"?\nลบแล้วย้อนกลับไม่ได้ ถ้าแค่ไม่อยากให้แสดง แนะนำให้กด "ปิด" แทน`, { tone: 'danger', confirm: 'ลบประกาศ' }))) return;
    try { await api.del(`/api/announcements/${a.id}`); toast('ลบประกาศแล้ว', 'success'); load(); }
    catch (err) { toast(err.message, 'error'); }
  };
  const saveSetting = async (k, v) => {
    try { await api.put('/api/announcements/settings/all', { [k]: v }); setData(d => ({ ...d, settings: { ...d.settings, [k]: v } })); toast('บันทึกการตั้งค่าแล้ว', 'success'); }
    catch (err) { toast(err.message, 'error'); }
  };
  const previewToday = async () => {
    try {
      const r = await api.get('/api/announcements/current');
      if (!r.summary) { toast('ปิดสรุปวันนี้อยู่ — เปิดก่อนจึงจะดูตัวอย่างได้', 'error'); return; }
      setPreview({ items: [], summary: r.summary });
    } catch (err) { toast(err.message, 'error'); }
  };

  const s = data && data.settings;
  return (
    <Layout title="ประกาศ (Announcements)">
      <PageHero icon="bell" tone="blue" title="ประกาศ" desc="ป๊อปอัปแจ้งทุกคนตอนเข้าระบบ แนบรูปหรือข้อความได้ — แต่ละคนเห็นประกาศละครั้ง" />

      {s && (
        <div className="card mb-16">
          <div className="card-head"><h3>🗓 สรุปประจำวัน: วันนี้ใครลา / ใครไป Visit ที่ไหน</h3></div>
          <div className="card-body">
            <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
              ขึ้นเป็นหน้าสุดท้ายของป๊อปอัป วันละครั้งต่อคน (เฉพาะวันที่มีคนลาหรือไป Visit) ดึงจากใบลาและ Visit ที่อนุมัติแล้วเท่านั้น
              ไม่แสดงเหตุผลการลา
            </p>
            <label className="ann-check"><input type="checkbox" checked={s.daily_summary} onChange={e => saveSetting('daily_summary', e.target.checked)} /> เปิดใช้สรุปประจำวัน</label>
            <label className="ann-check"><input type="checkbox" checked={s.show_leave_type} disabled={!s.daily_summary} onChange={e => saveSetting('show_leave_type', e.target.checked)} /> แสดงประเภทการลา (ลาป่วย / ลากิจ / ลาพักร้อน) — ปิดไว้จะขึ้นแค่ "ลา"</label>
            <div style={{ marginTop: 10 }}><button type="button" className="btn btn-outline btn-sm" onClick={previewToday} disabled={!s.daily_summary}>👁 ดูตัวอย่างสรุปวันนี้</button></div>
          </div>
        </div>
      )}

      <div className="flex between mb-16">
        <h3 style={{ margin: 0 }}>รายการประกาศ</h3>
        <button className="btn btn-primary" onClick={() => setForm({ ...empty })}>+ สร้างประกาศ</button>
      </div>

      <div className="card">
        {!data ? <div className="card-body muted">กำลังโหลด…</div> : !data.announcements.length ? (
          <div className="card-body muted">ยังไม่มีประกาศ — กด "+ สร้างประกาศ" เพื่อเริ่ม</div>
        ) : (
          <table>
            <thead><tr><th>ประกาศ</th><th>ช่วงที่แสดง</th><th>สถานะ</th><th>เห็นแล้ว</th><th>จัดการ</th></tr></thead>
            <tbody>
              {data.announcements.map(a => {
                const st = statusOf(a);
                return (
                  <tr key={a.id}>
                    <td>
                      <div className="flex gap-12" style={{ alignItems: 'center' }}>
                        {a.image && <img src={a.image} alt="" style={{ width: 48, height: 36, objectFit: 'cover', borderRadius: 6, flex: 'none' }} />}
                        <div><b>{a.title}</b><div className="muted" style={{ fontSize: 12 }}>โดย {a.created_by_name || '-'} · {fmtDateTime(a.created_at)}</div></div>
                      </div>
                    </td>
                    <td>{a.starts_on ? fmtDate(a.starts_on) : 'ทันที'} – {a.ends_on ? fmtDate(a.ends_on) : 'ไม่กำหนด'}</td>
                    <td><span className={`badge ${st.cls}`}>{st.text}</span></td>
                    <td>{a.seen_count} / {data.active_users} คน</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn btn-outline btn-sm" onClick={() => setPreview({ items: [a], summary: null })}>ดูตัวอย่าง</button>{' '}
                      <button className="btn btn-outline btn-sm" onClick={() => setForm({ ...empty, ...a, image: a.image || '', starts_on: a.starts_on || '', ends_on: a.ends_on || '', is_active: !!a.is_active })}>แก้ไข</button>{' '}
                      <button className="btn btn-outline btn-sm" onClick={() => toggle(a)}>{a.is_active ? 'ปิด' : 'เปิด'}</button>{' '}
                      <button className="btn btn-outline btn-sm" onClick={() => reshow(a)}>แสดงซ้ำ</button>{' '}
                      <button className="btn btn-danger btn-sm" onClick={() => remove(a)}>ลบ</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {form && (
        <PopupModal title={form.id ? 'แก้ไขประกาศ' : 'สร้างประกาศ'} subtitle="ทุกคนจะเห็นเป็นป๊อปอัปตอนเปิดระบบ (คนละครั้ง)" icon="bell" tone="blue" width={640} labelId="ann-form-title"
          onClose={() => setForm(null)}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setPreview({ items: [{ ...form, title: form.title || '(ยังไม่มีหัวข้อ)' }], summary: null })}>👁 ดูตัวอย่าง</button>
            <span style={{ flex: 1 }} />
            <button type="button" className="btn btn-outline" onClick={() => setForm(null)}>ยกเลิก</button>
            <button type="submit" form="ann-form" className="btn btn-primary" disabled={saving}>{form.id ? 'บันทึก' : 'เผยแพร่'}</button>
          </>}>
          <form id="ann-form" onSubmit={save}>
            <div className="form-group"><label>หัวข้อ <span className="req">*</span></label><input value={form.title} onChange={set('title')} maxLength={200} placeholder="เช่น แจ้งวันหยุดสงกรานต์" required /></div>
            <div className="form-group"><label>ข้อความ</label><textarea rows={6} value={form.body} onChange={set('body')} maxLength={5000} placeholder="รายละเอียดประกาศ (เว้นบรรทัดได้)" /></div>
            <div className="form-group">
              <label>รูปภาพ (ถ้ามี)</label>
              {form.image && <div style={{ position: 'relative', marginBottom: 8 }}>
                <img src={form.image} alt="" style={{ maxWidth: '100%', maxHeight: 220, borderRadius: 10, border: '1px solid var(--border)' }} />
                <div><button type="button" className="btn btn-outline btn-sm" style={{ marginTop: 6 }} onClick={() => setForm(f => ({ ...f, image: '' }))}>ลบรูป</button></div>
              </div>}
              <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={pickImage} />
            </div>
            <div className="form-grid">
              <div className="form-group"><label>เริ่มแสดง</label><input type="date" value={form.starts_on} onChange={set('starts_on')} /><small className="muted">เว้นว่าง = แสดงทันที</small></div>
              <div className="form-group"><label>แสดงถึงวันที่</label><input type="date" value={form.ends_on} min={form.starts_on || undefined} onChange={set('ends_on')} /><small className="muted">เว้นว่าง = ไม่กำหนด</small></div>
            </div>
            <label className="ann-check"><input type="checkbox" checked={form.is_active} onChange={set('is_active')} /> เปิดใช้งานประกาศนี้</label>
          </form>
        </PopupModal>
      )}

      {preview && <AnnouncementView items={preview.items} summary={preview.summary} onClose={() => setPreview(null)} closeLabel="ปิดตัวอย่าง" />}
    </Layout>
  );
}
