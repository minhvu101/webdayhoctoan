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

export async function compressImageBlobToMaxBytes(
  file: Blob,
  maxBytes = 3 * 1024 * 1024
): Promise<{ blob: Blob; mimeType: string }> {
  if (file.size <= maxBytes || typeof document === 'undefined' || typeof Image === 'undefined') {
    return { blob: file, mimeType: file.type || 'image/jpeg' };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Không thể đọc ảnh tải lên.'));
      image.src = objectUrl;
    });

    const attempts = [
      { maxDim: 2200, quality: 0.85 },
      { maxDim: 1700, quality: 0.78 },
      { maxDim: 1300, quality: 0.72 },
    ];

    for (const cfg of attempts) {
      const scale = Math.min(1, cfg.maxDim / Math.max(img.width, img.height, 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const compressedBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', cfg.quality)
      );
      if (compressedBlob && compressedBlob.size <= maxBytes) {
        return { blob: compressedBlob, mimeType: 'image/jpeg' };
      }
    }

    return { blob: file, mimeType: file.type || 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function normalizeVietnameseForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PDF_SINGLE_CHUNK_TARGET_BYTES = 3 * 1024 * 1024; // 3.0 MiB (always fits single finalize chunk under Vercel 4.5 MB limit)

/**
 * Extracts text across all pages of a large PDF (up to 250 MB) directly in the browser,
 * locates pages best matching the teacher's topic, and produces a focused <= 3.0 MiB PDF subset
 * (falling back to JPEG-rendered pages for heavy scanned PDFs) so upload never hits CORS, 413, or 8 MiB chunk limits.
 */
export async function prepareLargePdfForGemini(
  file: File,
  topicHint?: string,
  onProgress?: (stageText: string) => void
): Promise<{
  uploadBlob: Blob;
  uploadMimeType: string;
  extractedText: string;
  totalPages: number;
  selectedPages: number[];
}> {
  if (file.size <= PDF_SINGLE_CHUNK_TARGET_BYTES) {
    return {
      uploadBlob: file,
      uploadMimeType: 'application/pdf',
      extractedText: '',
      totalPages: 0,
      selectedPages: [],
    };
  }

  onProgress?.(`Đang đọc & phân tích nội dung "${file.name}" trên máy...`);

  const [{ default: workerUrl }, pdfjsLib, { PDFDocument }] = await Promise.all([
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    import('pdfjs-dist'),
    import('pdf-lib'),
  ]);

  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
  }

  const rawBuffer = await file.arrayBuffer();
  const pdfJsBytes = new Uint8Array(rawBuffer.slice(0));
  const pdfLibBytes = new Uint8Array(rawBuffer);

  const loadingTask = pdfjsLib.getDocument({ data: pdfJsBytes });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;

  const maxPagesToScan = Math.min(totalPages, 350);
  const pageTexts: string[] = new Array(maxPagesToScan).fill('');

  for (let p = 1; p <= maxPagesToScan; p += 1) {
    if (p === 1 || p % 20 === 0 || p === maxPagesToScan) {
      onProgress?.(`Đang quét nội dung trang ${p}/${maxPagesToScan} của "${file.name}"...`);
    }
    try {
      const page = await pdfDoc.getPage(p);
      const content = await page.getTextContent();
      const text = content.items
        .map((it) => ('str' in it && typeof it.str === 'string' ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      pageTexts[p - 1] = text;
    } catch {
      pageTexts[p - 1] = '';
    }
  }

  const normTopic = normalizeVietnameseForMatch(topicHint || '');
  const topicWords = Array.from(
    new Set(
      normTopic
        .split(' ')
        .filter((w) => w.length >= 2 && !['toan', 'lop', 'bai', 'chuong', 'phan', 'on', 'tap'].includes(w))
    )
  );

  const scores = pageTexts.map((txt, idx) => {
    if (!txt) return 0;
    const norm = normalizeVietnameseForMatch(txt);
    let score = 0;
    if (normTopic.length >= 4 && norm.includes(normTopic)) {
      score += 35;
    }
    if (topicWords.length > 0) {
      const head = norm.slice(0, 260);
      for (const w of topicWords) {
        if (norm.includes(w)) score += 3;
        if (head.includes(w)) score += 5;
      }
    }
    if (idx < 8 && norm.includes('muc luc')) {
      score += 8;
    }
    return score;
  });

  const maxScore = Math.max(0, ...scores);
  const selectedSet = new Set<number>();

  if (maxScore >= 6) {
    const ranked = scores
      .map((s, idx) => ({ s, idx }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);

    // Pick top matching pages plus continuous following pages so full lesson sections stay intact
    for (const item of ranked.slice(0, 6)) {
      for (let delta = 0; delta <= 3; delta += 1) {
        const pageIdx = item.idx + delta;
        if (pageIdx >= 0 && pageIdx < maxPagesToScan) {
          selectedSet.add(pageIdx);
        }
      }
      if (selectedSet.size >= 14) break;
    }
    // Include TOC pages 1-4 if space remains
    for (let i = 0; i < Math.min(4, maxPagesToScan) && selectedSet.size < 16; i += 1) {
      if (pageTexts[i].length > 30) selectedSet.add(i);
    }
  } else {
    // Generic topic or image-only PDF: keep opening pages + evenly spaced pages across the book
    const targetSampleCount = Math.min(12, maxPagesToScan);
    for (let i = 0; i < targetSampleCount; i += 1) {
      const idx =
        targetSampleCount <= 1
          ? 0
          : Math.round((i * (maxPagesToScan - 1)) / (targetSampleCount - 1));
      selectedSet.add(idx);
    }
  }

  const selectedIndices = Array.from(selectedSet).sort((a, b) => a - b);
  const selectedPages = selectedIndices.map((i) => i + 1);

  // Build concise text digest from selected pages + TOC (up to 36,000 chars)
  const textParts: string[] = [];
  let charBudget = 36000;
  for (const idx of selectedIndices) {
    const t = pageTexts[idx];
    if (!t) continue;
    const entry = `[Trang ${idx + 1}/${totalPages}]\n${t}`;
    if (entry.length > charBudget) break;
    textParts.push(entry);
    charBudget -= entry.length;
  }
  const extractedText = textParts.join('\n\n');

  onProgress?.(`Đang trích ${selectedPages.length} trang trọng tâm để gửi AI nhanh (< 3 MB)...`);

  // Create a focused subset PDF with pdf-lib:
  // When rich text was already extracted (digital textbook PDF), keep <= 8 top pages (<= 1.6 MiB)
  // so Gemini multimodal PDF parsing stays fast and doesn't trigger 503 overload; for scanned PDFs allow up to 3.0 MiB.
  const hasRichText = extractedText.trim().length >= 1500;
  const maxSubsetPages = hasRichText ? 8 : selectedIndices.length;
  const targetSubsetBytes = hasRichText ? Math.floor(1.6 * 1024 * 1024) : PDF_SINGLE_CHUNK_TARGET_BYTES;
  try {
    const srcDoc = await PDFDocument.load(pdfLibBytes, { ignoreEncryption: true });
    const tryCounts = [
      Math.min(maxSubsetPages, selectedIndices.length),
      Math.min(6, selectedIndices.length),
      Math.min(4, selectedIndices.length),
      Math.min(2, selectedIndices.length),
      1,
    ];

    // Sort indices by highest relevance first when trimming count
    const relevanceOrder = [...selectedIndices].sort((a, b) => scores[b] - scores[a]);

    for (const keepCount of tryCounts) {
      if (keepCount <= 0) continue;
      const subset = relevanceOrder.slice(0, keepCount).sort((a, b) => a - b);
      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(srcDoc, subset);
      copied.forEach((p) => outDoc.addPage(p));
      const outBytes = await outDoc.save();
      if (outBytes.byteLength <= targetSubsetBytes) {
        return {
          uploadBlob: new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' }),
          uploadMimeType: 'application/pdf',
          extractedText,
          totalPages,
          selectedPages: subset.map((i) => i + 1),
        };
      }
    }

    // Fallback for heavy scanned PDFs where even 1 raw page exceeds 3 MiB:
    // render matching pages via canvas into crisp compressed JPEGs packed into a <= 3 MiB PDF.
    const renderAttempts = [
      { count: 4, maxDim: 1200, quality: 0.78 },
      { count: 2, maxDim: 960, quality: 0.68 },
      { count: 1, maxDim: 860, quality: 0.62 },
    ];
    for (const cfg of renderAttempts) {
      const renderDoc = await PDFDocument.create();
      const pagesToRender = relevanceOrder.slice(0, cfg.count).sort((a, b) => a - b);
      for (const idx of pagesToRender) {
        const page = await pdfDoc.getPage(idx + 1);
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(1.6, cfg.maxDim / Math.max(baseViewport.width, baseViewport.height, 1));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        const jpegDataUrl = canvas.toDataURL('image/jpeg', cfg.quality);
        const jpegBase64 = jpegDataUrl.split(',')[1] || '';
        const binStr = atob(jpegBase64);
        const jpegBytes = new Uint8Array(binStr.length);
        for (let k = 0; k < binStr.length; k += 1) {
          jpegBytes[k] = binStr.charCodeAt(k);
        }
        const jpgImg = await renderDoc.embedJpg(jpegBytes);
        const newPage = renderDoc.addPage([jpgImg.width, jpgImg.height]);
        newPage.drawImage(jpgImg, { x: 0, y: 0, width: jpgImg.width, height: jpgImg.height });
      }
      const renderedPdfBytes = await renderDoc.save();
      if (
        renderedPdfBytes.byteLength <= PDF_SINGLE_CHUNK_TARGET_BYTES ||
        cfg === renderAttempts[renderAttempts.length - 1]
      ) {
        return {
          uploadBlob: new Blob([new Uint8Array(renderedPdfBytes)], { type: 'application/pdf' }),
          uploadMimeType: 'application/pdf',
          extractedText,
          totalPages,
          selectedPages: pagesToRender.map((i) => i + 1),
        };
      }
    }

    return {
      uploadBlob: file,
      uploadMimeType: 'application/pdf',
      extractedText,
      totalPages,
      selectedPages,
    };
  } finally {
    const destroyFn = (pdfDoc as unknown as { destroy?: () => Promise<void> }).destroy;
    if (typeof destroyFn === 'function') {
      void destroyFn.call(pdfDoc);
    } else {
      void loadingTask.destroy();
    }
  }
}

