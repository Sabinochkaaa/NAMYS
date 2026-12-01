import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { verifyChain } from '../src/lib/audit.js';
import { clientKey, hit } from '../src/lib/ratelimit.js';
import { sanitize, RejectedFile } from '../src/lib/sanitize.js';

describe('rate limit', () => {
  it('не хранит адрес и считает попытки', () => {
    const k = clientKey('203.0.113.7', 'test');
    expect(k).not.toContain('203');
    expect(hit(k, 2, 60_000)).toBe(true);
    expect(hit(k, 2, 60_000)).toBe(true);
    expect(hit(k, 2, 60_000)).toBe(false);
  });
});

describe('журнал с хеш-цепочкой', () => {
  const mk = (prev: string, action: string, details: object, at: Date) => {
    const canon = (v: any): any => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
    const hash = crypto.createHash('sha256').update(JSON.stringify([prev, null, action, null, canon(details), at.toISOString()])).digest('hex');
    return { staff_id: null, action, report_id: null, details, prev_hash: prev, hash, created_at: at };
  };
  it('цела без вмешательства и ломается при правке', () => {
    const a = mk('genesis', 'one', { b: 1, a: 2 }, new Date(1));
    const b = mk(a.hash, 'two', {}, new Date(2));
    expect(verifyChain([a, b])).toBe(true);
    expect(verifyChain([a, { ...b, action: 'tampered' }])).toBe(false);
    expect(verifyChain([b])).toBe(false);
  });
});

describe('очистка метаданных', () => {
  let jpeg: Buffer;
  beforeAll(async () => {
    jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#888' } })
      .withExif({ IFD0: { Make: 'Apple', Model: 'iPhone 15 Pro', Artist: 'Ivan Petrov' } })
      .jpeg().toBuffer();
  });

  it('убирает EXIF из фото', async () => {
    expect(jpeg.includes(Buffer.from('iPhone'))).toBe(true);
    const out = await sanitize(jpeg);
    expect(out.kind).toBe('image');
    expect(out.data.includes(Buffer.from('iPhone'))).toBe(false);
    expect(out.data.includes(Buffer.from('Petrov'))).toBe(false);
    expect((await sharp(out.data).metadata()).exif).toBeUndefined();
  });

  it('убирает автора из PDF', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.setAuthor('Ivan Petrov');
    doc.setProducer('Microsoft Word');
    const out = await sanitize(Buffer.from(await doc.save({ useObjectStreams: false })));
    expect(out.mime).toBe('application/pdf');
    expect(out.data.includes(Buffer.from('Petrov'))).toBe(false);
  });

  it('отклоняет неразрешённые типы по содержимому', async () => {
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]);
    await expect(sanitize(exe)).rejects.toBeInstanceOf(RejectedFile);
    await expect(sanitize(Buffer.from('<html><script>alert(1)</script>'))).rejects.toBeInstanceOf(RejectedFile);
  });
});
