/**
 * Compresses an uploaded image File (PNG/JPG/WebP/SVG) into a compact data URL
 * suitable for Firestore storage (<= ~150 KB) and sharp Word (.docx) embedding.
 */
export async function compressImageFileToDataUrl(
  file: File,
  options?: { maxWidth?: number; maxHeight?: number; maxDataUrlChars?: number }
): Promise<string> {
  const maxWidth = options?.maxWidth ?? 920;
  const maxHeight = options?.maxHeight ?? 680;
  const maxChars = options?.maxDataUrlChars ?? 210_000;

  if (!file.type.startsWith('image/')) {
    throw new Error('Vui lòng chọn tệp hình ảnh hợp lệ (PNG, JPG, WebP hoặc SVG).');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc tệp hình ảnh.'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return rawDataUrl;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Không thể giải mã tệp hình ảnh này.'));
    el.src = rawDataUrl;
  });

  const srcW = img.naturalWidth || img.width || maxWidth;
  const srcH = img.naturalHeight || img.height || maxHeight;
  const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH);
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawDataUrl.slice(0, maxChars);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, dstW, dstH);
  ctx.drawImage(img, 0, 0, dstW, dstH);

  // Try crisp PNG first for line-art / GeoGebra diagrams if small enough
  if (file.type === 'image/png' || file.type === 'image/svg+xml') {
    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= maxChars) return pngUrl;
  }

  // Progressively compress JPEG so it always stays well within Firestore 1MB budget
  const qualities = [0.86, 0.76, 0.66, 0.54, 0.42];
  for (const q of qualities) {
    const jpgUrl = canvas.toDataURL('image/jpeg', q);
    if (jpgUrl.length <= maxChars) return jpgUrl;
  }

  // Final smaller scale pass if image is still dense
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = Math.max(1, Math.round(dstW * 0.7));
  smallCanvas.height = Math.max(1, Math.round(dstH * 0.7));
  const sCtx = smallCanvas.getContext('2d');
  if (!sCtx) return canvas.toDataURL('image/jpeg', 0.4);
  sCtx.fillStyle = '#FFFFFF';
  sCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
  sCtx.drawImage(img, 0, 0, smallCanvas.width, smallCanvas.height);
  return smallCanvas.toDataURL('image/jpeg', 0.62);
}
