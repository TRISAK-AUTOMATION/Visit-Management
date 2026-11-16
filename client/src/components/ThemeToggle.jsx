// client/src/components/ThemeToggle.jsx — ปุ่มสลับโหมดสว่าง/มืด (แถบด้านบน)
import React from 'react';
import { useTheme } from '../lib/theme';

export default function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const dark = theme === 'dark';
  const label = dark ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด';
  return (
    <button type="button" className={`icon-btn theme-toggle${dark ? ' is-dark' : ''}`} onClick={() => setTheme(dark ? 'light' : 'dark')}
      aria-label={label} aria-pressed={dark} title={label}>
      <svg className="tt-sun" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4.2" />
        <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
      </svg>
      <svg className="tt-moon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z" />
      </svg>
    </button>
  );
}
