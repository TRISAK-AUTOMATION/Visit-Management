// client/src/components/OrgSettingsModal.jsx - จัดการ "แผนก" และ "ตำแหน่งงาน + Job Description" (Admin)
// เปลี่ยนชื่อแผนก/ตำแหน่งที่นี่ = พนักงานทุกคนในแผนก/ตำแหน่งนั้นเปลี่ยนตามอัตโนมัติ
// แก้ JD ของตำแหน่งที่นี่ = หน้าโปรไฟล์ของทุกคนในตำแหน่งนั้นแสดง JD ใหม่ทันที
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import { useNoteDialog } from './NoteDialog';

const emptyPos = { id: null, name: '', department: '', job_description: '' };

export default function OrgSettingsModal({ departments, positions, users, onDepartments, onPositions, onChanged, onClose, initialTab = 'positions' }) {
  const toast = useToast();
  const { askNote, noteDialog } = useNoteDialog();
  const [tab, setTab] = useState(initialTab);
  const [pos, setPos] = useState(null); // ตำแหน่งที่กำลังแก้ (null = ไม่ได้แก้)
  const [busy, setBusy] = useState(false);

  const deptCount = (d) => users.filter(u => (u.departments && u.departments.length ? u.departments : [u.department]).includes(d)).length;

  const addDept = async () => {
    const name = await askNote('x', { icon: '+', tone: 'success', title: 'เพิ่มแผนกใหม่', input: 'text', label: 'ชื่อแผนก', required: true, confirm: 'เพิ่มแผนก' });
    if (!name) return;
    try { onDepartments((await api.post('/api/departments', { name })).departments); toast('เพิ่มแผนกสำเร็จ', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };
  const renameDept = async (d) => {
    const name = await askNote('x', { icon: '✎', tone: 'info', title: 'เปลี่ยนชื่อแผนก', subtitle: d, input: 'text', label: 'ชื่อแผนกใหม่', defaultValue: d, required: true,
      message: 'พนักงาน หัวหน้าแผนก และตำแหน่งงานในแผนกนี้จะเปลี่ยนเป็นชื่อใหม่ทั้งหมด (คำขอเก่าคงชื่อเดิมไว้เป็นประวัติ)', confirm: 'บันทึก' });
    if (!name || name === d) return;
    try { onDepartments((await api.put(`/api/departments/${encodeURIComponent(d)}`, { name })).departments); onChanged(); toast('เปลี่ยนชื่อแผนกสำเร็จ', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };
  const deleteDept = async (d) => {
    const ok = await askNote('x', { icon: '!', tone: 'danger', title: 'ลบแผนก', subtitle: d, input: 'none', message: `ยืนยันลบแผนก "${d}"?`, confirm: 'ลบแผนก' });
    if (ok === null) return;
    try { onDepartments((await api.del(`/api/departments/${encodeURIComponent(d)}`)).departments); toast('ลบแผนกสำเร็จ', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };

  const savePos = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { name: pos.name, department: pos.department, job_description: pos.job_description };
      const r = pos.id ? await api.put(`/api/positions/${pos.id}`, body) : await api.post('/api/positions', body);
      onPositions(r.positions); onChanged(); setPos(null);
      toast('บันทึกตำแหน่งงานสำเร็จ', 'success');
    } catch (err) { toast(err.message, 'error'); }
    finally { setBusy(false); }
  };
  const deletePos = async (p) => {
    const ok = await askNote('x', { icon: '!', tone: 'danger', title: 'ลบตำแหน่งงาน', subtitle: p.name, input: 'none', message: `ยืนยันลบตำแหน่ง "${p.name}" และ Job Description ของตำแหน่งนี้?`, confirm: 'ลบตำแหน่ง' });
    if (ok === null) return;
    try { onPositions((await api.del(`/api/positions/${p.id}`)).positions); toast('ลบตำแหน่งสำเร็จ', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };

  return createPortal(
    <div className="modal-bg" style={{ zIndex: 110 }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={{ width: 760, maxWidth: '96vw' }} role="dialog" aria-modal="true" aria-label="จัดการแผนกและตำแหน่งงาน">
        <div className="modal-head">
          <h3>จัดการแผนก / ตำแหน่งงาน และ Job Description</h3>
          <button className="modal-close" onClick={onClose} aria-label="ปิด">&times;</button>
        </div>
        <div className="modal-body">
          <div className="tabs" style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            <button type="button" className={`tab${tab === 'positions' ? ' active' : ''}`} onClick={() => setTab('positions')}>ตำแหน่งงาน & JD ({positions.length})</button>
            <button type="button" className={`tab${tab === 'departments' ? ' active' : ''}`} onClick={() => setTab('departments')}>แผนก ({departments.length})</button>
          </div>

          {tab === 'departments' && (
            <>
              <table style={{ minWidth: 0 }}>
                <thead><tr><th>แผนก</th><th style={{ width: 90 }}>พนักงาน</th><th style={{ width: 170 }}>จัดการ</th></tr></thead>
                <tbody>
                  {departments.map(d => (
                    <tr key={d}>
                      <td>{d}</td>
                      <td>{deptCount(d)} คน</td>
                      <td>
                        <button className="btn btn-outline btn-sm" onClick={() => renameDept(d)}>เปลี่ยนชื่อ</button>{' '}
                        <button className="btn btn-ghost btn-sm" onClick={() => deleteDept(d)}>ลบ</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button className="btn btn-outline btn-sm" style={{ marginTop: 10 }} onClick={addDept}>+ เพิ่มแผนก</button>
            </>
          )}

          {tab === 'positions' && !pos && (
            <>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>Job Description กำหนดครั้งเดียวต่อตำแหน่ง พนักงานทุกคนในตำแหน่งนั้นจะเห็นในหน้าโปรไฟล์ของตัวเอง</p>
              <table style={{ minWidth: 0 }}>
                <thead><tr><th>ตำแหน่ง</th><th>แผนก</th><th>Job Description</th><th style={{ width: 80 }}>พนักงาน</th><th style={{ width: 130 }}>จัดการ</th></tr></thead>
                <tbody>
                  {positions.length ? positions.map(p => (
                    <tr key={p.id}>
                      <td><b>{p.name}</b></td>
                      <td>{p.department || '-'}</td>
                      <td style={{ maxWidth: 240 }}>
                        {p.job_description
                          ? <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.job_description}</span>
                          : <span className="badge pending">ยังไม่กำหนด</span>}
                      </td>
                      <td>{p.user_count} คน</td>
                      <td>
                        <button className="btn btn-outline btn-sm" onClick={() => setPos({ ...p })}>แก้ไข</button>{' '}
                        <button className="btn btn-ghost btn-sm" onClick={() => deletePos(p)}>ลบ</button>
                      </td>
                    </tr>
                  )) : <tr><td colSpan={5} className="muted">ยังไม่มีตำแหน่งงาน</td></tr>}
                </tbody>
              </table>
              <button className="btn btn-primary btn-sm" style={{ marginTop: 10 }} onClick={() => setPos({ ...emptyPos })}>+ เพิ่มตำแหน่งงาน</button>
            </>
          )}

          {tab === 'positions' && pos && (
            <form onSubmit={savePos}>
              <div className="form-group"><label>ชื่อตำแหน่ง <span className="req">*</span></label>
                <input value={pos.name} onChange={e => setPos(p => ({ ...p, name: e.target.value }))} required maxLength={100} />
                {pos.id && pos.user_count > 0 && <small className="muted">เปลี่ยนชื่อแล้ว พนักงาน {pos.user_count} คนในตำแหน่งนี้จะเปลี่ยนตามอัตโนมัติ</small>}
              </div>
              <div className="form-group"><label>แผนก</label>
                <select value={pos.department} onChange={e => setPos(p => ({ ...p, department: e.target.value }))}>
                  <option value="">— ไม่ระบุ —</option>
                  {pos.department && !departments.includes(pos.department) && <option value={pos.department}>{pos.department}</option>}
                  {departments.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div className="form-group"><label>Job Description (หน้าที่และความรับผิดชอบ)</label>
                <textarea rows={9} value={pos.job_description} maxLength={5000} onChange={e => setPos(p => ({ ...p, job_description: e.target.value }))}
                  placeholder={'เช่น\n1. ดูแลลูกค้าในพื้นที่ที่รับผิดชอบ\n2. ออกพบลูกค้าและติดตามงานติดตั้ง\n3. จัดทำรายงานการเข้าพบประจำเดือน'} />
              </div>
              <div className="form-actions">
                <button type="button" className="btn btn-outline" onClick={() => setPos(null)} disabled={busy}>ยกเลิก</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>บันทึก</button>
              </div>
            </form>
          )}
        </div>
      </div>
      {noteDialog}
    </div>,
    document.body
  );
}
