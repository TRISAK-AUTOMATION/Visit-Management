// client/src/components/AnnouncementPopup.jsx - ป๊อปอัปประกาศตอนเข้าระบบ + สรุป "วันนี้ใครลา / ใครไป Visit ที่ไหน"
// - <AnnouncementGate /> วางไว้ใน Layout: ตรวจกับเซิร์ฟเวอร์ว่ามีประกาศที่ยังไม่เคยเห็น / สรุปวันนี้ที่ยังไม่เห็นไหม
//   (ตรวจครั้งแรกหลังเข้าระบบ แล้วตรวจซ้ำได้อีกทุก 30 นาทีระหว่างใช้งาน — เซิร์ฟเวอร์จำว่าใครเห็นอะไรแล้ว จึงไม่ขึ้นซ้ำ)
// - เปิดดูย้อนหลังได้: window.dispatchEvent(new Event('trisak:announcements')) (ปุ่ม "ประกาศ" ในหน้าแจ้งเตือน)
// - <AnnouncementView items summary /> ใช้ซ้ำในหน้า Admin (ดูตัวอย่างก่อนเผยแพร่)
import React, { useEffect, useState } from 'react';
import PopupModal from './PopupModal';
import { api } from '../lib/api';
import { useAuth } from '../lib/AuthContext';

const RECHECK_MS = 30 * 60 * 1000;
let lastCheck = { uid: null, at: 0 };

function thaiDay(d) {
  // วันที่แบบยาวภาษาไทย (พ.ศ.) แบบเดียวกับหัว Dashboard เช่น "วันพฤหัสบดีที่ 12 พฤศจิกายน 2569"
  try { return new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); } catch { return d; }
}

function Summary({ s }) {
  return (
    <div className="ann-sum">
      <div className="ann-sum-date">📅 {thaiDay(s.date)}</div>
      <div className="ann-sum-cols">
        <section>
          <h4>🏖 ลา / ไม่อยู่ <span>{s.leaves.length} คน</span></h4>
          {s.leaves.length ? (
            <ul>{s.leaves.map((l, i) => (
              <li key={i}><b>{l.name}</b>{l.department && <small> · {l.department}</small>}
                <div className="ann-sub">{l.what} · {l.when}{l.until ? ` · ถึง ${l.until.split('-').reverse().join('/')}` : ''}</div></li>
            ))}</ul>
          ) : <p className="ann-empty">วันนี้ไม่มีใครลา</p>}
        </section>
        <section>
          <h4>🚗 ไป Visit <span>{s.visits.length} งาน</span></h4>
          {s.visits.length ? (
            <ul>{s.visits.map((v, i) => (
              <li key={i}><b>{v.name}</b>{v.department && <small> · {v.department}</small>}
                <div className="ann-sub">📍 {v.customer}{v.location && v.location !== v.customer ? ` (${v.location})` : ''}{v.when ? ` · ${v.when}` : ''}</div>
                {v.with && <div className="ann-sub">👥 ไปกับ {v.with}</div>}</li>
            ))}</ul>
          ) : <p className="ann-empty">วันนี้ไม่มีงาน Visit</p>}
        </section>
      </div>
    </div>
  );
}

function Announcement({ a }) {
  return (
    <article className="ann-item">
      {a.image && <img className="ann-img" src={a.image} alt="" />}
      {a.body && <div className="ann-body">{a.body}</div>}
    </article>
  );
}

// หน้าต่างประกาศ: ทีละหน้า (ประกาศแต่ละอัน แล้วตามด้วยสรุปวันนี้)
export function AnnouncementView({ items = [], summary = null, onClose, closeLabel = 'รับทราบ' }) {
  const pages = [...items.map(a => ({ kind: 'ann', a })), ...(summary ? [{ kind: 'sum' }] : [])];
  const [i, setI] = useState(0);
  if (!pages.length) return null;
  const p = pages[Math.min(i, pages.length - 1)];
  const last = i >= pages.length - 1;
  const title = p.kind === 'ann' ? p.a.title : 'วันนี้ใครไม่อยู่ออฟฟิศ';
  return (
    <PopupModal
      title={title} icon={p.kind === 'ann' ? 'bell' : 'users'} tone="blue" width={640} labelId="ann-title"
      compact /* หัวบาง: ให้รูปประกาศได้พื้นที่มากขึ้น — ลำดับหน้าย้ายไปไว้ที่ footer */
      onClose={onClose}
      footer={<>
        {i > 0 && <button type="button" className="btn btn-outline" onClick={() => setI(i - 1)}>← ก่อนหน้า</button>}
        <span className="ann-count">{pages.length > 1 ? `${i + 1} / ${pages.length}` : ''}</span>
        {last
          ? <button type="button" className="btn btn-primary" onClick={onClose}>{closeLabel}</button>
          : <button type="button" className="btn btn-primary" onClick={() => setI(i + 1)}>ถัดไป →</button>}
      </>}
    >
      {p.kind === 'ann' ? <Announcement a={p.a} /> : <Summary s={summary} />}
    </PopupModal>
  );
}

export default function AnnouncementGate() {
  const { me } = useAuth();
  const [data, setData] = useState(null); // { announcements, summary, mode: 'popup'|'browse' }

  useEffect(() => {
    if (!me) return;
    const due = lastCheck.uid !== me.id || Date.now() - lastCheck.at > RECHECK_MS;
    if (!due) return;
    lastCheck = { uid: me.id, at: Date.now() };
    api.get('/api/announcements/popup').then(r => {
      if ((r.announcements && r.announcements.length) || r.summary) setData({ ...r, mode: 'popup' });
    }).catch(() => {});
  }, [me && me.id]);

  // เปิดดูประกาศทั้งหมดที่ยังแสดงอยู่ (ย้อนหลัง)
  useEffect(() => {
    const open = () => api.get('/api/announcements/current').then(r => {
      const summary = r.summary && (r.summary.leaves.length || r.summary.visits.length) ? r.summary : null;
      setData({ announcements: r.announcements || [], summary, mode: 'browse', empty: !(r.announcements || []).length && !summary });
    }).catch(() => {});
    window.addEventListener('trisak:announcements', open);
    return () => window.removeEventListener('trisak:announcements', open);
  }, []);

  if (!data) return null;
  const close = () => {
    if (data.mode === 'popup') api.post('/api/announcements/popup/seen', { ids: data.announcements.map(a => a.id), summary: !!data.summary }).catch(() => {});
    setData(null);
  };
  if (data.empty) {
    return (
      <PopupModal title="ประกาศ" icon="bell" tone="blue" width={480} labelId="ann-title" onClose={() => setData(null)}
        footer={<><span style={{ flex: 1 }} /><button type="button" className="btn btn-primary" onClick={() => setData(null)}>ปิด</button></>}>
        <p className="ann-empty">ตอนนี้ยังไม่มีประกาศ</p>
      </PopupModal>
    );
  }
  return <AnnouncementView key={data.mode} items={data.announcements} summary={data.summary} onClose={close} closeLabel={data.mode === 'popup' ? 'รับทราบ' : 'ปิด'} />;
}
