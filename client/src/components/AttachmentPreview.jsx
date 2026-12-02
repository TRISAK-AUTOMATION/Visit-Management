// แสดงไฟล์แนบ (เก็บเป็น data URL) ให้เปิดดูได้ทันทีโดยไม่ต้องดาวน์โหลด
// - รูปภาพ: แสดงในหน้าเลย (กดที่รูปเพื่อเปิดขนาดเต็มในแท็บใหม่)
// - PDF: แสดงในกรอบ + ปุ่มเปิดในแท็บใหม่
// - ไฟล์อื่น (Word/Excel ฯลฯ): เบราว์เซอร์เปิดเองไม่ได้ -> มีแค่ปุ่มดาวน์โหลด
// ความปลอดภัย: สร้างลิงก์เปิดดู (blob) เฉพาะรูปภาพ/PDF ที่อยู่ในรายการอนุญาตเท่านั้น
// ไฟล์ชนิดอื่น (เช่น HTML/SVG) จะไม่ถูกเปิดในเว็บของเรา กันสคริปต์แฝงในไฟล์แนบ
import React, { useEffect, useMemo } from 'react';

const VIEW_TYPES = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp',
  'application/pdf': 'pdf'
};
const OTHER_EXT = {
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/plain': 'txt', 'application/zip': 'zip', 'image/heic': 'heic', 'image/svg+xml': 'svg'
};

function parseDataUrl(url) {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(url || '');
  if (!m) return null;
  return { mime: (m[1] || '').toLowerCase(), base64: /;base64/i.test(m[2]), data: m[3] };
}

function toBlobUrl(p) {
  try {
    let bytes;
    if (p.base64) {
      const bin = atob(p.data);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(p.data));
    }
    return URL.createObjectURL(new Blob([bytes], { type: p.mime }));
  } catch { return null; }
}

// เบราว์เซอร์บางตัว (เช่น Chrome บน Android) แสดง PDF ในกรอบไม่ได้ -> ไม่ใส่กรอบว่าง ให้กดเปิดดูแทน
function canShowPdfInline() {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.pdfViewerEnabled === 'boolean') return navigator.pdfViewerEnabled;
  return !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
}

export default function AttachmentPreview({ src, name = 'เอกสารแนบ', compact = false }) {
  const info = useMemo(() => {
    const p = parseDataUrl(src);
    if (!p) return { viewUrl: null, kind: 'other', ext: '' };
    const viewExt = VIEW_TYPES[p.mime];
    const ext = viewExt || OTHER_EXT[p.mime] || (p.mime.split('/')[1] || '').replace(/[^a-z0-9]/g, '').slice(0, 5);
    return {
      viewUrl: viewExt ? toBlobUrl(p) : null,
      kind: viewExt === 'pdf' ? 'pdf' : viewExt ? 'image' : 'other',
      ext
    };
  }, [src]);
  useEffect(() => () => { if (info.viewUrl) URL.revokeObjectURL(info.viewUrl); }, [info.viewUrl]);

  if (!src) return null;
  const fileName = info.ext ? `${name}.${info.ext}` : name;
  // ลิงก์ที่ไม่ใช่ data URL (เช่น URL ไฟล์บนเซิร์ฟเวอร์) ใช้ตามเดิม
  const downloadHref = src;

  const actions = (
    <span className="att-actions">
      {info.viewUrl && <a className="btn btn-outline btn-sm" href={info.viewUrl} target="_blank" rel="noopener noreferrer">เปิดดู{compact ? '' : 'ในแท็บใหม่'}</a>}
      <a className="btn btn-ghost btn-sm" href={downloadHref} download={fileName}>ดาวน์โหลด</a>
    </span>
  );

  if (compact) return actions;

  return (
    <div className="att">
      <div className="att-head">
        <b>เอกสารแนบ</b>
        {info.kind === 'other' && <span className="muted att-note">ไฟล์ชนิดนี้เปิดดูในหน้าเว็บไม่ได้ กรุณาดาวน์โหลด</span>}
        {actions}
      </div>
      {info.kind === 'image' && info.viewUrl && (
        <a href={info.viewUrl} target="_blank" rel="noopener noreferrer" title="คลิกเพื่อดูขนาดเต็ม" className="att-img-link">
          <img className="att-img" src={info.viewUrl} alt="เอกสารแนบ" />
        </a>
      )}
      {info.kind === 'pdf' && info.viewUrl && (canShowPdfInline()
        ? <iframe className="att-pdf" src={info.viewUrl} title="เอกสารแนบ (PDF)" />
        : <div className="att-fallback muted">เอกสารแนบเป็นไฟล์ PDF — กด "เปิดดู" เพื่อดูไฟล์</div>)}
    </div>
  );
}
