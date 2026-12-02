// client/src/pages/MyTeam.jsx - รายชื่อทีมที่ฉันดู/ประเมินได้ (หัวหน้า/Admin) แยกตามแผนก
// - แถบแผนกด้านบน: กดเพื่อดูเฉพาะแผนก / ช่องค้นหาชื่อหรือตำแหน่ง
// - แต่ละแผนกสรุปจำนวนคน, ประเมินแล้วกี่คน, คะแนนเฉลี่ย
// - คนที่ Inactive แยกไว้ด้านล่าง (ไม่นับใน KPI ทีมปัจจุบัน ดูประวัติได้)
import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import PageHero from '../components/PageHero';
import { api, initials, fmtDateTime } from '../lib/api';
import Loading from '../components/Loading';
import { useAuth } from '../lib/AuthContext';
import './my-team.css';

const NO_DEPT = 'ไม่ระบุแผนก';
const deptOf = (u) => u.department || NO_DEPT;
const scoreTone = (s) => (s >= 80 ? 'good' : s >= 60 ? 'mid' : 'low');

function Avatar({ u }) {
  return u.avatar_url
    ? <img className="mt-avatar" src={u.avatar_url} alt="" />
    : <span className="mt-avatar mt-avatar-ph" aria-hidden="true">{initials(u.full_name)}</span>;
}

function MemberRow({ u, past }) {
  const evaluated = u.kpi_score !== null && u.kpi_score !== undefined;
  return (
    <li className="mt-row">
      <Avatar u={u} />
      <div className="mt-who">
        <b>{u.full_name}</b>
        <span>{u.position || '—'}</span>
      </div>
      <div className="mt-kpi">
        {evaluated ? (
          <>
            <span className={`mt-score ${scoreTone(u.kpi_score)}`}>{u.kpi_score}<small>/100</small></span>
            <span className="mt-bar" aria-hidden="true"><i className={scoreTone(u.kpi_score)} style={{ width: `${u.kpi_score}%` }} /></span>
          </>
        ) : <span className="mt-none">ยังไม่ประเมินรอบนี้{u.prev_score !== null && u.prev_score !== undefined ? ` · รอบก่อน ${u.prev_score}` : ''}</span>}
      </div>
      <div className="mt-date">{evaluated && u.kpi_updated_at ? <>ประเมินล่าสุด<br />{fmtDateTime(u.kpi_updated_at).slice(0, 10)}</> : ''}</div>
      <Link className="btn btn-sm btn-outline" to={`/team/${u.id}`}>
        {past ? 'ดูประวัติ' : evaluated ? 'ดู/ประเมิน' : 'ประเมิน'}
      </Link>
    </li>
  );
}

export default function MyTeam() {
  const [team, setTeam] = useState(null);
  const [round, setRound] = useState(null);
  const { me } = useAuth();
  const [dept, setDept] = useState('all');
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  useEffect(() => {
    api.get('/api/kpi/team/mine').then(({ team, round }) => { setTeam(team); setRound(round || null); }).catch(() => setTeam([]));
  }, []);

  const active = useMemo(() => (team || []).filter(u => u.is_active), [team]);
  const inactive = useMemo(() => (team || []).filter(u => !u.is_active), [team]);

  // แผนกทั้งหมดของทีม (เรียงตามชื่อ, "ไม่ระบุแผนก" อยู่ท้าย)
  const depts = useMemo(() => {
    const m = new Map();
    active.forEach(u => m.set(deptOf(u), (m.get(deptOf(u)) || 0) + 1));
    return [...m.entries()].sort((a, b) => (a[0] === NO_DEPT) - (b[0] === NO_DEPT) || a[0].localeCompare(b[0], 'th'));
  }, [active]);

  const qq = q.trim().toLowerCase();
  const match = (u) => !qq || [u.full_name, u.position].some(v => String(v || '').toLowerCase().includes(qq));
  const groups = depts
    .filter(([d]) => dept === 'all' || dept === d)
    .map(([d]) => ({ name: d, users: active.filter(u => deptOf(u) === d && match(u)) }))
    .filter(g => g.users.length);

  const evaluatedCount = active.filter(u => u.kpi_score !== null && u.kpi_score !== undefined).length;

  return (
    <Layout title="ทีมของฉัน (My Team)">
      <PageHero icon="users" tone="purple" title="ทีมของฉัน" desc="ดูโปรไฟล์และประเมินสมาชิกในทีมที่คุณดูแล แยกตามแผนก" />

      {team === null ? <div className="card"><Loading /></div> : !active.length && !inactive.length ? (
        <div className="card"><div className="empty">ยังไม่มีคนในทีมของคุณ (ต้องอยู่แผนกเดียวกัน หรือได้รับสิทธิ์จาก Admin)</div></div>
      ) : (
        <>
          <div className="card mt-toolbar">
            <div className="mt-tabs" role="tablist" aria-label="เลือกแผนก">
              <button type="button" role="tab" aria-selected={dept === 'all'} className={`mt-tab${dept === 'all' ? ' on' : ''}`} onClick={() => setDept('all')}>
                ทั้งหมด <span>{active.length}</span>
              </button>
              {depts.map(([d, n]) => (
                <button type="button" role="tab" key={d} aria-selected={dept === d} className={`mt-tab${dept === d ? ' on' : ''}`} onClick={() => setDept(d)}>
                  {d} <span>{n}</span>
                </button>
              ))}
            </div>
            <div className="mt-tools">
              <input className="mt-search" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ค้นหาชื่อหรือตำแหน่ง" aria-label="ค้นหาชื่อหรือตำแหน่ง" />
              <span className="mt-progress">{round ? <>รอบ <b>{round.name}</b> · </> : 'ยังไม่มีรอบที่เปิด · '}ประเมินแล้ว <b>{evaluatedCount}</b> / {active.length} คน</span>
              <Link className="btn btn-ghost btn-sm" to="/kpi-report">รายงาน KPI ย้อนหลัง</Link>
              {me && me.role === 'Admin' && <Link className="btn btn-ghost btn-sm" to="/admin-kpi">ตั้งค่าหัวข้อ/รอบ</Link>}
            </div>
          </div>

          {groups.length ? groups.map(g => {
            const scored = g.users.filter(u => u.kpi_score !== null && u.kpi_score !== undefined);
            const avg = scored.length ? Math.round(scored.reduce((s, u) => s + u.kpi_score, 0) / scored.length) : null;
            return (
              <section className="card mt-group" key={g.name} aria-label={`แผนก ${g.name}`}>
                <header className="mt-group-head">
                  <h3>{g.name}</h3>
                  <span className="mt-meta">{g.users.length} คน · ประเมินแล้ว {scored.length}</span>
                  {avg !== null && <span className="mt-avg">เฉลี่ย <b>{avg}</b></span>}
                </header>
                <ul className="mt-list">{g.users.map(u => <MemberRow key={u.id} u={u} />)}</ul>
              </section>
            );
          }) : <div className="card"><div className="empty">ไม่พบรายชื่อที่ค้นหา</div></div>}

          {inactive.length > 0 && (
            <section className="card mt-group mt-inactive">
              <button type="button" className="mt-inactive-toggle" onClick={() => setShowInactive(v => !v)} aria-expanded={showInactive}>
                <span>พนักงาน Inactive (ลาออกแล้ว) <b>{inactive.length}</b> คน <small>— ไม่นับรวมใน KPI ทีมปัจจุบัน</small></span>
                <span aria-hidden="true">{showInactive ? '▲' : '▼'}</span>
              </button>
              {showInactive && <ul className="mt-list">{inactive.map(u => <MemberRow key={u.id} u={u} past />)}</ul>}
            </section>
          )}
        </>
      )}
    </Layout>
  );
}
