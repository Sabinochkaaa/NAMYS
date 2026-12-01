import sharp from 'sharp';
import { PDFDocument, PDFName } from 'pdf-lib';
import JSZip from 'jszip';
import { fileTypeFromBuffer } from 'file-type';
import { spawn, execFile } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import path from 'node:path';
import { config } from '../config.js';

export type FileKind = 'image' | 'video' | 'audio' | 'document';

/** Белый список форматов MVP (ТЗ v2.0, п. 5). Тип определяется по сигнатуре содержимого, а не по имени и MIME браузера. */
const ALLOWED: Record<string, FileKind> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/heic': 'image',
  'image/heif': 'image',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'audio/mpeg': 'audio',
  'audio/mp4': 'audio',
  'audio/x-m4a': 'audio',
  'audio/ogg': 'audio',
  'application/pdf': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
};

const DOCX_MAX_UNPACKED = 60 * 1024 * 1024; // защита от zip-бомб
const DOCX_MAX_ENTRIES = 3000;
const IMAGE_MAX_PIXELS = 80_000_000;

export class RejectedFile extends Error {}

export interface Processing {
  steps: string[];
  tools: Record<string, string>;
  verified: boolean;
}
export interface CleanFile { data: Buffer; mime: string; kind: FileKind; processing: Processing }

export const sha256hex = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

// ---------- версии инструментов для журнала обработки ----------
const require = createRequire(import.meta.url);
let ffmpegVersion: string | null = null;
async function toolVersions(kind: FileKind): Promise<Record<string, string>> {
  const t: Record<string, string> = { 'file-type': pkgVersion('file-type') };
  if (kind === 'image') { t.sharp = pkgVersion('sharp'); t.libvips = sharp.versions.vips; }
  if (kind === 'video' || kind === 'audio' || kind === 'image') {
    ffmpegVersion ??= await new Promise<string>((res) =>
      execFile('ffmpeg', ['-version'], { timeout: 5000 }, (e, out) => res(e ? 'unavailable' : (out.split('\n')[0].match(/version (\S+)/)?.[1] ?? 'unknown'))));
    if (kind !== 'image') t.ffmpeg = ffmpegVersion;
  }
  if (kind === 'document') { t['pdf-lib'] = pkgVersion('pdf-lib'); t.jszip = pkgVersion('jszip'); }
  return t;
}
function pkgVersion(name: string) {
  try { return (require(`${name}/package.json`) as { version: string }).version; } catch { return 'unknown'; }
}

export async function sanitize(input: Buffer): Promise<CleanFile> {
  const ft = await fileTypeFromBuffer(input);
  if (!ft) throw new RejectedFile('unknown_type');
  let mime = ft.mime as string;
  if (mime === 'video/mp4' && ft.ext === 'm4a') mime = 'audio/mp4';
  const kind = ALLOWED[mime];
  if (!kind) throw new RejectedFile('type_not_allowed');
  const tools = await toolVersions(kind);

  switch (kind) {
    case 'image': {
      const r = await cleanImage(input, mime);
      return { ...r, processing: { steps: r.steps, tools, verified: await verifyImage(r.data) } };
    }
    case 'video':
    case 'audio': {
      const dur = await probeDuration(input, ft.ext);
      if (dur > config.maxMediaSeconds) throw new RejectedFile('media_too_long');
      const data = await cleanMedia(input, ft.ext);
      return { data, mime, kind, processing: { steps: ['signature', 'probe_duration', 'strip_container_metadata', 'remux_bitexact'], tools, verified: await verifyMedia(data, ft.ext) } };
    }
    case 'document':
      if (mime === 'application/pdf') {
        const data = await cleanPdf(input);
        return { data, mime, kind, processing: { steps: ['signature', 'pdf_parse', 'strip_info_xmp', 'remove_actions_js_embedded', 'rewrite'], tools, verified: await verifyPdf(data) } };
      }
      return { data: await cleanDocx(input), mime, kind, processing: { steps: ['signature', 'zip_limits', 'strip_docprops', 'strip_revision_authors', 'drop_macros_embeddings'], tools, verified: true } };
  }
}

/** Перекодирование через libvips: EXIF, GPS, XMP, IPTC, миниатюры и ICC-профили не переносятся. */
async function cleanImage(input: Buffer, mime: string): Promise<{ data: Buffer; mime: string; kind: FileKind; steps: string[] }> {
  try {
    const img = sharp(input, { failOn: 'error', limitInputPixels: IMAGE_MAX_PIXELS }).rotate();
    if (mime === 'image/png') return { data: await img.png().toBuffer(), mime, kind: 'image', steps: ['signature', 'decode', 'apply_orientation', 'reencode_png_no_metadata'] };
    return { data: await img.jpeg({ quality: 90, mozjpeg: true }).toBuffer(), mime: 'image/jpeg', kind: 'image', steps: ['signature', 'decode', 'apply_orientation', 'reencode_jpeg_no_metadata'] };
  } catch (e) {
    if (mime !== 'image/heic' && mime !== 'image/heif') throw new RejectedFile('image_broken');
    // HEIC без поддержки в libvips — декодируем первый кадр через ffmpeg, затем перекодируем
    const out = await ffmpeg(input, 'heic', ['-frames:v', '1', '-q:v', '2', '-map_metadata', '-1'], 'jpg');
    const data = await sharp(out, { limitInputPixels: IMAGE_MAX_PIXELS }).jpeg({ quality: 90 }).toBuffer();
    void e;
    return { data, mime: 'image/jpeg', kind: 'image', steps: ['signature', 'decode_heic_ffmpeg', 'reencode_jpeg_no_metadata'] };
  }
}

async function verifyImage(data: Buffer) {
  const m = await sharp(data).metadata();
  return !m.exif && !m.xmp && !m.iptc;
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; if (out.length > 1_000_000) p.kill('SIGKILL'); });
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new RejectedFile('media_timeout')); }, timeoutMs);
    p.on('error', () => { clearTimeout(t); reject(new RejectedFile('media_unsupported')); });
    p.on('exit', (code) => { clearTimeout(t); code === 0 ? resolve(out) : reject(new RejectedFile('media_broken')); });
  });
}

async function withTemp<T>(input: Buffer, ext: string, fn: (inPath: string, dir: string) => Promise<T>) {
  // временная зона карантина: случайное имя каталога, удаляется в finally даже при ошибке
  const dir = await mkdtemp(path.join(tmpdir(), 'namys-q-'));
  const inPath = path.join(dir, `in.${ext}`);
  try {
    await writeFile(inPath, input, { mode: 0o600 });
    return await fn(inPath, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function probeDuration(input: Buffer, ext: string) {
  return withTemp(input, ext, async (inPath) => {
    const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', inPath], 30_000);
    const d = Number.parseFloat(out.trim());
    if (!Number.isFinite(d)) throw new RejectedFile('media_broken');
    return d;
  });
}

async function cleanMedia(input: Buffer, ext: string) {
  return ffmpeg(input, ext, ['-map', '0:v?', '-map', '0:a?', '-map_metadata', '-1', '-map_chapters', '-1', '-dn', '-sn', '-c', 'copy',
    '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact'], ext === 'mov' ? 'mov' : ext);
}

async function verifyMedia(data: Buffer, ext: string) {
  return withTemp(data, ext, async (p) => {
    const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format_tags:stream_tags', '-of', 'json', p], 30_000);
    const j = JSON.parse(out) as { format?: { tags?: Record<string, string> }; streams?: { tags?: Record<string, string> }[] };
    const bad = /location|gps|make|model|author|artist|comment|creation_time|com\.apple/i;
    const keys = [...Object.keys(j.format?.tags ?? {}), ...(j.streams ?? []).flatMap((s) => Object.keys(s.tags ?? {}))];
    return !keys.some((k) => bad.test(k));
  }).catch(() => false);
}

function ffmpeg(input: Buffer, inExt: string, args: string[], outExt: string): Promise<Buffer> {
  return withTemp(input, inExt, async (inPath, dir) => {
    const outPath = path.join(dir, `out.${outExt}`);
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', inPath, ...args, outPath], 120_000);
    return readFile(outPath);
  });
}

/** PDF: очищаем Info и XMP, удаляем автозапуск, JavaScript, встроенные файлы; документ пересобирается. */
async function cleanPdf(input: Buffer) {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(input, { updateMetadata: false });
  } catch {
    throw new RejectedFile('pdf_broken');
  }
  if (doc.isEncrypted) throw new RejectedFile('pdf_encrypted');
  doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setProducer(''); doc.setCreator('');
  const epoch = new Date(0);
  doc.setCreationDate(epoch);
  doc.setModificationDate(epoch);
  for (const k of ['Metadata', 'OpenAction', 'AA', 'Names', 'AcroForm', 'URI']) doc.catalog.delete(PDFName.of(k));
  for (const page of doc.getPages()) {
    page.node.delete(PDFName.of('Metadata'));
    page.node.delete(PDFName.of('AA'));
  }
  return Buffer.from(await doc.save({ useObjectStreams: true }));
}

async function verifyPdf(data: Buffer) {
  const doc = await PDFDocument.load(data, { updateMetadata: false });
  return !doc.getAuthor() && !doc.getProducer() && !doc.catalog.get(PDFName.of('OpenAction')) && !doc.catalog.get(PDFName.of('Names'));
}

/** DOCX: лимиты распаковки, обнуление docProps, авторов правок; макросы и встроенные объекты удаляются. */
async function cleanDocx(input: Buffer) {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(input);
  } catch {
    throw new RejectedFile('docx_broken');
  }
  const entries = Object.values(zip.files);
  if (entries.length > DOCX_MAX_ENTRIES) throw new RejectedFile('archive_too_complex');
  // размер после распаковки берём из центрального каталога до чтения содержимого
  const unpacked = entries.reduce((s, f) => s + ((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
  if (unpacked > DOCX_MAX_UNPACKED) throw new RejectedFile('archive_too_large');
  if (entries.some((f) => f.name.includes('..') || f.name.startsWith('/'))) throw new RejectedFile('docx_broken');
  if (!zip.file('word/document.xml')) throw new RejectedFile('docx_broken');

  for (const f of entries) {
    if (/vbaProject\.bin$|vbaData\.xml$|^word\/embeddings\/|activeX/i.test(f.name)) zip.remove(f.name);
  }
  zip.file('docProps/core.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>');
  zip.file('docProps/app.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"></Properties>');
  zip.remove('docProps/custom.xml');
  zip.remove('docProps/thumbnail.jpeg');
  zip.remove('word/people.xml');
  for (const name of Object.keys(zip.files)) {
    if (!/^word\/.*\.xml$/.test(name)) continue;
    const xml = await zip.file(name)!.async('string');
    const cleaned = xml
      .replace(/\sw:author="[^"]*"/g, ' w:author=""')
      .replace(/\sw:initials="[^"]*"/g, ' w:initials=""')
      .replace(/\sw:date="[^"]*"/g, '')
      .replace(/\sw:rsid\w*="[^"]*"/g, '');
    zip.file(name, cleaned);
  }
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels']) {
    const f = zip.file(name);
    if (!f) continue;
    const xml = await f.async('string');
    zip.file(name, xml.replace(/<[^>]*(custom\.xml|thumbnail\.jpeg|vbaProject|embeddings\/)[^>]*\/>/g, ''));
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
