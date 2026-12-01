/**
 * Первая очистка метаданных на устройстве (ТЗ 4.2): JPEG/PNG/WebP перерисовываются
 * через canvas — EXIF, GPS и модель камеры не переносятся. Остальные типы и HEIC
 * очищаются на сервере (sharp / ffmpeg / pdf-lib / jszip).
 */
export async function stripOnDevice(file: File): Promise<{ blob: Blob; name: string }> {
  const name = neutralName(file);
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return { blob: file, name };
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    const max = 4096;
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.9));
    return blob ? { blob, name: name.replace(/\.\w+$/, type === 'image/png' ? '.png' : '.jpg') } : { blob: file, name };
  } catch {
    return { blob: file, name };
  }
}

/** Имя файла часто содержит дату и имя владельца телефона — заменяем нейтральным. */
function neutralName(file: File) {
  const ext = (file.name.match(/\.(\w{2,5})$/)?.[1] ?? 'bin').toLowerCase();
  const kind = file.type.split('/')[0] || 'file';
  const n = Math.floor(Math.random() * 9000 + 1000);
  return `${kind}-${n}.${ext}`;
}

export function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

export const ACCEPT = '.jpg,.jpeg,.png,.heic,.heif,.webp,.mp4,.mov,.mp3,.m4a,.ogg,.pdf,.docx,image/*,video/mp4,video/quicktime,audio/*,application/pdf';
