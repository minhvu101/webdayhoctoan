import crypto from 'crypto';
import {
  AlignmentType,
  BorderStyle,
  Document,
  LineRuleType,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type {
  DifficultyLevel,
  Exam,
  ExamShuffleMode,
  Question,
  ShuffledExamVariant,
  TrueFalseStatement,
} from '../src/types.ts';
import {
  buildFourPartExamParagraphs,
  buildQuestionDiagramParagraphs,
  exportExamToDocx,
  makeParagraph,
} from './exportWord.ts';

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

const DIFFICULTY_ORDER: DifficultyLevel[] = [
  'Nhận biết',
  'Thông hiểu',
  'Vận dụng',
  'Vận dụng cao',
];

function cryptoShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Guard: Do not permute A/B/C/D options if any option refers to relative letter
 * labels ("Cả A và B", "Tất cả các phương án trên", "Không có đáp án đúng"...).
 */
function hasPositionDependentOption(options: [string, string, string, string]): boolean {
  const pattern =
    /(tất cả|cả\s*(a|b|c|d|hai|ba)|đáp án\s*(a|b|c|d)|phương án\s*(a|b|c|d)|các ý trên|các câu trên|không có\s*(đáp án|phương án)\s*nào)/i;
  return options.some((opt) => pattern.test(opt));
}

function shuffleQuestionOptions(q: Question, shouldShuffleOptions: boolean): Question {
  const qType = q.questionType || 'mcq';

  if (qType === 'true_false') {
    const baseItems: [
      TrueFalseStatement,
      TrueFalseStatement,
      TrueFalseStatement,
      TrueFalseStatement,
    ] =
      Array.isArray(q.trueFalseItems) && q.trueFalseItems.length === 4
        ? [
            { ...q.trueFalseItems[0] },
            { ...q.trueFalseItems[1] },
            { ...q.trueFalseItems[2] },
            { ...q.trueFalseItems[3] },
          ]
        : [
            { text: q.options[0] || 'a', isTrue: true },
            { text: q.options[1] || 'b', isTrue: false },
            { text: q.options[2] || 'c', isTrue: true },
            { text: q.options[3] || 'd', isTrue: false },
          ];
    const finalItems = shouldShuffleOptions
      ? (cryptoShuffle(baseItems) as [
          TrueFalseStatement,
          TrueFalseStatement,
          TrueFalseStatement,
          TrueFalseStatement,
        ])
      : baseItems;
    return {
      ...q,
      questionType: 'true_false',
      trueFalseItems: finalItems,
      options: [finalItems[0].text, finalItems[1].text, finalItems[2].text, finalItems[3].text],
      correctIndex: 0,
    };
  }

  if (qType === 'short_answer' || qType === 'essay') {
    return { ...q, questionType: qType };
  }

  const safeCorrectIdx =
    typeof q.correctIndex === 'number' && q.correctIndex >= 0 && q.correctIndex <= 3
      ? q.correctIndex
      : 0;

  if (!shouldShuffleOptions || hasPositionDependentOption(q.options)) {
    return {
      ...q,
      questionType: 'mcq',
      options: [...q.options] as [string, string, string, string],
      correctIndex: safeCorrectIdx,
    };
  }

  const indexed = q.options.map((text, origIdx) => ({ text, origIdx }));
  const permuted = cryptoShuffle(indexed);
  const newCorrectIndex = permuted.findIndex((item) => item.origIdx === safeCorrectIdx);

  return {
    ...q,
    questionType: 'mcq',
    options: [
      permuted[0].text,
      permuted[1].text,
      permuted[2].text,
      permuted[3].text,
    ],
    correctIndex: newCorrectIndex >= 0 ? newCorrectIndex : 0,
  };
}

function orderAndShuffleQuestions(questions: Question[], mode: ExamShuffleMode): Question[] {
  if (mode === 'keep_order') {
    return [...questions];
  }
  if (mode === 'full_random') {
    return cryptoShuffle(questions);
  }
  // Default 'group_by_difficulty': shuffle within each difficulty tier (NB -> TH -> VD -> VDC)
  const buckets = new Map<string, Question[]>();
  for (const tier of DIFFICULTY_ORDER) {
    buckets.set(tier, []);
  }
  const extra: Question[] = [];
  for (const q of questions) {
    const bucket = buckets.get(q.difficulty);
    if (bucket) {
      bucket.push(q);
    } else {
      extra.push(q);
    }
  }
  const result: Question[] = [];
  for (const tier of DIFFICULTY_ORDER) {
    const list = buckets.get(tier);
    if (list && list.length > 0) {
      result.push(...cryptoShuffle(list));
    }
  }
  if (extra.length > 0) {
    result.push(...cryptoShuffle(extra));
  }
  return result;
}

function formatQuestionAnswerKey(q: Question): string {
  const qType = q.questionType || 'mcq';
  if (qType === 'true_false') {
    const items = q.trueFalseItems || [];
    return items.map((it) => (it.isTrue ? 'Đ' : 'S')).join('-') || 'Đ-S-Đ-S';
  }
  if (qType === 'short_answer') {
    return q.shortAnswer?.trim() || '—';
  }
  if (qType === 'essay') {
    return 'Tự luận';
  }
  return OPTION_LABELS[q.correctIndex] ?? 'A';
}

export function resolveExamCodes(params: {
  variantCount?: number;
  startCode?: number;
  customCodes?: string[];
}): string[] {
  if (Array.isArray(params.customCodes) && params.customCodes.length > 0) {
    const cleaned = params.customCodes
      .map((c) => String(c).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12))
      .filter(Boolean);
    const unique = Array.from(new Set(cleaned)).slice(0, 24);
    if (unique.length > 0) return unique;
  }

  const count = Math.min(24, Math.max(1, Math.floor(Number(params.variantCount) || 4)));
  const start = Math.min(9999, Math.max(1, Math.floor(Number(params.startCode) || 101)));
  return Array.from({ length: count }, (_, idx) => String(start + idx).padStart(3, '0'));
}

export function generateShuffledExamVariants(params: {
  questions: Question[];
  variantCount?: number;
  startCode?: number;
  customCodes?: string[];
  shuffleMode?: ExamShuffleMode;
  shuffleOptions?: boolean;
}): ShuffledExamVariant[] {
  const mode: ExamShuffleMode =
    params.shuffleMode === 'full_random' || params.shuffleMode === 'keep_order'
      ? params.shuffleMode
      : 'group_by_difficulty';
  const shouldShuffleOptions = params.shuffleOptions !== false;
  const codes = resolveExamCodes(params);

  // Partition into 4 official sections so shuffling NEVER mixes Phần I/II/III/IV
  const mcqPool = params.questions.filter((q) => (q.questionType || 'mcq') === 'mcq');
  const tfPool = params.questions.filter((q) => q.questionType === 'true_false');
  const saPool = params.questions.filter((q) => q.questionType === 'short_answer');
  const essayPool = params.questions.filter((q) => q.questionType === 'essay');
  const isMultiPart =
    [mcqPool.length, tfPool.length, saPool.length, essayPool.length].filter((n) => n > 0).length > 1;

  const seenFingerprints = new Set<string>();
  const variants: ShuffledExamVariant[] = [];

  for (const code of codes) {
    let shuffledQuestions: Question[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      const part1 = orderAndShuffleQuestions(mcqPool, mode).map((q) =>
        shuffleQuestionOptions(q, shouldShuffleOptions)
      );
      const part2 = orderAndShuffleQuestions(tfPool, mode).map((q) =>
        shuffleQuestionOptions(q, shouldShuffleOptions)
      );
      const part3 = orderAndShuffleQuestions(saPool, mode).map((q) =>
        shuffleQuestionOptions(q, false)
      );
      // Essay questions remain in canonical order under PHẦN IV
      const part4 = essayPool.map((q) => ({ ...q, questionType: 'essay' as const }));

      shuffledQuestions = [...part1, ...part2, ...part3, ...part4];
      const fingerprint = shuffledQuestions
        .map((q) => `${q.id}:${formatQuestionAnswerKey(q)}`)
        .join('|');
      if (!seenFingerprints.has(fingerprint) || params.questions.length <= 1) {
        seenFingerprints.add(fingerprint);
        break;
      }
    }

    const counters = { mcq: 0, true_false: 0, short_answer: 0, essay: 0 };
    const answerLabels = shuffledQuestions.map((q, idx) => {
      if (!isMultiPart) return `Câu ${idx + 1}`;
      const t = q.questionType || 'mcq';
      counters[t] += 1;
      if (t === 'mcq') return `I.${counters[t]}`;
      if (t === 'true_false') return `II.${counters[t]}`;
      if (t === 'short_answer') return `III.${counters[t]}`;
      return `IV.${counters[t]}`;
    });
    const answerKey = shuffledQuestions.map((q) => formatQuestionAnswerKey(q));

    variants.push({
      code,
      questions: shuffledQuestions,
      answerKey,
      answerLabels,
    });
  }

  return variants;
}

export async function exportExamVariantToDocx(
  exam: Exam,
  variant: ShuffledExamVariant,
  includeAnswerKey = false
): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];

  // Official Vietnamese THPT Exam Header Table
  children.push(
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
              width: { size: 46, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: 'SỞ GD&ĐT ĐỒNG NAI',
                      font: 'Times New Roman',
                      size: 22,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { line: 276, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: 'TRƯỜNG THPT BÌNH LONG',
                      font: 'Times New Roman',
                      size: 26,
                      bold: true,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 60, line: 276, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: 'ĐỀ CHÍNH THỨC',
                      font: 'Times New Roman',
                      size: 24,
                      italics: true,
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 54, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { line: 276, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: exam.title.toUpperCase(),
                      font: 'Times New Roman',
                      size: 26,
                      bold: true,
                      color: '1E3A8A',
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { line: 276, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: `Môn: TOÁN ${exam.grade}`,
                      font: 'Times New Roman',
                      size: 26,
                      bold: true,
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 60, line: 276, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: `Thời gian làm bài: ${exam.durationMinutes} phút (không kể thời gian phát đề)`,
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

  // Student info + Boxed Mã Đề
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.NONE },
        bottom: { style: BorderStyle.SINGLE, size: 6, color: '1E3A8A' },
        left: { style: BorderStyle.NONE },
        right: { style: BorderStyle.NONE },
        insideHorizontal: { style: BorderStyle.NONE },
        insideVertical: { style: BorderStyle.NONE },
      },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 74, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  spacing: { before: 80, after: 80, line: 276, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: 'Họ, tên thí sinh: ....................................................  Lớp: ..........  SBD: .............',
                      font: 'Times New Roman',
                      size: 26,
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 26, type: WidthType.PERCENTAGE },
              borders: {
                top: { style: BorderStyle.SINGLE, size: 10, color: '1E3A8A' },
                bottom: { style: BorderStyle.SINGLE, size: 10, color: '1E3A8A' },
                left: { style: BorderStyle.SINGLE, size: 10, color: '1E3A8A' },
                right: { style: BorderStyle.SINGLE, size: 10, color: '1E3A8A' },
              },
              shading: { type: ShadingType.CLEAR, fill: 'EFF6FF' },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 60, after: 60, line: 276, lineRule: LineRuleType.AUTO },
                  children: [
                    new TextRun({
                      text: `Mã đề thi: ${variant.code}`,
                      font: 'Times New Roman',
                      size: 26,
                      bold: true,
                      color: '1E3A8A',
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

  children.push(
    new Paragraph({
      text: '',
      spacing: { after: 120, line: 276, lineRule: LineRuleType.AUTO },
    })
  );

  // 4-part structured Questions with OMML MathType runs
  children.push(...buildFourPartExamParagraphs(variant.questions, { showDifficultyTag: false }));

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 120, line: 276, lineRule: LineRuleType.AUTO },
      children: [
        new TextRun({
          text: '------------- HẾT -------------',
          font: 'Times New Roman',
          size: 26,
          bold: true,
          italics: true,
        }),
      ],
    })
  );

  if (includeAnswerKey) {
    children.push(
      makeParagraph(`ĐÁP ÁN MÃ ĐỀ ${variant.code}`, {
        bold: true,
        size: 28,
        color: '1E3A8A',
        alignment: AlignmentType.CENTER,
        spacingAfter: 120,
        pageBreakBefore: true,
      })
    );
    const keyLines: string[] = [];
    for (let i = 0; i < variant.answerKey.length; i += 4) {
      const chunk = variant.answerKey
        .slice(i, i + 4)
        .map((ans, offset) => {
          const label = variant.answerLabels?.[i + offset] || `Câu ${i + offset + 1}`;
          return `${label}: ${ans}`;
        })
        .join('    |    ');
      keyLines.push(chunk);
    }
    keyLines.forEach((line) => {
      children.push(makeParagraph(line, { size: 26, spacingAfter: 60 }));
    });
    const objectiveWithVisuals = variant.questions
      .map((q, idx) => ({ q, label: variant.answerLabels?.[idx] || `Câu ${idx + 1}` }))
      .filter(
        ({ q }) =>
          q.questionType !== 'essay' &&
          Boolean(q.solutionVisualSpec || q.solutionImageDataUrl)
      );
    if (objectiveWithVisuals.length > 0) {
      children.push(
        makeParagraph('HÌNH MINH HỌA LỜI GIẢI PHẦN TRẮC NGHIỆM', {
          bold: true,
          size: 26,
          color: '1E3A8A',
          spacingBefore: 100,
          spacingAfter: 70,
        })
      );
      objectiveWithVisuals.forEach(({ q, label }) => {
        children.push(
          makeParagraph(`${label}: ${q.explanation}`, {
            size: 26,
            spacingAfter: 60,
          })
        );
        children.push(...buildQuestionDiagramParagraphs(q));
      });
    }
    const essayQs = variant.questions.filter((q) => q.questionType === 'essay');
    if (essayQs.length > 0) {
      children.push(
        makeParagraph('HƯỚNG DẪN CHẤM PHẦN TỰ LUẬN & HÌNH VẼ MINH HỌA', {
          bold: true,
          size: 26,
          color: '1E3A8A',
          spacingBefore: 100,
          spacingAfter: 70,
        })
      );
      essayQs.forEach((q, idx) => {
        children.push(
          makeParagraph(`Câu ${idx + 1} (${q.points ?? 1.5} điểm): ${q.explanation}`, {
            size: 26,
            spacingAfter: 70,
          })
        );
        children.push(...buildQuestionDiagramParagraphs(q));
      });
    }
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: 'Times New Roman',
            size: 26,
          },
          paragraph: {
            spacing: {
              line: 276,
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

export async function exportMasterAnswerKeyDocx(
  exam: Exam,
  variants: ShuffledExamVariant[],
  originalQuestions?: Question[]
): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: 'TRƯỜNG THPT BÌNH LONG — TỔ TOÁN',
          font: 'Times New Roman',
          size: 24,
          bold: true,
        }),
      ],
    })
  );
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: `BẢNG ĐÁP ÁN TỔNG HỢP (${variants.length} MÃ ĐỀ)`,
          font: 'Times New Roman',
          size: 28,
          bold: true,
          color: '1E3A8A',
        }),
      ],
    })
  );
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 180 },
      children: [
        new TextRun({
          text: `${exam.title} · Toán ${exam.grade} · ${exam.durationMinutes} phút`,
          font: 'Times New Roman',
          size: 23,
          italics: true,
        }),
      ],
    })
  );

  // Split variants into chunks of up to 8 columns per table so tables stay crisp on A4
  const maxColsPerTable = 8;
  const maxQ = Math.max(0, ...variants.map((v) => v.answerKey.length));

  for (let startIdx = 0; startIdx < variants.length; startIdx += maxColsPerTable) {
    const slice = variants.slice(startIdx, startIdx + maxColsPerTable);
    const headerCells = [
      new TableCell({
        shading: { type: ShadingType.CLEAR, fill: '1E3A8A' },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 60, after: 60 },
            children: [
              new TextRun({
                text: 'Câu',
                font: 'Times New Roman',
                size: 22,
                bold: true,
                color: 'FFFFFF',
              }),
            ],
          }),
        ],
      }),
      ...slice.map(
        (v) =>
          new TableCell({
            shading: { type: ShadingType.CLEAR, fill: '1E3A8A' },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 60, after: 60 },
                children: [
                  new TextRun({
                    text: `Mã ${v.code}`,
                    font: 'Times New Roman',
                    size: 22,
                    bold: true,
                    color: 'FFFFFF',
                  }),
                ],
              }),
            ],
          })
      ),
    ];

    const rows: TableRow[] = [new TableRow({ children: headerCells })];
    for (let qIdx = 0; qIdx < maxQ; qIdx++) {
      const fill = qIdx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
      const rowLabel = variants[0]?.answerLabels?.[qIdx] || String(qIdx + 1);
      rows.push(
        new TableRow({
          children: [
            new TableCell({
              shading: { type: ShadingType.CLEAR, fill },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 40, after: 40 },
                  children: [
                    new TextRun({
                      text: rowLabel,
                      font: 'Times New Roman',
                      size: 21,
                      bold: true,
                    }),
                  ],
                }),
              ],
            }),
            ...slice.map(
              (v) =>
                new TableCell({
                  shading: { type: ShadingType.CLEAR, fill },
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      spacing: { before: 40, after: 40 },
                      children: [
                        new TextRun({
                          text: v.answerKey[qIdx] ?? '—',
                          font: 'Times New Roman',
                          size: 21,
                          bold: true,
                          color: '1D4ED8',
                        }),
                      ],
                    }),
                  ],
                })
            ),
          ],
        })
      );
    }

    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows,
      })
    );
    children.push(new Paragraph({ text: '', spacing: { after: 160 } }));
  }

  // Optional detailed explanations for the original exam
  if (originalQuestions && originalQuestions.length > 0) {
    children.push(
      makeParagraph('HƯỚNG DẪN GIẢI & BIỂU ĐIỂM CHI TIẾT (ĐỀ GỐC)', {
        bold: true,
        size: 25,
        color: '1E3A8A',
        spacingAfter: 100,
      })
    );
    originalQuestions.forEach((q, idx) => {
      const ansSummary = formatQuestionAnswerKey(q);
      children.push(
        makeParagraph(`Câu ${idx + 1} (${q.difficulty}) — Đáp án ${ansSummary}: ${q.explanation}`, {
          size: 22,
          spacingAfter: 70,
        })
      );
      children.push(...buildQuestionDiagramParagraphs(q));
    });
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: { margin: { top: 900, right: 900, bottom: 900, left: 1134 } },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

function sanitizeExcelText(val: string): string {
  const s = String(val ?? '').trim();
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

export async function exportAnswerKeyExcel(
  exam: Exam,
  variants: ShuffledExamVariant[]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('BangDapAn');

  const maxQ = Math.max(0, ...variants.map((v) => v.answerKey.length));
  const titleRow = ws.addRow([
    sanitizeExcelText(`BẢNG ĐÁP ÁN TỔNG HỢP — ${exam.title} (Toán ${exam.grade})`),
  ]);
  titleRow.font = { name: 'Times New Roman', size: 13, bold: true, color: { argb: 'FF1E3A8A' } };
  ws.addRow([]);

  const headerRow = ws.addRow(['Câu', ...variants.map((v) => sanitizeExcelText(`Mã ${v.code}`))]);
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
  });

  for (let i = 0; i < maxQ; i++) {
    const label = variants[0]?.answerLabels?.[i] || String(i + 1);
    const row = ws.addRow([
      sanitizeExcelText(label),
      ...variants.map((v) => sanitizeExcelText(v.answerKey[i] ?? '')),
    ]);
    row.eachCell((cell, colNumber) => {
      cell.font = {
        name: 'Times New Roman',
        size: 11,
        bold: colNumber === 1,
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
        left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
        bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
        right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      };
    });
  }

  ws.columns.forEach((col, idx) => {
    col.width = idx === 0 ? 12 : 14;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function exportShuffledExamBundleZip(params: {
  exam: Exam;
  originalQuestions: Question[];
  variants: ShuffledExamVariant[];
  includeKeyInEachDocx?: boolean;
}): Promise<Buffer> {
  const zip = new JSZip();

  // 1. Original exam with full solutions
  const origDocx = await exportExamToDocx(params.exam, params.originalQuestions);
  zip.file('00_De_Goc_Kem_Loi_Giai.docx', origDocx);

  // 2. Combined Master Answer Key Word + Excel
  const masterKeyDocx = await exportMasterAnswerKeyDocx(
    params.exam,
    params.variants,
    params.originalQuestions
  );
  zip.file('00_Bang_Dap_An_Tong_Hop.docx', masterKeyDocx);

  const masterKeyExcel = await exportAnswerKeyExcel(params.exam, params.variants);
  zip.file('00_Bang_Dap_An_Excel.xlsx', masterKeyExcel);

  // 3. Individual printable Word files for every exam code
  for (const variant of params.variants) {
    const safeCode = variant.code.replace(/[^a-zA-Z0-9_-]/g, '') || '101';
    const variantDocx = await exportExamVariantToDocx(
      params.exam,
      variant,
      Boolean(params.includeKeyInEachDocx)
    );
    zip.file(`Ma_De_${safeCode}.docx`, variantDocx);
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
