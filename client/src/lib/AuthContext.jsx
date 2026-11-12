// client/src/lib/AuthContext.jsx
import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { api, canAccessVisit } from './api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [me, setMe] = useState(undefined); // undefined = กำลังโหลด, null = ไม่ได้ login, object = user
  const [badgeCounts, setBadgeCounts] = useState({ pending: 0, unread: 0, pendingLeave: 0, pendingOT: 0, soon: 0, soonOT: 0, soonLeave: 0 });

  // จำนวนคำขอ Visit ของฉันแยกตามขั้นตอน (ฉบับร่าง/รออนุมัติ/รอแก้ไข/อนุมัติแล้ว/ไม่อนุมัติ) สำหรับเมนูข้างซ้าย
  const refreshMyVisit = useCallback(async (user) => {
    if (!user) return;
    // ลา / OT: นับคำขอของฉันแยกตามขั้นตอน (ทุก role ใช้ได้)
    const stage = (prefix, c) => ({ [`${prefix}Draft`]: c.draft, [`${prefix}Pending`]: c.pending, [`${prefix}Revision`]: c.revision, [`${prefix}Approved`]: c.approved, [`${prefix}Rejected`]: c.rejected });
    api.get('/api/leave-requests/my-status-counts').then(({ counts }) => setBadgeCounts(prev => ({ ...prev, ...stage('l', counts) }))).catch(() => {});
    api.get('/api/ot-requests/my-status-counts').then(({ counts }) => setBadgeCounts(prev => ({ ...prev, ...stage('o', counts) }))).catch(() => {});
    if (!canAccessVisit(user)) return;
    try {
      const { counts } = await api.get('/api/visit-requests/my-status-counts');
      setBadgeCounts(prev => ({ ...prev, vDraft: counts.draft, vPending: counts.pending, vRevision: counts.revision, vApproved: counts.approved, vCompleted: counts.completed, vRejected: counts.rejected }));
    } catch (e) { /* ignore */ }
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const r = await api.get('/api/auth/me');
      setMe(r.user);
      return r.user;
    } catch (e) {
      setMe(null);
      return null;
    }
  }, []);

  const lastUnread = useRef(null);
  const refreshBadges = useCallback(async (user) => {
    const counts = { pending: 0, unread: 0, pendingLeave: 0, pendingOT: 0, soon: 0, soonOT: 0, soonLeave: 0 }; // soon* = ยังไม่ถึงคิว (รอขั้นก่อนหน้า)
    try {
      if (user && (user.role !== 'Employee' || user.can_approve)) {
        const pend = await api.get('/api/visit-requests?scope=pending&status=pending');
        counts.pending = pend.requests.filter(r => r.can_act !== false).length; // นับเฉพาะใบที่ "รอคุณอนุมัติ" จริง
        counts.soon = pend.requests.filter(r => r.upcoming).length;
        const pendOT = await api.get('/api/ot-requests?scope=pending&status=pending');
        counts.pendingOT = pendOT.requests.filter(r => r.can_act !== false).length;
        counts.soonOT = pendOT.requests.filter(r => r.upcoming).length;
      }
      // แยกเงื่อนไขจาก visit/OT เพราะ leave ใช้ can_approve_leave (Admin อาจตั้งพนักงาน role Employee เป็นผู้อนุมัติผ่าน Template ได้)
      if (user && (user.role !== 'Employee' || user.can_approve_leave)) {
        const pendLeave = await api.get('/api/leave-requests?scope=pending&status=pending');
        counts.pendingLeave = pendLeave.requests.filter(r => r.can_act !== false).length;
        counts.soonLeave = pendLeave.requests.filter(r => r.upcoming).length;
      }
      const notif = await api.get('/api/notifications');
      counts.unread = notif.unread;
      // มีแจ้งเตือนใหม่เข้ามาระหว่างใช้งาน -> ส่งสัญญาณให้กระดิ่งเด้งป๊อปอัพเล็กๆ (ไม่เด้งตอนโหลดหน้าครั้งแรก)
      if (lastUnread.current !== null && notif.unread > lastUnread.current) {
        window.dispatchEvent(new CustomEvent('trisak:new-notif', { detail: { added: notif.unread - lastUnread.current, latest: (notif.notifications || [])[0] || null } }));
      }
      lastUnread.current = notif.unread;
    } catch (e) { /* ignore */ }
    setBadgeCounts(prev => ({ ...prev, ...counts }));
  }, []);

  useEffect(() => { refreshMe(); }, [refreshMe]);
  useEffect(() => { if (me) { refreshBadges(me); refreshMyVisit(me); } }, [me, refreshBadges, refreshMyVisit]);

  // รีเฟรชตัวเลขแจ้งเตือนอัตโนมัติ: ทุก 30 วินาที และเมื่อกลับมาที่แท็บ/หน้าต่างนี้ (เฉพาะตอนแท็บมองเห็นอยู่)
  useEffect(() => {
    if (!me) return undefined;
    const tick = () => { if (document.visibilityState === 'visible') refreshBadges(me); };
    const timer = setInterval(tick, 30000);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); window.removeEventListener('focus', tick); document.removeEventListener('visibilitychange', tick); };
  }, [me, refreshBadges]);

  // แจ้งเตือนแบบทันที (Server-Sent Events /api/events): เซิร์ฟเวอร์ส่งสัญญาณเมื่อมีแจ้งเตือนใหม่ -> ดึงตัวเลขใหม่ภายใน 1-2 วินาที
  // เปิดการเชื่อมต่อเฉพาะตอนแท็บมองเห็นอยู่ (กันเปิดหลายแท็บแล้วชนเพดานการเชื่อมต่อของเบราว์เซอร์) กลับมาที่แท็บ = ต่อใหม่ + เช็กทันที
  // ถ้าต่อไม่ได้ (เช่น เซิร์ฟเวอร์รีสตาร์ท / proxy ไม่รองรับ) ยังมีการเช็กทุก 30 วินาทีด้านบนเป็นตัวสำรอง
  useEffect(() => {
    if (!me || typeof window.EventSource === 'undefined') return undefined;
    let es = null;
    let debounce = null;
    const onNotify = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        refreshBadges(me);
        window.dispatchEvent(new CustomEvent('trisak:realtime')); // ให้หน้าที่เปิดอยู่ (เช่น รายการรออนุมัติ) โหลดข้อมูลใหม่ได้ถ้าต้องการ
      }, 300);
    };
    const open = () => {
      if (es || document.visibilityState !== 'visible') return;
      es = new EventSource('/api/events', { withCredentials: true });
      es.addEventListener('notify', onNotify);
      es.onerror = () => { if (es && es.readyState === EventSource.CLOSED) { es = null; } }; // เช่น session หมดอายุ (401) -> ไม่ต่อซ้ำ
    };
    const close = () => { if (es) { es.close(); es = null; } };
    const onVis = () => (document.visibilityState === 'visible' ? open() : close());
    open();
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); close(); clearTimeout(debounce); };
  }, [me, refreshBadges]);

  const login = async (username, password, remember = false) => {
    await api.post('/api/auth/login', { username, password, remember });
    const user = await refreshMe();
    return user;
  };

  const logout = async () => {
    await api.post('/api/auth/logout');
    setMe(null);
  };

  return (
    <AuthContext.Provider value={{ me, setMe, badgeCounts, refreshBadges: () => refreshBadges(me), refreshMyVisit: () => refreshMyVisit(me), login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
