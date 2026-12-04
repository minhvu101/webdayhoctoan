import { apiFetch } from './api.ts';
import { auth } from './firebase.ts';
import { saveFirestoreMaterial } from './firestoreStore.ts';
import type {
  Assignment,
  DigitalMaterial,
  Exam,
  GradeLevel,
  LessonPlanData,
  MaterialCategory,
  Question,
  SlideDeckData,
  User,
} from '../types.ts';

export type AutoDocKind = 'lesson-plan' | 'slides' | 'exam' | 'assignment' | 'questions';

export type DocSubTypeLabel =
  | 'Kế hoạch bài dạy'
  | 'Bài giảng PPTX'
  | 'Đề kiểm tra'
  | 'Bài tập ôn tập'
  | 'Bộ câu hỏi'
  | 'Tài liệu khác';

export interface AutoClassificationResult {
  grade: GradeLevel;
  chapter: string;
  category: MaterialCategory;
  docTypeLabel: DocSubTypeLabel;
  badgeTag: string;
  summaryPath: string;
}

function stripDiacritics(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

const CHAPTER_RULES: Record<GradeLevel, Array<{ chapter: string; keywords: string[] }>> = {
  '10': [
    {
      chapter: 'Chương 1: Mệnh đề và Tập hợp',
      keywords: ['menh de', 'tap hop', 'chuong 1', 'giao hop hieu'],
    },
    {
      chapter: 'Chương 2: Bất phương trình & Hệ BPT bậc nhất hai ẩn',
      keywords: ['bat phuong trinh', 'mien nghiem', 'chuong 2', 'he bat phuong trinh'],
    },
    {
      chapter: 'Chương 3: Hàm số bậc hai & Đồ thị',
      keywords: ['ham so bac hai', 'parabol', 'tam thuc bac hai', 'chuong 3', 'dinh parabol'],
    },
    {
      chapter: 'Chương 4: Hệ thức lượng trong tam giác',
      keywords: ['he thuc luong', 'dinh ly cosin', 'dinh ly sin', 'giai tam giac', 'chuong 4'],
    },
    {
      chapter: 'Chương 5: Vectơ trong mặt phẳng',
      keywords: ['vecto', 'tich vo huong', 'chuong 5'],
    },
    {
      chapter: 'Chương 6: Thống kê & Xác suất',
      keywords: ['thong ke', 'trung vi', 'tu phan vi', 'so gan dung', 'do lech chuan', 'chuong 6'],
    },
    {
      chapter: 'Chương 7: Phương pháp tọa độ trong mặt phẳng (Oxy)',
      keywords: ['oxy', 'phuong trinh duong thang', 'duong tron', 'elip', 'hypebol', 'ba duong conic', 'chuong 7'],
    },
    {
      chapter: 'Chương 8: Đại số tổ hợp',
      keywords: ['to hop', 'chinh hop', 'hoan vi', 'nhi thuc newton', 'xac suat co dien', 'chuong 8'],
    },
  ],
  '11': [
    {
      chapter: 'Chương 1: Hàm số lượng giác & Phương trình lượng giác',
      keywords: ['luong giac', 'phuong trinh luong giac', 'sin', 'cos', 'tan', 'chuong 1'],
    },
    {
      chapter: 'Chương 2: Dãy số, Cấp số cộng & Cấp số nhân',
      keywords: ['day so', 'cap so cong', 'cap so nhan', 'chuong 2'],
    },
    {
      chapter: 'Chương 3: Giới hạn & Hàm số liên tục',
      keywords: ['gioi han', 'lim', 'lien tuc', 'chuong 3'],
    },
    {
      chapter: 'Chương 4: Quan hệ song song & Vuông góc trong không gian',
      keywords: ['khong gian', 'song song', 'vuong goc', 'hinh chop', 'lang tru', 'khoang cach', 'chuong 4'],
    },
    {
      chapter: 'Chương 5: Hàm số mũ & Hàm số lôgarit',
      keywords: ['ham so mu', 'logarit', 'luy thua', 'phuong trinh mu', 'chuong 5'],
    },
    {
      chapter: 'Chương 6: Đạo hàm',
      keywords: ['dao ham', 'tiep tuyen', 'chuong 6'],
    },
    {
      chapter: 'Chương 7: Xác suất & Thống kê mẫu ghép nhóm',
      keywords: ['mau ghep nhom', 'bien co doc lap', 'quy tac cong', 'quy tac nhan', 'chuong 7'],
    },
  ],
  '12': [
    {
      chapter: 'Chương 1: Ứng dụng đạo hàm để khảo sát hàm số',
      keywords: ['don dieu', 'cuc tri', 'tiem can', 'gtln', 'gtnn', 'khao sat ham so', 'ung dung dao ham', 'chuong 1'],
    },
    {
      chapter: 'Chương 2: Vectơ & Hệ tọa độ trong không gian (Oxyz)',
      keywords: ['oxyz', 'toa do khong gian', 'mat phang', 'mat cau', 'duong thang trong khong gian', 'chuong 2'],
    },
    {
      chapter: 'Chương 3: Các số đặc trưng đo mức độ phân tán',
      keywords: ['phan tan', 'khoang bien thien', 'phuong sai', 'do lech chuan', 'chuong 3'],
    },
    {
      chapter: 'Chương 4: Nguyên hàm & Tích phân',
      keywords: ['nguyen ham', 'tich phan', 'dien tich hinh phang', 'the tich vat the', 'chuong 4'],
    },
    {
      chapter: 'Chương 5: Xác suất có điều kiện & Công thức Bayes',
      keywords: ['bayes', 'xac suat co dieu kien', 'xac suat toan phan', 'chuong 5'],
    },
  ],
};

export function inferGradeFromText(text: string, fallback: GradeLevel): GradeLevel {
  const norm = stripDiacritics(text);
  if (/(?:toan|lop|khoi)\s*10\b/.test(norm)) return '10';
  if (/(?:toan|lop|khoi)\s*11\b/.test(norm)) return '11';
  if (/(?:toan|lop|khoi)\s*12\b|\bthpt quoc gia\b|\btot nghiep\b/.test(norm)) return '12';
  return fallback;
}

export function classifyMathResource(params: {
  title: string;
  gradeHint: GradeLevel;
  kind: AutoDocKind;
  extraContext?: string;
}): AutoClassificationResult {
  const combinedText = `${params.title} ${params.extraContext || ''}`;
  const grade = inferGradeFromText(combinedText, params.gradeHint);
  const norm = stripDiacritics(combinedText);

  // Detect chapter by curriculum keywords
  let detectedChapter = '';
  for (const rule of CHAPTER_RULES[grade]) {
    if (rule.keywords.some((kw) => norm.includes(kw))) {
      detectedChapter = rule.chapter;
      break;
    }
  }

  if (!detectedChapter) {
    if (norm.includes('hoc ky 1') || norm.includes('hoc ki 1') || norm.includes('hk1')) {
      detectedChapter = `Ôn tập & Kiểm tra Học kỳ I (Toán ${grade})`;
    } else if (norm.includes('hoc ky 2') || norm.includes('hoc ki 2') || norm.includes('hk2')) {
      detectedChapter = `Ôn tập & Kiểm tra Học kỳ II (Toán ${grade})`;
    } else if (norm.includes('giua ky') || norm.includes('giua ki')) {
      detectedChapter = `Ôn tập & Kiểm tra Giữa kỳ (Toán ${grade})`;
    } else if (params.kind === 'exam') {
      detectedChapter = `Đề kiểm tra & Đề thi Toán ${grade}`;
    } else if (params.kind === 'assignment') {
      detectedChapter = `Chuyên đề bài tập ôn tập Toán ${grade}`;
    } else {
      detectedChapter = `Chuyên đề trọng tâm Toán ${grade}`;
    }
  }

  const kindMap: Record<
    AutoDocKind,
    { category: MaterialCategory; docTypeLabel: DocSubTypeLabel; badgeTag: string }
  > = {
    'lesson-plan': {
      category: 'Học liệu số',
      docTypeLabel: 'Kế hoạch bài dạy',
      badgeTag: '[Kế hoạch bài dạy 5512]',
    },
    slides: {
      category: 'Bài giảng số',
      docTypeLabel: 'Bài giảng PPTX',
      badgeTag: '[Bài giảng tương tác PPTX]',
    },
    exam: {
      category: 'Học liệu số',
      docTypeLabel: 'Đề kiểm tra',
      badgeTag: '[Đề kiểm tra & Đáp án]',
    },
    assignment: {
      category: 'Bài giảng tự học',
      docTypeLabel: 'Bài tập ôn tập',
      badgeTag: '[Bài tập ôn tập]',
    },
    questions: {
      category: 'Học liệu số',
      docTypeLabel: 'Bộ câu hỏi',
      badgeTag: '[Bộ câu hỏi trắc nghiệm]',
    },
  };

  const mapped = kindMap[params.kind];
  return {
    grade,
    chapter: detectedChapter,
    category: mapped.category,
    docTypeLabel: mapped.docTypeLabel,
    badgeTag: mapped.badgeTag,
    summaryPath: `Toán ${grade} · ${detectedChapter} · ${mapped.docTypeLabel}`,
  };
}

export function detectDocTypeFromMaterial(mat: Pick<DigitalMaterial, 'title' | 'description' | 'category' | 'slides'>): DocSubTypeLabel {
  const text = stripDiacritics(`${mat.title} ${mat.description}`);
  if (text.includes('[ke hoach bai day') || text.includes('ke hoach bai day') || text.includes('giao an')) {
    return 'Kế hoạch bài dạy';
  }
  if (
    text.includes('[bai giang tuong tac pptx]') ||
    text.includes('pptx') ||
    (Array.isArray(mat.slides) && mat.slides.length > 0) ||
    mat.category === 'Bài giảng số'
  ) {
    return 'Bài giảng PPTX';
  }
  if (text.includes('[de kiem tra') || text.includes('de kiem tra') || text.includes('de thi') || text.includes('ma tran')) {
    return 'Đề kiểm tra';
  }
  if (text.includes('[bo cau hoi') || text.includes('bo cau hoi')) {
    return 'Bộ câu hỏi';
  }
  if (text.includes('[bai tap on tap]') || text.includes('on tap') || mat.category === 'Bài giảng tự học') {
    return 'Bài tập ôn tập';
  }
  return 'Tài liệu khác';
}

export function formatLessonPlanToMarkdown(plan: LessonPlanData): string {
  const parts: string[] = [
    `## ${plan.title}`,
    `**Môn:** Toán ${plan.grade} · **Sách GK:** ${plan.textbook} · **Thời lượng:** ${plan.duration}`,
    `### I. Mục tiêu bài học`,
    `**1. Kiến thức:**\n${plan.objectives.knowledge.map((k) => `- ${k}`).join('\n')}`,
    `**2. Năng lực:**\n${plan.objectives.competencies.map((c) => `- ${c}`).join('\n')}`,
    `**3. Phẩm chất:**\n${plan.objectives.qualities.map((q) => `- ${q}`).join('\n')}`,
    `### II. Thiết bị dạy học & Học liệu\n${plan.equipment.map((e) => `- ${e}`).join('\n')}`,
    `### III. Tiến trình dạy học (Chuẩn CV 5512)`,
    ...plan.activities.map(
      (a) =>
        `#### ${a.name}\n- **Mục tiêu:** ${a.objective}\n- **Nội dung:** ${a.content}\n- **Sản phẩm:** ${a.product}\n- **Tổ chức thực hiện:** ${a.implementation}`
    ),
    `### IV. Hướng dẫn tự học ở nhà\n${plan.homework}`,
  ];
  return parts.join('\n\n').slice(0, 19500);
}

export function formatSlidesToMarkdown(deck: SlideDeckData): string {
  return deck.slides
    .map(
      (s) =>
        `### Slide ${s.slideNumber}: ${s.title}\n${s.bulletPoints.map((b) => `- ${b}`).join('\n')}${
          s.highlightCards && s.highlightCards.length > 0
            ? `\n${s.highlightCards
                .map((c) => `- **${c.tag ? `[${c.tag}] ` : ''}${c.heading}:** ${c.body}`)
                .join('\n')}`
            : ''
        }${s.mathFormula ? `\n$$${s.mathFormula}$$` : ''}${
          s.callout ? `\n> **Gợi mở tương tác:** ${s.callout}` : ''
        }${
          s.interactiveQuestion
            ? `\n**Câu hỏi tương tác:** ${s.interactiveQuestion.question}\n*Đáp án đúng:* ${
                s.interactiveQuestion.options[s.interactiveQuestion.correctIndex] || ''
              }`
            : ''
        }`
    )
    .join('\n\n')
    .slice(0, 19500);
}

function formatSingleQuestionMd(
  q: Pick<
    Question,
    'content' | 'options' | 'correctIndex' | 'explanation' | 'difficulty' | 'topic' | 'questionType' | 'trueFalseItems' | 'shortAnswer' | 'points'
  >,
  displayNum: number
): string {
  const qType = q.questionType || 'mcq';
  const ptTag = typeof q.points === 'number' && q.points > 0 ? ` · ${q.points} điểm` : '';
  const meta = `${q.difficulty}${q.topic ? ` · ${q.topic}` : ''}${ptTag}`;

  if (qType === 'true_false' && Array.isArray(q.trueFalseItems)) {
    const labels = ['a', 'b', 'c', 'd'];
    const items = q.trueFalseItems
      .map((item, i) => `  - **${labels[i]})** ${item.text} *(Đáp án: **${item.isTrue ? 'Đúng' : 'Sai'}**)*`)
      .join('\n');
    return `**Câu ${displayNum}** *(${meta})*: ${q.content}\n${items}\n- *Hướng dẫn giải:* ${q.explanation}`;
  }

  if (qType === 'short_answer') {
    return `**Câu ${displayNum}** *(${meta})*: ${q.content}\n- *Đáp số trả lời ngắn:* **${q.shortAnswer || '—'}**\n- *Hướng dẫn giải:* ${q.explanation}`;
  }

  if (qType === 'essay') {
    return `**Câu ${displayNum}** *(${meta})*: ${q.content}\n- *Hướng dẫn chấm & lời giải:* ${q.explanation}`;
  }

  const opts = q.options.map((opt, oIdx) => `  - **${['A', 'B', 'C', 'D'][oIdx]}.** ${opt}`).join('\n');
  return `**Câu ${displayNum}** *(${meta})*: ${q.content}\n${opts}\n- *Đáp án đúng:* **${['A', 'B', 'C', 'D'][q.correctIndex]}** — ${q.explanation}`;
}

export function formatExamToMarkdown(exam: Exam, questions: Question[]): string {
  const mcq = questions.filter((q) => (q.questionType || 'mcq') === 'mcq');
  const tf = questions.filter((q) => q.questionType === 'true_false');
  const sa = questions.filter((q) => q.questionType === 'short_answer');
  const essay = questions.filter((q) => q.questionType === 'essay');

  const header = `## ${exam.title}\n**Khối:** Toán ${exam.grade} · **Thời gian làm bài:** ${exam.durationMinutes} phút · **Tổng số câu:** ${questions.length} câu`;
  const sections: string[] = [header];

  const sumPts = (arr: Question[], fallbackEach: number) =>
    Number(arr.reduce((acc, q) => acc + (q.points ?? fallbackEach), 0).toFixed(2));

  if (mcq.length > 0) {
    sections.push(
      `### PHẦN I. Trắc nghiệm nhiều phương án lựa chọn (${mcq.length} câu — ${sumPts(mcq, 0.25)} điểm)\n\n` +
        mcq.map((q, idx) => formatSingleQuestionMd(q, idx + 1)).join('\n\n')
    );
  }
  if (tf.length > 0) {
    sections.push(
      `### PHẦN II. Trắc nghiệm Đúng / Sai (${tf.length} câu — ${sumPts(tf, 1.0)} điểm)\n\n` +
        tf.map((q, idx) => formatSingleQuestionMd(q, idx + 1)).join('\n\n')
    );
  }
  if (sa.length > 0) {
    sections.push(
      `### PHẦN III. Trắc nghiệm Trả lời ngắn (${sa.length} câu — ${sumPts(sa, 0.5)} điểm)\n\n` +
        sa.map((q, idx) => formatSingleQuestionMd(q, idx + 1)).join('\n\n')
    );
  }
  if (essay.length > 0) {
    sections.push(
      `### PHẦN IV. Tự luận (${essay.length} câu — ${sumPts(essay, 1.5)} điểm)\n\n` +
        essay.map((q, idx) => formatSingleQuestionMd(q, idx + 1)).join('\n\n')
    );
  }

  return sections.join('\n\n').slice(0, 19500);
}

export function formatAssignmentToMarkdown(assignment: Assignment, mcqQuestions: Question[]): string {
  const parts: string[] = [
    `## ${assignment.title}`,
    `**Lớp giao:** ${assignment.className} (Toán ${assignment.grade}) · **Hạn nộp:** ${assignment.dueDate}`,
    assignment.description,
  ];
  if (mcqQuestions.length > 0) {
    parts.push('### Phần I. Câu hỏi trắc nghiệm ôn tập');
    mcqQuestions.forEach((q, idx) => {
      parts.push(formatSingleQuestionMd(q, idx + 1));
    });
  }
  if (assignment.essayPrompts.length > 0) {
    parts.push('### Phần II. Bài tập tự luận rèn luyện');
    assignment.essayPrompts.forEach((ep, idx) => {
      parts.push(`**Bài ${idx + 1}** *(${ep.maxPoints} điểm)*: ${ep.prompt}`);
    });
  }
  return parts.join('\n\n').slice(0, 19500);
}

export function formatQuestionsToMarkdown(
  title: string,
  grade: GradeLevel,
  questions: Pick<
    Question,
    'content' | 'options' | 'correctIndex' | 'explanation' | 'difficulty' | 'topic' | 'questionType' | 'trueFalseItems' | 'shortAnswer' | 'points'
  >[]
): string {
  const header = `## ${title}\n**Khối:** Toán ${grade} · **Số lượng:** ${questions.length} câu hỏi`;
  const body = questions.map((q, idx) => formatSingleQuestionMd(q, idx + 1)).join('\n\n');
  return `${header}\n\n${body}`.slice(0, 19500);
}

export async function publishAutoClassifiedMaterial(params: {
  kind: AutoDocKind;
  title: string;
  gradeHint: GradeLevel;
  user: User | null;
  plan?: LessonPlanData;
  deck?: SlideDeckData;
  exam?: Exam;
  examQuestions?: Question[];
  assignment?: Assignment;
  assignmentMcqQuestions?: Question[];
  questions?: Pick<Question, 'content' | 'options' | 'correctIndex' | 'explanation' | 'difficulty' | 'topic' | 'chapter'>[];
  questionSourceLabel?: string;
}): Promise<{ material: DigitalMaterial; classification: AutoClassificationResult }> {
  const extraContext =
    params.plan?.activities.map((a) => a.name).join(' ') ||
    params.deck?.subtitle ||
    params.exam?.matrixSummary.map((m) => m.topic).join(' ') ||
    params.assignment?.description ||
    params.questions?.map((q) => `${q.chapter} ${q.topic}`).join(' ') ||
    '';

  const classification = classifyMathResource({
    title: params.title,
    gradeHint: params.gradeHint,
    kind: params.kind,
    extraContext,
  });

  let cleanTitle = params.title.trim();
  let description = '';
  let contentMarkdown = '';
  let durationMinutes = 45;
  let slides: SlideDeckData['slides'] | undefined;

  if (params.kind === 'lesson-plan' && params.plan) {
    cleanTitle = `KHBD: ${params.plan.title}`;
    description = `${classification.badgeTag} Giáo án chuẩn Công văn 5512 · ${params.plan.textbook} · ${params.plan.duration}.`;
    contentMarkdown = formatLessonPlanToMarkdown(params.plan);
    durationMinutes = 90;
  } else if (params.kind === 'slides' && params.deck) {
    cleanTitle = `Bài giảng PPTX: ${params.deck.topic}`;
    description = `${classification.badgeTag} ${params.deck.subtitle} (${params.deck.slides.length} slide tương tác).`;
    contentMarkdown = formatSlidesToMarkdown(params.deck);
    durationMinutes = Math.max(30, params.deck.slides.length * 2);
    let imageBudgetBytes = 350 * 1024;
    slides = params.deck.slides.slice(0, 30).map((s) => {
      const cleaned: SlideDeckData['slides'][number] = {
        slideNumber: s.slideNumber,
        layout: s.layout,
        title: s.title,
        bulletPoints: s.bulletPoints,
        speakerNotes: s.speakerNotes,
      };
      if (s.visualStyle) cleaned.visualStyle = s.visualStyle;
      if (s.highlightCards && s.highlightCards.length > 0) cleaned.highlightCards = s.highlightCards.slice(0, 4);
      if (s.callout) cleaned.callout = s.callout;
      if (s.mathFormula) cleaned.mathFormula = s.mathFormula;
      if (s.interactiveQuestion) cleaned.interactiveQuestion = s.interactiveQuestion;
      if (s.imageCaption) cleaned.imageCaption = s.imageCaption;
      if (s.visualSpec) cleaned.visualSpec = s.visualSpec;
      if (s.imageDataUrl && s.imageDataUrl.length <= imageBudgetBytes) {
        cleaned.imageDataUrl = s.imageDataUrl;
        imageBudgetBytes -= s.imageDataUrl.length;
      }
      return cleaned;
    });
  } else if (params.kind === 'exam' && params.exam) {
    const qs = params.examQuestions ?? [];
    cleanTitle = `Đề kiểm tra: ${params.exam.title}`;
    description = `${classification.badgeTag} Đề thi ${qs.length} câu trắc nghiệm (${params.exam.durationMinutes} phút) kèm đáp án & lời giải.`;
    contentMarkdown = formatExamToMarkdown(params.exam, qs);
    durationMinutes = Math.max(15, params.exam.durationMinutes);
  } else if (params.kind === 'assignment' && params.assignment) {
    const qs = params.assignmentMcqQuestions ?? [];
    cleanTitle = `Ôn tập: ${params.assignment.title}`;
    description = `${classification.badgeTag} ${params.assignment.description} (${qs.length} câu TN, ${params.assignment.essayPrompts.length} bài TL).`;
    contentMarkdown = formatAssignmentToMarkdown(params.assignment, qs);
    durationMinutes = 45;
  } else if (params.kind === 'questions' && params.questions) {
    const qs = params.questions;
    cleanTitle = `Bộ câu hỏi: ${params.title.trim()}`;
    description = `${classification.badgeTag} ${qs.length} câu hỏi trắc nghiệm Toán ${classification.grade}${
      params.questionSourceLabel ? ` (${params.questionSourceLabel})` : ''
    } kèm đáp án & hướng dẫn giải.`;
    contentMarkdown = formatQuestionsToMarkdown(params.title.trim(), classification.grade, qs);
    durationMinutes = Math.max(15, Math.min(90, qs.length * 2));
  }

  const safeTitle = cleanTitle.slice(0, 240);
  const safeChapter = classification.chapter.slice(0, 200);
  const safeDescription = description.slice(0, 1000);
  const safeMarkdown = (contentMarkdown || safeTitle).slice(0, 20000);

  if (auth.currentUser && params.user) {
    const material = await saveFirestoreMaterial({
      title: safeTitle,
      grade: classification.grade,
      chapter: safeChapter,
      category: classification.category,
      description: safeDescription,
      contentMarkdown: safeMarkdown,
      durationMinutes,
      slides,
      authorId: auth.currentUser.uid,
      authorName: params.user.name,
    });
    return { material, classification };
  }

  const res = await apiFetch<{ material: DigitalMaterial }>('/api/materials', {
    method: 'POST',
    body: JSON.stringify({
      title: safeTitle,
      grade: classification.grade,
      chapter: safeChapter,
      category: classification.category,
      description: safeDescription,
      contentMarkdown: safeMarkdown,
      durationMinutes,
      slides,
    }),
  });
  return { material: res.material, classification };
}
