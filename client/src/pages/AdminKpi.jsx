// client/src/pages/AdminKpi.jsx - ตั้งค่าแบบประเมิน KPI (Admin)
//   แท็บ "หัวข้อประเมิน": หัวข้อกลาง (ทุกแผนก) + หัวข้อเฉพาะแต่ละแผนก — เพิ่ม/แก้/ลบ/เลื่อนลำดับ/ตั้งน้ำหนัก
//   แท็บ "รอบการประเมิน": เปิดรอบใหม่ / ปิดรอบ (ปิดแล้วแก้ผลไม่ได้)
import React, { useEffect, useMemo, useState } from 'react';
import Layout from '../components/Layout';
import PageHero from '../components/PageHero';
import BackButton from '../components/BackButton';
import { api } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import { useNoteDialog } from '../components/NoteDialog';
import '../components/kpi-eval.css';
import './admin-kpi.css';

const COMMON = '__common__';
const emptyTopic = { id: null, name: '', description: '', weight: 1 };

function nextQuarter(rounds) {
  const last = rounds.reduce((m, r) => (r.end_date > m ? r.end_date : m), '');
  const base = last ? new Date(`${last}T00:00:00Z`) : new Date();
  base.setUTCDate(base.getUTCDate() + 1);
  const y = base.getUTCFullYear(), q = Math.floor(base.getUTCMonth() / 3) + 1;
  const sm = (q - 1) * 3 + 1, em = sm + 2, endDay = new Date(Date.UTC(y, em, 0)).getUTCDate();
  const p = (n) => String(n).padStart(2, '0');
  return { name: `ไตรมาส ${q}/${y}`, start_date: `${y}-${p(sm)}-01`, end_date: `${y}-${p(em)}-${p(endDay)}` };
}

export default function AdminKpi() {
  const toast = useToast();
  const { askNote, noteDialog } = useNoteDialog();
  const [tab, setTab] = useState('topics');
  const [topics, setTopics] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [rounds, setRounds] = useState([]);
  const [scope, setScope] = useState(COMMON);
  const [form, setForm] = useState(null); // หัวข้อที่กำลังเพิ่ม/แก้
  const [roundForm, setRoundForm] = useState(null);

  useEffect(() => {
    Promise.all([api.get('/api/kpi-eval/topics'), api.get('/api/departments'), api.get('/api/kpi-eval/rounds')])
      .then(([t, d, r]) => { setTopics(t.topics); setDepartments(d.departments); setRounds(r.rounds); })
      .catch(e => toast(e.message, 'error'));
  }, [toast]);

  const byScope = (s) => topics.filter(t => t.scope === s);
  const common = byScope(COMMON);
  const own = byScope(scope);
  const isDept = scope !== COMMON;
  // ชุดหัวข้อที่พนักงานในแผนกนี้จะได้จริง (ใช้คำนวณ % น้ำหนัก)
  const effective = useMemo(() => {
    if (scope === COMMON) return common;
    return [...common, ...own];
  }, [topics, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const totalW = effective.reduce((t, x) => t + (x.weight > 0 ? x.weight : 1), 0);
  const pct = (t) => (totalW ? Math.round(((t.weight > 0 ? t.weight : 1) / totalW) * 100) : 0);

  const run = async (p, msg) => {
    try { const r = await p; if (r.topics) setTopics(r.topics); if (r.rounds) setRounds(r.rounds); if (msg) toast(msg, 'success'); return true; }
    catch (e) { toast(e.message, 'error'); return false; }
  };

  const saveTopic = async (e) => {
    e.preventDefault();
    const body = { name: form.name, description: form.description, weight: Number(form.weight) || 1, scope };
    const ok = await run(form.id ? api.put(`/api/kpi-eval/topics/${form.id}`, body) : api.post('/api/kpi-eval/topics', body), 'บันทึกหัวข้อแล้ว');
    if (ok) setForm(null);
  };
  const removeTopic = async (t) => {
    const ok = await askNote('x', { icon: '!', tone: 'danger', title: 'ลบหัวข้อประเมิน', subtitle: t.name, input: 'none',
      message: t.used_count ? 'หัวข้อนี้เคยใช้ประเมินแล้ว — ผลประเมินเดิมยังเก็บไว้ครบ แต่รอบถัดไปจะไม่มีหัวข้อนี้' : 'ยืนยันลบหัวข้อนี้?', confirm: 'ลบหัวข้อ' });
    if (ok !== null) run(api.del(`/api/kpi-eval/topics/${t.id}`), 'ลบหัวข้อแล้ว');
  };
  const move = (t, dir) => run(api.post(`/api/kpi-eval/topics/${t.id}/move`, { dir }));

  const saveRound = async (e) => {
    e.preventDefault();
    const ok = await run(roundForm.id ? api.put(`/api/kpi-eval/rounds/${roundForm.id}`, roundForm) : api.post('/api/kpi-eval/rounds', roundForm), 'บันทึกรอบแล้ว');
    if (ok) setRoundForm(null);
  };
  const toggleRound = async (r) => {
    const closing = r.status === 'open';
    const ok = await askNote('x', { icon: closing ? '⏸' : '✓', tone: closing ? 'warning' : 'success', title: closing ? 'ปิดรอบการประเมิน' : 'เปิดรอบอีกครั้ง', subtitle: r.name, input: 'none',
      message: closing ? 'ปิดรอบแล้วหัวหน้าจะแก้ไขหรือเพิ่มผลประเมินในรอบนี้ไม่ได้ (ดูย้อนหลังได้)' : 'เปิดรอบนี้ให้แก้ไขผลประเมินได้อีกครั้ง?', confirm: closing ? 'ปิดรอบ' : 'เปิดรอบ' });
    if (ok !== null) run(api.put(`/api/kpi-eval/rounds/${r.id}`, { status: closing ? 'closed' : 'open' }), closing ? 'ปิดรอบแล้ว' : 'เปิดรอบแล้ว');
  };

  const scopeName = scope === COMMON ? 'หัวข้อกลาง (ทุกแผนก)' : `แผนก ${scope}`;
  const ScopeBtn = ({ s, label, count, hint }) => (
    <button type="button" className={`ak-scope${scope === s ? ' on' : ''}`} onClick={() => { setScope(s); setForm(null); }}>
      <span>{label}</span>{hint ? <small>{hint}</small> : <em>{count}</em>}
    </button>
  );

  return (
    <Layout title="แบบประเมิน KPI">
      <BackButton fallback="/settings" />
      <PageHero icon="star" tone="purple" title="แบบประเมิน KPI" desc="กำหนดหัวข้อประเมินของแต่ละแผนก และเปิด/ปิดรอบการประเมิน" />
      <div className="ak-tabs">
        <button type="button" className={`mt-tab${tab === 'topics' ? ' on' : ''}`} onClick={() => setTab('topics')}>หัวข้อประเมิน</button>
        <button type="button" className={`mt-tab${tab === 'rounds' ? ' on' : ''}`} onClick={() => setTab('rounds')}>รอบการประเมิน <span>{rounds.length}</span></button>
      </div>

      {tab === 'topics' && (
        <div className="ak-layout">
          <aside className="ke-card ak-side">
            <ScopeBtn s={COMMON} label="หัวข้อกลาง" count={common.length} />
            <div className="ak-side-title">แผนก</div>
            {departments.map(d => {
              const n = byScope(d).length;
              return <ScopeBtn key={d} s={d} label={d} count={n} hint={n ? null : 'ใช้หัวข้อกลางอย่างเดียว'} />;
            })}
          </aside>

          <section className="ke-card ak-main">
            <div className="ke-card-head"><h3>{scopeName}</h3></div>
            <p className="ak-help">
              {scope === COMMON && 'หัวข้อที่ใช้ประเมินพนักงานทุกคนทุกแผนก ถ้าแผนกไหนมีหัวข้อเฉพาะ จะต่อท้ายจากหัวข้อเหล่านี้'}
              {isDept && (own.length ? `พนักงานแผนก ${scope} จะถูกประเมิน ${effective.length} หัวข้อ: หัวข้อกลาง ${common.length} + หัวข้อเฉพาะแผนก ${own.length}` : `แผนกนี้ยังไม่มีหัวข้อเฉพาะ พนักงานจะถูกประเมินด้วยหัวข้อกลาง ${common.length} หัวข้อ — เพิ่มหัวข้อด้านล่างได้ถ้าต้องการวัดงานเฉพาะของแผนก`)}
            </p>

            {isDept && common.length > 0 && (
              <ul className="ak-list ak-readonly">
                {common.map(t => (
                  <li key={t.id}><div><b>{t.name}</b><small>หัวข้อกลาง · แก้ไขได้ที่ "หัวข้อกลาง"</small></div><span className="ak-pct">{pct(t)}%</span><span /></li>
                ))}
              </ul>
            )}

            <ul className="ak-list">
              {own.map((t, i) => (
                <li key={t.id}>
                  <div><b>{t.name}</b>{t.description && <small>{t.description}</small>}</div>
                  <span className="ak-pct" title={`น้ำหนัก ${t.weight}`}>{pct(t)}%</span>
                  <span className="ak-actions">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => move(t, 'up')} disabled={i === 0} aria-label="เลื่อนขึ้น">↑</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => move(t, 'down')} disabled={i === own.length - 1} aria-label="เลื่อนลง">↓</button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setForm({ ...t })}>แก้ไข</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeTopic(t)}>ลบ</button>
                  </span>
                </li>
              ))}
            </ul>
            {!own.length && !isDept && <div className="ke-empty">ยังไม่มีหัวข้อ</div>}

            {form ? (
              <form className="ak-form" onSubmit={saveTopic}>
                <div className="form-group"><label>ชื่อหัวข้อ <span className="req">*</span></label>
                  <input value={form.name} maxLength={120} required autoFocus onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="เช่น ยอดขายเทียบเป้า" /></div>
                <div className="form-group"><label>คำอธิบาย (ช่วยให้หัวหน้าให้คะแนนได้ตรงกัน)</label>
                  <input value={form.description} maxLength={500} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="เช่น ยอดขายจริงเทียบกับเป้าหมายของรอบ" /></div>
                <div className="form-group ak-weight"><label>น้ำหนัก</label>
                  <input type="number" min="0.5" max="100" step="0.5" value={form.weight} onChange={e => setForm(f => ({ ...f, weight: e.target.value }))} />
                  <small className="muted">1 = เท่ากับหัวข้ออื่น · 2 = สำคัญเป็น 2 เท่า (ระบบคำนวณเป็น % ให้เอง)</small></div>
                <div className="form-actions">
                  <button type="button" className="btn btn-outline" onClick={() => setForm(null)}>ยกเลิก</button>
                  <button type="submit" className="btn btn-primary">บันทึก</button>
                </div>
              </form>
            ) : (
              <button type="button" className="btn btn-outline ak-add" onClick={() => setForm({ ...emptyTopic })} disabled={own.length >= 12}>+ เพิ่มหัวข้อ{isDept ? `ของแผนก ${scope}` : ''}</button>
            )}
            {effective.length > 8 && <p className="ak-warn">มี {effective.length} หัวข้อ — แนะนำไม่เกิน 8 หัวข้อ เพื่อให้หัวหน้าประเมินได้ละเอียด</p>}
            <p className="ak-note">แก้หรือลบหัวข้อแล้ว ผลประเมินที่บันทึกไปแล้วจะไม่เปลี่ยน (ระบบเก็บสำเนาหัวข้อไว้กับผลประเมินแต่ละใบ) และใช้กับการประเมินครั้งถัดไป</p>
          </section>
        </div>
      )}

      {tab === 'rounds' && (
        <section className="ke-card">
          <div className="ke-card-head"><h3>รอบการประเมิน</h3><small>หัวหน้าประเมินได้เฉพาะรอบที่เปิดอยู่ · รอบที่เปิดล่าสุดคือรอบปัจจุบัน</small></div>
          <table style={{ minWidth: 0 }}>
            <thead><tr><th>รอบ</th><th>ช่วงเวลา</th><th>ประเมินแล้ว</th><th>สถานะ</th><th>จัดการ</th></tr></thead>
            <tbody>
              {rounds.map(r => (
                <tr key={r.id}>
                  <td><b>{r.name}</b></td>
                  <td>{r.start_date.split('-').reverse().join('/')} – {r.end_date.split('-').reverse().join('/')}</td>
                  <td>{r.evaluated} / {r.active_users} คน</td>
                  <td><span className={`badge ${r.status === 'open' ? 'approved' : 'cancelled'}`}>{r.status === 'open' ? 'เปิดอยู่' : 'ปิดแล้ว'}</span></td>
                  <td>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setRoundForm({ ...r })}>แก้ไข</button>{' '}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleRound(r)}>{r.status === 'open' ? 'ปิดรอบ' : 'เปิดอีกครั้ง'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {roundForm ? (
            <form className="ak-form ak-round-form" onSubmit={saveRound}>
              <div className="form-group"><label>ชื่อรอบ</label><input value={roundForm.name} maxLength={60} required onChange={e => setRoundForm(f => ({ ...f, name: e.target.value }))} /></div>
              <div className="form-group"><label>วันเริ่ม</label><input type="date" value={roundForm.start_date} required onChange={e => setRoundForm(f => ({ ...f, start_date: e.target.value }))} /></div>
              <div className="form-group"><label>วันสิ้นสุด</label><input type="date" value={roundForm.end_date} required onChange={e => setRoundForm(f => ({ ...f, end_date: e.target.value }))} /></div>
              <div className="form-actions">
                <button type="button" className="btn btn-outline" onClick={() => setRoundForm(null)}>ยกเลิก</button>
                <button type="submit" className="btn btn-primary">{roundForm.id ? 'บันทึก' : 'เปิดรอบ'}</button>
              </div>
            </form>
          ) : (
            <button type="button" className="btn btn-outline ak-add" onClick={() => setRoundForm(nextQuarter(rounds))}>+ เปิดรอบใหม่</button>
          )}
        </section>
      )}
      {noteDialog}
    </Layout>
  );
}
