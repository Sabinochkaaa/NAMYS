import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import sodium from 'libsodium-wrappers-sumo';
import { toB64 } from '../lib/crypto';

/*
 * PDF-пакет передачи (ТЗ v2.0, п. 6.2): формируется в браузере юриста из расшифрованных данных.
 * Содержит сведения дела, перечень вложений с хешами SHA-256, отметку о нормализованных файлах,
 * историю статусов и журнал действий. Внутренние заметки и контакты не включаются никогда.
 * PDF шифруется AES-256-GCM, ключ запечатывается ключом организации — сервер пакет не читает.
 */
export interface PackageInput {
  code: string; category: string; sphere: string; region: string; period: string | null; createdAt: string;
  body: { org?: string; city?: string; description?: string; persons?: string; links?: string[] };
  files: { id: string; kind: string; mime: string; size: number; sha256_original: string | null; sha256_clean: string | null; processing: { steps?: string[]; tools?: Record<string, string> }; scan_status: string }[];
  events: { from_status: string | null; to_status: string; created_at: string; actor_role: string | null }[];
  access: { action: string; staff_name: string; created_at: string }[];
  recipient: string; channel: string; preparedBy: string;
}

let fonts: { regular: ArrayBuffer; bold: ArrayBuffer } | null = null;
async function loadFonts() {
  fonts ??= {
    regular: await (await fetch('/fonts/DejaVuSans.ttf')).arrayBuffer(),
    bold: await (await fetch('/fonts/DejaVuSans-Bold.ttf')).arrayBuffer(),
  };
  return fonts;
}

export async function buildPackage(p: PackageInput) {
  const f = await loadFonts();
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const reg = await doc.embedFont(f.regular, { subset: true });
  const bold = await doc.embedFont(f.bold, { subset: true });
  // в метаданных — только нейтральные сведения, без автора
  doc.setTitle(`NAMYS ${p.code}`); doc.setProducer('NAMYS'); doc.setCreator('NAMYS'); doc.setAuthor('');

  const W = 595, H = 842, M = 48;
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const wrap = (text: string, font: PDFFont, size: number, width: number) => {
    const out: string[] = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const tryLine = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(tryLine, size) > width && line) { out.push(line); line = word; } else line = tryLine;
      }
      out.push(line);
    }
    return out;
  };
  const text = (s: string, o: { size?: number; bold?: boolean; color?: [number, number, number]; gap?: number } = {}) => {
    const size = o.size ?? 10;
    const font = o.bold ? bold : reg;
    for (const line of wrap(s, font, size, W - 2 * M)) {
      if (y < M + size) newPage();
      page.drawText(line, { x: M, y: y - size, size, font, color: rgb(...(o.color ?? [0.13, 0.14, 0.22])) });
      y -= size * 1.45;
    }
    y -= o.gap ?? 4;
  };
  const h = (s: string) => { y -= 8; text(s, { size: 12.5, bold: true, color: [0.13, 0.09, 0.28] }); };

  text('NAMYS — пакет материалов для передачи', { size: 16, bold: true, color: [0.13, 0.09, 0.28] });
  text(`Обращение ${p.code} · сформирован ${new Date().toLocaleString('ru-RU')}`, { size: 10, color: [0.36, 0.39, 0.46], gap: 10 });
  text('NAMYS — независимая платформа, не государственный орган. Сведения являются сообщением о предполагаемых фактах и не устанавливают виновность. Внутренние заметки и контактные данные заявителя в пакет не включены.', { size: 9, color: [0.36, 0.39, 0.46], gap: 8 });

  h('Адресат и канал');
  text(`${p.recipient} · ${p.channel}`);
  text(`Подготовил: ${p.preparedBy}. Передача выполняется только после одобрения вторым сотрудником.`, { size: 9, color: [0.36, 0.39, 0.46] });

  h('Сведения обращения');
  text(`Категория: ${p.category}. Сфера: ${p.sphere}. Регион: ${p.region}${p.body.city ? `, ${p.body.city}` : ''}.`);
  if (p.period) text(`Период события: ${p.period}`);
  if (p.body.org) text(`Организация: ${p.body.org}`);
  text(`Поступило в NAMYS: ${new Date(p.createdAt).toLocaleString('ru-RU')} (время округлено до часа)`);
  h('Описание');
  text(p.body.description ?? '');
  if (p.body.persons) { h('Причастные лица (со слов заявителя)'); text(p.body.persons); }
  if (p.body.links?.length) { h('Ссылки (не открывались автоматически)'); for (const l of p.body.links) text(l, { size: 9 }); }

  h(`Вложения: ${p.files.length}`);
  text('Файлы нормализованы: удалены метаданные (EXIF, GPS, автор, модель устройства), изображения перекодированы, документы пересобраны. Это производные копии, а не неизменённые оригиналы; исходные файлы NAMYS не хранит. SHA-256 исходного потока записан при приёме.', { size: 9, color: [0.48, 0.34, 0.1] });
  p.files.forEach((fl, i) => {
    text(`${i + 1}. ${fl.kind}, ${fl.mime}, ${(fl.size / 1024).toFixed(0)} КБ · антивирус: ${fl.scan_status === 'clean' ? 'проверен' : 'не проверен (тестовый режим)'}`, { bold: true, size: 9.5, gap: 1 });
    text(`SHA-256 исходного: ${fl.sha256_original ?? '—'}`, { size: 8.5, gap: 1 });
    text(`SHA-256 нормализованного: ${fl.sha256_clean ?? '—'}`, { size: 8.5, gap: 1 });
    text(`Обработка: ${(fl.processing.steps ?? []).join(' → ')}; инструменты: ${Object.entries(fl.processing.tools ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')}`, { size: 8.5, color: [0.36, 0.39, 0.46] });
  });

  h('История статусов');
  for (const e of p.events) text(`${new Date(e.created_at).toLocaleString('ru-RU')} — ${e.from_status ?? '∅'} → ${e.to_status} (${e.actor_role ?? 'system'})`, { size: 9, gap: 1 });
  h('Журнал действий по делу');
  for (const a of p.access.slice(0, 120)) text(`${new Date(a.created_at).toLocaleString('ru-RU')} — ${a.action} — ${a.staff_name}`, { size: 8.5, gap: 0 });

  const bytes = await doc.save();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  const sha = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { bytes, sha };
}

export async function encryptPackage(bytes: Uint8Array, orgPublicKeyB64: string) {
  await sodium.ready;
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes as BufferSource));
  const keySealed = toB64(sodium.crypto_box_seal(raw, sodium.from_base64(orgPublicKeyB64, sodium.base64_variants.ORIGINAL)));
  raw.fill(0);
  let bin = '';
  for (let i = 0; i < ct.length; i += 0x8000) bin += String.fromCharCode(...ct.subarray(i, i + 0x8000));
  return { packageCt: btoa(bin), keySealed, iv: toB64(iv) };
}
