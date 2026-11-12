// client/src/pages/Notifications.jsx - เทียบเท่า public/notifications.html
import React, { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import PageHero from '../components/PageHero';
import { usePageContent } from '../lib/PageContentContext';
import { api, fmtDateTime } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import { useAuth } from '../lib/AuthContext';
import { confirmDialog } from '../lib/ConfirmContext';

const ICONS = { new_request: '\uD83D\uDCDD', approved: '\u2705', rejected: '\u274C', reminder: '\uD83D\uDD14', leave_new_request: '\uD83C\uDFD6', leave_approved: '\u2705', leave_rejected: '\u274C', ot_new_request: '\u23F0', ot_approved: '\u2705', ot_rejected: '\u274C', upcoming_request: '\u23F3', leave_upcoming_request: '\u23F3', ot_upcoming_request: '\u23F3', leave_cancelled: '\uD83D\uDEAB', revision: '\u270F\uFE0F', leave_revision: '\u270F\uFE0F', ot_revision: '\u270F\uFE0F', visit_tomorrow: '\uD83D\uDCC5', visit_unrecorded: '\uD83D\uDCDD', pending_soon: '\u26A0\uFE0F', ot_pending_soon: '\u26A0\uFE0F' };

export default function Notifications() {
  const { pc } = usePageContent();
  const toast = useToast();
  const { refreshBadges } = useAuth();
  const [items, setItems] = useState([]);

  const load = async () => {
    try {
      const { notifications } = await api.get('/api/notifications');
      setItems(notifications);
    } catch (err) { toast(`โหลดการแจ้งเตือนไม่สำเร็จ: ${err.message}`, 'error'); }
  };

  useEffect(() => { load(); }, []);

  const markRead = async (id) => {
    try { await api.post(`/api/notifications/${id}/read`); }
    catch (err) { toast(err.message, 'error'); }
    load();
    refreshBadges();
  };

  const markAll = async () => {
    try {
      await api.post('/api/notifications/read-all');
      toast('ทำเครื่องหมายว่าอ่านแล้วทั้งหมด', 'success');
    } catch (err) { toast(err.message, 'error'); }
    load();
    refreshBadges();
  };

  const remove = async (e, id) => {
    e.stopPropagation(); // ไม่ให้ไปกระตุ้น "ทำเครื่องหมายว่าอ่านแล้ว" ของแถว
    try {
      await api.del(`/api/notifications/${id}`);
      setItems(list => list.filter(n => n.id !== id));
      refreshBadges();
    } catch (err) { toast(err.message, 'error'); }
  };

  const clear = async (scope) => {
    const label = scope === 'all' ? 'ทั้งหมด' : 'ที่อ่านแล้ว';
    if (!(await confirmDialog(`ลบการแจ้งเตือน${label}? การลบนี้ย้อนกลับไม่ได้`, { tone: 'danger', confirm: 'ลบการแจ้งเตือน' }))) return;
    try {
      const { deleted } = await api.del(`/api/notifications/clear?scope=${scope}`);
      toast(`ลบการแจ้งเตือนแล้ว ${deleted} รายการ`, 'success');
      load();
      refreshBadges();
    } catch (err) { toast(err.message, 'error'); }
  };

  return (
    <Layout title={pc('notifications.title', 'Notifications')}>
      <PageHero icon="bell" tone="orange" title="การแจ้งเตือน" desc="ติดตามคำขอและความเคลื่อนไหวที่เกี่ยวข้องกับคุณ" />
      <div className="flex between mb-16">
        <div className="tabs">
          <div className="tab active">ทั้งหมด</div>
        </div>
        <div className="flex gap-12" style={{ flexWrap: 'wrap' }}>
          <button className="btn btn-outline btn-sm" onClick={() => window.dispatchEvent(new Event('trisak:announcements'))}>📢 ประกาศ</button>
          <button className="btn btn-outline btn-sm" onClick={markAll}>ทำเครื่องหมายว่าอ่านแล้วทั้งหมด</button>
          <button className="btn btn-outline btn-sm" onClick={() => clear('read')} disabled={!items.some(n => n.is_read)}>ลบที่อ่านแล้ว</button>
          <button className="btn btn-danger btn-sm" onClick={() => clear('all')} disabled={!items.length}>ลบทั้งหมด</button>
        </div>
      </div>
      <div className="card">
        <div className="card-body">
          {items.length ? items.map(n => (
            <div key={n.id} className="flex gap-12" style={{ padding: '12px 4px', borderBottom: '1px solid var(--border)', opacity: n.is_read ? 0.6 : 1 }} onClick={() => markRead(n.id)}>
              <div className="pill-avatar" dangerouslySetInnerHTML={{ __html: ICONS[n.type] || '\uD83D\uDD14' }} />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13 }}>{n.message}</div>
                <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>{fmtDateTime(n.created_at)}</div>
              </div>
              {!n.is_read && <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--blue-600)', marginTop: 6 }} />}
              <button className="btn btn-outline btn-sm" style={{ padding: '2px 8px', alignSelf: 'flex-start' }} onClick={(e) => remove(e, n.id)} aria-label="ลบการแจ้งเตือน" title="ลบ">&times;</button>
            </div>
          )) : <div className="empty">ไม่มีการแจ้งเตือน</div>}
        </div>
      </div>
    </Layout>
  );
}
