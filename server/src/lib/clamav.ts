import net from 'node:net';
import { config } from '../config.js';

/**
 * Проверка на вирусы через clamd (INSTREAM). Если CLAMAV_HOST не задан — пропускается
 * (пилот на Railway); на собственном сервере ClamAV поднимается в docker-compose.
 */
export async function scan(data: Buffer): Promise<'clean' | 'skipped'> {
  if (!config.clamavHost) return 'skipped';
  const result = await new Promise<string>((resolve, reject) => {
    const sock = net.connect(config.clamavPort, config.clamavHost);
    let reply = '';
    sock.setTimeout(60_000, () => { sock.destroy(); reject(new Error('clamav_timeout')); });
    sock.on('error', reject);
    sock.on('data', (d) => { reply += d.toString(); });
    sock.on('end', () => resolve(reply));
    sock.on('connect', () => {
      sock.write('zINSTREAM\0');
      for (let i = 0; i < data.length; i += 64 * 1024) {
        const chunk = data.subarray(i, i + 64 * 1024);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(chunk.length);
        sock.write(len);
        sock.write(chunk);
      }
      sock.write(Buffer.alloc(4));
    });
  });
  if (/OK/.test(result) && !/FOUND/.test(result)) return 'clean';
  throw new Error('infected');
}
