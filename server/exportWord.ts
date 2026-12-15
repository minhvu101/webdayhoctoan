import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  LineRuleType,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from 'docx';
import { latexToMath, Math as DocxMath, MathRun } from 'docx/math';
import type { Exam, LessonPlanData, Question, SlideVisualSpec } from '../src/types.ts';
import { renderSlideVisualSvg } from '../src/lib/mathDiagramSvg.ts';
import { normalizeMathText, normalizeTexExpression } from '../src/lib/mathFormat.ts';
import { computeMcqOptionColumns, stripLeadingOptionPrefix } from '../src/lib/examLayout.ts';
import { latexToReadableMath } from './latexToUnicode.ts';

const EXAM_FONT = 'Times New Roman';
const EXAM_SIZE = 26; // 13pt in Word half-points
const EXAM_LINE_SPACING = 276; // 1.15x single line spacing (240 * 1.15 = 276)
const NO_TABLE_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
} as const;

// Valid 1x1 white PNG fallback required by docx SvgMediaOptions when SVG is embedded directly server-side
const FALLBACK_WHITE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64'
);

function buildVisualParagraphs(
  spec: SlideVisualSpec | undefined,
  imageDataUrl: string | undefined,
  defaultCaption: string,
  labelPrefix: string
): Paragraph[] {
  const captionText = spec?.caption?.trim() || defaultCaption;
  let imageRun: ImageRun | null = null;

  if (typeof imageDataUrl === 'string' && imageDataUrl.startsWith('data:image/')) {
    const match = imageDataUrl.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
    if (match) {
      try {
        const fmt = match[1].toLowerCase() === 'png' ? 'png' : 'jpg';
        const imgBuffer = Buffer.from(match[2], 'base64');
        if (imgBuffer.length > 64) {
          imageRun = new ImageRun({
            type: fmt,
            data: imgBuffer,
            transformation: { width: 420, height: 276 },
          });
        }
      } catch {
        imageRun = null;
      }
    }
  }

  if (!imageRun && spec) {
    const svgStr = renderSlideVisualSvg(spec);
    if (svgStr) {
      imageRun = new ImageRun({
        type: 'svg',
        data: Buffer.from(svgStr, 'utf-8'),
        fallback: {
          type: 'png',
          data: FALLBACK_WHITE_PNG,
        },
        transformation: { width: 420, height: 276 },
      });
    }
  }

  if (!imageRun) return [];

  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 70, after: 35 },
      children: [imageRun],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 95 },
      children: [
        new TextRun({
          text: `${labelPrefix}: ${captionText}`,
          font: 'Times New Roman',
          size: 20,
          italics: true,
          color: '334155',
        }),
      ],
    }),
  ];
}

export function buildQuestionStemDiagramParagraphs(q: Question): Paragraph[] {
  return buildVisualParagraphs(
    q.visualSpec,
    q.imageDataUrl,
    'Hình vẽ minh họa đề bài',
    'Hình vẽ đề bài'
  );
}

export function buildQuestionDiagramParagraphs(q: Question): Paragraph[] {
  return buildVisualParagraphs(
    q.solutionVisualSpec,
    q.solutionImageDataUrl,
    'Hình vẽ minh họa lời giải',
    'Hình minh họa lời giải'
  );
}

function normalizeLatexForDocx(raw: string): string {
  return normalizeTexExpression(raw)
    .replace(/\\dfrac/g, '\\frac')
    .replace(/\\tfrac/g, '\\frac')
    .replace(/\\,/g, ' ')
    .replace(/\\;/g, ' ')
    .replace(/\\quad/g, '  ')
    .replace(/\\qquad/g, '   ')
    .replace(/\\left\./g, '')
    .replace(/\\right\./g, '')
    .replace(/\\setminus/g, '\\backslash')
    .replace(/\\neq/g, '\\ne')
    .replace(/\\leq/g, '\\le')
    .replace(/\\geq/g, '\\ge')
    .trim();
}

function createMathComponent(latex: string): DocxMath {
  const cleaned = normalizeLatexForDocx(latex);
  try {
    const components = latexToMath(cleaned);
    if (components && components.length > 0) {
      return new DocxMath({ children: [...components] });
    }
  } catch {
    // Fallback to clean Unicode mathematical run inside Word OMML container
  }
  return new DocxMath({
    children: [new MathRun(latexToReadableMath(latex))],
  });
}

/**
 * Splits a string containing mixed prose and $...$ / $$...$$ formulas
 * into Word TextRun and native Word OMML DocxMath elements.
 */
export function textWithMathRuns(
  rawInput: string,
  options?: { bold?: boolean; italics?: boolean; size?: number; color?: string }
): ParagraphChild[] {
  const input = normalizeMathText(String(rawInput ?? ''));
  const result: ParagraphChild[] = [];
  const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      const plain = input.slice(lastIndex, match.index);
      if (plain) {
        result.push(
          new TextRun({
            text: plain,
            font: 'Times New Roman',
            size: options?.size ?? 24,
            bold: options?.bold,
            italics: options?.italics,
            color: options?.color,
          })
        );
      }
    }
    const rawToken = match[0];
    const latex = rawToken.startsWith('$$')
      ? rawToken.slice(2, -2).trim()
      : rawToken.slice(1, -1).trim();
    if (latex) {
      result.push(createMathComponent(latex));
    }
    lastIndex = match.index + rawToken.length;
  }

  if (lastIndex < input.length) {
    const tail = input.slice(lastIndex);
    if (tail) {
      result.push(
        new TextRun({
          text: tail,
          font: 'Times New Roman',
          size: options?.size ?? 24,
          bold: options?.bold,
          italics: options?.italics,
          color: options?.color,
        })
      );
    }
  }

  if (result.length === 0) {
    result.push(
      new TextRun({
        text: input,
        font: 'Times New Roman',
        size: options?.size ?? 24,
      })
    );
  }

  return result;
}

export function makeParagraph(
  text: string,
  opts?: {
    bold?: boolean;
    italics?: boolean;
    size?: number;
    spacingBefore?: number;
    spacingAfter?: number;
    bullet?: boolean;
    alignment?: (typeof AlignmentType)[keyof typeof AlignmentType];
    color?: string;
    pageBreakBefore?: boolean;
    keepNext?: boolean;
  }
): Paragraph {
  const lines = text.split('\n').filter((l) => l.trim().length > 0);
  const spacing = {
    before: opts?.spacingBefore ?? 0,
    after: opts?.spacingAfter ?? 120,
    line: EXAM_LINE_SPACING,
    lineRule: LineRuleType.AUTO,
  };
  if (lines.length <= 1) {
    return new Paragraph({
      alignment: opts?.alignment,
      bullet: opts?.bullet ? { level: 0 } : undefined,
      pageBreakBefore: opts?.pageBreakBefore,
      keepNext: opts?.keepNext,
      spacing,
      children: textWithMathRuns(text, opts),
    });
  }
  const children: ParagraphChild[] = [];
  lines.forEach((line, idx) => {
    children.push(...textWithMathRuns(line, opts));
    if (idx < lines.length - 1) {
      children.push(new TextRun({ text: '', break: 1 }));
    }
  });
  return new Paragraph({
    alignment: opts?.alignment,
    bullet: opts?.bullet ? { level: 0 } : undefined,
    pageBreakBefore: opts?.pageBreakBefore,
    keepNext: opts?.keepNext,
    spacing,
    children,
  });
}

export async function exportLessonPlanToDocx(
  plan: LessonPlanData,
  teacherName: string
): Promise<Buffer> {
  const docChildren: (Paragraph | Table)[] = [];

  // Header metadata table (School / Teacher)
  docChildren.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.NONE },
        bottom: { style: BorderStyle.NONE },
        left: { style: BorderStyle.NONE },
        right: { style: BorderStyle.NONE },
        insideHorizontal: { style: BorderStyle.NONE },
        insideVertical: { style: BorderStyle.NONE },
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: 'TRƯỜNG THPT BÌNH LONG',
                      font: 'Times New Roman',
                      size: 24,
                      bold: true,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: 'TỔ TOÁN - TIN',
                      font: 'Times New Roman',
                      size: 24,
                      bold: true,
                      underline: {},
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: 'KẾ HOẠCH BÀI DẠY (CÔNG VĂN 5512)',
                      font: 'Times New Roman',
                      size: 24,
                      bold: true,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: `Giáo viên: ${teacherName}`,
                      font: 'Times New Roman',
                      size: 24,
                      italics: true,
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  docChildren.push(new Paragraph({ text: '', spacing: { after: 160 } }));

  // Lesson Title
  docChildren.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 80 },
      children: textWithMathRuns(`CHỦ ĐỀ / BÀI DẠY: ${plan.title.toUpperCase()}`, {
        bold: true,
        size: 28,
        color: '1E3A8A',
      }),
    })
  );

  docChildren.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `Môn học: Toán  ·  Lớp: ${plan.grade}  ·  Bộ sách: ${plan.textbook}  ·  Thời lượng: ${plan.duration}`,
          font: 'Times New Roman',
          size: 24,
          italics: true,
        }),
      ],
    })
  );

  // I. MỤC TIÊU
  docChildren.push(
    makeParagraph('I. MỤC TIÊU', { bold: true, size: 26, color: '1E3A8A', spacingAfter: 100 })
  );
  docChildren.push(makeParagraph('1. Về kiến thức:', { bold: true, size: 24, spacingAfter: 60 }));
  for (const item of plan.objectives.knowledge) {
    docChildren.push(makeParagraph(item, { bullet: true, spacingAfter: 60 }));
  }

  docChildren.push(makeParagraph('2. Về năng lực:', { bold: true, size: 24, spacingAfter: 60 }));
  for (const item of plan.objectives.competencies) {
    docChildren.push(makeParagraph(item, { bullet: true, spacingAfter: 60 }));
  }

  docChildren.push(makeParagraph('3. Về phẩm chất:', { bold: true, size: 24, spacingAfter: 60 }));
  for (const item of plan.objectives.qualities) {
    docChildren.push(makeParagraph(item, { bullet: true, spacingAfter: 60 }));
  }

  // II. THIẾT BỊ DẠY HỌC VÀ HỌC LIỆU
  docChildren.push(
    makeParagraph('II. THIẾT BỊ DẠY HỌC VÀ HỌC LIỆU', {
      bold: true,
      size: 26,
      color: '1E3A8A',
      spacingAfter: 100,
    })
  );
  for (const eq of plan.equipment) {
    docChildren.push(makeParagraph(eq, { bullet: true, spacingAfter: 60 }));
  }

  // III. TIẾN TRÌNH DẠY HỌC
  docChildren.push(
    makeParagraph('III. TIẾN TRÌNH DẠY HỌC', {
      bold: true,
      size: 26,
      color: '1E3A8A',
      spacingAfter: 120,
    })
  );

  for (const act of plan.activities) {
    docChildren.push(
      makeParagraph(act.name, { bold: true, size: 25, color: '0F172A', spacingAfter: 80 })
    );
    docChildren.push(makeParagraph(`a) Mục tiêu: ${act.objective}`, { spacingAfter: 60 }));
    docChildren.push(makeParagraph(`b) Nội dung: ${act.content}`, { spacingAfter: 60 }));
    docChildren.push(makeParagraph(`c) Sản phẩm: ${act.product}`, { spacingAfter: 60 }));
    docChildren.push(
      makeParagraph(`d) Tổ chức thực hiện: ${act.implementation}`, { spacingAfter: 160 })
    );
  }

  // IV. HƯỚNG DẪN VỀ NHÀ
  docChildren.push(
    makeParagraph('IV. HƯỚNG DẪN HỌC SINH TỰ HỌC Ở NHÀ', {
      bold: true,
      size: 26,
      color: '1E3A8A',
      spacingAfter: 80,
    })
  );
  docChildren.push(makeParagraph(plan.homework, { spacingAfter: 120 }));

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1134, right: 1134, bottom: 1134, left: 1417 },
          },
        },
        children: docChildren,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

function fmtVnPoints(pts: number): string {
  const rounded = Number(pts.toFixed(2));
  return String(rounded).replace('.', ',');
}

function getQuestionPoints(q: Question): number {
  if (typeof q.points === 'number' && q.points > 0) return q.points;
  const qType = q.questionType || 'mcq';
  if (qType === 'true_false') return 1.0;
  if (qType === 'short_answer') return 0.5;
  if (qType === 'essay') return 1.5;
  return 0.25;
}

function buildExamSectionHeader(
  title: string,
  instruction: string,
  isFirstSection: boolean
): Paragraph[] {
  return [
    new Paragraph({
      keepNext: true,
      spacing: {
        before: isFirstSection ? 60 : 200,
        after: 40,
        line: EXAM_LINE_SPACING,
        lineRule: LineRuleType.AUTO,
      },
      children: [
        new TextRun({
          text: title,
          font: EXAM_FONT,
          size: EXAM_SIZE,
          bold: true,
          color: '1E3A8A',
        }),
      ],
    }),
    new Paragraph({
      keepNext: true,
      spacing: {
        before: 0,
        after: 100,
        line: EXAM_LINE_SPACING,
        lineRule: LineRuleType.AUTO,
      },
      children: [
        new TextRun({
          text: instruction,
          font: EXAM_FONT,
          size: EXAM_SIZE,
          italics: true,
        }),
      ],
    }),
  ];
}

function buildQuestionStemParagraph(prefix: string, content: string): Paragraph {
  const lines = String(content ?? '').split('\n').filter((l) => l.trim().length > 0);
  const children: ParagraphChild[] = [
    new TextRun({
      text: prefix,
      font: EXAM_FONT,
      size: EXAM_SIZE,
      bold: true,
    }),
  ];

  if (lines.length <= 1) {
    children.push(...textWithMathRuns(content, { size: EXAM_SIZE }));
  } else {
    lines.forEach((line, idx) => {
      children.push(...textWithMathRuns(line, { size: EXAM_SIZE }));
      if (idx < lines.length - 1) {
        children.push(new TextRun({ text: '', break: 1 }));
      }
    });
  }

  return new Paragraph({
    keepNext: true,
    spacing: {
      before: 60,
      after: 60,
      line: EXAM_LINE_SPACING,
      lineRule: LineRuleType.AUTO,
    },
    children,
  });
}

function buildMcqOptionCell(label: string, rawOption: string, widthPct: number): TableCell {
  const cleanOpt = stripLeadingOptionPrefix(rawOption);
  return new TableCell({
    width: { size: widthPct, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    },
    margins: { top: 20, bottom: 20, left: 40, right: 60 },
    children: [
      new Paragraph({
        spacing: {
          before: 0,
          after: 20,
          line: EXAM_LINE_SPACING,
          lineRule: LineRuleType.AUTO,
        },
        children: [
          new TextRun({
            text: `${label}. `,
            font: EXAM_FONT,
            size: EXAM_SIZE,
            bold: true,
          }),
          ...textWithMathRuns(cleanOpt, { size: EXAM_SIZE }),
        ],
      }),
    ],
  });
}

/**
 * Renders MCQ options A, B, C, D adaptively:
 * - 4 columns (A B C D on 1 row) when all options are short
 * - 2 columns (A B on row 1; C D on row 2) when 1 row is too tight
 * - 1 column (each option on its own row) when options are long or multi-line
 */
function buildMcqOptionsBlock(rawOptions: string[]): (Paragraph | Table)[] {
  const labels = ['A', 'B', 'C', 'D'];
  const opts = [0, 1, 2, 3].map((i) => String(rawOptions?.[i] ?? ''));
  const cols = computeMcqOptionColumns(opts);

  if (cols === 4) {
    return [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: NO_TABLE_BORDERS,
        rows: [
          new TableRow({
            cantSplit: true,
            children: opts.map((opt, idx) => buildMcqOptionCell(labels[idx], opt, 25)),
          }),
        ],
      }),
    ];
  }

  if (cols === 2) {
    return [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: NO_TABLE_BORDERS,
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              buildMcqOptionCell('A', opts[0], 50),
              buildMcqOptionCell('B', opts[1], 50),
            ],
          }),
          new TableRow({
            cantSplit: true,
            children: [
              buildMcqOptionCell('C', opts[2], 50),
              buildMcqOptionCell('D', opts[3], 50),
            ],
          }),
        ],
      }),
    ];
  }

  // 1 column: each option on its own line
  return opts.map((opt, optIdx) => {
    const cleanOpt = stripLeadingOptionPrefix(opt);
    return new Paragraph({
      spacing: {
        before: 0,
        after: 40,
        line: EXAM_LINE_SPACING,
        lineRule: LineRuleType.AUTO,
      },
      indent: { left: 240 },
      children: [
        new TextRun({
          text: `${labels[optIdx]}. `,
          font: EXAM_FONT,
          size: EXAM_SIZE,
          bold: true,
        }),
        ...textWithMathRuns(cleanOpt, { size: EXAM_SIZE }),
      ],
    });
  });
}

export function buildFourPartExamParagraphs(
  questions: Question[],
  options?: { showDifficultyTag?: boolean }
): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  const mcq = questions.filter((q) => (q.questionType || 'mcq') === 'mcq');
  const tf = questions.filter((q) => q.questionType === 'true_false');
  const sa = questions.filter((q) => q.questionType === 'short_answer');
  const essay = questions.filter((q) => q.questionType === 'essay');
  const showDiff = options?.showDifficultyTag ?? false;
  const sumPts = (arr: Question[]) => arr.reduce((acc, q) => acc + getQuestionPoints(q), 0);
  const tfLabels = ['a', 'b', 'c', 'd'];
  let sectionCount = 0;

  if (mcq.length > 0) {
    out.push(
      ...buildExamSectionHeader(
        `PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn (${fmtVnPoints(sumPts(mcq))} điểm).`,
        `Thí sinh trả lời từ câu 1 đến câu ${mcq.length}. Mỗi câu hỏi thí sinh chỉ chọn một phương án.`,
        sectionCount === 0
      )
    );
    sectionCount += 1;

    mcq.forEach((q, idx) => {
      const diffSuffix = showDiff ? ` (${q.difficulty})` : '';
      out.push(buildQuestionStemParagraph(`Câu ${idx + 1}${diffSuffix}. `, q.content));
      out.push(...buildQuestionStemDiagramParagraphs(q));
      out.push(...buildMcqOptionsBlock(q.options));
      // Clear line break after each question
      out.push(
        new Paragraph({
          text: '',
          spacing: { before: 0, after: 80, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
        })
      );
    });
  }

  if (tf.length > 0) {
    out.push(
      ...buildExamSectionHeader(
        `PHẦN II. Câu trắc nghiệm đúng sai (${fmtVnPoints(sumPts(tf))} điểm).`,
        `Thí sinh trả lời từ câu 1 đến câu ${tf.length}. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.`,
        sectionCount === 0
      )
    );
    sectionCount += 1;

    tf.forEach((q, idx) => {
      const diffSuffix = showDiff ? ` (${q.difficulty})` : '';
      out.push(buildQuestionStemParagraph(`Câu ${idx + 1}${diffSuffix}. `, q.content));
      out.push(...buildQuestionStemDiagramParagraphs(q));
      const items =
        Array.isArray(q.trueFalseItems) && q.trueFalseItems.length === 4
          ? q.trueFalseItems
          : q.options.map((t) => ({ text: t, isTrue: false }));
      items.forEach((stmt, sIdx) => {
        out.push(
          new Paragraph({
            spacing: {
              before: 0,
              after: 40,
              line: EXAM_LINE_SPACING,
              lineRule: LineRuleType.AUTO,
            },
            indent: { left: 280 },
            children: [
              new TextRun({
                text: `${tfLabels[sIdx]}) `,
                font: EXAM_FONT,
                size: EXAM_SIZE,
                bold: true,
              }),
              ...textWithMathRuns(stmt.text, { size: EXAM_SIZE }),
            ],
          })
        );
      });
      out.push(
        new Paragraph({
          text: '',
          spacing: { before: 0, after: 80, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
        })
      );
    });
  }

  if (sa.length > 0) {
    out.push(
      ...buildExamSectionHeader(
        `PHẦN III. Câu trắc nghiệm trả lời ngắn (${fmtVnPoints(sumPts(sa))} điểm).`,
        `Thí sinh trả lời từ câu 1 đến câu ${sa.length}.`,
        sectionCount === 0
      )
    );
    sectionCount += 1;

    sa.forEach((q, idx) => {
      const diffSuffix = showDiff ? ` (${q.difficulty})` : '';
      out.push(buildQuestionStemParagraph(`Câu ${idx + 1}${diffSuffix}. `, q.content));
      out.push(...buildQuestionStemDiagramParagraphs(q));
      out.push(
        new Paragraph({
          spacing: {
            before: 20,
            after: 100,
            line: EXAM_LINE_SPACING,
            lineRule: LineRuleType.AUTO,
          },
          indent: { left: 280 },
          children: [
            new TextRun({
              text: 'Đáp số: ..............................',
              font: EXAM_FONT,
              size: EXAM_SIZE,
              italics: true,
            }),
          ],
        })
      );
    });
  }

  if (essay.length > 0) {
    out.push(
      ...buildExamSectionHeader(
        `PHẦN IV. Tự luận (${fmtVnPoints(sumPts(essay))} điểm).`,
        'Thí sinh trình bày lời giải chi tiết vào giấy làm bài.',
        sectionCount === 0
      )
    );
    sectionCount += 1;

    essay.forEach((q, idx) => {
      const ptsStr = fmtVnPoints(getQuestionPoints(q));
      const diffSuffix = showDiff ? ` — ${q.difficulty}` : '';
      out.push(
        buildQuestionStemParagraph(`Câu ${idx + 1} (${ptsStr} điểm${diffSuffix}). `, q.content)
      );
      out.push(...buildQuestionStemDiagramParagraphs(q));
      out.push(
        new Paragraph({
          text: '',
          spacing: { before: 0, after: 80, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
        })
      );
    });
  }

  return out;
}

export async function exportExamToDocx(
  exam: Exam,
  questions: Question[]
): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];

  // Standard Vietnamese THPT 2-column Exam Header
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: NO_TABLE_BORDERS,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 44, type: WidthType.PERCENTAGE },
              borders: NO_TABLE_BORDERS,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 20, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: 'TRƯỜNG THPT BÌNH LONG',
                      font: EXAM_FONT,
                      size: EXAM_SIZE,
                      bold: true,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 20, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: 'TỔ TOÁN',
                      font: EXAM_FONT,
                      size: EXAM_SIZE,
                      bold: true,
                      underline: {},
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 40, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: 'ĐỀ CHÍNH THỨC',
                      font: EXAM_FONT,
                      size: 24,
                      italics: true,
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 56, type: WidthType.PERCENTAGE },
              borders: NO_TABLE_BORDERS,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 20, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: exam.title.toUpperCase(),
                      font: EXAM_FONT,
                      size: EXAM_SIZE,
                      bold: true,
                      color: '1E3A8A',
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 20, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: `Môn: TOÁN ${exam.grade}`,
                      font: EXAM_FONT,
                      size: EXAM_SIZE,
                      bold: true,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 40, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: `Thời gian làm bài: ${exam.durationMinutes} phút (không kể thời gian phát đề)`,
                      font: EXAM_FONT,
                      size: 24,
                      italics: true,
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // Student info line with bottom divider
  children.push(
    new Paragraph({
      spacing: { before: 80, after: 160, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 6, color: '1E3A8A' },
      },
      children: [
        new TextRun({
          text: 'Họ, tên thí sinh: ...................................................................   Lớp: ...............   SBD: .................',
          font: EXAM_FONT,
          size: EXAM_SIZE,
        }),
      ],
    })
  );

  children.push(...buildFourPartExamParagraphs(questions, { showDifficultyTag: false }));

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 180, line: EXAM_LINE_SPACING, lineRule: LineRuleType.AUTO },
      children: [
        new TextRun({
          text: '------------- HẾT -------------',
          font: EXAM_FONT,
          size: EXAM_SIZE,
          bold: true,
          italics: true,
        }),
      ],
    })
  );

  children.push(
    makeParagraph('ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM CHI TIẾT', {
      bold: true,
      size: 28,
      color: '1E3A8A',
      alignment: AlignmentType.CENTER,
      spacingAfter: 140,
      pageBreakBefore: true,
    })
  );

  const mcq = questions.filter((q) => (q.questionType || 'mcq') === 'mcq');
  const tf = questions.filter((q) => q.questionType === 'true_false');
  const sa = questions.filter((q) => q.questionType === 'short_answer');
  const essay = questions.filter((q) => q.questionType === 'essay');
  const labels = ['A', 'B', 'C', 'D'];
  const tfLabels = ['a', 'b', 'c', 'd'];

  if (mcq.length > 0) {
    children.push(
      makeParagraph('PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn', {
        bold: true,
        size: EXAM_SIZE,
        color: '1E3A8A',
        spacingBefore: 60,
        spacingAfter: 80,
        keepNext: true,
      })
    );
    mcq.forEach((q, idx) => {
      children.push(
        makeParagraph(`Câu ${idx + 1}: Chọn ${labels[q.correctIndex] ?? 'A'}. ${q.explanation}`, {
          size: EXAM_SIZE,
          spacingAfter: 80,
        })
      );
      children.push(...buildQuestionDiagramParagraphs(q));
    });
  }

  if (tf.length > 0) {
    children.push(
      makeParagraph('PHẦN II. Câu trắc nghiệm đúng sai', {
        bold: true,
        size: EXAM_SIZE,
        color: '1E3A8A',
        spacingBefore: 120,
        spacingAfter: 80,
        keepNext: true,
      })
    );
    tf.forEach((q, idx) => {
      const keyStr = (q.trueFalseItems || [])
        .map((it, i) => `${tfLabels[i]}) ${it.isTrue ? 'Đúng' : 'Sai'}`)
        .join(' ; ');
      children.push(
        makeParagraph(`Câu ${idx + 1}: ${keyStr}. ${q.explanation}`, {
          size: EXAM_SIZE,
          spacingAfter: 80,
        })
      );
      children.push(...buildQuestionDiagramParagraphs(q));
    });
  }

  if (sa.length > 0) {
    children.push(
      makeParagraph('PHẦN III. Câu trắc nghiệm trả lời ngắn', {
        bold: true,
        size: EXAM_SIZE,
        color: '1E3A8A',
        spacingBefore: 120,
        spacingAfter: 80,
        keepNext: true,
      })
    );
    sa.forEach((q, idx) => {
      children.push(
        makeParagraph(`Câu ${idx + 1}: Đáp số ${q.shortAnswer || '—'}. ${q.explanation}`, {
          size: EXAM_SIZE,
          spacingAfter: 80,
        })
      );
      children.push(...buildQuestionDiagramParagraphs(q));
    });
  }

  if (essay.length > 0) {
    children.push(
      makeParagraph('PHẦN IV. Tự luận (Hướng dẫn chấm & Biểu điểm)', {
        bold: true,
        size: EXAM_SIZE,
        color: '1E3A8A',
        spacingBefore: 120,
        spacingAfter: 80,
        keepNext: true,
      })
    );
    essay.forEach((q, idx) => {
      children.push(
        makeParagraph(
          `Câu ${idx + 1} (${fmtVnPoints(getQuestionPoints(q))} điểm): ${q.explanation}`,
          { size: EXAM_SIZE, spacingAfter: 80 }
        )
      );
      children.push(...buildQuestionDiagramParagraphs(q));
    });
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: EXAM_FONT,
            size: EXAM_SIZE,
          },
          paragraph: {
            spacing: {
              line: EXAM_LINE_SPACING,
              lineRule: LineRuleType.AUTO,
            },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: { margin: { top: 1134, right: 1134, bottom: 1134, left: 1417 } },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}
