// client/src/pages/Login.jsx — หน้าเข้าสู่ระบบ (Liquid Glass + Industrial)
// ใช้ระบบเดิมทั้งหมด: login(username, password, remember) จาก AuthContext · redirect กลับหน้าที่ตั้งใจเข้า · แจ้งเตือนผ่าน toast
// ปรับเฉพาะหน้าตา: ฝั่งซ้ายแบรนด์ + การ์ดจุดเด่นของระบบ · ฝั่งขวาการ์ด Login แบบกระจกฝ้า
import React, { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/AuthContext';
import { useToast } from '../lib/ToastContext';
import logoWhite from '../assets/trisak-logo-white.png';

// จุดเด่นของระบบ (ฝั่งซ้าย)
const FEATURES = [
  { icon: 'car', title: 'Visit', desc: 'ขอออกนอกสถานที่ / พบลูกค้า' },
  { icon: 'sun', title: 'การลา', desc: 'ลาพักร้อน ลากิจ ลาป่วย' },
  { icon: 'clock', title: 'OT', desc: 'ขอทำงานล่วงเวลา' },
  { icon: 'shield', title: 'อนุมัติออนไลน์', desc: 'ติดตามสถานะได้ทันที' }
];

function greetingFor(d) {
  const h = d.getHours();
  if (h < 12) return 'สวัสดีตอนเช้า';
  if (h < 17) return 'สวัสดีตอนบ่าย';
  if (h < 20) return 'สวัสดีตอนเย็น';
  return 'สวัสดีตอนค่ำ';
}

// ไอคอนเส้น (stroke = currentColor)
const Ico = ({ d, size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{d}</svg>
);
const I = {
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></>,
  lock: <><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>,
  eye: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M3 3l18 18" /><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>,
  car: <><path d="M5 16V11l2-5h10l2 5v5" /><path d="M3 16h18v3H3z" /><circle cx="7.5" cy="16" r="1.4" /><circle cx="16.5" cy="16" r="1.4" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  shield: <><path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6l8-3Z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />
};

export default function Login() {
  const { me, login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const loc = useLocation();
  // กลับไปหน้าที่ตั้งใจจะเข้า (ถ้ามี) ไม่งั้นเข้า Profile Dashboard — กัน loop ไม่วนกลับ /login
  const from = loc.state && loc.state.from;
  const landing = (from && from.pathname && !['/login', '/'].includes(from.pathname)) ? `${from.pathname}${from.search || ''}${from.hash || ''}` : '/profile';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [remember, setRemember] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const wrapRef = useRef(null);
  const busyRef = useRef(false); // กันกดซ้ำ/กด Enter รัวระหว่างกำลังเข้าสู่ระบบ

  // นาฬิกาจริงจากเครื่อง อัปเดตทุกวินาที
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Parallax เบา ๆ ตามเมาส์ (เฉพาะเครื่องที่มีเมาส์ และไม่ได้ปิดแอนิเมชัน) — อัปเดตผ่าน CSS variable ไม่ re-render
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return undefined;
    let raf = 0;
    const onMove = (e) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        wrap.style.setProperty('--px', ((e.clientX / window.innerWidth) * 2 - 1).toFixed(3));
        wrap.style.setProperty('--py', ((e.clientY / window.innerHeight) * 2 - 1).toFixed(3));
        wrap.style.setProperty('--mx', `${e.clientX}px`);
        wrap.style.setProperty('--my', `${e.clientY}px`);
      });
    };
    window.addEventListener('mousemove', onMove);
    return () => { window.removeEventListener('mousemove', onMove); cancelAnimationFrame(raf); };
  }, []);

  if (me) return <Navigate to={landing} replace />;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    if (!username.trim() || !password) { toast('กรุณากรอก Username และ Password', 'error'); return; }
    busyRef.current = true;
    setSubmitting(true);
    try {
      await login(username.trim(), password, remember);
      navigate(landing, { replace: true });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const dateText = now.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const timeText = now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

  return (
    <div className="lgn-wrap" ref={wrapRef}>
      {/* ================= ฝั่งซ้าย: แบรนด์ + ภาพประกอบ ================= */}
      <section className="lgn-hero" aria-label="TRISAK Management System">
        {/* พื้นหลังเรียบ: แสงนุ่มนิ่ง ๆ + เส้นโค้งบาง ๆ (ไม่มีภาพประกอบ/แอนิเมชันวนซ้ำ) */}
        <div className="lgn-aurora" aria-hidden="true"><i className="a1" /><i className="a2" /></div>
        <svg className="lgn-lines" aria-hidden="true" viewBox="0 0 800 800" preserveAspectRatio="xMaxYMax slice">
          <circle cx="800" cy="800" r="300" /><circle cx="800" cy="800" r="420" /><circle cx="800" cy="800" r="540" /><circle cx="800" cy="800" r="660" />
        </svg>

        <div className="lgn-hero-inner">
          <img className="lgn-logo lgn-in" style={{ '--d': '.15s' }} src={logoWhite} alt="TRISAK GROUP" />

          <div className="lgn-greet lgn-in" style={{ '--d': '.3s' }}>
            <span className="lgn-hello">{greetingFor(now)}</span>
            <span className="lgn-date">{dateText} · <time className="lgn-time">{timeText}</time> น.</span>
          </div>

          <h1 className="lgn-title lgn-in" style={{ '--d': '.42s' }}>Management<br /><span>System</span></h1>
          <p className="lgn-desc lgn-in" style={{ '--d': '.52s' }}>
            ระบบบริหารจัดการคำขอออกนอกสถานที่ การลา และ OT ตั้งแต่การสร้างคำขอ
            อนุมัติผ่านออนไลน์ ไปจนถึงติดตามผลและออกรายงาน
          </p>
          <ul className="lgn-feats">
            {FEATURES.map((f, i) => (
              <li key={f.title} className="lgn-feat lgn-in" style={{ '--d': `${0.62 + i * 0.06}s` }}>
                <span className="lgn-feat-ico"><Ico d={I[f.icon]} size={17} /></span>
                <span><b>{f.title}</b><small>{f.desc}</small></span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ================= ฝั่งขวา: การ์ดเข้าสู่ระบบ ================= */}
      <section className="lgn-side">
        <div className="lgn-side-bg" aria-hidden="true"><i className="b1" /><i className="b2" /></div>
        <div className="lgn-card">
          <div className="lgn-card-sheen" aria-hidden="true" />
          <div className="lgn-card-head lgn-step" style={{ '--d': '.55s' }}>
            <span className="lgn-card-badge"><Ico d={I.shield} size={20} /></span>
            <div>
              <h2>เข้าสู่ระบบ</h2>
              <p>กรุณากรอกข้อมูลเพื่อเข้าสู่ระบบ</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} noValidate aria-busy={submitting}>
            <div className="lgn-field lgn-step" style={{ '--d': '.68s' }}>
              <label htmlFor="tl-username">Username</label>
              <div className="lgn-input">
                <span className="lgn-input-ico"><Ico d={I.user} /></span>
                <input
                  id="tl-username" type="text" value={username}
                  onChange={e => setUsername(e.target.value)}
                  placeholder="กรอกชื่อผู้ใช้" autoComplete="username" autoCapitalize="none" spellCheck={false}
                  required disabled={submitting}
                />
              </div>
            </div>

            <div className="lgn-field lgn-step" style={{ '--d': '.78s' }}>
              <label htmlFor="tl-password">Password</label>
              <div className="lgn-input">
                <span className="lgn-input-ico"><Ico d={I.lock} /></span>
                <input
                  id="tl-password" type={showPassword ? 'text' : 'password'} value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="กรอกรหัสผ่าน" autoComplete="current-password"
                  required disabled={submitting}
                />
                <button type="button" className="lgn-eye" onClick={() => setShowPassword(s => !s)}
                  aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'} aria-pressed={showPassword} title={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}>
                  <Ico d={showPassword ? I.eyeOff : I.eye} />
                </button>
              </div>
            </div>

            <div className="lgn-opts lgn-step" style={{ '--d': '.88s' }}>
              <label className="lgn-remember">
                <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
                <span className="lgn-check" aria-hidden="true"><Ico d={I.check} size={13} /></span>
                จำฉันไว้ในระบบ
              </label>
              <button type="button" className="lgn-forgot" onClick={() => setShowForgot(v => !v)} aria-expanded={showForgot}>ลืมรหัสผ่าน?</button>
            </div>
            {remember && <p className="lgn-note">อยู่ในระบบ 30 วัน — อย่าเลือกบนเครื่องที่ใช้ร่วมกับผู้อื่น</p>}
            {showForgot && (
              <div className="lgn-notice" role="status">
                กรุณาติดต่อผู้ดูแลระบบเพื่อรีเซ็ตรหัสผ่าน แล้วเปลี่ยนรหัสใหม่ด้วยตัวเองที่หน้า "โปรไฟล์" หลังเข้าสู่ระบบ
              </div>
            )}

            <button type="submit" className="lgn-submit lgn-step" style={{ '--d': '1s' }} disabled={submitting}>
              {submitting
                ? <><span className="lgn-spin" aria-hidden="true" />กำลังเข้าสู่ระบบ…</>
                : <>เข้าสู่ระบบ<Ico d={I.arrow} size={18} /></>}
            </button>
          </form>

          {/* โชว์เฉพาะตอนรัน npm run dev เท่านั้น — build จริงจะไม่มีกล่องนี้ */}
          {import.meta.env.DEV && (
            <div className="lgn-hint">
              <div className="lgn-hint-head">บัญชีทดสอบ (dev เท่านั้น) <span>รหัสผ่าน: ******</span></div>
              <div className="lgn-hint-rows">
                <div><span>พนักงาน</span><b>New</b></div>
                <div><span>ผู้อนุมัติ</span><b>jamees</b></div>
                <div><span>ผู้ดูแลระบบ</span><b>supachai</b></div>
                <div><span>ผู้ดูแลระบบ</span><b>Admin</b></div>
              </div>
            </div>
          )}
        </div>
        <p className="lgn-copy lgn-step" style={{ '--d': '1.1s' }}>© 2026 TRISAK GROUP. All rights reserved.</p>
      </section>

      <style>{`

        .lgn-wrap, .lgn-wrap * { box-sizing: border-box; }
        .lgn-wrap {
          --navy: #063B68; --navy2: #042A4C; --blue: #075B9A; --sky: #EAF2FA; --bg: #F2F6FB;
          --ink: #18324D; --muted: #8194A8; --line: #D6E3F0;
          --px: 0; --py: 0; --mx: 50vw; --my: 50vh;
          min-height: 100dvh; width: 100%; display: flex; overflow-x: hidden;
          font-family: 'IBM Plex Sans Thai', system-ui, sans-serif; color: var(--ink); background: var(--bg);
          animation: lgn-fade .7s ease both;
        }

        /* ---------- Glass ---------- */
        .lgn-glass {
          background: linear-gradient(145deg, rgba(255,255,255,.16), rgba(255,255,255,.05));
          border: 1px solid rgba(255,255,255,.22);
          box-shadow: inset 0 1px 0 rgba(255,255,255,.28), inset 0 -1px 0 rgba(255,255,255,.04), 0 18px 40px -18px rgba(0,10,30,.55);
          -webkit-backdrop-filter: blur(18px) saturate(140%); backdrop-filter: blur(18px) saturate(140%);
        }

        /* ================= HERO ================= */
        .lgn-hero {
          position: relative; flex: 0 0 56%; min-height: 100dvh; overflow: hidden; color: #fff;
          background: radial-gradient(120% 90% at 0% 0%, #0A4E86 0%, var(--navy) 42%, var(--navy2) 100%);
          display: flex; align-items: center; justify-content: center;
          padding: 56px clamp(40px, 5vw, 96px);
        }
        .lgn-aurora, .lgn-side-bg { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
        .lgn-aurora i { position: absolute; border-radius: 50%; filter: blur(90px); }
        .lgn-aurora .a1 { width: 560px; height: 560px; left: -180px; top: -200px; background: #1A6FB8; opacity: .35; }
        .lgn-aurora .a2 { width: 520px; height: 520px; right: -160px; bottom: -200px; background: #0E5C9E; opacity: .4; }
        .lgn-lines { position: absolute; right: 0; bottom: 0; width: 70%; height: 80%; pointer-events: none; fill: none; stroke: rgba(255,255,255,.06); stroke-width: 1; }

        .lgn-hero-inner { position: relative; z-index: 3; min-width: 0; width: 100%; max-width: 580px; }
        .lgn-logo { display: block; width: clamp(170px, 14vw, 220px); height: auto; margin-bottom: 40px; filter: drop-shadow(0 6px 18px rgba(0,0,0,.25)); }
        .lgn-greet { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding-left: 14px; border-left: 2px solid rgba(159,201,238,.55); margin-bottom: 26px; }
        .lgn-hello { font-weight: 600; font-size: 15px; }
        .lgn-date { font-size: 13px; color: rgba(255,255,255,.65); white-space: nowrap; }
        .lgn-time { font-variant-numeric: tabular-nums; color: rgba(255,255,255,.85); }
        .lgn-title { font-size: clamp(36px, 3.6vw, 52px); font-weight: 700; line-height: 1.1; letter-spacing: -.5px; margin: 0 0 18px; }
        .lgn-title span { color: #9FC9EE; }
        .lgn-desc { font-size: 15px; line-height: 1.85; color: rgba(255,255,255,.78); margin: 0 0 32px; max-width: 480px; }
        .lgn-feats { list-style: none; display: grid; grid-template-columns: 1fr 1fr; column-gap: 32px; margin: 0; padding: 0; border-top: 1px solid rgba(255,255,255,.12); }
        .lgn-feat { display: flex; align-items: flex-start; gap: 12px; padding: 16px 0; border-bottom: 1px solid rgba(255,255,255,.12); }
        .lgn-feat-ico { width: 32px; height: 32px; border-radius: 8px; display: grid; place-items: center; flex: none; color: #9FC9EE; background: rgba(159,201,238,.1); margin-top: 1px; }
        .lgn-feat b { display: block; font-size: 14px; font-weight: 600; }
        .lgn-feat small { display: block; font-size: 12.5px; color: rgba(255,255,255,.6); margin-top: 2px; }

        /* ================= SIDE / CARD ================= */
        .lgn-side { position: relative; flex: 1 1 46%; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 48px 28px 28px; overflow: hidden;
          background: linear-gradient(160deg, #F7FAFE 0%, var(--bg) 45%, #E8F0F9 100%); }
        .lgn-side-bg i { position: absolute; border-radius: 50%; filter: blur(60px); pointer-events: none; }
        .lgn-side-bg .b1 { width: 380px; height: 380px; right: -90px; top: -80px; background: rgba(7,91,154,.20); animation: lgn-drift2 24s ease-in-out infinite alternate; }
        .lgn-side-bg .b2 { width: 340px; height: 340px; left: -120px; bottom: -60px; background: rgba(18,165,201,.16); animation: lgn-drift1 28s ease-in-out infinite alternate; }

        .lgn-card {
          position: relative; z-index: 1; width: 100%; max-width: 420px; padding: 34px 32px 28px; border-radius: 24px; overflow: hidden;
          background: linear-gradient(160deg, rgba(255,255,255,.82), rgba(255,255,255,.58));
          border: 1px solid rgba(255,255,255,.9);
          box-shadow: 0 0 0 1px rgba(150,180,210,.28), 0 30px 70px -30px rgba(6,59,104,.32), 0 8px 24px -12px rgba(6,59,104,.12), inset 0 1px 0 #fff;
          -webkit-backdrop-filter: blur(22px) saturate(160%); backdrop-filter: blur(22px) saturate(160%);
          opacity: 0; transform: translateX(36px); animation: lgn-card .9s cubic-bezier(.16,.84,.24,1) .35s forwards;
        }
        .lgn-card-sheen { position: absolute; inset: 0; pointer-events: none; border-radius: inherit;
          background: linear-gradient(115deg, transparent 38%, rgba(255,255,255,.75) 50%, transparent 62%); background-size: 250% 100%; background-position: 130% 0;
          animation: lgn-glint 7s ease-in-out 1.6s infinite; mix-blend-mode: soft-light; }
        .lgn-card-head { display: flex; align-items: center; gap: 14px; margin-bottom: 26px; }
        .lgn-card-badge { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; flex: none; color: #fff;
          background: linear-gradient(145deg, var(--blue), var(--navy)); box-shadow: 0 10px 22px -10px rgba(6,59,104,.7), inset 0 1px 0 rgba(255,255,255,.3); }
        .lgn-card-head h2 { margin: 0; font-size: 24px; font-weight: 700; color: var(--ink); letter-spacing: -.2px; }
        .lgn-card-head p { margin: 2px 0 0; font-size: 13.5px; color: var(--muted); }

        .lgn-field { margin-bottom: 16px; }
        .lgn-field label { display: block; font-size: 13px; font-weight: 600; color: #2B4562; margin-bottom: 7px; }
        .lgn-input { position: relative; display: flex; align-items: center; }
        .lgn-input-ico { position: absolute; left: 14px; color: #8BA2BA; display: flex; pointer-events: none; transition: color .2s; }
        .lgn-input input {
          width: 100%; min-height: 50px; padding: 12px 14px 12px 44px; border-radius: 14px; font: inherit; font-size: 15px; color: var(--ink);
          background: rgba(255,255,255,.72); border: 1.5px solid var(--line);
          box-shadow: inset 0 1px 2px rgba(6,59,104,.05);
          transition: border-color .2s, box-shadow .2s, background .2s;
        }
        .lgn-input input::placeholder { color: #A3B3C4; }
        .lgn-input input:hover { border-color: #BCD0E4; }
        .lgn-input input:focus { outline: none; background: #fff; border-color: var(--blue); box-shadow: 0 0 0 4px rgba(7,91,154,.12); }
        .lgn-input:focus-within .lgn-input-ico { color: var(--blue); }
        .lgn-input input:disabled { opacity: .75; }
        .lgn-input input[type=password], .lgn-input input#tl-password { padding-right: 50px; }
        .lgn-eye { position: absolute; right: 6px; width: 38px; height: 38px; border: none; border-radius: 10px; background: transparent; color: #7F96AE; cursor: pointer; display: grid; place-items: center; transition: background .15s, color .15s; }
        .lgn-eye:hover { background: var(--sky); color: var(--blue); }
        .lgn-eye:focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }

        .lgn-opts { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin: 2px 0 20px; font-size: 13.5px; }
        .lgn-remember { position: relative; display: inline-flex; align-items: center; gap: 9px; color: #44596F; cursor: pointer; min-height: 36px; user-select: none; }
        .lgn-remember input { position: absolute; opacity: 0; width: 1px; height: 1px; }
        .lgn-check { width: 20px; height: 20px; border-radius: 6px; border: 1.5px solid #B9CCDF; background: rgba(255,255,255,.8); display: grid; place-items: center; color: transparent; transition: all .15s; }
        .lgn-remember input:checked + .lgn-check { background: var(--blue); border-color: var(--blue); color: #fff; }
        .lgn-remember input:focus-visible + .lgn-check { outline: 2px solid var(--blue); outline-offset: 2px; }
        .lgn-forgot { background: none; border: none; padding: 8px 2px; font: inherit; font-weight: 600; color: var(--blue); cursor: pointer; }
        .lgn-forgot:hover { text-decoration: underline; }
        .lgn-forgot:focus-visible { outline: 2px solid var(--blue); border-radius: 6px; }
        .lgn-note { margin: -12px 0 16px; font-size: 12.5px; color: #9A6A00; }
        .lgn-notice { margin: -8px 0 18px; padding: 11px 13px; border-radius: 12px; background: rgba(234,242,250,.9); border: 1px solid #C6DAEE; color: #0E3A63; font-size: 13px; line-height: 1.65; animation: lgn-slideup .3s ease both; }

        .lgn-submit {
          position: relative; overflow: hidden; width: 100%; min-height: 52px; border: none; border-radius: 14px; cursor: pointer;
          display: inline-flex; align-items: center; justify-content: center; gap: 8px;
          font: inherit; font-size: 15.5px; font-weight: 600; color: #fff;
          background: linear-gradient(135deg, var(--blue) 0%, var(--navy) 100%);
          box-shadow: 0 14px 28px -14px rgba(6,59,104,.75), inset 0 1px 0 rgba(255,255,255,.22);
          transition: transform .2s cubic-bezier(.2,.7,.2,1), box-shadow .2s, filter .2s;
        }
        .lgn-submit::after { content: ''; position: absolute; inset: 0; background: linear-gradient(110deg, transparent 35%, rgba(255,255,255,.28) 50%, transparent 65%); transform: translateX(-120%); transition: transform .7s ease; }
        .lgn-submit:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 18px 32px -14px rgba(6,59,104,.85), inset 0 1px 0 rgba(255,255,255,.22); filter: brightness(1.06); }
        .lgn-submit:hover:not(:disabled)::after { transform: translateX(120%); }
        .lgn-submit:active:not(:disabled) { transform: translateY(0); }
        .lgn-submit:disabled { cursor: progress; filter: saturate(.8) brightness(.95); }
        .lgn-submit:focus-visible { outline: 3px solid rgba(7,91,154,.35); outline-offset: 2px; }
        .lgn-submit svg { transition: transform .2s; }
        .lgn-submit:hover:not(:disabled) svg { transform: translateX(3px); }
        .lgn-spin { width: 16px; height: 16px; border-radius: 50%; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; animation: lgn-spin .8s linear infinite; }

        .lgn-hint { margin-top: 20px; padding: 13px 15px; border-radius: 14px; background: rgba(242,246,251,.8); border: 1px solid var(--line); }
        .lgn-hint-head { font-weight: 600; font-size: 12.5px; margin-bottom: 7px; }
        .lgn-hint-head span { color: var(--muted); font-weight: 400; margin-left: 4px; }
        .lgn-hint-rows { display: grid; gap: 3px; font-size: 12.5px; }
        .lgn-hint-rows div { display: flex; justify-content: space-between; }
        .lgn-hint-rows span { color: var(--muted); }
        .lgn-copy { position: relative; z-index: 1; margin: 22px 0 0; font-size: 12px; color: var(--muted); text-align: center; }

        /* ================= MOTION ================= */
        .lgn-in { opacity: 0; transform: translateY(16px); animation: lgn-rise .8s cubic-bezier(.16,.84,.24,1) forwards; animation-delay: var(--d, 0s); }
        .lgn-logo.lgn-in { transform: none; animation-name: lgn-fade; }
        .lgn-step { opacity: 0; transform: translateY(10px); animation: lgn-rise .6s cubic-bezier(.16,.84,.24,1) forwards; animation-delay: var(--d, 0s); }
        .lgn-pop { animation: lgn-pop 1s cubic-bezier(.16,.84,.24,1) .55s both; }
        @keyframes lgn-fade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes lgn-rise { to { opacity: 1; transform: none; } }
        @keyframes lgn-card { to { opacity: 1; transform: none; } }
        @keyframes lgn-pop { from { opacity: 0; scale: .92; } to { opacity: 1; scale: 1; } }
        @keyframes lgn-slide { to { opacity: 1; transform: none; } }
        @keyframes lgn-slideup { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
        @keyframes lgn-float { 0%, 100% { translate: 0 0; } 50% { translate: 0 -8px; } }
        @keyframes lgn-drift1 { from { transform: translate(0, 0) scale(1); } to { transform: translate(60px, 40px) scale(1.12); } }
        @keyframes lgn-drift2 { from { transform: translate(0, 0) scale(1.05); } to { transform: translate(-50px, 50px) scale(.95); } }
        @keyframes lgn-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
        @keyframes lgn-run { from { transform: translateX(-100%); } to { transform: translateX(230%); } }
        @keyframes lgn-sheen { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
        @keyframes lgn-glint { 0%, 70% { background-position: 130% 0; } 100% { background-position: -30% 0; } }
        @keyframes lgn-spin { to { transform: rotate(360deg); } }

        @media (prefers-reduced-motion: reduce) {
          .lgn-wrap, .lgn-wrap *, .lgn-wrap *::before, .lgn-wrap *::after { animation: none !important; transition: none !important; }
          .lgn-in, .lgn-step, .lgn-card { opacity: 1 !important; transform: none !important; }
        }

        /* ================= RESPONSIVE ================= */
        /* แท็บเล็ตแนวนอน: แบ่งครึ่งจอ */
        @media (max-width: 1180px) {
          .lgn-hero { flex-basis: 50%; padding-left: 40px; padding-right: 36px; }
          .lgn-feat { padding: 12px 0; }
          .lgn-feat small { display: none; }
        }
        /* จอเตี้ย (แล็ปท็อป 720–820px): ลดระยะ ให้เนื้อหาอยู่ในจอเดียว */
        @media (max-height: 820px) and (min-width: 1181px) {
          .lgn-hero { padding-top: 26px; padding-bottom: 26px; }
          .lgn-logo { width: 160px; margin-bottom: 18px; }
          .lgn-greet { margin-bottom: 16px; padding-left: 12px; }
          .lgn-title { font-size: 34px; margin-bottom: 10px; }
          .lgn-desc { font-size: 13.5px; line-height: 1.7; margin-bottom: 18px; }
          .lgn-feat { padding: 10px 0; }
          .lgn-feat small { display: none; }
          .lgn-date { font-size: 12px; }
        }
        /* มือถือ/แท็บเล็ตแนวตั้ง: เรียงบน-ล่าง หัวแบรนด์สั้น ๆ + การ์ดลอยทับขอบ */
        @media (max-width: 820px) {
          .lgn-wrap { flex-direction: column; }
          .lgn-hero { flex: none; min-height: 0; padding: calc(28px + env(safe-area-inset-top, 0px)) 20px 74px; display: block; }
          .lgn-logo { width: 150px; margin-bottom: 22px; }
          .lgn-greet { margin-bottom: 0; }
          .lgn-title, .lgn-desc, .lgn-feats { display: none; }
          .lgn-side { flex: 1; justify-content: flex-start; padding: 0 16px calc(28px + env(safe-area-inset-bottom, 0px)); margin-top: -50px; overflow: visible; background: transparent; }
          .lgn-side-bg { display: none; }
          .lgn-wrap { background: linear-gradient(180deg, var(--bg), #E9F1F9); }
          .lgn-card { max-width: 520px; padding: 26px 20px 22px; border-radius: 22px; transform: translateY(24px); background: rgba(255,255,255,.88); }
          .lgn-card-head { margin-bottom: 20px; }
          .lgn-card-head h2 { font-size: 22px; }
          .lgn-input input { min-height: 52px; font-size: 16px; } /* 16px กัน iOS ซูมเข้าเวลาแตะช่อง */
          .lgn-hint { display: none; }
        }
        @media (max-width: 360px) {
          .lgn-hero { padding-left: 16px; padding-right: 16px; }
          .lgn-card { padding: 22px 16px 18px; }
          .lgn-date { font-size: 11.5px; }
        }
      `}</style>
    </div>
  );
}
