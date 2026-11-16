// routes/weather.js — สภาพอากาศสำหรับหน้า Login (สาธารณะ ไม่ต้องเข้าสู่ระบบ — ข้อมูลอากาศไม่ใช่ข้อมูลส่วนตัว)
// ดึงจาก Open-Meteo (ฟรี ไม่ต้องมี API key) ครั้งเดียวต่อ 30 นาที แล้วแคชไว้ในหน่วยความจำ
// ผู้ใช้กี่คนเปิดหน้า Login ก็ไม่ยิงไปภายนอกเพิ่ม · ดึงไม่สำเร็จ -> ส่งข้อมูลเก่าที่แคชไว้ (ถ้ามี) หรือ 503 ให้หน้าเว็บซ่อนส่วนนี้
const express = require('express');

const router = express.Router();

// พื้นที่ที่แสดง: ตัวแรก = พื้นที่หลัก (การ์ดใหญ่ + แถบพยากรณ์รายวัน)
const LOCATIONS = [
  { key: 'bangkok', name: 'กรุงเทพฯ', lat: 13.7563, lon: 100.5018 },
  { key: 'chonburi', name: 'ชลบุรี', lat: 13.3611, lon: 100.9847 },
  { key: 'rayong', name: 'ระยอง', lat: 12.6814, lon: 101.2816 },
  { key: 'ayutthaya', name: 'อยุธยา', lat: 14.3532, lon: 100.5689 }
];
const TTL_MS = 30 * 60 * 1000;
const FAIL_RETRY_MS = 5 * 60 * 1000; // ดึงไม่สำเร็จ -> รอ 5 นาทีค่อยลองใหม่ (ไม่ยิงซ้ำทุกครั้งที่มีคนเปิดหน้า)

let cache = null;      // { at, data }
let lastFailAt = 0;
let inflight = null;   // กันหลายคำขอพร้อมกันยิงไปภายนอกซ้ำ

const round1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

async function fetchWeather() {
  const qs = new URLSearchParams({
    latitude: LOCATIONS.map(l => l.lat).join(','),
    longitude: LOCATIONS.map(l => l.lon).join(','),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'Asia/Bangkok',
    forecast_days: '6'
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${qs}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Open-Meteo HTTP ${r.status}`);
  const body = await r.json();
  const list = Array.isArray(body) ? body : [body];
  if (list.length !== LOCATIONS.length) throw new Error('Open-Meteo: จำนวนพื้นที่ไม่ตรง');
  return {
    updated_at: new Date().toISOString(),
    source: 'Open-Meteo',
    locations: LOCATIONS.map((loc, i) => {
      const c = list[i].current || {}; const d = list[i].daily || {};
      return {
        key: loc.key, name: loc.name,
        current: {
          temp: round1(c.temperature_2m), feels: round1(c.apparent_temperature), humidity: c.relative_humidity_2m ?? null,
          wind: round1(c.wind_speed_10m), code: c.weather_code ?? null, is_day: c.is_day !== 0,
          rain_chance: Array.isArray(d.precipitation_probability_max) ? d.precipitation_probability_max[0] ?? null : null
        },
        daily: (d.time || []).map((date, k) => ({
          date, code: d.weather_code[k], max: round1(d.temperature_2m_max[k]), min: round1(d.temperature_2m_min[k]),
          rain_chance: d.precipitation_probability_max ? d.precipitation_probability_max[k] : null
        }))
      };
    })
  };
}

router.get('/', async (req, res) => {
  const now = Date.now();
  const fresh = cache && now - cache.at < TTL_MS;
  if (!fresh && now - lastFailAt > FAIL_RETRY_MS) {
    try {
      inflight = inflight || fetchWeather();
      cache = { at: Date.now(), data: await inflight };
    } catch (err) {
      lastFailAt = Date.now();
      console.warn('[weather] ดึงข้อมูลอากาศไม่สำเร็จ:', err.message);
    } finally {
      inflight = null;
    }
  }
  if (!cache) return res.status(503).json({ error: 'ยังไม่มีข้อมูลสภาพอากาศ' });
  res.set('Cache-Control', 'public, max-age=600');
  res.json(cache.data);
});

module.exports = router;
