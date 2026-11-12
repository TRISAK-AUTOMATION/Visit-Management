// client/src/pages/ApproveRequests.jsx - เทียบเท่า public/approve-requests.html
import React, { useEffect, useState, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import Layout from '../components/Layout';
import { usePageContent } from '../lib/PageContentContext';
import ReportDetailModal from '../components/report/ReportDetailModal';
import '../components/report/report-ui.css';
import { api, fmtDate, fmtDateTime } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import { useAuth } from '../lib/AuthContext';
import { useSignatureGate } from '../components/SignatureGate';
import { WaitBanner, WaitChip, usePendingSplit } from '../components/WaitTurn';
import { useNoteDialog } from '../components/NoteDialog';
import { confirmDialog } from '../lib/ConfirmContext';

const TABS = [
  { f: 'pending', label: 'รออนุมัติ' },
  { f: 'approved', label: 'อนุมัติแล้ว' },
  { f: 'rejected', label: 'ไม่อนุมัติ' }
];

export default function ApproveRequests() {
  const { pc } = usePageContent();
  const toast = useToast();
  const { ensureSignature, gate } = useSignatureGate(); // ยังไม่มีลายเซ็น -> ถามให้ตั้งก่อน (ข้ามได้)
  const { askNote, noteDialog } = useNoteDialog(); // ช่องความคิดเห็น/เหตุผลแบบหน้าต่างกลางจอ (แทน prompt ของเบราว์เซอร์)
  const { refreshBadges } = useAuth();
  const location = useLocation();
  const firstNav = useRef(true);
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState(() => { const s = new URLSearchParams(window.location.search).get('status'); return ['pending','approved','rejected','revision'].includes(s) ? s : 'pending'; });
  const [modalData, setModalData] = useState(null);

  const load = async (f = filter) => {
    try {
      const { requests } = await api.get(`/api/visit-requests?scope=pending&status=${f}`);
      setRows(requests);
    } catch (err) { toast(`โหลดรายการไม่สำเร็จ: ${err.message}`, 'error'); }
    refreshBadges(); // อัปเดตตัวเลขแจ้งเตือนข้างเมนู/กระดิ่งให้ตรงกับรายการล่าสุด
  };

  useEffect(() => { load(filter); }, [filter]);
  // มีแจ้งเตือนใหม่แบบทันที (เช่น ใบใหม่เข้ามา / ถึงคิวคุณแล้ว) -> โหลดรายการใหม่โดยไม่ต้องกดรีเฟรช
  useEffect(() => { const h = () => load(filter); window.addEventListener('trisak:realtime', h); return () => window.removeEventListener('trisak:realtime', h); }, [filter]);

  // ทุกครั้งที่ถูกนำทางเข้ามา (รวมกดแจ้งเตือนขณะเปิดหน้านี้อยู่): สลับแท็บตาม ?status= และเปิดคำขอตาม ?id= (ลิงก์จากอีเมล)
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const s = p.get('status');
    if (['pending', 'approved', 'rejected', 'revision'].includes(s)) {
      // แท็บเดิมอยู่แล้ว = state ไม่เปลี่ยน จึงต้องสั่งโหลดใหม่เอง (ไม่ทำตอนเปิดหน้าครั้งแรกเพราะโหลดไปแล้ว)
      if (s === filter && !firstNav.current) load(s); else setFilter(s);
    }
    firstNav.current = false;
    const id = p.get('id');
    if (id) viewRequest(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

const subtitleOf = (id) => { const r = rows.find(x => x.id === id) || (modalData && modalData.request && modalData.request.id === id ? modalData.request : null); return r ? [r.code, r.requester_name].filter(Boolean).join(' · ') : ''; };
  const decide = async (id, action) => {
    if (action === 'approve' && !(await ensureSignature('approve'))) return false;
    const note = await askNote(action, { subtitle: subtitleOf(id) });
    if (note === null) return false; // กดยกเลิก/ปิด = ยกเลิกการตัดสินใจ ไม่ส่งอะไรไป
    try {
      await api.post(`/api/visit-requests/${id}/${action}`, { note });
      toast(action === 'approve' ? 'อนุมัติคำขอสำเร็จ' : 'บันทึกการไม่อนุมัติแล้ว', 'success');
      load();
    } catch (err) { toast(err.message, 'error'); }
  };

  const requestRevision = async (id) => {
    const note = await askNote('revision', { subtitle: subtitleOf(id) });
    if (note === null) return false;
    try {
      await api.post(`/api/visit-requests/${id}/request-revision`, { note });
      toast('ส่งคำขอกลับให้แก้ไขแล้ว', 'success');
      load();
    } catch (err) { toast(err.message, 'error'); }
  };

  const viewRequest = async (id) => {
    try {
      const data = await api.get(`/api/visit-requests/${id}`);
      setModalData(data);
    } catch (err) { toast(`เปิดคำขอไม่สำเร็จ: ${err.message}`, 'error'); }
  };

  // Admin: ให้คำขอที่ค้างอยู่ใช้รายชื่อผู้อนุมัติล่าสุดตาม Template (เช่น เพิ่มผู้อนุมัติใหม่หลังส่งคำขอไปแล้ว)
  const resync = async (id) => {
    if (!(await confirmDialog('รีเซ็ตสายอนุมัติของคำขอนี้ให้ใช้รายชื่อผู้อนุมัติล่าสุดตาม Template?\n(ทำได้เฉพาะใบที่ยังไม่มีใครตัดสินใจ และจะแจ้งเตือนผู้อนุมัติชุดใหม่)', { tone: 'warning', confirm: 'รีเซ็ตสายอนุมัติ' }))) return;
    try {
      const r = await api.post(`/api/visit-requests/${id}/resync-workflow`);
      toast(`รีเซ็ตสายอนุมัติแล้ว — รอ ${(r.waiting_for || []).join(', ') || 'ผู้อนุมัติ'}`, 'success');
      load();
    } catch (err) { toast(err.message, 'error'); }
  };

  const { shown, splitBar, emptyText } = usePendingSplit(rows, filter === 'pending'); // แยก 'รอฉันอนุมัติ' / 'รอผู้อื่นก่อน'
  return (
    <Layout title={pc('approve_requests.title', 'Approve Requests')}>
      {gate}
      {noteDialog}
      <div className="tabs">
        {TABS.map(t => (
          <div key={t.f} className={`tab ${filter === t.f ? 'active' : ''}`} onClick={() => setFilter(t.f)}>{t.label}</div>
        ))}
      </div>
      {splitBar}
      <div className="card">
        <div className="card-body" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr><th>เลขที่เอกสาร</th><th>วันที่</th><th>ผู้ขอ</th><th>ลูกค้า / บริษัท</th><th>เวลา</th><th>วัตถุประสงค์</th><th>จัดการ</th></tr>
            </thead>
            <tbody>
              {shown.length ? shown.map(v => (
                <tr key={v.id} style={v.is_update ? { background: '#fff8ea', boxShadow: 'inset 4px 0 0 #f5a524' } : undefined}>
                  <td className="nowrap"><b>{v.code}</b></td>
                  <td>
                    {v.status === 'pending' && (v.is_update
                      ? <span className="req-tag upd">Updated</span>
                      : <span className="req-tag new">New Visit</span>)}
                    <div>{fmtDate(v.visit_date)}</div>
                    <div className="muted" style={{ fontSize: 11.5 }}>ส่งเมื่อ {fmtDateTime(v.created_at)}</div>
                  </td>
                  <td>{v.requester_name}</td>
                  <td>
                    {v.customer_name}
                    {v.is_update && v.update_summary && (
                      <div style={{ fontSize: 11.5, color: '#8a5a00', marginTop: 4, whiteSpace: 'pre-line' }} title={v.update_summary}>
                        แก้ไขหลังอนุมัติ: {v.update_summary.split('\n').slice(0, 2).join(' | ')}{v.update_summary.split('\n').length > 2 ? ` และอีก ${v.update_summary.split('\n').length - 2} รายการ` : ''}
                      </div>
                    )}
                  </td>
                  <td>{v.time_from} - {v.time_to}</td>
                  <td>{v.purpose}</td>
                  <td>
                    <button className="btn btn-outline btn-sm" onClick={() => viewRequest(v.id)}>ดูรายละเอียด</button>{' '}
                    {v.status === 'pending' && v.can_act && (
                      <>
                        <button className="btn btn-success btn-sm" onClick={() => decide(v.id, 'approve')}>อนุมัติ</button>{' '}
                        <button className="btn btn-danger btn-sm" onClick={() => decide(v.id, 'reject')}>ไม่อนุมัติ</button>{' '}
                        <button className="btn btn-outline btn-sm" onClick={() => requestRevision(v.id)}>ส่งกลับแก้ไข</button>
                      </>
                    )}
                    {v.status === 'pending' && !v.can_act && (
                      <>
                        <WaitChip r={v} />{' '}
                        {v.can_resync && <button className="btn btn-outline btn-sm" onClick={() => resync(v.id)}>รีเซ็ตสายอนุมัติ</button>}
                      </>
                    )}
                  </td>
                </tr>
              )) : <tr><td colSpan={7} className="empty">{emptyText}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {modalData && (() => {
        const request = modalData.request;
        const closeModal = () => setModalData(null);
        // คำขอที่ถูกแก้ไขหลังอนุมัติแล้วส่งกลับมาให้อนุมัติอีกครั้ง: โชว์สิ่งที่เปลี่ยน
        let editedNotice = null;
        if (request.status === 'pending') {
          const list = modalData.history || [];
          const idx = list.reduce((m, h, i) => (h.action && h.action.startsWith('แก้ไขหลังอนุมัติ') ? i : m), -1);
          const reopenedAfter = idx >= 0 && list.slice(idx + 1).some(x => x.action && (x.action.startsWith('ส่งคำขอ') || x.action.startsWith('แก้ไขหลังอนุมัติ')));
          if (idx >= 0 && !reopenedAfter) {
            const h = list[idx];
            editedNotice = (
              <div style={{ margin: '0', padding: '10px 20px', background: '#eef3ff', borderBottom: '1px solid #c9d6ff', fontSize: 13 }}>
                <b>คำขอนี้ถูกแก้ไขหลังอนุมัติ — กรุณาตรวจสอบและอนุมัติอีกครั้ง</b>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>แก้ไขโดย {h.actor_name || 'ผู้ขอ'} · {fmtDateTime(h.created_at)}</div>
                <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{h.note || '-'}</div>
              </div>
            );
          }
        }
        const notInChain = request.status === 'pending' && !modalData.can_act;
        const banner = (editedNotice || notInChain) ? (
          <>
            {editedNotice}
            {notInChain && (
              <WaitBanner r={modalData} flush>
                {modalData.can_resync && (
                  <div style={{ marginTop: 6 }}>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => { resync(request.id); closeModal(); }}>รีเซ็ตสายอนุมัติตามรายชื่อล่าสุด</button>
                  </div>
                )}
              </WaitBanner>
            )}
          </>
        ) : null;
        const footer = (request.status === 'pending' && modalData.can_act) ? (
          <div className="form-actions" style={{ justifyContent: 'flex-start', margin: 0, padding: '12px 20px', borderTop: '1px solid #e2e7f3', background: '#fff' }}>
            <button type="button" className="btn btn-success" onClick={async () => { if (await decide(request.id, 'approve') !== false) closeModal(); }}>อนุมัติ</button>
            <button type="button" className="btn btn-danger" onClick={async () => { if (await decide(request.id, 'reject') !== false) closeModal(); }}>ไม่อนุมัติ</button>
            <button type="button" className="btn btn-outline" onClick={() => { requestRevision(request.id); closeModal(); }}>ส่งกลับแก้ไข</button>
          </div>
        ) : null;
        return (
          <ReportDetailModal key={request.id} type="visit" id={request.id} hideBanner onClose={closeModal} banner={banner} footer={footer} />
        );
      })()}
    </Layout>
  );
}
