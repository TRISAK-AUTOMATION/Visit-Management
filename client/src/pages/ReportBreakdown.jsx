// client/src/pages/ReportBreakdown.jsx - สรุป Visit / Service / Project แยก "รายบริษัท" และ "รายพนักงาน"
// ข้อมูลจาก /api/report/breakdown (นับที่ Backend) — ยอดหลักนับเฉพาะ Visit ที่แจ้งเสร็จแล้ว
// "รอแจ้งเสร็จ" = อนุมัติแล้วแต่ยังไม่แจ้งเสร็จ แสดงแยกท้ายตาราง ไม่รวมใน Total
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Layout from '../components/Layout';
import RIcon from '../components/report/ReportIcons';
import ReportDetailModal from '../components/report/ReportDetailModal';
import VisitReportTabs from '../components/report/VisitReportTabs';
import CountUp from '../components/profile/CountUp';
import { api, fmtDate } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import { periodRange } from '../components/ReportParts';
import '../components/report/report-ui.css';
import './report-breakdown.css';

const TABS = {
  company: { label: 'สรุปตามบริษัท', unit: 'บริษัท', icon: 'building', pick: 'เลือกบริษัท', all: 'ทุกบริษัทที่มี Visit' },
  employee: { label: 'สรุปตามพนักงาน', unit: 'คน', icon: 'users', pick: 'เลือกพนักงาน', all: 'พนักงานทุกคนที่มี Visit' }
};
const CAT_LABEL = { visit: 'Visit', service: 'Service', project: 'Project', total: 'Total', pending: 'รอแจ้งเสร็จ' };
const KEY = 'trisak_rx_breakdown';
const loadSaved = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
const saveState = (s) => { try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ไม่เป็นไร */ } };

// ช่องเลือกหลายรายการ: พิมพ์ค้นหา ติ๊กเลือก ชิปแสดงที่เลือกไว้
function MultiPicker({ items, value, onChange, placeholder, sub }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef(null);
  useEffect(() => {
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const sel = new Set(value);
  const byId = useMemo(() => new Map(items.map(i => [i.id, i])), [items]);
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    const f = k ? items.filter(i => [i.name, i.code, i.department].some(v => (v || '').toLowerCase().includes(k))) : items;
    return f.slice(0, 200);
  }, [items, q]);
  const toggle = (id) => onChange(sel.has(id) ? value.filter(v => v !== id) : value.concat(id));
  return (
    <div className="bd-picker" ref={box}>
      <div className={`bd-pickbox ${open ? 'open' : ''}`} onClick={() => setOpen(true)}>
        {value.map(id => (
          <span key={id} className="bd-chip" title={(byId.get(id) || {}).name}><span className="bd-chiptxt">{(byId.get(id) || {}).name || `#${id}`}</span>
            <button type="button" aria-label="เอาออก" onClick={(e) => { e.stopPropagation(); toggle(id); }}><RIcon name="x" size={12} /></button></span>
        ))}
        <input value={q} onChange={e => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
          placeholder={value.length ? 'เพิ่มอีก...' : placeholder} aria-label={placeholder}
          onKeyDown={e => { if (e.key === 'Escape') setOpen(false); if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1)); }} />
      </div>
      {open && (
        <div className="bd-drop" role="listbox" aria-multiselectable="true">
          <div className="bd-drophead">
            <span>{list.length < items.length ? `พบ ${list.length} จาก ${items.length}` : `${items.length} รายการ`}</span>
            {list.length > 0 && <button type="button" onClick={() => onChange([...new Set(value.concat(list.map(i => i.id)))])}>เลือกทั้งหมดที่แสดง</button>}
            {value.length > 0 && <button type="button" onClick={() => onChange([])}>ล้างที่เลือก</button>}
          </div>
          {list.map(i => (
            <label key={i.id} className={`bd-opt ${sel.has(i.id) ? 'on' : ''}`}>
              <input type="checkbox" checked={sel.has(i.id)} onChange={() => toggle(i.id)} />
              <span className="bd-optname">{i.name}</span>
              <small>{sub(i)}</small>
            </label>
          ))}
          {!list.length && <div className="bd-none">ไม่พบรายการ</div>}
        </div>
      )}
    </div>
  );
}

// รายการ Visit เบื้องหลังตัวเลข (กดตัวเลขในตาราง)
function DrillModal({ title, url, onClose, onOpen }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get(url).then(d => setRows(d.rows)).catch(e => setError(e.message || 'โหลดไม่สำเร็จ')); }, [url]);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="rx-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="rx-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="rx-modal-head">
          <div><div className="rx-modal-kicker">รายการที่นับ</div><h3>{title}</h3></div>
          <button type="button" className="rx-x" onClick={onClose} aria-label="ปิด"><RIcon name="x" size={20} /></button>
        </div>
        <div className="rx-modal-body">
          {error && <div className="rx-err">{error}</div>}
          {!rows && !error && <div className="rx-skel-stack"><div className="rx-skel" /><div className="rx-skel" /></div>}
          {rows && !rows.length && <div className="bd-none">ไม่มีรายการ</div>}
          {rows && rows.length > 0 && (
            <ul className="bd-drill">
              {rows.map(r => (
                <li key={r.id}><button type="button" onClick={() => onOpen(r.id)}>
                  <span className="bd-dcode">{r.code}</span>
                  <span className="bd-dmain"><b>{r.customer || '-'}</b><small>{r.employee} · {r.job_type || '-'}</small></span>
                  <span className="bd-ddate">{fmtDate(r.visit_date)}</span>
                  <span className={`rx-badge s-${r.status}`}>{r.status === 'completed' ? 'แจ้งเสร็จแล้ว' : 'รอแจ้งเสร็จ'}</span>
                </button></li>
              ))}
            </ul>
          )}
          {rows && rows.length >= 500 && <p className="muted" style={{ fontSize: 12 }}>แสดง 500 รายการล่าสุด</p>}
        </div>
      </div>
    </div>
  );
}

export default function ReportBreakdown() {
  const toast = useToast();
  const [params] = useSearchParams();
  const by = params.get('view') === 'employee' ? 'employee' : 'company';
  const saved = useMemo(loadSaved, []);
  const [range, setRange] = useState(() => (saved.from !== undefined ? { from: saved.from, to: saved.to } : (([from, to]) => ({ from, to }))(periodRange('year'))));
  const [ids, setIds] = useState(() => ({ company: saved.company || [], employee: saved.employee || [] }));
  const [opts, setOpts] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [drill, setDrill] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [busy, setBusy] = useState(false);
  const reqId = useRef(0);
  const tab = TABS[by];
  const sel = ids[by];

  useEffect(() => { api.get('/api/report/breakdown/options').then(setOpts).catch(e => setError(e.message || 'โหลดตัวเลือกไม่สำเร็จ')); }, []);
  useEffect(() => { saveState({ ...range, ...ids }); }, [range, ids]);

  const query = useMemo(() => {
    const qs = new URLSearchParams({ by });
    if (range.from) qs.set('from', range.from);
    if (range.to) qs.set('to', range.to);
    if (sel.length) qs.set('ids', sel.join(','));
    return qs.toString();
  }, [by, range, sel]);

  const fetchData = useCallback(() => {
    if (range.from && range.to && range.from > range.to) { setError('วันที่เริ่มต้นต้องไม่มากกว่าวันที่สิ้นสุด'); return; }
    const id = ++reqId.current;
    setLoading(true); setError('');
    api.get(`/api/report/breakdown?${query}`)
      .then(d => { if (id === reqId.current) setData(d); })
      .catch(e => { if (id === reqId.current) setError(e.message || 'โหลดรายงานไม่สำเร็จ'); })
      .finally(() => { if (id === reqId.current) setLoading(false); });
  }, [query, range]);
  useEffect(() => { fetchData(); }, [fetchData]);

  const preset = (p) => {
    if (p === 'all') return setRange({ from: '', to: '' });
    if (p === 'last') { const t = new Date(); const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; return setRange({ from: iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), to: iso(new Date(t.getFullYear(), t.getMonth(), 0)) }); }
    const [from, to] = periodRange(p); setRange({ from, to });
  };

  // format = xlsx (ดาวน์โหลด) | pdf (เปิดแท็บใหม่ให้ดู/สั่งพิมพ์ ถ้าเบราว์เซอร์บล็อกแท็บใหม่จะดาวน์โหลดแทน)
  const exportFile = async (format) => {
    const win = format === 'pdf' ? window.open('', '_blank') : null; // เปิดทันทีตอนคลิก กันโดนบล็อก popup
    if (win) win.document.write('<p style="font-family:sans-serif;padding:24px;color:#555">กำลังสร้างไฟล์ PDF...</p>');
    setBusy(format);
    try {
      const res = await fetch(`/api/report/breakdown/export?${query}&format=${format}`, { credentials: 'same-origin' });
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || 'สร้างไฟล์ไม่สำเร็จ'); }
      const cd = res.headers.get('Content-Disposition') || '';
      const name = (cd.match(/filename="([^"]+)"/) || [])[1] || 'visit-summary.xlsx';
      const url = URL.createObjectURL(await res.blob());
      if (win) { win.location.href = url; setTimeout(() => URL.revokeObjectURL(url), 60000); return; }
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { if (win) win.close(); toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const openDrill = (row, cat) => {
    const qs = new URLSearchParams(query); qs.set('cat', cat);
    if (row) qs.set('id', row.id);
    const who = row ? row.name : `รวม ${data.totals.count} ${tab.unit}`;
    setDrill({ title: `${who} · ${CAT_LABEL[cat]}`, url: `/api/report/breakdown/visits?${qs.toString()}` });
  };
  const Num = ({ row, cat, v }) => (v > 0
    ? <button type="button" className={`bd-num ${cat}`} onClick={() => openDrill(row, cat)} title="ดูรายการที่นับ">{v}</button>
    : <span className="bd-zero">{cat === 'pending' ? '-' : 0}</span>);

  const items = opts ? opts[by === 'company' ? 'companies' : 'employees'] : [];
  const t = data ? data.totals : null;
  const cards = [
    { k: 'visit', label: 'Visit', hint: 'เข้าพบ / นำเสนอ / ติดตาม ฯลฯ', icon: 'car', tone: 'blue' },
    { k: 'service', label: 'Service', hint: 'ติดตั้ง / บริการ', icon: 'settings', tone: 'orange' },
    { k: 'project', label: 'Project', hint: 'Job Type: Project', icon: 'layers', tone: 'purple' },
    { k: 'total', label: 'Total', hint: t ? (t.pending ? `ยังรอแจ้งเสร็จอีก ${t.pending} ใบ` : 'แจ้งเสร็จครบทุกใบ') : '', icon: 'check', tone: 'green' }
  ];
  const isCo = by === 'company';
  const cols = isCo ? 7 : 6;

  return (
    <Layout title="Visit Report">
      <div className="rx-crumbs rx-rise" style={{ '--i': 0 }}>
        <Link to="/report"><RIcon name="home" size={15} /> Report</Link><RIcon name="chevron" size={13} /><Link to="/report/visit">Visit Report</Link><RIcon name="chevron" size={13} /><span>{tab.label}</span>
      </div>
      <div className="rx-pagehead tone-blue rx-rise" style={{ '--i': 1 }}>
        <span className="rx-orbs"><i className="rx-orb o1" /><i className="rx-orb o2" /></span>
        <span className="rx-headicon"><RIcon name="car" size={26} /></span>
        <div className="rx-headtext"><h2>Visit Report</h2>
          <p>{tab.label} · Visit / Service / Project · นับเฉพาะ Visit ที่แจ้งเสร็จแล้ว{opts && !opts.can_view_all ? ' · เฉพาะข้อมูลของคุณ' : ''}</p></div>
        <div className="bd-exports">
          <button type="button" className="rx-btn primary bd-export" onClick={() => exportFile('pdf')} disabled={!!busy || !data} title="เปิด PDF ในแท็บใหม่ เพื่อดูหรือสั่งพิมพ์">
            {busy === 'pdf' ? <><span className="rx-spin" /> กำลังสร้าง...</> : <><RIcon name="pdf" size={16} /> พิมพ์ / PDF</>}
          </button>
          <button type="button" className="rx-btn primary bd-export" onClick={() => exportFile('xlsx')} disabled={!!busy || !data}>
            {busy === 'xlsx' ? <><span className="rx-spin" /> กำลังสร้าง...</> : <><RIcon name="sheet" size={16} /> Export Excel</>}
          </button>
        </div>
      </div>

      <VisitReportTabs active={by} counts={{ company: ids.company.length, employee: ids.employee.length }} />

      <div className="rx-panel bd-filters rx-rise" style={{ '--i': 3 }}>
        <div className="rx-f rx-f-date">
          <label>ช่วงวันที่ไป Visit</label>
          <div className="rx-daterow">
            <input type="date" value={range.from} max={range.to || undefined} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} aria-label="วันที่เริ่มต้น" />
            <span>–</span>
            <input type="date" value={range.to} min={range.from || undefined} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} aria-label="วันที่สิ้นสุด" />
          </div>
          <div className="rx-presets">
            <button type="button" onClick={() => preset('month')}>เดือนนี้</button>
            <button type="button" onClick={() => preset('last')}>เดือนที่แล้ว</button>
            <button type="button" onClick={() => preset('quarter')}>ไตรมาส</button>
            <button type="button" onClick={() => preset('year')}>ปีนี้</button>
            <button type="button" onClick={() => preset('all')}>ทั้งหมด</button>
          </div>
        </div>
        <div className="rx-f bd-pickf">
          <label>{tab.pick} <span className="muted">(เลือกได้หลายรายการ · ไม่เลือก = {tab.all})</span></label>
          <MultiPicker key={by} items={items} value={sel} onChange={(v) => setIds(s => ({ ...s, [by]: v }))}
            placeholder={opts ? `ค้นหา${isCo ? 'ชื่อบริษัท / รหัสลูกค้า' : 'ชื่อพนักงาน / แผนก'}...` : 'กำลังโหลด...'}
            sub={(i) => (isCo ? [i.code, i.level].filter(Boolean).join(' · ') : (i.department || ''))} />
        </div>
      </div>

      {error && <div className="rx-err rx-block" role="alert">{error}<button type="button" className="rx-btn ghost sm" onClick={fetchData}>ลองใหม่</button></div>}

      <div className="rx-stats">
        {cards.map((c, i) => (
          <div key={c.k} className={`rx-stat tone-${c.tone} rx-rise`} style={{ '--i': i + 4 }}>
            <span className="rx-staticon"><RIcon name={c.icon} size={22} /></span>
            <div><div className="rx-statlabel">{c.label}</div>
              <div className="rx-statvalue">{t ? <><CountUp key={`${by}-${c.k}-${t[c.k]}`} value={t[c.k]} /><small>ครั้ง</small></> : <span className="rx-skel" style={{ width: 70, height: 26 }} />}</div>
              <div className="rx-stathint">{c.hint}</div></div>
          </div>
        ))}
      </div>

      <div className={`rx-panel rx-tablecard rx-rise ${loading ? 'is-loading' : ''}`} style={{ '--i': 8 }}>
        <div className="rx-loadbar" aria-hidden="true" />
        <div className="rx-tablehead">
          <h3>{tab.label} <em>({data ? data.rows.length : 0} {tab.unit})</em></h3>
          <span className="muted bd-tip">กดที่ตัวเลขเพื่อดูว่านับจาก Visit ใบไหน</span>
        </div>
        <div className="rx-tablewrap">
          <table className="rx-table bd-table">
            <thead><tr>
              <th>{isCo ? 'รายชื่อบริษัท' : 'รายชื่อ'}</th>
              <th className="num">Visit</th><th className="num">Service</th><th className="num">Project</th>
              <th className="num bd-totalcol">Total</th>
              {isCo && <th className="center">Level ลูกค้า</th>}
              <th className="num bd-pendcol">รอแจ้งเสร็จ</th>
            </tr></thead>
            <tbody>
              {!data && loading && Array.from({ length: 5 }).map((_, i) => <tr key={i} className="rx-skelrow">{Array.from({ length: cols }).map((__, j) => <td key={j}><span className="rx-skel" /></td>)}</tr>)}
              {data && data.rows.map((r, i) => (
                <tr key={r.id} className="rx-row" style={{ '--i': Math.min(i, 14) }}>
                  <td data-label={isCo ? 'บริษัท' : 'รายชื่อ'}>
                    {isCo ? <><b>{r.name}</b>{r.code && <small className="bd-sub">{r.code}</small>}</>
                      : <><Link className="rp-link" to={`/report/employee/${r.id}`}><b>{r.name}</b></Link>{r.department && <small className="bd-sub">{r.department}</small>}</>}
                  </td>
                  <td className="num" data-label="Visit"><Num row={r} cat="visit" v={r.visit} /></td>
                  <td className="num" data-label="Service"><Num row={r} cat="service" v={r.service} /></td>
                  <td className="num" data-label="Project"><Num row={r} cat="project" v={r.project} /></td>
                  <td className="num bd-totalcol" data-label="Total"><Num row={r} cat="total" v={r.total} /></td>
                  {isCo
                    ? <td className="center" data-label="Level ลูกค้า">{r.level ? <span className={`bd-level l${r.level.slice(1, 2)}`} title={r.level}>{r.level}</span> : <span className="bd-zero">-</span>}</td>
                    : null}
                  <td className="num bd-pendcol" data-label="รอแจ้งเสร็จ"><Num row={r} cat="pending" v={r.pending} /></td>
                </tr>
              ))}
              {data && !data.rows.length && (
                <tr className="rx-emptyrow"><td colSpan={cols}><div className="rx-empty"><span><RIcon name="search" size={30} /></span><b>ไม่พบข้อมูล</b><small>ไม่มี Visit ที่อนุมัติแล้วในช่วงวันที่นี้</small></div></td></tr>
              )}
            </tbody>
            {data && data.rows.length > 0 && (
              <tfoot><tr className="bd-sum">
                <td>รวม {t.count} {tab.unit}</td>
                <td className="num"><Num cat="visit" v={t.visit} /></td>
                <td className="num"><Num cat="service" v={t.service} /></td>
                <td className="num"><Num cat="project" v={t.project} /></td>
                <td className="num bd-totalcol"><Num cat="total" v={t.total} /></td>
                {isCo && <td />}
                <td className="num bd-pendcol"><Num cat="pending" v={t.pending} /></td>
              </tr></tfoot>
            )}
          </table>
        </div>
        <p className="rx-note-foot">
          Visit / Service / Project / Total นับเฉพาะ Visit ที่<b>แจ้งเสร็จแล้ว</b> ตามวันที่ไป Visit ·
          Service = Job Type "ติดตั้ง/บริการ", Project = Job Type "Project", Visit = Job Type อื่นทั้งหมด ·
          "รอแจ้งเสร็จ" = อนุมัติแล้วแต่ยังไม่กดแจ้งเสร็จ (ไม่รวมใน Total){!isCo ? ' · รายพนักงานนับเฉพาะผู้สร้างคำขอ' : ''}
        </p>
      </div>

      {drill && <DrillModal title={drill.title} url={drill.url} onClose={() => setDrill(null)} onOpen={setDetailId} />}
      {detailId && <ReportDetailModal type="visit" id={detailId} zIndex={320} onClose={() => setDetailId(null)} />}
    </Layout>
  );
}
