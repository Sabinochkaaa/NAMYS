import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const archiveText = (await readFile(resolve(webRoot, 'game-assets.zip.b64'), 'utf8')).trim();
const zip = Buffer.from(archiveText, 'base64');
const publicRoot = resolve(webRoot, 'public');
const gameRoot = resolve(publicRoot, 'game');

let eocd = -1;
for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
  if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
}
if (eocd < 0) throw new Error('Game archive is invalid: ZIP directory not found');
const entries = zip.readUInt16LE(eocd + 10);
let cursor = zip.readUInt32LE(eocd + 16);

await rm(gameRoot, { recursive: true, force: true });
await mkdir(gameRoot, { recursive: true });

for (let i = 0; i < entries; i++) {
  if (zip.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Invalid ZIP central directory');
  const method = zip.readUInt16LE(cursor + 10);
  const compressedSize = zip.readUInt32LE(cursor + 20);
  const uncompressedSize = zip.readUInt32LE(cursor + 24);
  const nameLength = zip.readUInt16LE(cursor + 28);
  const extraLength = zip.readUInt16LE(cursor + 30);
  const commentLength = zip.readUInt16LE(cursor + 32);
  const localOffset = zip.readUInt32LE(cursor + 42);
  const name = zip.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8').replace(/\\/g, '/');
  cursor += 46 + nameLength + extraLength + commentLength;

  if (!name || name.endsWith('/')) continue;
  if (name.startsWith('/') || name.split('/').some(part => part === '..')) {
    throw new Error('Unsafe path in game archive: ' + name);
  }
  if (zip.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Invalid ZIP local header: ' + name);
  const localNameLength = zip.readUInt16LE(localOffset + 26);
  const localExtraLength = zip.readUInt16LE(localOffset + 28);
  const dataStart = localOffset + 30 + localNameLength + localExtraLength;
  const compressed = zip.subarray(dataStart, dataStart + compressedSize);
  const data = method === 8 ? inflateRawSync(compressed) : method === 0 ? compressed : null;
  if (!data || data.length !== uncompressedSize) throw new Error('Cannot extract game file: ' + name);

  const destination = resolve(gameRoot, ...name.split('/'));
  if (!destination.startsWith(gameRoot + sep)) throw new Error('Unsafe destination: ' + name);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, data);
}
console.log(`Extracted ${entries} original game files into web/public/game`);
