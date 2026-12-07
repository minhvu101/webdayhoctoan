import JSZip from 'jszip';
import type { ExtractedDocImage } from '../types.ts';

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractParagraphsFromPptxXml(xml: string): string {
  const paragraphs: string[] = [];
  const pMatches = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) || [];

  for (const pXml of pMatches) {
    // Capture both normal PowerPoint text (<a:t>) and OMML MathType/Equation text (<m:t>)
    const tMatches = pXml.match(/<(?:a|m):t\b[^>]*>([\s\S]*?)<\/(?:a|m):t>/g) || [];
    const line = tMatches
      .map((tag) => {
        const inner = tag.replace(/^<(?:a|m):t\b[^>]*>/, '').replace(/<\/(?:a|m):t>$/, '');
        return decodeXmlEntities(inner);
      })
      .join('')
      .trim();
    if (line) {
      paragraphs.push(line);
    }
  }

  return paragraphs.join('\n');
}

function getRasterMimeFromPath(filePath: string): string | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return null;
}

function parseRelsMap(relsXml: string): Map<string, string> {
  const map = new Map<string, string>();
  const matches = relsXml.match(/<Relationship\b[^>]*>/gi) || [];
  for (const tag of matches) {
    const idMatch = /\bId="([^"]+)"/i.exec(tag);
    const targetMatch = /\bTarget="([^"]+)"/i.exec(tag);
    if (idMatch && targetMatch) {
      map.set(idMatch[1], targetMatch[1]);
    }
  }
  return map;
}

async function compressDataUrlInBrowser(
  dataUrl: string,
  maxDimension = 960
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Image decode error'));
      image.src = dataUrl;
    });

    // Skip tiny icons or super thin decorative divider strips
    if (img.width < 60 || img.height < 60) {
      return '';
    }
    const aspect = img.width / img.height;
    if (aspect > 7 || aspect < 0.14) {
      return '';
    }

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height, 1));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Use JPEG for compact payload size across 10-16 extracted figures
    return canvas.toDataURL('image/jpeg', 0.84);
  } catch {
    return dataUrl;
  }
}

async function extractZipImageToDataUrl(
  zip: JSZip,
  zipPath: string,
  mimeType: string
): Promise<string> {
  const entry = zip.files[zipPath];
  if (!entry) return '';
  const bytes = await entry.async('uint8array');
  // Skip tiny decorative bullets/icons (< 2.5KB) and gigantic raw wallpapers (> 6MB)
  if (bytes.byteLength < 2500 || bytes.byteLength > 6 * 1024 * 1024) {
    return '';
  }
  const base64 = await entry.async('base64');
  const rawDataUrl = `data:${mimeType};base64,${base64}`;
  return compressDataUrlInBrowser(rawDataUrl, 960);
}

const MAX_EXTRACTED_IMAGES = 16;

export async function extractPptxInBrowser(
  source: Blob | ArrayBuffer | Uint8Array,
  sourceName = 'BaiGiang.pptx'
): Promise<{ slideCount: number; summaryText: string; images: ExtractedDocImage[] }> {
  const zip = await JSZip.loadAsync(source);
  const slideEntries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const numB = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return numA - numB;
    });

  // Pass 1: count how many slides reference each media file so we automatically exclude repeated slide-master logos/backgrounds
  const mediaUsageCount = new Map<string, number>();
  const slideMediaList: Array<{ slideNum: number; mediaPaths: string[]; firstLine: string }> = [];
  const sections: string[] = [];

  for (const entryName of slideEntries) {
    const slideNum = parseInt(entryName.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
    const xml = await zip.files[entryName].async('text');
    const bodyText = extractParagraphsFromPptxXml(xml);
    const firstLine =
      bodyText
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 2)
        ?.slice(0, 70) || `Slide ${slideNum}`;

    let notesText = '';
    const noteEntryName = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    if (zip.files[noteEntryName]) {
      const noteXml = await zip.files[noteEntryName].async('text');
      notesText = extractParagraphsFromPptxXml(noteXml);
    }

    if (bodyText || notesText) {
      let block = `[Slide cũ ${slideNum}]\n${bodyText || '(Trống)'}`;
      if (notesText) {
        block += `\nGhi chú slide ${slideNum}: ${notesText}`;
      }
      sections.push(block);
    }

    // Collect linked raster images from slide rels
    const relsPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
    const mediaPaths: string[] = [];
    if (zip.files[relsPath]) {
      const relsXml = await zip.files[relsPath].async('text');
      const relsMap = parseRelsMap(relsXml);
      const embedMatches = xml.match(/\b[a-z0-9]+:(?:embed|id)="([^"]+)"/gi) || [];
      const seenOnSlide = new Set<string>();
      const candidateRids: string[] = [];

      for (const m of embedMatches) {
        const rid = /"([^"]+)"/.exec(m)?.[1];
        if (rid) candidateRids.push(rid);
      }
      // Also include any image media relationship directly declared in slideN.xml.rels
      for (const [rid, target] of relsMap.entries()) {
        if (/(?:^|\/)media\//i.test(target)) {
          candidateRids.push(rid);
        }
      }

      for (const rid of candidateRids) {
        const target = relsMap.get(rid);
        if (!target) continue;
        const normalizedTarget = target
          .replace(/^\.\.\//, 'ppt/')
          .replace(/^\/+/, '');
        const fullPath = normalizedTarget.startsWith('ppt/')
          ? normalizedTarget
          : `ppt/slides/${normalizedTarget}`;
        if (!getRasterMimeFromPath(fullPath) || seenOnSlide.has(fullPath)) continue;
        seenOnSlide.add(fullPath);
        mediaPaths.push(fullPath);
        mediaUsageCount.set(fullPath, (mediaUsageCount.get(fullPath) || 0) + 1);
      }
    }

    slideMediaList.push({ slideNum, mediaPaths, firstLine });
  }

  // Pass 2: extract unique, non-template images (appearing on <= 3 slides)
  const images: ExtractedDocImage[] = [];
  const extractedMedia = new Set<string>();
  const prefix = `pptx_${Date.now().toString(36).slice(-4)}`;

  for (const item of slideMediaList) {
    if (images.length >= MAX_EXTRACTED_IMAGES) break;
    for (const mediaPath of item.mediaPaths) {
      if (images.length >= MAX_EXTRACTED_IMAGES) break;
      if (extractedMedia.has(mediaPath)) continue;
      if ((mediaUsageCount.get(mediaPath) || 0) > 3) continue; // Skip template logo/background

      const mime = getRasterMimeFromPath(mediaPath);
      if (!mime) continue;
      const dataUrl = await extractZipImageToDataUrl(zip, mediaPath, mime);
      if (!dataUrl) continue;

      extractedMedia.add(mediaPath);
      images.push({
        id: `${prefix}_${images.length + 1}`,
        sourceName,
        slideHint: item.slideNum,
        hint: `Hình từ Slide cũ ${item.slideNum}: ${item.firstLine}`,
        dataUrl,
      });
    }
  }

  return {
    slideCount: slideEntries.length,
    summaryText: sections.join('\n\n'),
    images,
  };
}

export async function extractDocxInBrowser(
  source: Blob | ArrayBuffer | Uint8Array,
  sourceName = 'TaiLieu.docx',
  options?: { skipImages?: boolean }
): Promise<{ text: string; images: ExtractedDocImage[] }> {
  const zip = await JSZip.loadAsync(source);
  const docEntry = zip.files['word/document.xml'];
  if (!docEntry) return { text: '', images: [] };

  const xml = await docEntry.async('text');
  const skipImages = Boolean(options?.skipImages);
  const relsEntry = !skipImages ? zip.files['word/_rels/document.xml.rels'] : undefined;
  const relsMap = relsEntry ? parseRelsMap(await relsEntry.async('text')) : new Map<string, string>();

  const paragraphs: string[] = [];
  const candidateImages: Array<{ mediaPath: string; contextHint: string }> = [];
  const seenMedia = new Set<string>();
  let lastNonEmptyLine = sourceName.replace(/\.docx$/i, '');

  const pMatches = xml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) || [];

  for (const pXml of pMatches) {
    // Preserve both Word text (<w:t>) and OMML MathType/Equation text (<m:t>)
    const tMatches = pXml.match(/<(?:w|m):t\b[^>]*>([\s\S]*?)<\/(?:w|m):t>/g) || [];
    const line = tMatches
      .map((tag) => {
        const inner = tag.replace(/^<(?:w|m):t\b[^>]*>/, '').replace(/<\/(?:w|m):t>$/, '');
        return decodeXmlEntities(inner);
      })
      .join('')
      .trim();

    if (line) {
      paragraphs.push(line);
      if (line.length > 3) {
        lastNonEmptyLine = line.slice(0, 72);
      }
    }

    if (!skipImages) {
      // Check for embedded images inside this paragraph (<a:blip r:embed="..."/> or <v:imagedata r:id="..."/>)
      const imgRids = pXml.match(/\br:(?:embed|id)="([^"]+)"/gi) || [];
      for (const m of imgRids) {
        const rid = /"([^"]+)"/.exec(m)?.[1];
        if (!rid) continue;
        const target = relsMap.get(rid);
        if (!target) continue;
        const fullPath = target.startsWith('word/')
          ? target
          : `word/${target.replace(/^\.\.\//, '').replace(/^\/+/, '')}`;
        if (!getRasterMimeFromPath(fullPath) || seenMedia.has(fullPath)) continue;
        seenMedia.add(fullPath);
        candidateImages.push({
          mediaPath: fullPath,
          contextHint: `Hình minh họa tài liệu (${lastNonEmptyLine})`,
        });
      }
    }
  }

  const images: ExtractedDocImage[] = [];
  if (!skipImages) {
    const prefix = `docx_${Date.now().toString(36).slice(-4)}`;

    for (const cand of candidateImages) {
      if (images.length >= MAX_EXTRACTED_IMAGES) break;
      const mime = getRasterMimeFromPath(cand.mediaPath);
      if (!mime) continue;
      const dataUrl = await extractZipImageToDataUrl(zip, cand.mediaPath, mime);
      if (!dataUrl) continue;
      images.push({
        id: `${prefix}_${images.length + 1}`,
        sourceName,
        hint: cand.contextHint,
        dataUrl,
      });
    }
  }

  return {
    text: paragraphs.join('\n'),
    images,
  };
}

export async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error(`Không thể đọc tệp ${file.name}`));
    reader.readAsDataURL(file);
  });
}

/**
 * Compresses large uploaded images (> 4MB) using an offscreen canvas so teachers
 * can attach high-resolution phone photos of textbooks up to 25MB without hitting
 * HTTP payload limits.
 */
export async function prepareImageForUpload(
  file: File,
  maxDimension = 2200,
  compressThresholdBytes = 4 * 1024 * 1024
): Promise<{ base64: string; mimeType: string; compressed: boolean }> {
  if (file.size <= compressThresholdBytes) {
    return {
      base64: await fileToBase64(file),
      mimeType: file.type || 'image/png',
      compressed: false,
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Không thể xử lý ảnh ${file.name}`));
      image.src = objectUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height, 1));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        base64: await fileToBase64(file),
        mimeType: file.type || 'image/jpeg',
        compressed: false,
      };
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    return {
      base64,
      mimeType: 'image/jpeg',
      compressed: true,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
