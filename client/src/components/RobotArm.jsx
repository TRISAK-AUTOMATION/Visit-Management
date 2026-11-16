// client/src/components/RobotArm.jsx — แขนกลอุตสาหกรรม (หัวเชื่อม) ที่หันตามเมาส์ บนหน้า Login
// SVG ล้วน (ไม่ใช้ WebGL) · Inverse kinematics 2 ข้อต่อ (ไหล่/ศอก) + ข้อมือชี้หัวเชื่อมไปที่เป้า
// ความลื่น: ทุกข้อต่อขยับด้วย "สปริงหน่วง" (มีความเร็ว/ความเฉื่อยของตัวเอง ไม่กระชาก) คำนวณตามเวลาจริงต่อเฟรม
//   และใช้ท่า "ศอกยกขึ้น" ตายตัว ไม่สลับท่าไปมา (ต้นเหตุอาการกระตุก/พลิกของเวอร์ชันก่อน)
// เป้าหมาย: เมาส์ · ช่องที่กำลังพิมพ์ · ปล่อยนิ่ง 4 วิ = ขยับช้า ๆ เอง · busy = มีแสง/ประกายไฟเชื่อม
import React, { useEffect, useRef } from 'react';

const VW = 440, VH = 560;
const S = { x: 200, y: 340 };          // ข้อต่อไหล่
const L1 = 165, L2 = 158, TOOL = 78;   // แขนท่อนบน / ท่อนล่าง / หัวเชื่อม
const REST = { x: 360, y: 190 };
const deg = (r) => (r * 180) / Math.PI;
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

// มุมข้อต่อที่ต้องการสำหรับเป้าหมาย t (พิกัดใน viewBox)
function solve(t) {
  // พื้นที่ทำงาน (work envelope): แขนเอื้อมได้เฉพาะแนวจากซ้ายบน (-126°) ถึงต่ำกว่าแนวนอนทางขวาเล็กน้อย (+14°)
  // และห่างจากไหล่อย่างน้อย 190 — เมาส์อยู่ล่าง/ซ้ายมาก แขนจะไม่พับลงไปกองที่ฐาน (ข้อมือยังหันไปหาเมาส์จริง)
  const A_MIN = -2.2, A_MAX = 0.25, A_MID = (A_MAX + 2 * Math.PI + A_MIN) / 2;
  let ang = Math.atan2(t.y - S.y, t.x - S.x);
  if (ang > A_MAX) ang = ang < A_MID ? A_MAX : A_MIN;
  else if (ang < A_MIN) ang = A_MIN;
  const rd = Math.max(190, Math.min(L1 + L2 + TOOL, Math.hypot(t.x - S.x, t.y - S.y)));
  const T = {
    x: Math.max(70, Math.min(VW - 8, S.x + Math.cos(ang) * rd)),
    y: Math.max(20, Math.min(S.y + 20, S.y + Math.sin(ang) * rd))
  };
  const dx = T.x - S.x, dy = T.y - S.y, dist = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / dist, uy = dy / dist;
  const dw = Math.max(110, Math.min(L1 + L2 - 4, dist - TOOL * 0.85));
  const Wx = S.x + ux * dw, Wy = S.y + uy * dw;
  const d = Math.hypot(Wx - S.x, Wy - S.y);
  const base = Math.atan2(Wy - S.y, Wx - S.x);
  const a = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
  const th1 = base - a; // ศอกยกขึ้นเสมอ (ไม่สลับท่า)
  const Ex = S.x + L1 * Math.cos(th1), Ey = S.y + L1 * Math.sin(th1);
  const th2 = Math.atan2(Wy - Ey, Wx - Ex);
  // ข้อมือชี้ไปที่เป้าจริง (รวมเป้าที่อยู่นอกขอบเขต) หักได้ไม่เกิน ±95° จากแนวแขนท่อนล่าง
  const aim = Math.atan2(t.y - Wy, t.x - Wx);
  const rel = Math.max(-1.66, Math.min(1.66, wrap(aim - th2)));
  return [th1, wrap(th2 - th1), rel]; // มุมสัมพัทธ์ของแต่ละข้อต่อ (สปริงทำงานต่อข้อ เหมือนมอเตอร์จริง)
}

export default function RobotArm({ busy = false }) {
  const svgRef = useRef(null);
  const upRef = useRef(null), foreRef = useRef(null), toolRef = useRef(null), cableRef = useRef(null), waistRef = useRef(null);
  const target = useRef({ ...REST });
  const lastInput = useRef(-1e9);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const q = solve(REST);          // มุมข้อต่อปัจจุบัน [ไหล่, ศอก, ข้อมือ]
    const v = [0, 0, 0];            // ความเร็วเชิงมุม
    let turn = 0, turnV = 0;        // จานหมุนเอว

    const draw = () => {
      const th1 = q[0], th2 = q[0] + q[1], th3 = th2 + q[2];
      const Ex = S.x + L1 * Math.cos(th1), Ey = S.y + L1 * Math.sin(th1);
      const Wx = Ex + L2 * Math.cos(th2), Wy = Ey + L2 * Math.sin(th2);
      upRef.current.setAttribute('transform', `translate(${S.x} ${S.y}) rotate(${deg(th1)})`);
      foreRef.current.setAttribute('transform', `translate(${Ex} ${Ey}) rotate(${deg(th2)})`);
      toolRef.current.setAttribute('transform', `translate(${Wx} ${Wy}) rotate(${deg(th3)})`);
      // สายไฟ/ท่อจากฐานด้านหลัง ขึ้นไปหลังข้อศอก (โค้งหย่อนตามท่า)
      const bx = Ex - Math.cos(th2) * 46, by = Ey - Math.sin(th2) * 46;
      cableRef.current.setAttribute('d', `M${S.x - 52} ${S.y + 78} C${S.x - 96} ${S.y + 6} ${bx - 46} ${by + 46} ${bx} ${by + 6}`);
      waistRef.current.setAttribute('transform', `translate(${turn * 16} 0)`);
    };

    const toSvg = (cx, cy) => {
      const m = svg.getScreenCTM();
      if (!m) return null;
      const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
      return { x: p.x, y: p.y };
    };
    const aimAt = (cx, cy) => { const p = toSvg(cx, cy); if (p) { target.current = p; lastInput.current = performance.now(); } };

    if (reduce) { draw(); return undefined; }

    const onMove = (e) => aimAt(e.clientX, e.clientY);
    const onFocus = (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.matches('input, button')) return;
      const r = el.getBoundingClientRect();
      aimAt(r.left + Math.min(48, r.width / 2), r.top + r.height / 2);
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('focusin', onFocus);

    // สปริงหน่วง: ข้อต่อใหญ่ (ไหล่) หนักกว่า -> ช้ากว่า, ข้อมือเบา -> ไวกว่า (ดูเป็นเครื่องจักรจริง)
    const K = [38, 52, 90];
    const C = K.map(k => 2 * Math.sqrt(k) * 0.92); // ใกล้ critical damping = เข้าที่นุ่ม ไม่เด้งไปมา
    let raf = 0, sleep = 0, prev = performance.now();
    const t0 = prev;
    const wrapEl = svg.parentElement;
    const tick = (now) => {
      // ถูกซ่อน (แท็บเล็ต/มือถือ) -> หยุดคำนวณ แล้วเช็กใหม่ทุก 1 วินาที (ไม่กิน CPU/แบตเปล่า ๆ)
      if (!wrapEl || wrapEl.offsetParent === null) {
        sleep = setTimeout(() => { prev = performance.now(); raf = requestAnimationFrame(tick); }, 1000);
        return;
      }
      const dt = Math.min(0.033, Math.max(0, (now - prev) / 1000)); prev = now;
      if (now - lastInput.current > 4000) { // ปล่อยนิ่ง -> ขยับช้า ๆ เอง
        const k = (now - t0) / 1000;
        target.current = { x: 330 + Math.cos(k * 0.38) * 70, y: 175 + Math.sin(k * 0.62) * 55 };
      }
      const want = solve(target.current);
      for (let i = 0; i < 3; i++) {
        const err = wrap(want[i] - q[i]);
        v[i] += (K[i] * err - C[i] * v[i]) * dt;
        q[i] += v[i] * dt;
      }
      const wantTurn = Math.max(-1, Math.min(1, (target.current.x - S.x) / 240));
      turnV += (30 * (wantTurn - turn) - 10 * turnV) * dt; turn += turnV * dt;
      draw();
      raf = requestAnimationFrame(tick);
    };
    draw();
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(sleep);
      window.removeEventListener('mousemove', onMove);
      document.removeEventListener('focusin', onFocus);
    };
  }, []);

  return (
    <div className={`rb-wrap${busy ? ' busy' : ''}`} aria-hidden="true">
      <svg ref={svgRef} viewBox={`0 0 ${VW} ${VH}`} className="rb-svg" focusable="false">
        <defs>
          {/* เงาแบบทรงกระบอก (สมมาตร) — หมุนไปทางไหนแสงก็ยังดูถูก */}
          <linearGradient id="rbCyl" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0B3D93" /><stop offset=".22" stopColor="#2C7BF2" /><stop offset=".42" stopColor="#5FA3FF" />
            <stop offset=".62" stopColor="#2A73E6" /><stop offset="1" stopColor="#0A347F" />
          </linearGradient>
          <linearGradient id="rbCylH" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#0A347F" /><stop offset=".3" stopColor="#2C7BF2" /><stop offset=".5" stopColor="#4D96FF" />
            <stop offset=".75" stopColor="#1F64D4" /><stop offset="1" stopColor="#0A2F72" />
          </linearGradient>
          <radialGradient id="rbHub" cx=".38" cy=".32" r=".75">
            <stop offset="0" stopColor="#6CB0FF" /><stop offset=".55" stopColor="#1F66D8" /><stop offset="1" stopColor="#0A2E70" />
          </radialGradient>
          <radialGradient id="rbMotor" cx=".38" cy=".32" r=".8">
            <stop offset="0" stopColor="#5E6B80" /><stop offset=".7" stopColor="#252E3C" /><stop offset="1" stopColor="#141A23" />
          </radialGradient>
          <linearGradient id="rbDark" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3A4558" /><stop offset=".5" stopColor="#222A37" /><stop offset="1" stopColor="#141A23" />
          </linearGradient>
          <linearGradient id="rbSteel" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7D8899" /><stop offset=".35" stopColor="#F1F4F8" /><stop offset=".6" stopColor="#B4BDCA" /><stop offset="1" stopColor="#566273" />
          </linearGradient>
          <linearGradient id="rbBrass" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#8A6427" /><stop offset=".4" stopColor="#F2CC7C" /><stop offset="1" stopColor="#7A5520" />
          </linearGradient>
          <radialGradient id="rbGlow" cx=".5" cy=".5" r=".5">
            <stop offset="0" stopColor="#FFFBEA" /><stop offset=".25" stopColor="#FFE08A" /><stop offset=".55" stopColor="#FF9A2E" stopOpacity=".55" /><stop offset="1" stopColor="#FF6A00" stopOpacity="0" />
          </radialGradient>
          <filter id="rbShadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="12" stdDeviation="12" floodColor="#00102A" floodOpacity=".5" /></filter>
          <clipPath id="rbWaistClip"><rect x="138" y="414" width="124" height="40" rx="8" /></clipPath>
        </defs>

        <ellipse cx={S.x} cy="528" rx="132" ry="15" fill="#000814" opacity=".35" />

        <g filter="url(#rbShadow)">
          {/* ----- ฐาน ----- */}
          <rect x="112" y="506" width="176" height="18" rx="5" fill="url(#rbDark)" />
          {[128, 162, 238, 272].map(x => <circle key={x} cx={x} cy="515" r="3.2" fill="#8D99AB" />)}
          <path d="M128 508 L140 462 H260 L272 508 Z" fill="url(#rbCylH)" />
          <path d="M146 470 H254" stroke="#8DC0FF" strokeWidth="2" opacity=".35" />
          {/* จานหมุนเอว (แกน S) */}
          <rect x="138" y="414" width="124" height="40" rx="8" fill="url(#rbCylH)" />
          <g clipPath="url(#rbWaistClip)"><g ref={waistRef}>
            {[-40, -10, 20, 50, 80, 110, 140, 170].map(o => <rect key={o} x={138 + o} y="414" width="10" height="40" fill="#fff" opacity=".07" />)}
          </g></g>
          <rect x="136" y="450" width="128" height="10" rx="3" fill="url(#rbDark)" />
          {/* ตัวรับไหล่ */}
          <path d={`M158 418 L168 ${S.y + 6} H232 L242 418 Z`} fill="url(#rbCylH)" />

          {/* ท่อ/สายไฟจากฐานขึ้นข้อศอก */}
          <path ref={cableRef} d="" fill="none" stroke="#10151D" strokeWidth="9" strokeLinecap="round" />

          {/* ----- แขนท่อนบน (แกน L) ----- */}
          <g ref={upRef}>
            <path d={`M0 -33 L${L1} -23 A23 23 0 0 1 ${L1} 23 L0 33 A33 33 0 0 1 0 -33 Z`} fill="url(#rbCyl)" />
            <rect x="40" y="-12" width={L1 - 84} height="24" rx="12" fill="#0A347F" opacity=".45" />
            <path d={`M44 -6 H${L1 - 48}`} stroke="#9ACBFF" strokeWidth="2" opacity=".35" strokeLinecap="round" />
          </g>
          {/* มอเตอร์ไหล่ */}
          <circle cx={S.x} cy={S.y} r="40" fill="url(#rbHub)" />
          <circle cx={S.x} cy={S.y} r="27" fill="url(#rbMotor)" />
          <circle cx={S.x} cy={S.y} r="10" fill="url(#rbSteel)" />
          {[0, 72, 144, 216, 288].map(a => <circle key={a} cx={S.x + Math.cos(a * Math.PI / 180) * 19} cy={S.y + Math.sin(a * Math.PI / 180) * 19} r="2" fill="#8D99AB" />)}

          {/* ----- แขนท่อนล่าง (แกน U/R) + มอเตอร์ถ่วงหลังข้อศอก ----- */}
          <g ref={foreRef}>
            <rect x="-62" y="-21" width="52" height="42" rx="10" fill="url(#rbDark)" />
            <rect x="-66" y="-15" width="8" height="30" rx="3" fill="#3B475A" />
            <path d={`M-6 -27 L${L2 * 0.58} -19 L${L2 - 6} -13 A13 13 0 0 1 ${L2 - 6} 13 L${L2 * 0.58} 19 L-6 27 Z`} fill="url(#rbCyl)" />
            <rect x={L2 * 0.56} y="-21" width="9" height="42" rx="3" fill="url(#rbDark)" />
            <text x="22" y="5.5" fill="#fff" opacity=".92" fontSize="14.5" fontWeight="800" fontStyle="italic" letterSpacing="1.2" fontFamily="system-ui, sans-serif">TRISAK</text>
            {/* ท่อเชื่อมวิ่งบนแขน */}
            <path d={`M-40 -22 C10 -44 ${L2 * 0.6} -40 ${L2 + 6} -20`} fill="none" stroke="#10151D" strokeWidth="6" strokeLinecap="round" />
            <circle cx="0" cy="0" r="31" fill="url(#rbHub)" />
            <circle cx="0" cy="0" r="18" fill="url(#rbMotor)" />
            <circle cx="0" cy="0" r="6.5" fill="url(#rbSteel)" />
          </g>

          {/* ----- ข้อมือ + หัวเชื่อม (แกน B/T) ----- */}
          <g ref={toolRef}>
            <circle cx="0" cy="0" r="17" fill="url(#rbHub)" />
            <rect x="8" y="-12" width="16" height="24" rx="4" fill="url(#rbDark)" />
            <rect x="22" y="-9" width="10" height="18" rx="2" fill="url(#rbSteel)" />
            {/* คอห่าน (gooseneck) */}
            <path d={`M32 -6 C48 -9 62 -7 ${TOOL - 8} -3.5 L${TOOL - 8} 3.5 C62 4 48 5 32 6 Z`} fill="url(#rbSteel)" />
            <path d={`M${TOOL - 10} -5 L${TOOL + 2} -3 L${TOOL + 2} 3 L${TOOL - 10} 5 Z`} fill="url(#rbBrass)" />
            <circle cx="0" cy="0" r="7" fill="url(#rbMotor)" />
            <circle className="rb-led" cx="16" cy="-14.5" r="2.4" fill="#5EE0A0" />
            <g className="rb-weld" transform={`translate(${TOOL + 6} 0)`}>
              <circle r="26" fill="url(#rbGlow)" />
              {[-60, -32, -8, 18, 44, 70, -86, 92].map((a, i) => (
                <line key={i} className="rb-spark" style={{ '--a': `${a}deg`, '--dl': `${(i * 0.07).toFixed(2)}s` }} x1="0" y1="0" x2="10" y2="0" stroke="#FFD27A" strokeWidth="1.6" strokeLinecap="round" />
              ))}
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}

export const robotCss = `
  .rb-wrap { position: relative; z-index: 2; width: clamp(300px, 26vw, 420px); align-self: end; margin-bottom: -8px; animation: lgn-pop 1s cubic-bezier(.16,.84,.24,1) .5s both; }
  .rb-svg { display: block; width: 100%; height: auto; overflow: visible; }
  .rb-led { animation: rb-blink 2.2s ease-in-out infinite; }
  .rb-weld { opacity: 0; transition: opacity .25s; }
  .rb-wrap.busy .rb-weld { opacity: 1; }
  .rb-wrap.busy .rb-weld > circle { animation: rb-flicker .1s steps(2) infinite; }
  .rb-wrap.busy .rb-led { fill: #FFC24A; }
  .rb-spark { transform: rotate(var(--a)); opacity: 0; }
  .rb-wrap.busy .rb-spark { animation: rb-spark .42s ease-out var(--dl) infinite; }
  @keyframes rb-blink { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
  @keyframes rb-flicker { 0% { opacity: 1; } 100% { opacity: .72; } }
  @keyframes rb-spark { 0% { opacity: 1; transform: rotate(var(--a)) translateX(2px) scaleX(.4); } 100% { opacity: 0; transform: rotate(var(--a)) translateX(28px) scaleX(1); } }
  @media (max-width: 1360px) { .rb-wrap { width: clamp(270px, 24vw, 340px); } }
  @media (max-height: 820px) and (min-width: 1181px) { .rb-wrap { width: clamp(250px, 21vw, 320px); } }
  @media (max-width: 1180px) { .rb-wrap { display: none; } }
  @media (prefers-reduced-motion: reduce) { .rb-wrap { animation: none; } .rb-led, .rb-spark { animation: none !important; } }
`;
