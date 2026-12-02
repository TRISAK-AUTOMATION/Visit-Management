// client/src/pages/KpiReport.jsx - รายงาน KPI ย้อนหลัง: คะแนนรวมของแต่ละคน แยกตามรอบ + ค่าเฉลี่ย + แนวโน้ม
// ข้อมูลจาก /api/kpi-eval/report (Backend กรองเฉพาะคนที่ผู้ดูมีสิทธิ์ประเมิน)
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import PageHero from '../components/PageHero';
import BackButton from '../components/BackButton';
import RIcon from '../components/report/ReportIcons';
import { api } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import '../components/report/report-ui.css';
import './kpi-report.css';

const tone = (s) => (s >= 80 ? 'good' : s >= 60 ? 'mid' : 'low');
const n1 = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const KEY = 'trisak_kpi_report';
const loadSaved = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };

export default function KpiReport() {
  const toast = useToast();
  const [f, setF] = useState(() => ({ from: '', to: '', department: '', q: '', all: false, ...loadSaved() }));
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const reqId = useRef(0);

  const query = useMemo(() => {
    const qs = new URLSearchParams();
    ['from', 'to', 'department'].forEach(k => { if (f[k]) qs.set(k, f[k]); });
    if (f.all) qs.set('all', '1');
    return qs.toString();
  }, [f]);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setLoading(true); setError('');
    api.get(`/api/kpi-eval/report?${query}`)
      .then(d => { if (id === reqId.current) setData(d); })
      .catch(e => { if (id === reqId.current) setError(e.message || 'โหลดรายงาน KPI ไม่สำเร็จ'); })
      .finally(() => { if (id === reqId.current) setLoading(false); });
  }, [query]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(f)); } catch (e) { /* ไม่เป็นไร */ } }, [f]);

  const set = (k) => (e) => setF(p => ({ ...p, [k]: e.target.value }));
  // ค้นหาชื่อกรองที่หน้าจอ (ไม่ต้องโหลดใหม่ทุกตัวอักษร)
  const rows = useMemo(() => {
    if (!data) return [];
    const k = f.q.trim().toLowerCase();
    return k ? data.rows.filter(r => [r.full_name, r.position].some(v => (v || '').toLowerCase().includes(k))) : data.rows;
  }, [data, f.q]);

  const exportFile = async (format) => {
    const win = format === 'pdf' ? window.open('', '_blank') : null;
    if (win) win.document.write('<p style="font-family:sans-serif;padding:24px;color:#555">กำลังสร้างไฟล์ PDF...</p>');
    setBusy(format);
    try {
      const qs = new URLSearchParams(query); qs.set('format', format); if (f.q.trim()) qs.set('q', f.q.trim());
      const res = await fetch(`/api/kpi-eval/report/export?${qs.toString()}`, { credentials: 'same-origin' });
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || 'สร้างไฟล์ไม่สำเร็จ'); }
      const name = ((res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || `KPI_Report.${format}`;
      const url = URL.createObjectURL(await res.blob());
      if (win) { win.location.href = url; setTimeout(() => URL.revokeObjectURL(url), 60000); return; }
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { if (win) win.close(); toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const rounds = data ? data.rounds : [];
  const all = data ? data.all_rounds : [];
  const range = data && data.range;
  const avgOfAvgs = rows.length ? (() => { const v = rows.map(r => r.avg).filter(x => x !== null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null; })() : null;

  return (
    <Layout title="รายงาน KPI">
      <BackButton fallback="/my-team" label="ย้อนกลับ" />
      <PageHero icon="star" tone="purple" title="รายงาน KPI ย้อนหลัง" desc="คะแนนรวมของแต่ละคนในแต่ละรอบ · เห็นเฉพาะพนักงานที่คุณมีสิทธิ์ประเมิน" />

      <div className="rx-panel kr-filters">
        <div className="rx-f"><label>ตั้งแต่รอบ</label>
          <select value={range ? range.from : ''} onChange={set('from')} disabled={!all.length}>
            {all.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select></div>
        <div className="rx-f"><label>ถึงรอบ</label>
          <select value={range ? range.to : ''} onChange={set('to')} disabled={!all.length}>
            {all.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select></div>
        <div className="rx-f"><label>แผนก</label>
          <select value={f.department} onChange={set('department')}>
            <option value="">ทั้งหมด</option>
            {data && data.departments.map(d => <option key={d} value={d}>{d}</option>)}
          </select></div>
        <div className="rx-f"><label>ค้นหา</label>
          <div className="rx-searchbox"><RIcon name="search" size={16} />
            <input type="search" value={f.q} onChange={set('q')} placeholder="ชื่อ / ตำแหน่ง" maxLength={60} /></div></div>
        <div className="kr-exports">
          <button type="button" className="rx-btn ghost" onClick={() => exportFile('pdf')} disabled={!!busy || !data}>
            {busy === 'pdf' ? <><span className="rx-spin" /> กำลังสร้าง...</> : <><RIcon name="pdf" size={16} /> พิมพ์ / PDF</>}</button>
          <button type="button" className="rx-btn ghost" onClick={() => exportFile('xlsx')} disabled={!!busy || !data}>
            {busy === 'xlsx' ? <><span className="rx-spin" /> กำลังสร้าง...</> : <><RIcon name="sheet" size={16} /> Export Excel</>}</button>
        </div>
      </div>

      {error && <div className="rx-err rx-block" role="alert">{error}<button type="button" className="rx-btn ghost sm" onClick={load}>ลองใหม่</button></div>}

      <div className={`rx-panel rx-tablecard ${loading ? 'is-loading' : ''}`}>
        <div className="rx-loadbar" aria-hidden="true" />
        <div className="rx-tablehead">
          <h3>คะแนน KPI <em>({rows.length} คน · {rounds.length} รอบ)</em></h3>
          <label className="kr-toggle"><input type="checkbox" checked={!!f.all} onChange={e => setF(p => ({ ...p, all: e.target.checked }))} /> แสดงคนที่ยังไม่มีคะแนนด้วย{data && !f.all && data.total_people > data.rows.length ? ` (ซ่อนอยู่ ${data.total_people - data.rows.length} คน)` : ''}</label>
          <span className="muted kr-tip">กดที่คะแนนเพื่อดูรายละเอียดของรอบนั้น</span>
        </div>
        {data && !all.length ? <div className="rx-empty"><b>ยังไม่มีรอบการประเมิน</b><small>ให้ Admin สร้างรอบที่เมนู "แบบประเมิน KPI"</small></div> : (
          <div className="rx-tablewrap">
            <table className="rx-table kr-table">
              <thead><tr>
                <th>ชื่อ</th>
                {rounds.map(r => <th key={r.id} className="center">{r.name}{r.status === 'open' && <small className="kr-open">เปิดอยู่</small>}</th>)}
                <th className="center">เฉลี่ย</th>
                <th className="center">แนวโน้ม</th>
              </tr></thead>
              <tbody>
                {!data && loading && Array.from({ length: 5 }).map((_, i) => <tr key={i} className="rx-skelrow"><td colSpan={rounds.length + 3 || 6}><span className="rx-skel" /></td></tr>)}
                {rows.map(r => (
                  <tr key={r.id} className={r.is_active ? '' : 'kr-inactive'}>
                    <td>
                      <Link className="rp-link" to={`/team/${r.id}`}><b>{r.full_name}</b></Link>
                      {!r.is_active && <span className="kr-tag">Inactive</span>}
                      <small className="kr-sub">{[r.department, r.position].filter(Boolean).join(' · ') || '-'}</small>
                    </td>
                    {rounds.map(rd => {
                      const s = r.scores[rd.id];
                      return (
                        <td key={rd.id} className="center">
                          {s === undefined ? <span className="kr-none" title="ยังไม่ได้ประเมินในรอบนี้">-</span>
                            : <Link className={`kr-score ${tone(s)}`} to={`/team/${r.id}?round=${rd.id}`} title={`ดูผลประเมิน ${rd.name}`}>{n1(s)}</Link>}
                        </td>
                      );
                    })}
                    <td className="center">{r.avg === null ? <span className="kr-none">-</span> : <b>{n1(r.avg)}</b>}</td>
                    <td className="center">{r.trend === null ? <span className="kr-none">-</span>
                      : <span className={`kr-trend ${r.trend > 0 ? 'up' : r.trend < 0 ? 'down' : 'flat'}`}>{r.trend > 0 ? '▲ +' : r.trend < 0 ? '▼ ' : '● '}{n1(r.trend)}</span>}</td>
                  </tr>
                ))}
                {data && !rows.length && <tr className="rx-emptyrow"><td colSpan={rounds.length + 3}><div className="rx-empty"><b>ไม่พบพนักงาน</b><small>{data.total_people ? 'ยังไม่มีใครถูกประเมินในช่วงรอบนี้ — ติ๊ก "แสดงคนที่ยังไม่มีคะแนนด้วย" เพื่อดูรายชื่อทั้งหมด' : 'ไม่มีพนักงานตามเงื่อนไข หรือคุณยังไม่มีสิทธิ์ประเมินใคร'}</small></div></td></tr>}
              </tbody>
              {data && rows.length > 0 && (
                <tfoot><tr className="kr-avg">
                  <td>ค่าเฉลี่ย</td>
                  {rounds.map(rd => {
                    const v = rows.map(r => r.scores[rd.id]).filter(s => s !== undefined);
                    const a = v.length ? Math.round(v.reduce((x, y) => x + y, 0) / v.length * 10) / 10 : null;
                    return <td key={rd.id} className="center">{a === null ? '-' : <span className={`kr-score ${tone(a)} plain`}>{n1(a)}</span>}<small className="kr-count">ประเมิน {v.length}/{rows.length}</small></td>;
                  })}
                  <td className="center">{avgOfAvgs === null ? '-' : n1(avgOfAvgs)}</td>
                  <td />
                </tr></tfoot>
              )}
            </table>
          </div>
        )}
        <p className="rx-note-foot">คะแนนรวมเต็ม 100 · เขียว ≥ 80 · เหลือง 60–79 · แดง &lt; 60 · "-" = ยังไม่ได้ประเมินในรอบนั้น · แนวโน้ม = รอบล่าสุดเทียบกับรอบก่อนหน้าที่มีคะแนน · รอบที่ปิดแล้วคะแนนถูกล็อก</p>
      </div>
    </Layout>
  );
}
