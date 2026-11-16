// client/darkThemePlugin.js — สร้าง Dark mode อัตโนมัติจาก CSS เดิม (PostCSS plugin ที่ Vite รันกับทุกไฟล์ .css ทั้งตอน dev และ build)
//
// หลักการ: ทุก rule ที่มีสีโทนสว่าง (พื้นขาว/พาสเทล, ตัวหนังสือสีเข้ม, เส้นขอบอ่อน) จะได้ rule คู่แฝด
//   html[data-theme="dark"] <selector> { ...สีที่แปลงเป็นโทนมืดแล้ว }
// ต่อท้ายไว้ทันที — CSS ที่เพิ่มในอนาคตก็ได้ Dark mode ไปด้วยเอง ไม่ต้องเขียนแยก
// สีที่ "เข้มอยู่แล้ว" (sidebar สีกรม, ปุ่มสีหลัก) และสีสดกลาง ๆ จะคงไว้ตามเดิม
// สไตล์ inline ใน .jsx (style={{ background: '#fff' }}) แก้ด้วย CSS ไม่ได้ปกติ — ตอนประมวลผล style.css จะสแกนไฟล์ .jsx
//   แล้วสร้าง rule จับจาก attribute style (เบราว์เซอร์แปลงเป็น rgb(...) เสมอ) ให้ด้วย
// ปิด Dark mode ทั้งหมดได้โดยเอา plugin นี้ออกจาก vite.config.js
import fs from 'node:fs';
import path from 'node:path';

const DARK = 'html[data-theme="dark"]';
const NAVY_HUE = 222; // สีเทาทั้งหมดในธีมมืดจะอมน้ำเงินเล็กน้อย ให้เข้ากับ sidebar

// ---------- สี ----------
const NAMED = { white: [255, 255, 255, 1], black: [0, 0, 0, 1] };
function parseColor(tok) {
  const t = tok.toLowerCase();
  if (NAMED[t]) return NAMED[t].slice();
  if (t[0] === '#') {
    let h = t.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(t);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean);
  if (p.length < 3 || p.slice(0, 3).some(x => x.includes('%') || isNaN(+x))) return null;
  const a = p[3] === undefined ? 1 : (p[3].endsWith('%') ? parseFloat(p[3]) / 100 : +p[3]);
  return [+p[0], +p[1], +p[2], a];
}
function rgb2hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
const fmt = (h, s, l, a) => {
  const H = Math.round(h), S = Math.round(Math.max(0, Math.min(1, s)) * 100), L = Math.round(Math.max(0, Math.min(1, l)) * 100);
  return a < 1 ? `hsla(${H}, ${S}%, ${L}%, ${+a.toFixed(3)})` : `hsl(${H}, ${S}%, ${L}%)`;
};

// role: bg = พื้นหลัง · fg = ตัวหนังสือ · line = เส้นขอบ/วงแหวนเงา — คืน null ถ้าไม่ต้องเปลี่ยน
function darken(c, role) {
  const [h0, s0, l] = rgb2hsl(c); const a = c[3];
  const gray = s0 < 0.18;
  const h = gray ? NAVY_HUE : h0;
  if (role === 'bg') {
    if (a < 0.3) return null; // ไฮไลต์โปร่งบาง ๆ ใช้ได้ทั้งสองธีม
    if (l >= 0.86) { // พื้นขาว/พาสเทล -> พื้นมืด (ยังคงโทนสีเดิมจาง ๆ ไว้ให้แยกสถานะได้)
      const t = (1 - l) / 0.14;
      return fmt(h, gray ? 0.24 : Math.min(s0, 0.7) * 0.42, 0.14 + t * 0.06, a);
    }
    if (l >= 0.7) return fmt(h, gray ? 0.2 : Math.min(s0, 0.7) * 0.5, 0.26, a); // พื้นอ่อนกลาง ๆ (แถบ progress, chip)
    return null;
  }
  if (role === 'fg') {
    if (a < 0.3) return null;
    if (l <= 0.55) { // ตัวหนังสือเข้ม -> สว่าง (สีสดยังคงเฉดเดิม)
      if (gray) return fmt(h, 0.14, 0.93 - l * 0.55, a);
      return fmt(h, Math.min(s0, 0.85), Math.max(0.66, 0.9 - l * 0.4), a);
    }
    return null;
  }
  if (role === 'line') {
    if (a < 0.2) return null;
    if (l >= 0.7) return fmt(h, gray ? 0.2 : Math.min(s0, 0.6) * 0.45, 0.24 + (1 - l) * 0.25, a);
    return null;
  }
  return null;
}

const COLOR_TOKEN = /#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|\b(?:white|black)\b/g;
function mapValue(value, role) {
  // ตัวหนังสือที่ใช้สีกรม (var(--navy-*)) -> ใช้สีตัวหนังสือหลักของธีมแทน (กรมบนพื้นมืดจะมองไม่เห็น)
  if (role === 'fg' && /^var\(--navy-\d+\)$/.test(value.trim())) return 'var(--text-900)';
  let changed = false;
  const out = value.replace(COLOR_TOKEN, (tok) => {
    const c = parseColor(tok);
    if (!c) return tok;
    const d = darken(c, role);
    if (!d) return tok;
    changed = true; return d;
  });
  return changed ? out : null;
}

const ROLE_BY_PROP = (prop) => {
  if (prop.startsWith('--')) {
    const n = prop.toLowerCase();
    if (/text|ink|muted|fg/.test(n)) return 'fg';
    if (/border|line/.test(n)) return 'line';
    if (/bg|card|surface|panel|paper|sky|soft|tint|pale/.test(n)) return 'bg';
    return null; // ตัวแปรสีหลัก เช่น --blue-600 คงเดิม
  }
  if (prop === 'background' || prop === 'background-color' || prop === 'background-image') return 'bg';
  if (prop === 'color' || prop === 'caret-color' || prop === '-webkit-text-fill-color') return 'fg';
  if (prop.startsWith('border') || prop.startsWith('outline') || prop === 'box-shadow' || prop === 'column-rule') return 'line';
  return null;
};

const darkSelector = (sel) => {
  const s = sel.trim();
  if (s.startsWith(DARK)) return null;
  if (s.startsWith(':root')) return DARK + s.slice(5);
  if (/^html\b/.test(s)) return DARK + s.slice(4);
  return `${DARK} ${s}`;
};

const insideSkipped = (node) => {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === 'atrule' && (/keyframes$/i.test(p.name) || p.name === 'font-face' || (p.name === 'media' && /\bprint\b/.test(p.params)))) return true;
  }
  return false;
};

// ---------- inline style ใน .jsx ----------
function walkJsx(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJsx(p, out); else if (/\.jsx$/.test(e.name)) out.push(p);
  }
  return out;
}
const toRgbString = (c) => (c[3] < 1 ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${+c[3].toFixed(3)})` : `rgb(${c[0]}, ${c[1]}, ${c[2]})`);
function inlineRules(srcDir) {
  const found = new Map(); // key -> css
  const re = /\b(background|backgroundColor|color|border|borderTop|borderBottom|borderLeft|borderRight|borderColor)\s*:\s*['"`]([^'"`]+)['"`]/g;
  for (const file of walkJsx(srcDir)) {
    const txt = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = re.exec(txt))) {
      const prop = m[1].replace(/[A-Z]/g, ch => '-' + ch.toLowerCase());
      const val = m[2].trim();
      const toks = val.match(COLOR_TOKEN);
      if (!toks || toks.length !== 1) continue;
      const c = parseColor(toks[0]);
      if (!c) continue;
      const role = ROLE_BY_PROP(prop);
      const d = role && darken(c, role);
      if (!d) continue;
      const rgb = toRgbString(c);
      let sel, decl;
      if (prop === 'background' || prop === 'background-color') {
        if (val !== toks[0]) continue; // เฉพาะสีพื้นล้วน
        sel = `${DARK} [style*="${prop}: ${rgb}"]`; decl = `background-color: ${d} !important;`;
      } else if (prop === 'color') {
        // " color:" (มีช่องว่างนำหน้า) หรือขึ้นต้น attribute — ไม่ให้ไปจับ background-color
        sel = `${DARK} [style^="color: ${rgb}"], ${DARK} [style*=" color: ${rgb}"]`; decl = `color: ${d} !important;`;
      } else {
        sel = `${DARK} [style*="${prop}: "][style*="${rgb}"]`; decl = `${prop === 'border-color' ? 'border-color' : `${prop}-color`}: ${d} !important;`;
      }
      found.set(sel + decl, `${sel} { ${decl} }`);
    }
  }
  return [...found.values()].join('\n');
}

export default function darkTheme({ srcDir } = {}) {
  return {
    postcssPlugin: 'trisak-dark-theme',
    Once(root, { postcss, result }) {
      const file = (root.source && root.source.input && root.source.input.file) || result.opts.from || '';
      const pending = [];
      root.walkRules((rule) => {
        if (insideSkipped(rule)) return;
        const decls = [];
        rule.each((d) => {
          if (d.type !== 'decl') return;
          const role = ROLE_BY_PROP(d.prop);
          if (!role) return;
          const v = mapValue(d.value, role);
          if (v) decls.push({ prop: d.prop, value: v, important: d.important });
        });
        if (!decls.length) return;
        const sels = rule.selectors.map(darkSelector).filter(Boolean);
        if (!sels.length) return;
        const clone = postcss.rule({ selectors: sels });
        decls.forEach(d => clone.append(postcss.decl(d)));
        pending.push([rule, clone]);
      });
      pending.forEach(([rule, clone]) => rule.after(clone));

      // ฐานของธีมมืด + กฎจาก inline style (ใส่ครั้งเดียวที่ style.css หลัก)
      if (srcDir && /[\\/]src[\\/]style\.css$/.test(file)) {
        root.append(postcss.parse(`
${DARK} { color-scheme: dark; }
${DARK} img:not([src$=".svg"]) { filter: brightness(.92); }
/* ลายเซ็น (หมึกดำ พื้นโปร่ง) ต้องอยู่บนพื้นขาวเสมอ ไม่งั้นมองไม่เห็นในโหมดมืด */
${DARK} canvas, ${DARK} img[src^="data:image"]:not([class*="avatar"]), ${DARK} img[alt*="ลายเซ็น"] { background-color: #fff; }
${DARK} :where(input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]), select, textarea) { background-color: hsl(222, 24%, 13%); color: inherit; border-color: hsl(222, 18%, 30%); }
${inlineRules(srcDir)}
`));
      }
    }
  };
}
darkTheme.postcss = true;
