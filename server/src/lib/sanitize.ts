import sharp from 'sharp';
import { PDFDocument, PDFName } from 'pdf-lib';
import JSZip from 'jszip';
import { fileTypeFromBuffer } from 'file-type';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export type FileKind = 'image' | 'video' | 'audio' | 'document';

/** Белый список типов (ТЗ 4.2). Тип определяется по содержимому, а не по расширению. */
const ALLOWED: Record<string, FileKind> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/heic': 'image',
  'image/heif': 'image',
  'image/webp': 'image',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'audio/mpeg': 'audio',
  'audio/mp4': 'audio',
  'audio/x-m4a': 'audio',
  'audio/ogg': 'audio',
  'application/pdf': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
};

export class RejectedFile extends Error {}

export interface CleanFile { data: Buffer; mime: string; kind: FileKind }

export async function sanitize(input: Buffer): Promise<CleanFile> {
  const ft = await fileTypeFromBuffer(input);
  if (!ft) throw new RejectedFile('unknown_type');
  let mime = ft.mime as string;
  if (mime === 'video/mp4' && ft.ext === 'm4a') mime = 'audio/mp4';
  const kind = ALLOWED[mime];
  if (!kind) throw new RejectedFile('type_not_allowed');

  switch (kind) {
    case 'image':
      return cleanImage(input, mime);
    case 'video':
    case 'audio':
      return { data: await cleanMedia(input, ft.ext, kind), mime, kind };
    case 'document':
      if (mime === 'application/pdf') return { data: await cleanPdf(input), mime, kind };
      return { data: await cleanDocx(input), mime, kind };
  }
}

/** Перекодирование через sharp: EXIF, GPS, XMP, ICC-профили с серийниками не переносятся. */
async function cleanImage(input: Buffer, mime: string): Promise<CleanFile> {
  try {
    const img = sharp(input, { failOn: 'error' }).rotate(); // применяем ориентацию, затем метаданные отбрасываются
    if (mime === 'image/png') return { data: await img.png().toBuffer(), mime, kind: 'image' };
    return { data: await img.jpeg({ quality: 88, mozjpeg: true }).toBuffer(), mime: 'image/jpeg', kind: 'image' };
  } catch {
    // HEIC без поддержки в libvips — пробуем ffmpeg
    const out = await ffmpeg(input, 'heic', ['-frames:v', '1', '-q:v', '3'], 'jpg');
    const data = await sharp(out).jpeg({ quality: 88 }).toBuffer();
    return { data, mime: 'image/jpeg', kind: 'image' };
  }
}

async function cleanMedia(input: Buffer, ext: string, kind: FileKind) {
  return ffmpeg(input, ext, ['-map', '0', '-map_metadata', '-1', '-map_chapters', '-1', '-c', 'copy', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact'], ext === 'mov' ? 'mov' : ext, kind);
}

function ffmpeg(input: Buffer, inExt: string, args: string[], outExt: string, _kind?: FileKind): Promise<Buffer> {
  return (async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'namys-'));
    const inPath = path.join(dir, `in.${inExt}`);
    const outPath = path.join(dir, `out.${outExt}`);
    try {
      await writeFile(inPath, input);
      await new Promise<void>((resolve, reject) => {
        const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', inPath, ...args, outPath], { stdio: 'ignore' });
        const t = setTimeout(() => { p.kill('SIGKILL'); reject(new RejectedFile('media_timeout')); }, 120_000);
        p.on('error', () => { clearTimeout(t); reject(new RejectedFile('media_unsupported')); });
        p.on('exit', (code) => { clearTimeout(t); code === 0 ? resolve() : reject(new RejectedFile('media_broken')); });
      });
      return await readFile(outPath);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  })();
}

/** PDF: очищаем Info-словарь и XMP-метаданные (автор, программа, даты). */
async function cleanPdf(input: Buffer) {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(input, { updateMetadata: false });
  } catch {
    throw new RejectedFile('pdf_broken');
  }
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setProducer('');
  doc.setCreator('');
  const epoch = new Date(0);
  doc.setCreationDate(epoch);
  doc.setModificationDate(epoch);
  doc.catalog.delete(PDFName.of('Metadata'));
  for (const page of doc.getPages()) page.node.delete(PDFName.of('Metadata'));
  return Buffer.from(await doc.save({ useObjectStreams: true }));
}

/** DOCX: обнуляем docProps (автор, компания, правки), удаляем авторов рецензирования. */
async function cleanDocx(input: Buffer) {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(input);
  } catch {
    throw new RejectedFile('docx_broken');
  }
  if (!zip.file('word/document.xml')) throw new RejectedFile('docx_broken');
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
  // ссылка на custom.xml в [Content_Types].xml и _rels/.rels
  for (const name of ['[Content_Types].xml', '_rels/.rels']) {
    const f = zip.file(name);
    if (!f) continue;
    const xml = await f.async('string');
    zip.file(name, xml.replace(/<[^>]*(custom\.xml|thumbnail\.jpeg)[^>]*\/>/g, ''));
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
