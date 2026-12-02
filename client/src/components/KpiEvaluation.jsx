// client/src/components/KpiEvaluation.jsx - ดู/ประเมิน KPI รายคน (หัวข้อตามแผนก, ให้คะแนน 1–5, แยกรอบ)
// ใช้ในหน้าโปรไฟล์สมาชิกทีม (ประเมินได้ถ้ามีสิทธิ์) และหน้าต่าง KPI ของหน้าโปรไฟล์ตัวเอง (ดูอย่างเดียว)
import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtDateTime } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import { confirmDialog } from '../lib/ConfirmContext';
import Loading from './Loading';
import './kpi-eval.css';

const SCOPE_LABEL = { __common__: 'หัวข้อกลาง', __default__: 'หัวข้อกลาง' };
const tone = (s) => (s >= 75 ? 'good' : s >= 60 ? 'mid' : 'low');
const fmtRange = (r) => (r ? `${r.start_date.split('-').reverse().join('/')} – ${r.end_date.split('-').reverse().join('/')}` : '');

export default function KpiEvaluation({ userId, initialRoundId = '' }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [roundId, setRoundId] = useState('');
  const [editing, setEditing] = useState(false);
  const [ratings, setRatings] = useState({});
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback((rid) => {
    setError('');
    api.get(`/api/kpi-eval/user/${userId}${rid ? `?round_id=${rid}` : ''}`)
      .then(d => {
        setData(d); setRoundId(d.round ? String(d.round.id) : '');
        setRatings(Object.fromEntries(d.items.map(it => [it.topic_id, it.rating])));
        setComment(d.evaluation ? d.evaluation.comment || '' : '');
        setEditing(false);
      })
      .catch(e => setError(e.message || 'โหลดข้อมูล KPI ไม่สำเร็จ'));
  }, [userId]);
  useEffect(() => { load(/^\d+$/.test(String(initialRoundId)) ? initialRoundId : ''); }, [load, initialRoundId]);

  if (error) return <div className="ke-card"><div className="ke-empty">{error}</div></div>;
  if (!data) return <div className="ke-card"><Loading /></div>;

  const { round, evaluation: ev, items, levels, stats, history, can_edit, topic_changes: tc } = data;
  const levelOf = (v) => levels.find(l => l.value === v);
  // คะแนนรวมแบบสด ๆ ระหว่างกรอก (สูตรเดียวกับ server)
  const live = (() => {
    let sw = 0, s = 0, n = 0;
    items.forEach(it => { const r = ratings[it.topic_id]; if (r) { const w = it.weight > 0 ? it.weight : 1; sw += w; s += r * 20 * w; n++; } });
    return { score: sw ? Math.round(s / sw) : null, done: n };
  })();
  const shown = editing ? live.score : (ev ? Math.round(ev.total_score) : null);
  const totalW = items.reduce((t, it) => t + (it.weight > 0 ? it.weight : 1), 0);

  const save = async () => {
    const miss = items.find(it => !ratings[it.topic_id]);
    if (miss) { toast(`กรุณาให้คะแนนหัวข้อ "${miss.name}"`, 'error'); return; }
    setSaving(true);
    try {
      await api.put(`/api/kpi-eval/user/${userId}`, { round_id: round.id, comment, ratings: items.map(it => ({ topic_id: it.topic_id, rating: ratings[it.topic_id] })) });
      toast('บันทึกผลประเมินแล้ว', 'success');
      load(round.id);
    } catch (e) { toast(e.message, 'error'); }
    finally { setSaving(false); }
  };
  const remove = async () => {
    const name = data.user ? data.user.full_name : '';
    const ok = await confirmDialog(`ลบผลประเมินของ ${name}?\nรอบ ${round.name} · ${Math.round(ev.total_score)} คะแนน\nคะแนนและความเห็นของรอบนี้จะหายไป และกลับเป็น "ยังไม่ได้ประเมิน" (ประเมินใหม่ได้ทันที)`, { tone: 'danger', confirm: 'ลบผลประเมิน' });
    if (!ok) return;
    setDeleting(true);
    try {
      await api.del(`/api/kpi-eval/user/${userId}?round_id=${round.id}`);
      toast('ลบผลประเมินแล้ว', 'success');
      load(round.id);
    } catch (e) { toast(e.message, 'error'); }
    finally { setDeleting(false); }
  };
  const cancel = () => {
    setRatings(Object.fromEntries(items.map(it => [it.topic_id, it.rating])));
    setComment(ev ? ev.comment || '' : '');
    setEditing(false);
  };

  return (
    <div className="ke">
      <section className="ke-card ke-head">
        <div className="ke-round">
          <label htmlFor="ke-round">รอบการประเมิน</label>
          <select id="ke-round" value={roundId} onChange={e => load(e.target.value)} disabled={editing || !data.rounds.length}>
            {data.rounds.map(r => <option key={r.id} value={r.id}>{r.name}{r.status === 'closed' ? ' (ปิดแล้ว)' : ''}</option>)}
          </select>
          {round && <small>{fmtRange(round)} · {round.status === 'open' ? 'เปิดให้ประเมิน' : 'ปิดรอบแล้ว (ดูอย่างเดียว)'}</small>}
        </div>
        <div className="ke-total">
          {shown !== null ? (
            <>
              <span className={`ke-score ${tone(shown)}`}>{shown}<small>/100</small></span>
              <span className="ke-total-meta">
                <b>{editing ? 'คะแนนระหว่างประเมิน' : ev.label}</b>
                {!editing && ev && <span>ประเมินโดย {ev.evaluator_name || '-'} · {fmtDateTime(ev.updated_at)}</span>}
                {editing && <span>ให้คะแนนแล้ว {live.done}/{items.length} หัวข้อ</span>}
              </span>
            </>
          ) : <span className="ke-total-none">ยังไม่ได้ประเมินในรอบนี้</span>}
        </div>
        {can_edit && !editing && (
          <div className="ke-actions">
            {ev && <button type="button" className="ke-del" onClick={remove} disabled={deleting}>{deleting ? 'กำลังลบ...' : 'ลบผลประเมิน'}</button>}
            <button type="button" className="btn btn-primary" onClick={() => setEditing(true)}>{ev ? 'แก้ไขผลประเมิน' : 'เริ่มประเมิน'}</button>
          </div>
        )}
      </section>

      {tc && !editing && (
        <div className="ke-notice" role="status">
          <b>หัวข้อประเมินของแผนกมีการเปลี่ยนแปลงหลังประเมินครั้งล่าสุด</b>
          <span>
            {tc.added.length > 0 && <>เพิ่มใหม่ {tc.added.length} หัวข้อ ({tc.added.join(', ')}) ยังไม่ได้ให้คะแนน</>}
            {tc.added.length > 0 && tc.removed.length > 0 && ' · '}
            {tc.removed.length > 0 && <>เลิกใช้ {tc.removed.length} หัวข้อ ({tc.removed.join(', ')})</>}
          </span>
          <span>คะแนน {ev ? Math.round(ev.total_score) : '-'} ด้านบนยังคิดจากหัวข้อชุดเดิม{can_edit ? ' — กด "แก้ไขผลประเมิน" เพื่อให้คะแนนหัวข้อใหม่แล้วบันทึก คะแนนรวมจะคำนวณใหม่' : ''}</span>
        </div>
      )}

      {stats && (
        <div className="ke-stats" aria-label="ข้อมูลจากระบบในช่วงรอบนี้">
          <span>ข้อมูลประกอบจากระบบ (ช่วงรอบนี้)</span>
          <b>Visit สำเร็จ {stats.visits} ครั้ง</b>
          <b>ลา {Math.round(stats.leave_days * 10) / 10} วัน</b>
          <b>OT {Math.round(stats.ot_hours * 10) / 10} ชม.</b>
        </div>
      )}

      <section className="ke-card">
        <div className="ke-card-head"><h3>หัวข้อการประเมิน</h3><small>{items.length} หัวข้อ · ระดับ 1–5</small></div>
        {!items.length ? <div className="ke-empty">ยังไม่มีหัวข้อประเมินสำหรับแผนกนี้ — ให้ Admin ตั้งค่าที่เมนู "แบบประเมิน KPI"</div> : (
          <ol className="ke-items">
            {items.map(it => {
              const r = ratings[it.topic_id];
              const lv = r ? levelOf(r) : null;
              const pct = Math.round(((it.weight > 0 ? it.weight : 1) / totalW) * 100);
              return (
                <li key={it.topic_id || it.name} className="ke-item">
                  <div className="ke-item-text">
                    <b>{it.name}{it.is_new && ev && <em className="ke-new">ใหม่</em>}</b>
                    {it.description && <span>{it.description}</span>}
                    <small>{SCOPE_LABEL[it.scope] || 'เฉพาะแผนก'} · น้ำหนัก {pct}%</small>
                  </div>
                  {editing ? (
                    <div className="ke-rate" role="radiogroup" aria-label={`คะแนน ${it.name}`}>
                      {levels.map(l => (
                        <button type="button" key={l.value} role="radio" aria-checked={r === l.value} title={`${l.label} — ${l.desc}`}
                          className={`ke-rate-btn${r === l.value ? ' on' : ''}`} onClick={() => setRatings(p => ({ ...p, [it.topic_id]: l.value }))}>{l.value}</button>
                      ))}
                      <span className="ke-rate-label">{lv ? lv.label : 'เลือกระดับ'}</span>
                    </div>
                  ) : (
                    <div className="ke-view">
                      {r ? (
                        <>
                          <span className="ke-dots" aria-hidden="true">{[1, 2, 3, 4, 5].map(n => <i key={n} className={n <= r ? `on ${tone(r * 20)}` : ''} />)}</span>
                          <span className="ke-rate-label"><b>{r}</b> · {lv ? lv.label : ''}</span>
                        </>
                      ) : <span className="ke-rate-label muted">—</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {editing && (
          <div className="ke-legend">{levels.map(l => <span key={l.value}><b>{l.value}</b> {l.label}</span>)}</div>
        )}
        {(editing || (ev && ev.comment)) && (
          <div className="ke-comment">
            <label htmlFor="ke-comment">ความเห็นผู้ประเมิน</label>
            {editing
              ? <textarea id="ke-comment" rows={3} maxLength={2000} value={comment} onChange={e => setComment(e.target.value)} placeholder="จุดเด่น สิ่งที่ควรพัฒนา หรือเป้าหมายรอบหน้า (ไม่บังคับ)" />
              : <p>{ev.comment}</p>}
          </div>
        )}
        {editing && (
          <div className="form-actions">
            <button type="button" className="btn btn-outline" onClick={cancel} disabled={saving}>ยกเลิก</button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'กำลังบันทึก…' : 'บันทึกผลประเมิน'}</button>
          </div>
        )}
      </section>

      {history.length > 0 && (
        <section className="ke-card">
          <div className="ke-card-head"><h3>ประวัติการประเมิน</h3></div>
          <ul className="ke-history">
            {history.map(h => (
              <li key={h.round_id}>
                <button type="button" className={round && round.id === h.round_id ? 'on' : ''} onClick={() => !editing && load(h.round_id)} disabled={editing}>
                  <span>{h.round_name}</span>
                  <span className="ke-hbar" aria-hidden="true"><i className={tone(h.total_score)} style={{ width: `${h.total_score}%` }} /></span>
                  <b className={tone(h.total_score)}>{Math.round(h.total_score)}</b>
                  <small>{h.label}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
