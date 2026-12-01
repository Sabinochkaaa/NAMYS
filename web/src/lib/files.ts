/**
 * Первая очистка на устройстве: JPEG/PNG перерисовываются через canvas — EXIF и GPS не уходят даже на сервер.
 * Остальные форматы и HEIC очищаются на сервере (sharp / ffmpeg / pdf-lib / jszip) с проверкой результата.
 */
export async function stripOnDevice(file: File): Promise<{ blob: Blob; name: string }> {
  const name = neutralName(file);
  if (!/^image\/(jpeg|png)$/.test(file.type)) return { blob: file, name };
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
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.92));
    return blob ? { blob, name: name.replace(/\.\w+$/, type === 'image/png' ? '.png' : '.jpg') } : { blob: file, name };
  } catch {
    return { blob: file, name };
  }
}

/** Имя файла часто содержит дату и имя владельца телефона — на сервер уходит нейтральное */
function neutralName(file: File) {
  const ext = (file.name.match(/\.(\w{2,5})$/)?.[1] ?? 'bin').toLowerCase();
  const kind = file.type.split('/')[0] || 'file';
  return `${kind}-${Math.floor(Math.random() * 9000 + 1000)}.${ext}`;
}

export function formatSize(bytes: number, lang: 'ru' | 'kk') {
  const kb = lang === 'kk' ? 'КБ' : 'КБ';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} ${kb}`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}
