// client/src/lib/theme.js — โหมดสว่าง/มืด (เก็บในเครื่องผู้ใช้แต่ละคน)
// ค่าถูกใส่ที่ <html data-theme="..."> ตั้งแต่ index.html (กันหน้าจอกะพริบขาวก่อนเปลี่ยนเป็นมืด)
// สีธีมมืดสร้างอัตโนมัติจาก CSS เดิมโดย darkThemePlugin.js
import { useEffect, useState } from 'react';

const KEY = 'trisak-theme';
const EVT = 'trisak:theme';

export function getTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export function setTheme(t) {
  const theme = t === 'dark' ? 'dark' : 'light';
  const root = document.documentElement;
  // เปลี่ยนสีแบบนุ่ม ๆ ชั่วคราว แล้วเอาออก (ไม่ให้ transition ไปรบกวนแอนิเมชันอื่นตามปกติ)
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) {
    root.classList.add('theme-switching');
    setTimeout(() => root.classList.remove('theme-switching'), 350);
  }
  root.setAttribute('data-theme', theme);
  try { localStorage.setItem(KEY, theme); } catch { /* โหมดส่วนตัว/บล็อก storage: ใช้ได้เฉพาะหน้านี้ */ }
  window.dispatchEvent(new CustomEvent(EVT, { detail: theme }));
}

export function useTheme() {
  const [theme, set] = useState(getTheme);
  useEffect(() => {
    const on = (e) => set(e.detail);
    const onStorage = (e) => { if (e.key === KEY) { document.documentElement.setAttribute('data-theme', e.newValue === 'dark' ? 'dark' : 'light'); set(getTheme()); } };
    window.addEventListener(EVT, on);
    window.addEventListener('storage', onStorage); // เปลี่ยนในอีกแท็บ -> แท็บนี้เปลี่ยนตาม
    return () => { window.removeEventListener(EVT, on); window.removeEventListener('storage', onStorage); };
  }, []);
  return [theme, setTheme];
}
