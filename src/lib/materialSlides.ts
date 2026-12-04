import { detectDocTypeFromMaterial } from './autoClassify.ts';
import type {
  DigitalMaterial,
  GradeLevel,
  SlideDeckData,
  SlideItem,
  SlideVisualTheme,
} from '../types.ts';

export type MaterialSubFolder = 'study' | 'exams';

/**
 * Classifies a DigitalMaterial into one of the two student-facing subfolders
 * inside each Grade folder (Lớp 10 / Lớp 11 / Lớp 12):
 * - 'exams': Đề Thi Tự Luyện (all exam / test documents)
 * - 'study': Tài Liệu Học Tập (PPTX lectures, lesson plans, review sheets, question sets, digital docs)
 */
export function classifyMaterialSubFolder(mat: DigitalMaterial): MaterialSubFolder {
  const docType = detectDocTypeFromMaterial(mat);
  if (docType === 'Đề kiểm tra') return 'exams';
  return 'study';
}

/**
 * Extracts GradeLevel ('10' | '11' | '12') from a student's className (e.g., "12A1" -> "12").
 */
export function detectStudentGradeFromClass(className?: string): GradeLevel | null {
  if (!className) return null;
  const trimmed = className.trim();
  if (trimmed.startsWith('10')) return '10';
  if (trimmed.startsWith('11')) return '11';
  if (trimmed.startsWith('12')) return '12';
  return null;
}

/**
 * Determines whether a material should open as an interactive PPTX / HTML5 slide presentation
 * instead of a plain text document.
 */
export function isSlideDeckMaterial(mat: DigitalMaterial): boolean {
  if (Array.isArray(mat.slides) && mat.slides.length > 0) return true;
  if (detectDocTypeFromMaterial(mat) === 'Bài giảng PPTX') return true;
  const md = mat.contentMarkdown || '';
  const slideHeadings = md.match(/^###\s*Slide\s+\d+/gim);
  if (slideHeadings && slideHeadings.length >= 2) return true;
  return false;
}

function inferSlideLayout(title: string, idx: number, total: number, hasQuiz: boolean): SlideItem['layout'] {
  if (idx === 0) return 'title';
  if (hasQuiz) return 'quiz';
  const lower = title.toLowerCase();
  if (lower.includes('ví dụ') || lower.includes('bài tập') || lower.includes('vận dụng') || lower.includes('luyện tập')) {
    return 'example';
  }
  if (
    idx === total - 1 ||
    lower.includes('tổng kết') ||
    lower.includes('ghi nhớ') ||
    lower.includes('củng cố') ||
    lower.includes('dặn dò')
  ) {
    return 'summary';
  }
  return 'concept';
}

function parseMarkdownSectionToSlide(
  rawTitle: string,
  rawBody: string,
  index: number,
  total: number
): SlideItem {
  const cleanTitle = rawTitle
    .replace(/^Slide\s*\d+\s*[:.-]\s*/i, '')
    .trim() || `Slide ${index + 1}`;

  let mathFormula: string | undefined;
  let body = rawBody;

  // Extract first display formula $$...$$
  const formulaMatch = body.match(/\$\$([\s\S]*?)\$\$/);
  if (formulaMatch) {
    mathFormula = formulaMatch[1].trim();
    body = body.replace(formulaMatch[0], '').trim();
  }

  // Extract interactive question if formatted like **Câu hỏi tương tác:** ...
  let interactiveQuestion: SlideItem['interactiveQuestion'];
  const quizMatch = body.match(/\*\*Câu hỏi tương tác:\*\*\s*([^\n]+)/i);
  if (quizMatch) {
    const prompt = quizMatch[1].trim();
    const optionLines = Array.from(body.matchAll(/^\s*[-*]?\s*([A-D])[.)]\s*(.+)$/gm));
    if (optionLines.length >= 2) {
      interactiveQuestion = {
        question: prompt,
        options: optionLines.slice(0, 4).map((m) => m[2].trim()),
        correctIndex: 0,
        explanation: 'Đối chiếu với kiến thức trọng tâm trong bài giảng.',
      };
    }
    body = body.replace(/\*\*Câu hỏi tương tác:\*\*[\s\S]*$/i, '').trim();
  }

  // Extract callout from blockquote (> ...)
  let callout: string | undefined;
  const calloutLines: string[] = [];
  const remainingLines: string[] = [];
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || /^---+$/.test(trimmed)) continue;
    if (trimmed.startsWith('>')) {
      calloutLines.push(trimmed.replace(/^>\s*/, '').trim());
    } else {
      remainingLines.push(trimmed);
    }
  }
  if (calloutLines.length > 0) {
    callout = calloutLines.join(' ');
  }

  // Extract bullet points
  const bulletPoints: string[] = [];
  for (const line of remainingLines) {
    if (/^\*\*(Tài liệu|Mục tiêu|Lưu ý)/i.test(line) && !callout) {
      callout = line.replace(/\*\*/g, '').trim();
      continue;
    }
    const stripped = line.replace(/^[-*•]\s+/, '').replace(/^\d+\.\s+/, '').trim();
    if (stripped.length > 0) {
      bulletPoints.push(stripped);
    }
  }

  if (bulletPoints.length === 0) {
    bulletPoints.push(callout || cleanTitle);
  }

  const layout = inferSlideLayout(cleanTitle, index, total, Boolean(interactiveQuestion));

  return {
    slideNumber: index + 1,
    layout,
    title: cleanTitle,
    bulletPoints: bulletPoints.slice(0, 6),
    mathFormula,
    callout,
    interactiveQuestion,
    speakerNotes: `Trình bày nội dung "${cleanTitle}" kết hợp hỏi đáp ngắn với học sinh.`,
  };
}

/**
 * Reconstructs a full, export-ready SlideDeckData from any PPTX / slide-based DigitalMaterial.
 * 1. Uses structured `mat.slides` directly if present (preserving SVG/Canvas interactive simulations, images, quiz, highlightCards).
 * 2. Otherwise parses `### Slide N: ...` sections from `mat.contentMarkdown`.
 * 3. Fallback: splits `## Heading` sections or paragraphs so older uploaded PPTX files still open as real slides.
 */
export function extractSlideDeckFromMaterial(
  mat: DigitalMaterial,
  theme: SlideVisualTheme = 'royal_modern'
): SlideDeckData | null {
  const baseTopic = mat.title
    .replace(/^\[(Bài giảng|Kế hoạch|Đề|Bài tập|Bộ câu hỏi)[^\]]*\]\s*/i, '')
    .trim() || mat.title;

  if (Array.isArray(mat.slides) && mat.slides.length > 0) {
    const normalizedSlides: SlideItem[] = mat.slides.map((s, idx) => ({
      ...s,
      slideNumber: s.slideNumber || idx + 1,
      layout: s.layout || inferSlideLayout(s.title, idx, mat.slides!.length, Boolean(s.interactiveQuestion)),
      bulletPoints: Array.isArray(s.bulletPoints) && s.bulletPoints.length > 0 ? s.bulletPoints : [s.title],
      speakerNotes: s.speakerNotes || '',
    }));

    return {
      topic: baseTopic,
      grade: mat.grade,
      subtitle: mat.description || `Bài giảng tương tác môn Toán ${mat.grade} — ${mat.chapter}`,
      theme,
      slides: normalizedSlides,
    };
  }

  if (!isSlideDeckMaterial(mat)) {
    return null;
  }

  const md = (mat.contentMarkdown || '').trim();
  const sections: Array<{ title: string; body: string }> = [];

  // Pattern A: ### Slide N: Title
  const slideRegex = /^###\s+Slide\s+\d+\s*[:.-]?\s*(.+)$/gim;
  const matches = Array.from(md.matchAll(slideRegex));
  if (matches.length >= 1) {
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < matches.length ? (matches[i + 1].index ?? md.length) : md.length;
      sections.push({
        title: m[1].trim(),
        body: md.slice(start, end).trim(),
      });
    }
  } else {
    // Pattern B: ## Heading sections
    const h2Regex = /^#{1,3}\s+(.+)$/gim;
    const h2Matches = Array.from(md.matchAll(h2Regex));
    if (h2Matches.length >= 2) {
      for (let i = 0; i < h2Matches.length; i++) {
        const m = h2Matches[i];
        const start = (m.index ?? 0) + m[0].length;
        const end = i + 1 < h2Matches.length ? (h2Matches[i + 1].index ?? md.length) : md.length;
        const body = md.slice(start, end).trim();
        if (body.length > 0 || i === 0) {
          sections.push({
            title: m[1].trim(),
            body,
          });
        }
      }
    }
  }

  // Pattern C: Fallback chunking by paragraphs into clean slides
  if (sections.length === 0) {
    const paragraphs = md
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);
    sections.push({
      title: baseTopic,
      body: mat.description || paragraphs[0] || `Chuyên đề ${mat.chapter} — Toán ${mat.grade}`,
    });
    for (let i = 0; i < paragraphs.length; i += 3) {
      const chunk = paragraphs.slice(i, i + 3).join('\n');
      sections.push({
        title: `Nội dung trọng tâm ${Math.floor(i / 3) + 1}`,
        body: chunk,
      });
    }
  }

  const parsedSlides: SlideItem[] = sections
    .slice(0, 24)
    .map((sec, idx, arr) => parseMarkdownSectionToSlide(sec.title, sec.body, idx, arr.length));

  return {
    topic: baseTopic,
    grade: mat.grade,
    subtitle: mat.description || `Bài giảng tương tác môn Toán ${mat.grade} — ${mat.chapter}`,
    theme,
    slides: parsedSlides,
  };
}
