// client/src/components/LoginWeather.jsx — สภาพอากาศจริงบนหน้า Login (สไตล์กระจก Liquid Glass)
// ข้อมูลจาก GET /api/public/weather (เซิร์ฟเวอร์ดึงจาก Open-Meteo แคช 30 นาที) — โหลดไม่ได้ = ไม่แสดงส่วนนี้ (หน้า Login ใช้ภาพประกอบเดิมแทน)
import React, { useEffect, useState } from 'react';

// ---------- รหัสสภาพอากาศ WMO -> ข้อความไทย + ชนิดไอคอน ----------
export function wmo(code, isDay = true) {
  if (code === 0) return { t: 'ท้องฟ้าแจ่มใส', i: isDay ? 'sun' : 'moon' };
  if (code === 1) return { t: 'มีเมฆเล็กน้อย', i: isDay ? 'sunCloud' : 'moonCloud' };
  if (code === 2) return { t: 'มีเมฆบางส่วน', i: isDay ? 'sunCloud' : 'moonCloud' };
  if (code === 3) return { t: 'เมฆมาก', i: 'cloud' };
  if (code === 45 || code === 48) return { t: 'มีหมอก', i: 'fog' };
  if (code >= 51 && code <= 57) return { t: 'ฝนปรอย', i: 'drizzle' };
  if (code >= 61 && code <= 65) return { t: code === 65 ? 'ฝนตกหนัก' : 'ฝนตก', i: 'rain' };
  if (code === 66 || code === 67) return { t: 'ฝนตก', i: 'rain' };
  if (code >= 80 && code <= 82) return { t: code === 82 ? 'ฝนตกหนัก' : 'ฝนตกเป็นช่วง ๆ', i: 'rain' };
  if (code >= 95) return { t: 'พายุฝนฟ้าคะนอง', i: 'storm' };
  return { t: 'มีเมฆ', i: 'cloud' };
}

const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' };
const CLOUD = 'M7 18.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 11.6 3.5 3.5 0 0 0 7 18.5Z';
export function WxIcon({ name, size = 20 }) {
  const sun = (cx, cy, r) => (
    <g>
      <circle cx={cx} cy={cy} r={r} />
      {[0, 45, 90, 135, 180, 225, 270, 315].map(a => {
        const rad = (a * Math.PI) / 180;
        return <line key={a} x1={cx + Math.cos(rad) * (r + 2)} y1={cy + Math.sin(rad) * (r + 2)} x2={cx + Math.cos(rad) * (r + 3.6)} y2={cy + Math.sin(rad) * (r + 3.6)} />;
      })}
    </g>
  );
  const moon = <path d="M15.5 4.5a6.5 6.5 0 1 0 4 11.2A7 7 0 0 1 15.5 4.5Z" />;
  let body;
  switch (name) {
    case 'sun': body = <g className="wx-sun">{sun(12, 12, 4.2)}</g>; break;
    case 'moon': body = moon; break;
    case 'sunCloud': body = <><g className="wx-sun" transform="translate(-2.5 -3) scale(.8)">{sun(12, 12, 4)}</g><path d={CLOUD} transform="translate(2 1.5) scale(.86)" className="wx-fill" /></>; break;
    case 'moonCloud': body = <><g transform="translate(-3 -3) scale(.75)">{moon}</g><path d={CLOUD} transform="translate(2 1.5) scale(.86)" className="wx-fill" /></>; break;
    case 'fog': body = <><path d={CLOUD} transform="translate(0 -3)" /><path d="M5 19h14M7 22h10" /></>; break;
    case 'drizzle': body = <><path d={CLOUD} transform="translate(0 -3.5)" /><path d="M9 18.5v1.2M13 18.5v1.2M17 18.5v1.2M11 21.5v.6M15 21.5v.6" /></>; break;
    case 'rain': body = <><path d={CLOUD} transform="translate(0 -3.5)" /><path className="wx-drops" d="M9 18l-1 3M13 18l-1 3M17 18l-1 3" /></>; break;
    case 'storm': body = <><path d={CLOUD} transform="translate(0 -3.5)" /><path d="M12.5 16.5 10.5 20h3l-2 3.5" /></>; break;
    default: body = <path d={CLOUD} />;
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" {...P} aria-hidden="true" focusable="false">{body}</svg>;
}

const deg = (n) => (n === null || n === undefined ? '–' : Math.round(n));

export function useLoginWeather() {
  const [wx, setWx] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => fetch('/api/public/weather', { credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive && d && Array.isArray(d.locations) && d.locations.length) setWx(d); })
      .catch(() => { /* ออฟไลน์/ดึงไม่ได้: ไม่แสดงส่วนอากาศ */ });
    load();
    const t = setInterval(load, 30 * 60 * 1000); // เปิดหน้าค้างไว้ -> อัปเดตทุก 30 นาที
    return () => { alive = false; clearInterval(t); };
  }, []);
  return wx;
}

// ---------- แถบพยากรณ์รายวัน + เส้นโค้งอุณหภูมิ ----------
export function ForecastStrip({ wx }) {
  const days = (wx.locations[0].daily || []).slice(0, 6);
  if (days.length < 2) return null;
  const maxs = days.map(d => d.max ?? 0);
  const hi = Math.max(...maxs), lo = Math.min(...maxs), span = Math.max(1, hi - lo);
  // จุดบนเส้นโค้ง: x = กลางแต่ละช่อง (หน่วย viewBox 0..600), y = อุณหภูมิสูงสุด (สูง = ขึ้นบน)
  const W = 600, H = 56, step = W / days.length;
  const pts = maxs.map((t, i) => [step * i + step / 2, 10 + (1 - (t - lo) / span) * (H - 20)]);
  let d = `M0 ${pts[0][1]} L${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
    d += ` C${cx} ${y0} ${cx} ${y1} ${x1} ${y1}`;
  }
  d += ` L${W} ${pts[pts.length - 1][1]}`;
  const dayName = (iso, i) => {
    if (i === 0) return 'วันนี้';
    if (i === 1) return 'พรุ่งนี้';
    return new Date(`${iso}T12:00:00+07:00`).toLocaleDateString('th-TH', { weekday: 'long', timeZone: 'Asia/Bangkok' });
  };
  return (
    <div className="wx-fc" aria-label={`พยากรณ์อากาศ ${wx.locations[0].name} ${days.length} วัน`}>
      <div className="wx-fc-head">พยากรณ์อากาศ {wx.locations[0].name} · {days.length} วัน</div>
      <ol className="wx-fc-row">
        {days.map((day, i) => {
          const w = wmo(day.code, true);
          return (
            <li key={day.date} style={{ '--i': i }} title={`${w.t} · ต่ำสุด ${deg(day.min)}° · โอกาสฝน ${deg(day.rain_chance)}%`}>
              <span className="wx-fc-t">{deg(day.max)}°<WxIcon name={w.i} size={18} /></span>
              <small>{deg(day.min)}° · ฝน {deg(day.rain_chance)}%</small>
            </li>
          );
        })}
      </ol>
      <div className="wx-fc-wavebox">
      <svg className="wx-fc-wave" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="wxWaveFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#9FD3FF" stopOpacity=".28" /><stop offset="1" stopColor="#9FD3FF" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${d} L${W} ${H} L0 ${H} Z`} fill="url(#wxWaveFill)" />
        <path className="wx-wave-line" d={d} fill="none" stroke="rgba(230,244,255,.85)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
        {pts.map(([x, y], i) => <i key={i} className={i === 0 ? 'on' : ''} style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }} />)}
      </div>
      <ol className="wx-fc-days">
        {days.map((day, i) => <li key={day.date} className={i === 0 ? 'on' : ''}>{dayName(day.date, i)}</li>)}
      </ol>
    </div>
  );
}

// บรรทัดอากาศตอนนี้ในกล่องคำทักทาย
export function WeatherInline({ wx }) {
  const m = wx.locations[0]; const w = wmo(m.current.code, m.current.is_day);
  return (
    <div className="wx-inline">
      <WxIcon name={w.i} size={15} /> {m.name} {deg(m.current.temp)}° · {w.t}
    </div>
  );
}

export const weatherCss = `
  .wx-fill { fill: rgba(255,255,255,.12); }
  .wx-sun { color: #FFD87A; }

  .wx-fc { grid-column: 1 / -1; position: relative; z-index: 2; margin-top: 30px; opacity: 0; animation: lgn-rise .8s cubic-bezier(.16,.84,.24,1) .8s forwards; transform: translateY(16px); }
  .wx-fc-head { font-size: 11.5px; font-weight: 600; letter-spacing: .3px; opacity: .6; margin-bottom: 8px; }
  .wx-fc-row, .wx-fc-days { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(6, 1fr); }
  .wx-fc-row li { text-align: center; }
  .wx-fc-t { display: inline-flex; align-items: center; gap: 6px; font-size: 24px; font-weight: 500; font-variant-numeric: tabular-nums; }
  .wx-fc-t svg { opacity: .85; }
  .wx-fc-row small { display: block; font-size: 10.5px; opacity: .55; margin-top: 1px; }
  .wx-fc-wavebox { position: relative; height: 56px; margin: 4px 0 2px; }
  .wx-fc-wave { display: block; width: 100%; height: 100%; overflow: visible; }
  .wx-fc-wavebox i { position: absolute; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 50%; background: rgba(255,255,255,.55); }
  .wx-fc-wavebox i.on { background: #fff; box-shadow: 0 0 0 5px rgba(255,255,255,.18); }
  .wx-wave-line { stroke-dasharray: 1400; stroke-dashoffset: 1400; animation: wx-draw 1.6s ease-out 1.1s forwards; }
  .wx-fc-days li { text-align: center; font-size: 12px; opacity: .6; }
  .wx-fc-days li.on { opacity: 1; font-weight: 600; }
  .wx-inline { display: flex; align-items: center; gap: 5px; margin-top: 3px; font-size: 12px; opacity: .85; }
  @keyframes wx-draw { to { stroke-dashoffset: 0; } }
  .wx-drops { animation: wx-rain 1.2s linear infinite; }
  @keyframes wx-rain { 0% { transform: translateY(-1.5px); opacity: .4; } 50% { opacity: 1; } 100% { transform: translateY(1.5px); opacity: .4; } }

  @media (prefers-reduced-motion: reduce) {
    .wx-fc { opacity: 1 !important; transform: none !important; }
    .wx-wave-line { stroke-dashoffset: 0 !important; }
  }
  @media (max-width: 1360px) {
    .wx-fc-t { font-size: 20px; }
  }
  @media (max-width: 1180px) {
    .wx-fc { display: none; }
  }
  @media (max-height: 820px) and (min-width: 1181px) {
    .wx-fc { margin-top: 18px; }
    .wx-fc-wavebox { height: 40px; }
  }
`;
