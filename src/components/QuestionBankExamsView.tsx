import React, { useEffect, useState, useRef } from 'react';
import {
  Database,
  Plus,
  Upload,
  Sparkles,
  Download,
  CheckCircle2,
  Trash2,
  FileSpreadsheet,
  Play,
  Loader2,
  Search,
  FileText,
  X,
  Edit3,
  CheckSquare,
  Square,
  AlertCircle,
  KeyRound,
  LogIn,
  ArrowRight,
  Archive,
  Shuffle,
  Scissors,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
} from 'lucide-react';
import { apiFetch, downloadBinaryFile } from '../lib/api.ts';
import { publishAutoClassifiedMaterial } from '../lib/autoClassify.ts';
import { auth, isFirestoreQuotaCircuitOpen } from '../lib/firebase.ts';
import {
  deleteFirestoreExam,
  deleteFirestoreQuestion,
  listFirestoreExams,
  listFirestoreQuestions,
  saveFirestoreExam,
  saveFirestoreExamAttempt,
  saveFirestoreQuestion,
  updateFirestoreQuestionVisuals,
} from '../lib/firestoreStore.ts';
import { prepareQuestionsWithDiagramPngs } from '../lib/mathDiagramSvg.ts';
import {
  insertMathSnippetAtCursor,
  normalizeMathDelimiters,
  parsePastedSingleQuestion,
} from '../lib/smartQuestionParser.ts';
import { isShortAnswerMatch } from '../lib/examGrading.ts';
import { computeMcqOptionColumns, stripLeadingOptionPrefix } from '../lib/examLayout.ts';
import { ExamPaperPreviewModal } from './ExamPaperPreviewModal.tsx';
import { ExamShuffleModal } from './ExamShuffleModal.tsx';
import { EssayAttachmentGallery, EssayWorkUploader } from './EssayWorkUploader.tsx';
import { MathDiagramPreview, type VisualStyleCategory } from './MathDiagramPreview.tsx';
import { MathFormulaInput } from './MathFormulaInput.tsx';
import { MathSymbolToolbar } from './MathSymbolToolbar.tsx';
import { MathText } from './MathText.tsx';
import { StorageCleanupModal, type CleanupScope } from './StorageCleanupModal.tsx';
import { TrueFalseTable } from './TrueFalseTable.tsx';
import { useToast } from './ToastProvider.tsx';
import type {
  DifficultyLevel,
  EssayAttachment,
  Exam,
  ExamAttempt,
  GradeLevel,
  MatrixRow,
  MatrixSubItem,
  Question,
  QuestionType,
  ReferenceDocumentInput,
  SlideVisualSpec,
  TrueFalseStatement,
  User,
} from '../types.ts';

interface QuestionBankExamsViewProps {
  user: User | null;
  onOpenAuth: (mode: 'login' | 'register', role?: 'teacher' | 'student') => void;
  onOpenMaterials?: () => void;
  initialExamId?: string | null;
  onConsumedInitialExam?: () => void;
}

type TabKey = 'bank' | 'matrix' | 'practice';

const QUESTION_TYPE_META: Record<
  QuestionType,
  {
    partLabel: string;
    shortLabel: string;
    fullLabel: string;
    defaultPoints: number;
    badgeCls: string;
  }
> = {
  mcq: {
    partLabel: 'Phần I',
    shortLabel: 'Trắc nghiệm 4 chọn 1',
    fullLabel: 'Phần I · Trắc nghiệm nhiều lựa chọn',
    defaultPoints: 0.25,
    badgeCls: 'bg-blue-100 text-blue-800 border-blue-200',
  },
  true_false: {
    partLabel: 'Phần II',
    shortLabel: 'Đúng / Sai (4 ý)',
    fullLabel: 'Phần II · Trắc nghiệm Đúng/Sai (4 ý)',
    defaultPoints: 1.0,
    badgeCls: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  },
  short_answer: {
    partLabel: 'Phần III',
    shortLabel: 'Trả lời ngắn (TLN)',
    fullLabel: 'Phần III · Trắc nghiệm Trả lời ngắn',
    defaultPoints: 0.5,
    badgeCls: 'bg-teal-100 text-teal-800 border-teal-200',
  },
  essay: {
    partLabel: 'Phần IV',
    shortLabel: 'Tự luận',
    fullLabel: 'Phần IV · Tự luận',
    defaultPoints: 1.5,
    badgeCls: 'bg-amber-100 text-amber-900 border-amber-200',
  },
};

interface MatrixPresetTemplate {
  id: string;
  label: string;
  badge: string;
  title: string;
  grade: GradeLevel;
  duration: number;
  rows: MatrixRow[];
}

const DIFFICULTY_SELECT_CLS: Record<DifficultyLevel, string> = {
  'Nhận biết': 'border-sky-200 bg-sky-50 text-sky-900',
  'Thông hiểu': 'border-indigo-200 bg-indigo-50 text-indigo-900',
  'Vận dụng': 'border-amber-200 bg-amber-50 text-amber-900',
  'Vận dụng cao': 'border-rose-200 bg-rose-50 text-rose-900',
};

function createDefaultTfSubItems(topic: string): MatrixSubItem[] {
  const shortTopic = topic.trim() || 'Chuyên đề';
  return [
    { label: 'Ý a', content: `Nhận biết khái niệm / tính chất cơ bản — ${shortTopic}`, difficulty: 'Nhận biết' },
    { label: 'Ý b', content: `Xác định yếu tố cơ bản từ giả thiết — ${shortTopic}`, difficulty: 'Nhận biết' },
    { label: 'Ý c', content: `Biến đổi / tính toán thông hiểu — ${shortTopic}`, difficulty: 'Thông hiểu' },
    { label: 'Ý d', content: `Vận dụng tổng hợp / bài toán thực tế — ${shortTopic}`, difficulty: 'Vận dụng' },
  ];
}

function createDefaultEssaySubItems(
  topic: string,
  pointsPerQuestion: number,
  difficulty: DifficultyLevel
): MatrixSubItem[] {
  const shortTopic = topic.trim() || 'Chuyên đề';
  const pts = Number.isFinite(pointsPerQuestion) && pointsPerQuestion > 0 ? pointsPerQuestion : 1.0;
  if (pts >= 1.5) {
    const p1 = Number((pts * 0.4).toFixed(2));
    const p2 = Number((pts - p1).toFixed(2));
    return [
      {
        label: 'Ý a',
        content: `Thiết lập / chứng minh yêu cầu cơ bản — ${shortTopic}`,
        difficulty: difficulty === 'Vận dụng cao' ? 'Vận dụng' : 'Thông hiểu',
        points: p1,
      },
      {
        label: 'Ý b',
        content: `Giải quyết yêu cầu vận dụng / mở rộng — ${shortTopic}`,
        difficulty,
        points: p2,
      },
    ];
  }
  return [
    {
      label: 'Ý a',
      content: `Trình bày lời giải chi tiết — ${shortTopic}`,
      difficulty,
      points: Number(pts.toFixed(2)),
    },
  ];
}

function summarizeSubItemsLevels(subItems: MatrixSubItem[]): string {
  const counts: Record<'NB' | 'TH' | 'VD' | 'VDC', number> = { NB: 0, TH: 0, VD: 0, VDC: 0 };
  for (const si of subItems) {
    if (si.difficulty === 'Nhận biết') counts.NB++;
    else if (si.difficulty === 'Thông hiểu') counts.TH++;
    else if (si.difficulty === 'Vận dụng') counts.VD++;
    else counts.VDC++;
  }
  return (['NB', 'TH', 'VD', 'VDC'] as const)
    .filter((k) => counts[k] > 0)
    .map((k) => `${counts[k]} ${k}`)
    .join(' · ');
}

function getExpandableIndices(rows: MatrixRow[]): Set<number> {
  const next = new Set<number>();
  rows.forEach((r, i) => {
    const t = r.questionType || 'mcq';
    if (t === 'true_false' || t === 'essay') {
      next.add(i);
    }
  });
  return next;
}

const MATRIX_PRESETS: MatrixPresetTemplate[] = [
  {
    id: 'ck_toan10',
    label: 'Cuối kỳ Toán 10 (4 phần · 10đ)',
    badge: '12 TN · 2 Đ/S · 4 TLN · Tự luận 3đ',
    title: 'Đề kiểm tra cuối kỳ Toán 10 (Cấu trúc 4 phần chuẩn 2025)',
    grade: '10',
    duration: 90,
    rows: [
      { topic: 'Hàm số bậc hai & Dấu tam thức bậc hai', grade: '10', difficulty: 'Nhận biết', questionType: 'mcq', count: 4, pointsPerQuestion: 0.25 },
      { topic: 'Phương pháp tọa độ trong mặt phẳng Oxy', grade: '10', difficulty: 'Thông hiểu', questionType: 'mcq', count: 4, pointsPerQuestion: 0.25 },
      { topic: 'Đại số tổ hợp & Xác suất cổ điển', grade: '10', difficulty: 'Thông hiểu', questionType: 'mcq', count: 4, pointsPerQuestion: 0.25 },
      {
        topic: 'Hàm số bậc hai & Bất phương trình bậc hai',
        grade: '10',
        difficulty: 'Thông hiểu',
        questionType: 'true_false',
        count: 1,
        pointsPerQuestion: 1.0,
        subItems: [
          { label: 'Ý a', content: 'Xác định tọa độ đỉnh và trục đối xứng của parabol', difficulty: 'Nhận biết' },
          { label: 'Ý b', content: 'Nhận biết khoảng đồng biến, nghịch biến của hàm số bậc hai', difficulty: 'Nhận biết' },
          { label: 'Ý c', content: 'Xét dấu tam thức bậc hai và giải bất phương trình bậc hai', difficulty: 'Thông hiểu' },
          { label: 'Ý d', content: 'Tìm điều kiện tham số m để tam thức luôn dương trên R', difficulty: 'Vận dụng' },
        ],
      },
      {
        topic: 'Đường thẳng & Đường tròn trong mặt phẳng Oxy',
        grade: '10',
        difficulty: 'Vận dụng',
        questionType: 'true_false',
        count: 1,
        pointsPerQuestion: 1.0,
        subItems: [
          { label: 'Ý a', content: 'Xác định vectơ pháp tuyến của đường thẳng và tâm đường tròn', difficulty: 'Nhận biết' },
          { label: 'Ý b', content: 'Kiểm tra vị trí tương đối giữa hai đường thẳng', difficulty: 'Thông hiểu' },
          { label: 'Ý c', content: 'Tính khoảng cách từ tâm đường tròn đến đường thẳng', difficulty: 'Thông hiểu' },
          { label: 'Ý d', content: 'Lập phương trình tiếp tuyến của đường tròn thỏa mãn điều kiện', difficulty: 'Vận dụng' },
        ],
      },
      { topic: 'Đại số tổ hợp & Nhị thức Newton', grade: '10', difficulty: 'Thông hiểu', questionType: 'short_answer', count: 2, pointsPerQuestion: 0.5 },
      { topic: 'Tọa độ Oxy & Xác suất cổ điển', grade: '10', difficulty: 'Vận dụng', questionType: 'short_answer', count: 2, pointsPerQuestion: 0.5 },
      {
        topic: 'Bất phương trình bậc hai & Ứng dụng thực tế',
        grade: '10',
        difficulty: 'Vận dụng',
        questionType: 'essay',
        count: 1,
        pointsPerQuestion: 1.5,
        subItems: [
          { label: 'Ý a', content: 'Giải bất phương trình bậc hai và biểu diễn tập nghiệm', difficulty: 'Thông hiểu', points: 0.5 },
          { label: 'Ý b', content: 'Bài toán tối ưu thực tế ứng dụng hàm số bậc hai', difficulty: 'Vận dụng', points: 1.0 },
        ],
      },
      {
        topic: 'Phương trình đường thẳng, đường tròn & Xác suất',
        grade: '10',
        difficulty: 'Vận dụng cao',
        questionType: 'essay',
        count: 1,
        pointsPerQuestion: 1.5,
        subItems: [
          { label: 'Ý a', content: 'Viết phương trình đường tròn đi qua các điểm cho trước', difficulty: 'Thông hiểu', points: 0.75 },
          { label: 'Ý b', content: 'Tính xác suất biến cố kết hợp bằng quy tắc đếm', difficulty: 'Vận dụng cao', points: 0.75 },
        ],
      },
    ],
  },
  {
    id: 'ck_toan11',
    label: 'Cuối kỳ Toán 11 (4 phần · 10đ)',
    badge: '12 TN · 2 Đ/S · 4 TLN · Tự luận 3đ',
    title: 'Đề kiểm tra cuối kỳ Toán 11 (Cấu trúc 4 phần chuẩn 2025)',
    grade: '11',
    duration: 90,
    rows: [
      { topic: 'Hàm số mũ & Hàm số lôgarit', grade: '11', difficulty: 'Nhận biết', questionType: 'mcq', count: 4, pointsPerQuestion: 0.25 },
      { topic: 'Đạo hàm & Các quy tắc tính đạo hàm', grade: '11', difficulty: 'Thông hiểu', questionType: 'mcq', count: 4, pointsPerQuestion: 0.25 },
      { topic: 'Quan hệ vuông góc trong không gian & Xác suất', grade: '11', difficulty: 'Thông hiểu', questionType: 'mcq', count: 4, pointsPerQuestion: 0.25 },
      {
        topic: 'Phương trình, Bất phương trình mũ & lôgarit',
        grade: '11',
        difficulty: 'Thông hiểu',
        questionType: 'true_false',
        count: 1,
        pointsPerQuestion: 1.0,
        subItems: [
          { label: 'Ý a', content: 'Tìm tập xác định của hàm số lôgarit', difficulty: 'Nhận biết' },
          { label: 'Ý b', content: 'Nhận diện tính đơn điệu của hàm số mũ', difficulty: 'Nhận biết' },
          { label: 'Ý c', content: 'Giải phương trình mũ/lôgarit cơ bản', difficulty: 'Thông hiểu' },
          { label: 'Ý d', content: 'Giải bất phương trình lôgarit và đếm nghiệm nguyên', difficulty: 'Vận dụng' },
        ],
      },
      {
        topic: 'Đạo hàm & Ý nghĩa hình học của đạo hàm',
        grade: '11',
        difficulty: 'Vận dụng',
        questionType: 'true_false',
        count: 1,
        pointsPerQuestion: 1.0,
        subItems: [
          { label: 'Ý a', content: 'Tính đạo hàm cấp một của hàm đa thức / phân thức', difficulty: 'Nhận biết' },
          { label: 'Ý b', content: 'Tính hệ số góc tiếp tuyến tại điểm có hoành độ cho trước', difficulty: 'Thông hiểu' },
          { label: 'Ý c', content: 'Viết phương trình tiếp tuyến của đồ thị hàm số', difficulty: 'Thông hiểu' },
          { label: 'Ý d', content: 'Ứng dụng đạo hàm tính vận tốc / gia tốc trong thực tế', difficulty: 'Vận dụng' },
        ],
      },
      { topic: 'Các quy tắc tính xác suất', grade: '11', difficulty: 'Thông hiểu', questionType: 'short_answer', count: 2, pointsPerQuestion: 0.5 },
      { topic: 'Góc và Khoảng cách trong không gian', grade: '11', difficulty: 'Vận dụng', questionType: 'short_answer', count: 2, pointsPerQuestion: 0.5 },
      {
        topic: 'Đạo hàm, Tiếp tuyến & Bài toán thực tế',
        grade: '11',
        difficulty: 'Vận dụng',
        questionType: 'essay',
        count: 1,
        pointsPerQuestion: 1.5,
        subItems: [
          { label: 'Ý a', content: 'Tính đạo hàm và giải bất phương trình đạo hàm', difficulty: 'Thông hiểu', points: 0.75 },
          { label: 'Ý b', content: 'Viết phương trình tiếp tuyến song song / vuông góc đường thẳng cho trước', difficulty: 'Vận dụng', points: 0.75 },
        ],
      },
      {
        topic: 'Hình học không gian: Vuông góc, Góc và Khoảng cách',
        grade: '11',
        difficulty: 'Vận dụng cao',
        questionType: 'essay',
        count: 1,
        pointsPerQuestion: 1.5,
        subItems: [
          { label: 'Ý a', content: 'Chứng minh đường thẳng vuông góc với mặt phẳng', difficulty: 'Thông hiểu', points: 0.5 },
          { label: 'Ý b', content: 'Tính góc giữa đường thẳng và mặt phẳng hoặc góc nhị diện', difficulty: 'Vận dụng', points: 0.5 },
          { label: 'Ý c', content: 'Tính khoảng cách từ điểm đến mặt phẳng / giữa hai đường chéo nhau', difficulty: 'Vận dụng cao', points: 0.5 },
        ],
      },
    ],
  },
  {
    id: 'thptqg_toan12',
    label: 'Chuẩn THPT QG Toán 12 (3 phần · 10đ)',
    badge: '12 TN · 4 Đ/S · 6 TLN',
    title: 'Đề thi thử Tốt nghiệp THPT Toán 12 (Cấu trúc Bộ GD&ĐT 2025)',
    grade: '12',
    duration: 90,
    rows: [
      { topic: 'Ứng dụng đạo hàm để khảo sát hàm số', grade: '12', difficulty: 'Nhận biết', questionType: 'mcq', count: 4, pointsPerQuestion: 0.25 },
      { topic: 'Nguyên hàm - Tích phân', grade: '12', difficulty: 'Thông hiểu', questionType: 'mcq', count: 4, pointsPerQuestion: 0.25 },
      { topic: 'Phương pháp tọa độ Oxyz & Thống kê', grade: '12', difficulty: 'Thông hiểu', questionType: 'mcq', count: 4, pointsPerQuestion: 0.25 },
      {
        topic: 'Khảo sát sự biến thiên & Đồ thị hàm số',
        grade: '12',
        difficulty: 'Thông hiểu',
        questionType: 'true_false',
        count: 1,
        pointsPerQuestion: 1.0,
        subItems: [
          { label: 'Ý a', content: 'Tính đạo hàm và tìm tập xác định của hàm số', difficulty: 'Nhận biết' },
          { label: 'Ý b', content: 'Xác định khoảng đồng biến, nghịch biến và điểm cực trị', difficulty: 'Nhận biết' },
          { label: 'Ý c', content: 'Tìm đường tiệm cận đứng, ngang hoặc xiên của đồ thị', difficulty: 'Thông hiểu' },
          { label: 'Ý d', content: 'Tìm giá trị lớn nhất / nhỏ nhất hoặc biện luận số nghiệm', difficulty: 'Vận dụng' },
        ],
      },
      {
        topic: 'Ứng dụng tích phân tính diện tích, thể tích',
        grade: '12',
        difficulty: 'Vận dụng',
        questionType: 'true_false',
        count: 1,
        pointsPerQuestion: 1.0,
        subItems: [
          { label: 'Ý a', content: 'Tìm nguyên hàm cơ bản của hàm số cho trước', difficulty: 'Nhận biết' },
          { label: 'Ý b', content: 'Tính tích phân xác định trên đoạn cho trước', difficulty: 'Thông hiểu' },
          { label: 'Ý c', content: 'Tính diện tích hình phẳng giới hạn bởi các đường cong', difficulty: 'Thông hiểu' },
          { label: 'Ý d', content: 'Tính thể tích khối tròn xoay / bài toán chuyển động thực tế', difficulty: 'Vận dụng' },
        ],
      },
      {
        topic: 'Phương pháp tọa độ trong không gian Oxyz',
        grade: '12',
        difficulty: 'Vận dụng',
        questionType: 'true_false',
        count: 1,
        pointsPerQuestion: 1.0,
        subItems: [
          { label: 'Ý a', content: 'Xác định tọa độ vectơ pháp tuyến mặt phẳng / chỉ phương đường thẳng', difficulty: 'Nhận biết' },
          { label: 'Ý b', content: 'Viết phương trình mặt phẳng hoặc mặt cầu qua điểm cho trước', difficulty: 'Thông hiểu' },
          { label: 'Ý c', content: 'Tính góc hoặc khoảng cách trong không gian Oxyz', difficulty: 'Thông hiểu' },
          { label: 'Ý d', content: 'Bài toán cực trị hình học tọa độ Oxyz gắn bối cảnh thực tế', difficulty: 'Vận dụng' },
        ],
      },
      {
        topic: 'Xác suất có điều kiện & Công thức Bayes',
        grade: '12',
        difficulty: 'Vận dụng',
        questionType: 'true_false',
        count: 1,
        pointsPerQuestion: 1.0,
        subItems: [
          { label: 'Ý a', content: 'Nhận biết xác suất các biến cố cơ bản từ giả thiết', difficulty: 'Nhận biết' },
          { label: 'Ý b', content: 'Tính xác suất có điều kiện P(A|B)', difficulty: 'Thông hiểu' },
          { label: 'Ý c', content: 'Áp dụng công thức xác suất toàn phần', difficulty: 'Thông hiểu' },
          { label: 'Ý d', content: 'Áp dụng công thức Bayes trong bài toán chẩn đoán / kiểm định', difficulty: 'Vận dụng' },
        ],
      },
      { topic: 'Ứng dụng đạo hàm giải bài toán tối ưu thực tế', grade: '12', difficulty: 'Vận dụng', questionType: 'short_answer', count: 2, pointsPerQuestion: 0.5 },
      { topic: 'Ứng dụng tích phân trong thực tế', grade: '12', difficulty: 'Vận dụng', questionType: 'short_answer', count: 2, pointsPerQuestion: 0.5 },
      { topic: 'Hình học tọa độ Oxyz & Xác suất Bayes', grade: '12', difficulty: 'Vận dụng cao', questionType: 'short_answer', count: 2, pointsPerQuestion: 0.5 },
    ],
  },
];

function fmtVnNum(val: number): string {
  return String(Number(val.toFixed(2))).replace('.', ',');
}

function isShortAnsMatch(userVal: unknown, expected?: string): boolean {
  return isShortAnswerMatch(userVal, expected);
}

interface StagedQuestionItem {
  tempId: string;
  selected: boolean;
  isEditing: boolean;
  grade: GradeLevel;
  chapter: string;
  topic: string;
  difficulty: DifficultyLevel;
  content: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  source: string;
}

interface UploadedFileItem extends ReferenceDocumentInput {
  size: number;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(((reader.result as string) || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error(`Không thể đọc tệp ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const QuestionBankExamsView: React.FC<QuestionBankExamsViewProps> = ({
  user,
  onOpenAuth,
  onOpenMaterials,
  initialExamId,
  onConsumedInitialExam,
}) => {
  const [tab, setTab] = useState<TabKey>(initialExamId ? 'practice' : 'bank');
  const [questions, setQuestions] = useState<Question[]>([]);
  const [exams, setExams] = useState<(Exam & { questions?: Question[] })[]>([]);
  const [gradeFilter, setGradeFilter] = useState('all');
  const [diffFilter, setDiffFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState<'all' | QuestionType>('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Teacher: Create manual question -> auto-saved to bank
  const [showCreateQ, setShowCreateQ] = useState(false);
  const [qType, setQType] = useState<QuestionType>('mcq');
  const [qGrade, setQGrade] = useState<GradeLevel>('10');
  const [qChapter, setQChapter] = useState('Hàm số bậc hai & Đồ thị');
  const [qTopic, setQTopic] = useState('Hàm số bậc hai');
  const [qDiff, setQDiff] = useState<DifficultyLevel>('Thông hiểu');
  const [qPoints, setQPoints] = useState<number>(0.25);
  const [qContent, setQContent] = useState('');
  const [qOpts, setQOpts] = useState<[string, string, string, string]>(['', '', '', '']);
  const [qCorrect, setQCorrect] = useState(0);
  const [qTfItems, setQTfItems] = useState<
    [TrueFalseStatement, TrueFalseStatement, TrueFalseStatement, TrueFalseStatement]
  >([
    { text: '', isTrue: true },
    { text: '', isTrue: false },
    { text: '', isTrue: true },
    { text: '', isTrue: false },
  ]);
  const [qShortAnswer, setQShortAnswer] = useState('');
  const [qExplain, setQExplain] = useState('');
  const [activeMathField, setActiveMathField] = useState<
    'content' | 'opt0' | 'opt1' | 'opt2' | 'opt3' | 'shortAnswer' | 'explain'
  >('content');
  const [showLivePreview, setShowLivePreview] = useState(true);
  const qContentRef = useRef<HTMLTextAreaElement>(null);
  const qOptRefs = useRef<Array<HTMLInputElement | null>>([null, null, null, null]);
  const qShortRef = useRef<HTMLInputElement>(null);
  const qExplainRef = useRef<HTMLTextAreaElement>(null);
  const [qVisualSpec, setQVisualSpec] = useState<SlideVisualSpec | undefined>(undefined);
  const [qImageDataUrl, setQImageDataUrl] = useState<string | undefined>(undefined);
  const [qSolutionVisualSpec, setQSolutionVisualSpec] = useState<SlideVisualSpec | undefined>(undefined);
  const [qSolutionImageDataUrl, setQSolutionImageDataUrl] = useState<string | undefined>(undefined);
  const [qDraftGeneratingVisual, setQDraftGeneratingVisual] = useState<'question' | 'solution' | 'both' | null>(null);

  // Teacher: AI generate questions into bank
  const [aiCount, setAiCount] = useState(3);
  const [aiLoading, setAiLoading] = useState(false);

  // Teacher: Past THPT Exam & Math Resource Importer (PDF, Word, Image, Text + Answer Key)
  const [examFiles, setExamFiles] = useState<UploadedFileItem[]>([]);
  const [answerKeyFiles, setAnswerKeyFiles] = useState<UploadedFileItem[]>([]);
  const [answerKeyText, setAnswerKeyText] = useState('');
  const [importSourceLabel, setImportSourceLabel] = useState('');
  const [importText, setImportText] = useState('');
  const [importLoading, setImportLoading] = useState(false);
  const [showAnswerKeyBox, setShowAnswerKeyBox] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);
  const answerKeyFileRef = useRef<HTMLInputElement>(null);

  // Staging Review Modal before committing extracted questions to bank
  const [stagedQuestions, setStagedQuestions] = useState<StagedQuestionItem[]>([]);
  const [stagingSourceLabel, setStagingSourceLabel] = useState('');
  const [showStagingModal, setShowStagingModal] = useState(false);
  const [stagingDiffFilter, setStagingDiffFilter] = useState('all');
  const [savingBatch, setSavingBatch] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ done: number; total: number } | null>(null);

  // Teacher: Exam Matrix Builder (defaults to official 4-part Grade 10 Final Exam 10pts)
  const [examTitle, setExamTitle] = useState(MATRIX_PRESETS[0].title);
  const [examGrade, setExamGrade] = useState<GradeLevel>(MATRIX_PRESETS[0].grade);
  const [examDuration, setExamDuration] = useState(MATRIX_PRESETS[0].duration);
  const [matrixRows, setMatrixRows] = useState<MatrixRow[]>(MATRIX_PRESETS[0].rows);
  const [expandedMatrixRows, setExpandedMatrixRows] = useState<Set<number>>(() =>
    getExpandableIndices(MATRIX_PRESETS[0].rows)
  );
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [matrixProgress, setMatrixProgress] = useState<{ done: number; total: number } | null>(null);
  const [matrixStatusNote, setMatrixStatusNote] = useState<string | null>(null);
  const matrixCheckpointRef = useRef<{
    signature: string;
    prep: {
      matchedCount: number;
      matchedWithIndex: Array<{ question: Question; rowIndex: number }>;
      missingSlots: Array<MatrixRow & { rowIndex: number }>;
    };
    batches: Array<Array<MatrixRow & { rowIndex: number }>>;
    completedByBatch: Record<number, Array<{ question: Question; rowIndex: number }>>;
  } | null>(null);
  const [strictMatrixMode, setStrictMatrixMode] = useState(false);
  const [includeVisuals, setIncludeVisuals] = useState(true);
  const [generatingVisualIds, setGeneratingVisualIds] = useState<Set<string>>(new Set());
  const [batchDrawingEssays, setBatchDrawingEssays] = useState(false);
  const [uploadedMatrixMeta, setUploadedMatrixMeta] = useState<{
    fileName: string;
    summaryNote?: string;
    tableCount?: number;
  } | null>(null);
  const [showPasteMatrixBox, setShowPasteMatrixBox] = useState(false);
  const [pastedMatrixText, setPastedMatrixText] = useState('');
  const [autoPublishExam, setAutoPublishExam] = useState(true);
  const [autoOpenShuffleAfterMatrix, setAutoOpenShuffleAfterMatrix] = useState(true);
  const [autoPublishQuestions, setAutoPublishQuestions] = useState(true);
  const [publishedExamPath, setPublishedExamPath] = useState<string | null>(null);
  const matrixFileRef = useRef<HTMLInputElement>(null);
  const { showToast } = useToast();

  // Practice Exam Taking (supports MCQ number, TF boolean[4], Short Answer string, Essay string + uploaded files)
  const [activeExam, setActiveExam] = useState<(Exam & { questions?: Question[] }) | null>(null);
  const [answers, setAnswers] = useState<Record<string, number | string | Array<boolean | null>>>({});
  const [essayAttachments, setEssayAttachments] = useState<Record<string, EssayAttachment[]>>({});
  const [examSubmitBlockingMsg, setExamSubmitBlockingMsg] = useState('');
  const [submittedResult, setSubmittedResult] = useState<{
    attempt: ExamAttempt;
    questions: Question[];
  } | null>(null);

  // Storage Cleanup & Archival Manager state
  const [allQuestionsPool, setAllQuestionsPool] = useState<Question[]>([]);
  const [cloudQuestionIds, setCloudQuestionIds] = useState<Set<string>>(new Set());
  const [cloudExamIds, setCloudExamIds] = useState<Set<string>>(new Set());
  const [showCleanupModal, setShowCleanupModal] = useState(false);
  const [cleanupDefaultScope, setCleanupDefaultScope] = useState<CleanupScope>('questions');
  const [confirmDeleteExamId, setConfirmDeleteExamId] = useState<string | null>(null);
  const [shuffleTarget, setShuffleTarget] = useState<{
    exam: Exam;
    questions: Question[];
  } | null>(null);
  const [previewPaperTarget, setPreviewPaperTarget] = useState<{
    exam: Exam;
    questions: Question[];
  } | null>(null);
  const [lastCreatedExamBundle, setLastCreatedExamBundle] = useState<{
    exam: Exam;
    questions: Question[];
  } | null>(null);

  const isTeacher = user?.role === 'teacher';
  const showTeacherBankTools = user?.role !== 'student';
  const isAdmin =
    auth.currentUser?.email === 'minhvu101@gmail.com' || user?.email === 'minhvu101@gmail.com';

  const loadData = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (gradeFilter !== 'all') params.set('grade', gradeFilter);
      if (diffFilter !== 'all') params.set('difficulty', diffFilter);
      if (search.trim()) params.set('q', search.trim());
      const hasFilters = params.toString().length > 0;

      let apiQuestions: Question[] = [];
      let apiAllQuestions: Question[] = [];
      let apiExams: (Exam & { questions?: Question[] })[] = [];
      let apiLoadError: string | null = null;

      try {
        if (hasFilters) {
          const [qRes, exRes, allApiQRes] = await Promise.all([
            apiFetch<{ questions: Question[] }>(`/api/questions?${params.toString()}`),
            apiFetch<{ exams: (Exam & { questions?: Question[] })[] }>('/api/exams'),
            apiFetch<{ questions: Question[] }>('/api/questions'),
          ]);
          apiQuestions = qRes.questions;
          apiExams = exRes.exams;
          apiAllQuestions = allApiQRes.questions;
        } else {
          const [qRes, exRes] = await Promise.all([
            apiFetch<{ questions: Question[] }>('/api/questions'),
            apiFetch<{ exams: (Exam & { questions?: Question[] })[] }>('/api/exams'),
          ]);
          apiQuestions = qRes.questions;
          apiAllQuestions = qRes.questions;
          apiExams = exRes.exams;
        }
      } catch (err) {
        apiLoadError = err instanceof Error ? err.message : 'Không tải được dữ liệu từ máy chủ.';
      }

      let mergedQuestions = [...apiQuestions];
      let allPool = [...apiAllQuestions];
      let mergedExams = [...apiExams];
      const nextCloudQIds = new Set<string>();
      const nextCloudExIds = new Set<string>();

      const seedExamIds = new Set(['exam_12_gk1']);
      const seedQuestionIds = new Set([
        'q_12_01',
        'q_12_02',
        'q_12_03',
        'q_12_04',
        'q_12_05',
        'q_11_01',
        'q_11_02',
        'q_10_01',
      ]);
      const apiHasRealQuestions = apiAllQuestions.some((q) => !seedQuestionIds.has(q.id));
      const apiHasRealExams = apiExams.some((ex) => !seedExamIds.has(ex.id));

      if (
        auth.currentUser &&
        !isFirestoreQuotaCircuitOpen() &&
        (!apiHasRealQuestions || !apiHasRealExams)
      ) {
        try {
          const [fsAllQuestions, fsExams] = await Promise.all([
            !apiHasRealQuestions ? listFirestoreQuestions() : Promise.resolve([]),
            !apiHasRealExams ? listFirestoreExams() : Promise.resolve([]),
          ]);

          fsAllQuestions.forEach((q) => nextCloudQIds.add(q.id));
          fsExams.forEach((e) => nextCloudExIds.add(e.id));

          const fsSorted = [...fsAllQuestions].sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt)
          );
          const fsFiltered = fsSorted.filter((item) => {
            if (gradeFilter !== 'all' && item.grade !== gradeFilter) return false;
            if (diffFilter !== 'all' && item.difficulty !== diffFilter) return false;
            if (search.trim()) {
              const s = search.trim().toLowerCase();
              return (
                item.content.toLowerCase().includes(s) ||
                item.topic.toLowerCase().includes(s) ||
                item.chapter.toLowerCase().includes(s) ||
                (item.source || '').toLowerCase().includes(s)
              );
            }
            return true;
          });

          const seenQ = new Set(fsFiltered.map((q) => q.id));
          mergedQuestions = [...fsFiltered, ...mergedQuestions.filter((q) => !seenQ.has(q.id))];

          const seenPool = new Set(fsSorted.map((q) => q.id));
          allPool = [...fsSorted, ...allPool.filter((q) => !seenPool.has(q.id))];

          const qMap = new Map(allPool.map((q) => [q.id, q]));
          const enrichedFsExams = [...fsExams]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map((ex) => ({
              ...ex,
              questions: ex.questionIds
                .map((id) => qMap.get(id))
                .filter((q): q is Question => Boolean(q)),
            }));

          const seenEx = new Set(enrichedFsExams.map((e) => e.id));
          mergedExams = [...enrichedFsExams, ...mergedExams.filter((e) => !seenEx.has(e.id))];

          // Silently mirror real exams & questions from Firestore into Supabase so Phòng Thi Trực Tuyến sees them instantly
          if (isTeacher && (fsExams.length > 0 || fsAllQuestions.length > 0)) {
            const existingApiQIds = new Set(apiAllQuestions.map((q) => q.id));
            const existingApiExIds = new Set(apiExams.map((ex) => ex.id));
            const missingExams = fsExams.filter((ex) => !existingApiExIds.has(ex.id));
            const missingQuestions = fsAllQuestions.filter((q) => !existingApiQIds.has(q.id));
            if (missingExams.length > 0 || missingQuestions.length > 0) {
              void apiFetch('/api/exams/sync-batch', {
                method: 'POST',
                body: JSON.stringify({
                  exams: missingExams,
                  questions: missingQuestions,
                }),
              }).catch(() => undefined);
            }
          }
        } catch {
          // Non-fatal: continue with API pool
        }
      }

      setCloudQuestionIds(nextCloudQIds);
      setCloudExamIds(nextCloudExIds);
      setAllQuestionsPool(allPool);
      setQuestions(mergedQuestions);
      setExams(mergedExams);

      if (apiLoadError && mergedQuestions.length === 0 && mergedExams.length === 0) {
        setError(apiLoadError);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [gradeFilter, diffFilter, user?.id]);

  const handleSwitchQType = (nextType: QuestionType) => {
    setQType(nextType);
    setQPoints(QUESTION_TYPE_META[nextType].defaultPoints);
    setActiveMathField('content');
  };

  const handleSaveManualQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isTeacher) {
      onOpenAuth('login', 'teacher');
      return;
    }
    setError('');
    setNotice('');
    try {
      const normalizedTf:
        | [TrueFalseStatement, TrueFalseStatement, TrueFalseStatement, TrueFalseStatement]
        | undefined =
        qType === 'true_false'
          ? [
              { text: qTfItems[0].text.trim() || 'Mệnh đề a', isTrue: qTfItems[0].isTrue },
              { text: qTfItems[1].text.trim() || 'Mệnh đề b', isTrue: qTfItems[1].isTrue },
              { text: qTfItems[2].text.trim() || 'Mệnh đề c', isTrue: qTfItems[2].isTrue },
              { text: qTfItems[3].text.trim() || 'Mệnh đề d', isTrue: qTfItems[3].isTrue },
            ]
          : undefined;

      const safeOptions: [string, string, string, string] =
        qType === 'true_false' && normalizedTf
          ? [normalizedTf[0].text, normalizedTf[1].text, normalizedTf[2].text, normalizedTf[3].text]
          : qType === 'mcq'
            ? [
                qOpts[0].trim() || 'A',
                qOpts[1].trim() || 'B',
                qOpts[2].trim() || 'C',
                qOpts[3].trim() || 'D',
              ]
            : ['', '', '', ''];

      const basePayload = {
        grade: qGrade,
        chapter: qChapter.trim() || 'Chuyên đề Toán THPT',
        topic: qTopic.trim() || 'Tổng hợp',
        difficulty: qDiff,
        questionType: qType,
        content: qContent.trim(),
        options: safeOptions,
        correctIndex: qType === 'mcq' ? qCorrect : 0,
        ...(normalizedTf ? { trueFalseItems: normalizedTf } : {}),
        ...(qType === 'short_answer' ? { shortAnswer: qShortAnswer.trim() } : {}),
        points: qPoints > 0 ? qPoints : QUESTION_TYPE_META[qType].defaultPoints,
        explanation: qExplain.trim() || 'Đáp án chuẩn theo chương trình Toán THPT.',
        ...(qVisualSpec ? { visualSpec: qVisualSpec } : {}),
        ...(qImageDataUrl ? { imageDataUrl: qImageDataUrl } : {}),
        ...(qSolutionVisualSpec ? { solutionVisualSpec: qSolutionVisualSpec } : {}),
        ...(qSolutionImageDataUrl ? { solutionImageDataUrl: qSolutionImageDataUrl } : {}),
      };

      if (auth.currentUser && user) {
        await saveFirestoreQuestion({
          ...basePayload,
          createdBy: auth.currentUser.uid,
          createdByName: user.name,
          source: 'Giáo viên tạo trực tiếp trên web (Cloud)',
        });
      } else {
        await apiFetch('/api/questions', {
          method: 'POST',
          body: JSON.stringify(basePayload),
        });
      }

      if (autoPublishQuestions) {
        try {
          const published = await publishAutoClassifiedMaterial({
            kind: 'questions',
            title: basePayload.topic || basePayload.chapter,
            gradeHint: qGrade,
            user,
            questions: [basePayload],
            questionSourceLabel: 'Giáo viên biên soạn',
          });
          showToast({
            variant: 'success',
            title: 'Đã lưu vào Kho học liệu',
            description:
              'Bộ câu hỏi đã được lưu thành công vào Kho học liệu và tự động phân loại theo cấu trúc hệ thống.',
            classification: published.classification,
            actionLabel: onOpenMaterials ? 'Xem trong Kho học liệu' : undefined,
            onAction: onOpenMaterials,
          });
        } catch {
          // Non-fatal: question is already saved to question bank
        }
      }

      setShowCreateQ(false);
      setQContent('');
      setQOpts(['', '', '', '']);
      setQTfItems([
        { text: '', isTrue: true },
        { text: '', isTrue: false },
        { text: '', isTrue: true },
        { text: '', isTrue: false },
      ]);
      setQShortAnswer('');
      setQExplain('');
      setQVisualSpec(undefined);
      setQImageDataUrl(undefined);
      setQSolutionVisualSpec(undefined);
      setQSolutionImageDataUrl(undefined);
      setNotice(
        `Đã tạo câu hỏi (${QUESTION_TYPE_META[qType].shortLabel}) và cập nhật trực tiếp vào Ngân hàng câu hỏi!`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi lưu câu hỏi.');
    }
  };

  const activeMathFieldLabel =
    activeMathField === 'content'
      ? 'Đề bài'
      : activeMathField === 'explain'
        ? qType === 'essay'
          ? 'Lời giải & Biểu điểm'
          : 'Lời giải'
        : activeMathField === 'shortAnswer'
          ? 'Đáp số trả lời ngắn'
          : qType === 'true_false'
            ? `Mệnh đề ${(['a)', 'b)', 'c)', 'd)'] as const)[Number(activeMathField.slice(3))]}`
            : `Đáp án ${(['A', 'B', 'C', 'D'] as const)[Number(activeMathField.slice(3))]}`;

  const handleInsertMathSymbol = (templateWithMarker: string) => {
    const getFieldTarget = (): {
      el: HTMLTextAreaElement | HTMLInputElement | null;
      value: string;
      setValue: (next: string) => void;
    } => {
      if (activeMathField === 'content') {
        return { el: qContentRef.current, value: qContent, setValue: setQContent };
      }
      if (activeMathField === 'explain') {
        return { el: qExplainRef.current, value: qExplain, setValue: setQExplain };
      }
      if (activeMathField === 'shortAnswer') {
        return { el: qShortRef.current, value: qShortAnswer, setValue: setQShortAnswer };
      }
      const idx = Number(activeMathField.slice(3));
      if (qType === 'true_false') {
        return {
          el: qOptRefs.current[idx] ?? null,
          value: qTfItems[idx]?.text ?? '',
          setValue: (nextVal: string) => {
            setQTfItems((prev) => {
              const copy = [...prev] as [
                TrueFalseStatement,
                TrueFalseStatement,
                TrueFalseStatement,
                TrueFalseStatement,
              ];
              copy[idx] = { ...copy[idx], text: nextVal };
              return copy;
            });
          },
        };
      }
      return {
        el: qOptRefs.current[idx] ?? null,
        value: qOpts[idx] ?? '',
        setValue: (nextVal: string) => {
          setQOpts((prev) => {
            const copy = [...prev] as [string, string, string, string];
            copy[idx] = nextVal;
            return copy;
          });
        },
      };
    };

    const target = getFieldTarget();
    const start = target.el?.selectionStart ?? target.value.length;
    const end = target.el?.selectionEnd ?? target.value.length;
    const { nextValue, nextCursor } = insertMathSnippetAtCursor(
      target.value,
      start,
      end,
      templateWithMarker
    );

    target.setValue(nextValue);
    requestAnimationFrame(() => {
      if (target.el) {
        target.el.focus();
        target.el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const applyParsedSingleQuestion = (rawText: string, notifyIfNoSplit: boolean): boolean => {
    const parsed = parsePastedSingleQuestion(rawText);
    if (!parsed) {
      if (notifyIfNoSplit) {
        showToast({
          variant: 'info',
          title: 'Chưa thấy đủ 4 đáp án A, B, C, D',
          description:
            'Thầy/cô hãy dán nội dung có đủ các mục A., B., C., D. (hoặc A), B), C), D)) để hệ thống tự tách xuống 4 ô đáp án.',
        });
      }
      return false;
    }

    if (parsed.didSplit) {
      setQContent(parsed.content);
      setQOpts(parsed.options);
      if (parsed.correctIndex !== null) {
        setQCorrect(parsed.correctIndex);
      }
      if (parsed.explanation) {
        setQExplain(parsed.explanation);
      }

      const extras: string[] = [];
      if (parsed.correctIndex !== null) {
        extras.push(`đã chọn đáp án đúng ${(['A', 'B', 'C', 'D'] as const)[parsed.correctIndex]}`);
      }
      if (parsed.explanation) {
        extras.push('đã tách lời giải');
      }

      showToast({
        variant: 'success',
        title: 'Đã tự tách câu hỏi & 4 đáp án A, B, C, D',
        description:
          extras.length > 0
            ? `Nội dung đã phân bổ tự động xuống các ô (${extras.join(', ')}).`
            : 'Thầy/cô chỉ cần tích chọn đáp án đúng rồi bấm Lưu vào Ngân hàng.',
      });
      return true;
    }

    if (notifyIfNoSplit) {
      setQContent(parsed.content);
      if (parsed.explanation) setQExplain(parsed.explanation);
      showToast({
        variant: 'info',
        title: 'Đã chuẩn hóa ký hiệu công thức',
        description: 'Chưa tìm thấy đủ 4 mục A., B., C., D. để tách tự động.',
      });
    }
    return false;
  };

  const handleQuestionPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (!pasted) return;

    const parsed = parsePastedSingleQuestion(pasted);
    if (parsed?.didSplit) {
      e.preventDefault();
      applyParsedSingleQuestion(pasted, false);
      return;
    }

    // If pasted text contains MathType TeX delimiters \(...\) or \[...\], normalize to $...$
    const normalized = normalizeMathDelimiters(pasted);
    if (normalized !== pasted) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? qContent.length;
      const end = el.selectionEnd ?? qContent.length;
      const nextValue = qContent.slice(0, start) + normalized + qContent.slice(end);
      setQContent(nextValue);
      const nextPos = start + normalized.length;
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      });
    }
  };

  const handleOptionOrExplainPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    currentVal: string,
    setVal: (next: string) => void
  ) => {
    const pasted = e.clipboardData.getData('text');
    if (!pasted) return;
    const normalized = normalizeMathDelimiters(pasted);
    if (normalized !== pasted) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? currentVal.length;
      const end = el.selectionEnd ?? currentVal.length;
      const nextValue = currentVal.slice(0, start) + normalized + currentVal.slice(end);
      setVal(nextValue);
      const nextPos = start + normalized.length;
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      });
    }
  };

  const handleManualAutoSplit = () => {
    if (!qContent.trim()) {
      showToast({
        variant: 'info',
        title: 'Ô nội dung đang trống',
        description: 'Hãy dán một câu hỏi gồm đề bài và các đáp án A. B. C. D. vào ô nội dung trước.',
      });
      return;
    }
    applyParsedSingleQuestion(qContent, true);
  };

  const handleAIGenerateQuestions = async () => {
    if (!isTeacher) {
      onOpenAuth('login', 'teacher');
      return;
    }
    setAiLoading(true);
    setError('');
    setNotice('');
    try {
      const useCloud = Boolean(auth.currentUser && user);
      const res = await apiFetch<{ questions: Question[] }>('/api/ai/generate-questions', {
        method: 'POST',
        body: JSON.stringify({
          grade: qGrade,
          chapter: qChapter,
          topic: qTopic,
          difficulty: qDiff,
          count: aiCount,
          questionType: qType,
          pointsPerQuestion: qPoints,
          saveToBank: !useCloud,
          includeVisuals,
        }),
      });
      if (useCloud && auth.currentUser && user) {
        for (const g of res.questions) {
          await saveFirestoreQuestion({
            grade: g.grade,
            chapter: g.chapter,
            topic: g.topic,
            difficulty: g.difficulty,
            questionType: g.questionType || qType,
            content: g.content,
            options: g.options,
            correctIndex: g.correctIndex,
            trueFalseItems: g.trueFalseItems,
            shortAnswer: g.shortAnswer,
            points: g.points,
            explanation: g.explanation,
            visualSpec: g.visualSpec,
            imageDataUrl: g.imageDataUrl,
            solutionVisualSpec: g.solutionVisualSpec,
            solutionImageDataUrl: g.solutionImageDataUrl,
            createdBy: auth.currentUser.uid,
            createdByName: user.name,
            source: 'AI biên soạn & cập nhật ngân hàng (Cloud)',
          });
        }
      }
      if (autoPublishQuestions && res.questions.length > 0) {
        try {
          const published = await publishAutoClassifiedMaterial({
            kind: 'questions',
            title: `${qTopic.trim() || qChapter.trim() || 'Chuyên đề Toán'} (${res.questions.length} câu ${QUESTION_TYPE_META[qType].shortLabel})`,
            gradeHint: qGrade,
            user,
            questions: res.questions,
            questionSourceLabel: 'AI biên soạn',
          });
          showToast({
            variant: 'success',
            title: 'Đã lưu vào Kho học liệu',
            description: `${res.questions.length} câu hỏi AI đã được lưu thành công vào Kho học liệu và tự động phân loại theo cấu trúc hệ thống.`,
            classification: published.classification,
            actionLabel: onOpenMaterials ? 'Xem trong Kho học liệu' : undefined,
            onAction: onOpenMaterials,
          });
        } catch {
          // Non-fatal: questions are already saved to bank
        }
      }
      setNotice(
        `AI đã tạo ${res.questions.length} câu hỏi (${QUESTION_TYPE_META[qType].shortLabel}) và tự động lưu vào Ngân hàng câu hỏi!`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi AI tạo câu hỏi.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSelectExamFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    if (selected.length === 0) return;
    setError('');
    try {
      const next: UploadedFileItem[] = [];
      for (const file of selected.slice(0, 5 - examFiles.length)) {
        if (file.name.toLowerCase().endsWith('.doc') && !file.name.toLowerCase().endsWith('.docx')) {
          setError(`Tệp "${file.name}" ở định dạng .doc cũ. Thầy/cô hãy lưu lại thành .docx hoặc .pdf rồi tải lên.`);
          continue;
        }
        if (file.size > 20 * 1024 * 1024) {
          setError(`Tệp "${file.name}" vượt quá 20 MB. Vui lòng nén nhỏ hoặc tách bớt trang.`);
          continue;
        }
        const contentBase64 = await readFileAsBase64(file);
        next.push({
          fileName: file.name,
          mimeType: file.type || '',
          contentBase64,
          size: file.size,
        });
      }
      if (next.length > 0) {
        setExamFiles((prev) => [...prev, ...next].slice(0, 5));
        if (!importSourceLabel.trim()) {
          const cleanName = next[0].fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
          setImportSourceLabel(cleanName);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đọc tệp đã chọn.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSelectAnswerKeyFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    if (selected.length === 0) return;
    setError('');
    try {
      const next: UploadedFileItem[] = [];
      for (const file of selected.slice(0, 2 - answerKeyFiles.length)) {
        if (file.size > 15 * 1024 * 1024) {
          setError(`File đáp án "${file.name}" vượt quá 15 MB.`);
          continue;
        }
        const contentBase64 = await readFileAsBase64(file);
        next.push({
          fileName: file.name,
          mimeType: file.type || '',
          contentBase64,
          size: file.size,
        });
      }
      if (next.length > 0) {
        setAnswerKeyFiles((prev) => [...prev, ...next].slice(0, 2));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đọc file đáp án.');
    } finally {
      e.target.value = '';
    }
  };

  const handleExtractExamForReview = async () => {
    if (!isTeacher) {
      onOpenAuth('login', 'teacher');
      return;
    }
    if (examFiles.length === 0 && !importText.trim()) {
      setError('Thầy/cô vui lòng chọn ít nhất 1 file đề thi (PDF, Word, Ảnh...) hoặc dán văn bản câu hỏi.');
      return;
    }
    setImportLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{
        importedCount: number;
        questions: Question[];
        sourceLabel?: string;
      }>('/api/questions/import', {
        method: 'POST',
        body: JSON.stringify({
          referenceDocs: examFiles.map(({ fileName, mimeType, contentBase64 }) => ({
            fileName,
            mimeType,
            contentBase64,
          })),
          answerKeyDocs: answerKeyFiles.map(({ fileName, mimeType, contentBase64 }) => ({
            fileName,
            mimeType,
            contentBase64,
          })),
          answerKeyText: answerKeyText.trim() || undefined,
          rawText: importText.trim() || undefined,
          defaultGrade: qGrade,
          defaultChapter: qChapter.trim() || undefined,
          defaultTopic: qTopic.trim() || undefined,
          sourceLabel: importSourceLabel.trim() || undefined,
          saveToBank: false,
        }),
      });

      const resolvedSource =
        importSourceLabel.trim() || res.sourceLabel || 'Đề thi / Tài liệu tải lên';
      const staged: StagedQuestionItem[] = res.questions.map((pq, idx) => ({
        tempId: `staged_${Date.now()}_${idx}`,
        selected: true,
        isEditing: false,
        grade: pq.grade,
        chapter: pq.chapter,
        topic: pq.topic,
        difficulty: pq.difficulty,
        content: pq.content,
        options: pq.options,
        correctIndex: pq.correctIndex,
        explanation: pq.explanation,
        source: resolvedSource,
      }));

      setStagedQuestions(staged);
      setStagingSourceLabel(resolvedSource);
      setStagingDiffFilter('all');
      setShowStagingModal(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi phân tích đề thi / tài liệu.');
    } finally {
      setImportLoading(false);
    }
  };

  const handleCommitStagedQuestions = async () => {
    if (!isTeacher) {
      onOpenAuth('login', 'teacher');
      return;
    }
    const toSave = stagedQuestions.filter((q) => q.selected && q.content.trim());
    if (toSave.length === 0) {
      setError('Thầy/cô vui lòng chọn ít nhất 1 câu hỏi để lưu vào Ngân hàng.');
      return;
    }

    setSavingBatch(true);
    setSaveProgress({ done: 0, total: toSave.length });
    setError('');
    setNotice('');

    try {
      const finalSource = stagingSourceLabel.trim() || 'Đề thi / Tài liệu tải lên';
      if (auth.currentUser && user) {
        const CHUNK_SIZE = 10;
        let done = 0;
        for (let i = 0; i < toSave.length; i += CHUNK_SIZE) {
          const batch = toSave.slice(i, i + CHUNK_SIZE);
          await Promise.all(
            batch.map((item) =>
              saveFirestoreQuestion({
                grade: item.grade,
                chapter: item.chapter.trim() || 'Chuyên đề Toán THPT',
                topic: item.topic.trim() || 'Tổng hợp',
                difficulty: item.difficulty,
                content: item.content.trim(),
                options: item.options,
                correctIndex: item.correctIndex,
                explanation: item.explanation.trim() || 'Đáp án chuẩn theo chương trình Toán THPT.',
                createdBy: auth.currentUser!.uid,
                createdByName: user.name,
                source: finalSource,
              })
            )
          );
          done += batch.length;
          setSaveProgress({ done, total: toSave.length });
        }
      } else {
        await apiFetch('/api/questions/batch', {
          method: 'POST',
          body: JSON.stringify({
            sourceLabel: finalSource,
            questions: toSave.map((item) => ({
              grade: item.grade,
              chapter: item.chapter,
              topic: item.topic,
              difficulty: item.difficulty,
              content: item.content,
              options: item.options,
              correctIndex: item.correctIndex,
              explanation: item.explanation,
              source: finalSource,
            })),
          }),
        });
        setSaveProgress({ done: toSave.length, total: toSave.length });
      }

      if (autoPublishQuestions) {
        try {
          const published = await publishAutoClassifiedMaterial({
            kind: 'questions',
            title: finalSource,
            gradeHint: toSave[0]?.grade || qGrade,
            user,
            questions: toSave,
            questionSourceLabel: finalSource,
          });
          showToast({
            variant: 'success',
            title: 'Đã lưu vào Kho học liệu',
            description: `${toSave.length} câu hỏi từ "${finalSource}" đã được lưu thành công vào Kho học liệu và tự động phân loại theo cấu trúc hệ thống.`,
            classification: published.classification,
            actionLabel: onOpenMaterials ? 'Xem trong Kho học liệu' : undefined,
            onAction: onOpenMaterials,
          });
        } catch {
          // Non-fatal: questions are already committed to bank
        }
      }

      setShowStagingModal(false);
      setStagedQuestions([]);
      setExamFiles([]);
      setAnswerKeyFiles([]);
      setAnswerKeyText('');
      setImportText('');
      setImportSourceLabel('');
      setSourceFilter('all');
      setNotice(`Đã lưu thành công ${toSave.length} câu hỏi từ "${finalSource}" vào Ngân hàng câu hỏi!`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi lưu câu hỏi vào ngân hàng.');
    } finally {
      setSavingBatch(false);
      setSaveProgress(null);
    }
  };

  const applyParsedMatrixResponse = (
    sourceName: string,
    res: {
      matrix: MatrixRow[];
      examTitle?: string;
      grade?: GradeLevel;
      durationMinutes?: number;
      summaryNote?: string;
      tableCount?: number;
    }
  ) => {
    if (res.matrix.length > 0) {
      setMatrixRows(res.matrix);
      setExpandedMatrixRows(getExpandableIndices(res.matrix));
      if (res.examTitle) setExamTitle(res.examTitle);
      if (res.grade && ['10', '11', '12'].includes(res.grade)) setExamGrade(res.grade);
      if (typeof res.durationMinutes === 'number' && res.durationMinutes >= 15) {
        setExamDuration(res.durationMinutes);
      }
      setStrictMatrixMode(true);
      setUploadedMatrixMeta({
        fileName: sourceName,
        summaryNote: res.summaryNote,
        tableCount: res.tableCount,
      });
      const totalQ = res.matrix.reduce((s, r) => s + (Number(r.count) || 0), 0);
      setNotice(
        res.summaryNote ||
          `Đã nhận diện đầy đủ ${res.matrix.length} dòng ma trận (${totalQ} câu) từ "${sourceName}". Đã bật chế độ soạn sát 100% ma trận & đặc tả.`
      );
      showToast({
        variant: 'success',
        title: `Đã đọc ma trận từ "${sourceName}"`,
        description:
          res.summaryNote ||
          `Nhận diện ${res.matrix.length} dòng (${totalQ} câu). Thầy/cô kiểm tra lại bảng bên dưới rồi bấm Sinh Đề Thi.`,
      });
    }
  };

  const handleUploadMatrixFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setError('File ma trận vượt quá 20MB. Thầy/cô vui lòng chọn tệp nhẹ hơn nhé.');
      e.target.value = '';
      return;
    }
    setMatrixLoading(true);
    setError('');
    setNotice('');
    try {
      let uploadBlob: Blob = file;
      let uploadFileName = file.name;
      let extractedRawText = '';

      const lowerName = file.name.toLowerCase();
      const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lowerName);
      const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');

      if (isImage && file.size > 1.2 * 1024 * 1024) {
        setMatrixStatusNote('Đang tối ưu dung lượng ảnh ma trận để AI đọc nhanh hơn...');
        const { compressImageBlobToMaxBytes } = await import('../lib/clientDocExtractor.ts');
        const compressed = await compressImageBlobToMaxBytes(file, 1.2 * 1024 * 1024);
        uploadBlob = compressed.blob;
        if (compressed.mimeType === 'image/jpeg' && !/\.jpe?g$/i.test(uploadFileName)) {
          uploadFileName = uploadFileName.replace(/\.[^.]+$/, '.jpg');
        }
      } else if (isPdf && file.size > 2.8 * 1024 * 1024) {
        setMatrixStatusNote('Đang rút gọn tệp PDF ma trận để gửi nhanh lên máy chủ...');
        const { prepareLargePdfForGemini } = await import('../lib/clientDocExtractor.ts');
        const prepared = await prepareLargePdfForGemini(file, 'ma trận đặc tả đề kiểm tra toán');
        uploadBlob = prepared.uploadBlob;
        extractedRawText = prepared.extractedText || '';
      }

      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(',')[1] || '');
        reader.onerror = () => reject(new Error('Không thể đọc tệp từ máy tính.'));
        reader.readAsDataURL(uploadBlob);
      });

      type ParseMatrixResp = {
        matrix: MatrixRow[];
        examTitle?: string;
        grade?: GradeLevel;
        durationMinutes?: number;
        summaryNote?: string;
        tableCount?: number;
      };

      const callParseMatrix = () =>
        apiFetch<ParseMatrixResp>('/api/exams/parse-matrix', {
          method: 'POST',
          body: JSON.stringify({
            fileName: uploadFileName,
            contentBase64: base64,
            ...(extractedRawText ? { rawText: extractedRawText } : {}),
            defaultGrade: examGrade,
          }),
        });

      let res: ParseMatrixResp;
      try {
        setMatrixStatusNote(`Đang phân tích cấu trúc bảng ma trận từ "${file.name}"...`);
        res = await callParseMatrix();
      } catch (firstErr) {
        const status = (firstErr as { status?: number })?.status;
        if (status === 504 || status === 503 || status === 502) {
          setMatrixStatusNote('Máy chủ AI hơi chậm ở lượt đầu — đang tự động thử lại lần 2...');
          await new Promise((r) => setTimeout(r, 1200));
          res = await callParseMatrix();
        } else {
          throw firstErr;
        }
      }
      applyParsedMatrixResponse(file.name, res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được file ma trận.');
    } finally {
      setMatrixLoading(false);
      setMatrixStatusNote('');
      e.target.value = '';
    }
  };

  const handleParsePastedMatrix = async () => {
    if (!pastedMatrixText.trim()) return;
    setMatrixLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{
        matrix: MatrixRow[];
        examTitle?: string;
        grade?: GradeLevel;
        durationMinutes?: number;
        summaryNote?: string;
        tableCount?: number;
      }>('/api/exams/parse-matrix', {
        method: 'POST',
        body: JSON.stringify({
          fileName: 'pasted-matrix.txt',
          rawText: pastedMatrixText,
          defaultGrade: examGrade,
        }),
      });
      applyParsedMatrixResponse('Nội dung ma trận dán trực tiếp', res);
      setShowPasteMatrixBox(false);
      setPastedMatrixText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không phân tích được nội dung ma trận đã dán.');
    } finally {
      setMatrixLoading(false);
    }
  };

  const applyMatrixPreset = (preset: MatrixPresetTemplate) => {
    setExamTitle(preset.title);
    setExamGrade(preset.grade);
    setExamDuration(preset.duration);
    const clonedRows = preset.rows.map((r) => ({
      ...r,
      ...(r.subItems ? { subItems: r.subItems.map((si) => ({ ...si })) } : {}),
    }));
    setMatrixRows(clonedRows);
    setExpandedMatrixRows(getExpandableIndices(clonedRows));
    setUploadedMatrixMeta(null);
    showToast({
      variant: 'info',
      title: `Đã nạp mẫu ${preset.label}`,
      description: `${preset.badge} · Thời gian ${preset.duration} phút. Thầy/cô có thể mở xổ từng ý Đúng/Sai và Tự luận để kiểm tra và điều chỉnh.`,
    });
  };

  const handleGenerateExamFromMatrix = async () => {
    if (!isTeacher) {
      onOpenAuth('login', 'teacher');
      return;
    }
    setMatrixLoading(true);
    setMatrixProgress(null);
    setMatrixStatusNote('Đang đối chiếu ngân hàng câu hỏi & chuẩn bị ma trận...');
    setError('');
    setNotice('');
    setPublishedExamPath(null);
    try {
      const useCloud = Boolean(auth.currentUser && user);
      type IndexedSlot = MatrixRow & { rowIndex: number };
      type IndexedQuestionPair = { question: Question; rowIndex: number };

      const matrixSignature = JSON.stringify({
        title: examTitle.trim(),
        grade: examGrade,
        strictMatrixMode,
        includeVisuals,
        rows: matrixRows,
      });

      const checkpointStorageKey = `bl_matrix_checkpoint_${user?.id || 'anon'}`;
      type MatrixCheckpoint = NonNullable<typeof matrixCheckpointRef.current>;

      const persistCheckpoint = (cp: MatrixCheckpoint | null) => {
        matrixCheckpointRef.current = cp;
        try {
          if (cp) {
            sessionStorage.setItem(checkpointStorageKey, JSON.stringify(cp));
          } else {
            sessionStorage.removeItem(checkpointStorageKey);
          }
        } catch {
          // Ignore quota or storage restriction
        }
      };

      const loadExistingCheckpoint = (sig: string): MatrixCheckpoint | null => {
        if (matrixCheckpointRef.current?.signature === sig) {
          return matrixCheckpointRef.current;
        }
        try {
          const raw = sessionStorage.getItem(checkpointStorageKey);
          if (!raw) return null;
          const parsed = JSON.parse(raw) as MatrixCheckpoint;
          if (
            parsed &&
            parsed.signature === sig &&
            parsed.prep &&
            Array.isArray(parsed.batches) &&
            parsed.completedByBatch
          ) {
            matrixCheckpointRef.current = parsed;
            return parsed;
          }
        } catch {
          // Ignore malformed storage
        }
        return null;
      };

      let checkpoint = loadExistingCheckpoint(matrixSignature);
      if (!checkpoint) {
        const targetGrades = new Set(matrixRows.map((r) => r.grade));
        const poolById = new Map(allQuestionsPool.map((q) => [q.id, q]));
        // Send compact metadata without heavy base64 images/visualSpecs so Vercel never rejects /prepare-matrix with 413
        const candidatePool = !strictMatrixMode
          ? allQuestionsPool
              .filter((q) => targetGrades.has(q.grade))
              .slice(0, 400)
              .map((q) => ({
                id: q.id,
                grade: q.grade,
                chapter: q.chapter,
                topic: q.topic,
                difficulty: q.difficulty,
                questionType: q.questionType || 'mcq',
                content: (q.content || '').slice(0, 400),
                options: q.options,
                correctIndex: q.correctIndex,
                trueFalseItems: q.trueFalseItems,
                shortAnswer: q.shortAnswer,
                points: q.points,
                explanation: '',
                createdBy: q.createdBy,
                createdByName: q.createdByName,
                createdAt: q.createdAt,
                source: q.source,
              }))
          : [];

        const rawPrep = await apiFetch<{
          matchedCount: number;
          matchedWithIndex: IndexedQuestionPair[];
          missingSlots: IndexedSlot[];
        }>('/api/exams/prepare-matrix', {
          method: 'POST',
          body: JSON.stringify({
            title: examTitle,
            matrix: matrixRows,
            strictMatrixMode,
            extraBankQuestions: candidatePool,
          }),
        });

        // Re-hydrate matched questions with full local fields (images, visualSpec, explanation)
        const prep = {
          ...rawPrep,
          matchedWithIndex: rawPrep.matchedWithIndex.map((pair) => {
            const fullQ = poolById.get(pair.question.id);
            return fullQ ? { ...pair, question: fullQ } : pair;
          }),
        };

        // Step 1: Split oversized single rows into safe per-call chunks
        const expandedSlots: IndexedSlot[] = [];
        for (const slot of prep.missingSlots) {
          const qType = slot.questionType || 'mcq';
          const maxPerChunk =
            qType === 'essay'
              ? 1
              : qType === 'true_false'
                ? 2
                : qType === 'short_answer'
                  ? 6
                  : 8;
          let remaining = Math.max(1, Math.round(slot.count || 1));
          while (remaining > 0) {
            const take = Math.min(remaining, maxPerChunk);
            expandedSlots.push({ ...slot, count: take });
            remaining -= take;
          }
        }

        // Step 2: Pack multiple rows of the same questionType into compact multi-slot batches
        // (cuts a 20-question 4-part exam from 12+ Gemini calls down to ~6 calls total!)
        const batches: IndexedSlot[][] = [];
        const batchLimits: Record<QuestionType, { maxCount: number; maxSlots: number }> = {
          mcq: { maxCount: 8, maxSlots: 4 },
          short_answer: { maxCount: 6, maxSlots: 4 },
          true_false: { maxCount: 2, maxSlots: 2 },
          essay: { maxCount: 1, maxSlots: 1 },
        };

        const orderedTypes: QuestionType[] = ['mcq', 'true_false', 'short_answer', 'essay'];
        for (const qType of orderedTypes) {
          const typeSlots = expandedSlots.filter((s) => (s.questionType || 'mcq') === qType);
          const { maxCount, maxSlots } = batchLimits[qType];
          let currentBatch: IndexedSlot[] = [];
          let currentCount = 0;

          for (const slot of typeSlots) {
            if (
              currentBatch.length > 0 &&
              (currentCount + slot.count > maxCount || currentBatch.length >= maxSlots)
            ) {
              batches.push(currentBatch);
              currentBatch = [];
              currentCount = 0;
            }
            currentBatch.push(slot);
            currentCount += slot.count;
          }
          if (currentBatch.length > 0) {
            batches.push(currentBatch);
          }
        }

        checkpoint = {
          signature: matrixSignature,
          prep,
          batches,
          completedByBatch: {},
        };
        persistCheckpoint(checkpoint);
      }

      const { prep, batches, completedByBatch } = checkpoint;
      const totalExpected =
        prep.matchedWithIndex.length +
        batches.reduce(
          (sum, b) => sum + b.reduce((bSum, s) => bSum + Math.max(1, Math.round(s.count || 1)), 0),
          0
        );

      const countCompleted = () =>
        prep.matchedWithIndex.length +
        Object.values(completedByBatch).reduce((sum, list) => sum + list.length, 0);

      setMatrixProgress({ done: countCompleted(), total: totalExpected });

      const pendingIndices = batches
        .map((_, idx) => idx)
        .filter((idx) => !completedByBatch[idx]);

      const waitWithCountdown = async (
        seconds: number,
        formatMsg: (secLeft: number) => string
      ) => {
        for (let s = seconds; s >= 1; s -= 1) {
          setMatrixStatusNote(formatMsg(s));
          await new Promise((r) => setTimeout(r, 1000));
        }
      };

      // Sequential paced execution (concurrency = 1): eliminates simultaneous RPM bursts
      // and auto-recovers from transient 429 rate-limit or 503 overload spikes via live countdown.
      const totalBatches = batches.length;
      for (let i = 0; i < pendingIndices.length; i += 1) {
        const batchIdx = pendingIndices[i];
        const slots = batches[batchIdx];
        const isEssayBatch = slots.some((s) => s.questionType === 'essay');
        const batchQuestionTotal = slots.reduce((sum, s) => sum + s.count, 0);
        const typeLabel =
          slots[0]?.questionType === 'true_false'
            ? 'Đúng/Sai'
            : slots[0]?.questionType === 'short_answer'
              ? 'Trả lời ngắn'
              : slots[0]?.questionType === 'essay'
                ? 'Tự luận'
                : 'Trắc nghiệm';

        let batchSuccess = false;
        let lastErr: unknown = null;
        const maxAttempts = 3;

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
          setMatrixStatusNote(
            attempt === 1
              ? `Đang sinh phần ${batchIdx + 1}/${totalBatches} (${batchQuestionTotal} câu ${typeLabel})...`
              : `Đang thử lại phần ${batchIdx + 1}/${totalBatches} (${typeLabel}) lần ${attempt}/${maxAttempts}...`
          );

          try {
            const useVisualsThisAttempt =
              attempt === maxAttempts && isEssayBatch ? false : includeVisuals;
            const batchRes = await apiFetch<{
              generatedWithIndex: IndexedQuestionPair[];
            }>('/api/exams/generate-slot-batch', {
              method: 'POST',
              body: JSON.stringify({
                title: examTitle,
                slots,
                includeVisuals: useVisualsThisAttempt,
              }),
            });

            completedByBatch[batchIdx] = batchRes.generatedWithIndex || [];
            persistCheckpoint(checkpoint);
            setMatrixProgress({
              done: Math.min(countCompleted(), totalExpected),
              total: totalExpected,
            });
            batchSuccess = true;
            break;
          } catch (err) {
            lastErr = err;
            if (attempt < maxAttempts) {
              const errStatus = (err as { status?: number })?.status;
              const lowerMsg = (err instanceof Error ? err.message : '').toLowerCase();
              const isRateLimit =
                errStatus === 429 ||
                lowerMsg.includes('429') ||
                lowerMsg.includes('giới hạn lượt gọi') ||
                lowerMsg.includes('quota');
              const waitSec = isRateLimit ? (attempt === 1 ? 18 : 28) : attempt === 1 ? 5 : 10;
              const kept = countCompleted();

              await waitWithCountdown(waitSec, (secLeft) =>
                isRateLimit
                  ? `AI chạm giới hạn lượt/phút — tự động đợi ${secLeft}s để hồi hạn mức rồi sinh tiếp (đã giữ ${kept}/${totalExpected} câu)...`
                  : `Máy chủ AI hơi bận — tự động đợi ${secLeft}s rồi thử lại phần ${batchIdx + 1}/${totalBatches} (đã giữ ${kept}/${totalExpected} câu)...`
              );
            }
          }
        }

        if (!batchSuccess) {
          const savedSoFar = countCompleted();
          const remainingCount = pendingIndices.length - i;
          const reason =
            lastErr instanceof Error
              ? lastErr.message
              : 'Máy chủ AI đang quá tải tạm thời.';
          throw new Error(
            `Đã sinh & lưu tạm ${savedSoFar}/${totalExpected} câu. Còn ${remainingCount} phần chưa sinh xong vì: ${reason} — Thầy/cô đợi 15–20 giây rồi bấm lại nút "Sinh Đề Thi Theo Ma Trận", hệ thống sẽ giữ nguyên ${savedSoFar} câu đã có và chỉ sinh nốt phần còn thiếu!`
          );
        }

        if (i < pendingIndices.length - 1) {
          await new Promise((r) => setTimeout(r, 1200));
        }
      }

      setMatrixStatusNote('Đang ghép đề thi hoàn chỉnh & lưu lên hệ thống...');
      const generatedWithIndex = batches.flatMap((_, idx) => completedByBatch[idx] || []);
      const res = await apiFetch<{
        exam: Exam & { questions?: Question[] };
        matchedQuestions?: Question[];
        generatedQuestions?: Question[];
        reusedFromBankCount: number;
        generatedByAICount: number;
      }>('/api/exams/finalize-matrix', {
        method: 'POST',
        body: JSON.stringify({
          title: examTitle,
          grade: examGrade,
          durationMinutes: examDuration,
          matrix: matrixRows,
          isPracticePublic: true,
          saveToBank: !useCloud,
          matchedWithIndex: prep.matchedWithIndex,
          generatedWithIndex,
        }),
      });

      let savedExam: Exam = res.exam;
      let allExamQuestions: Question[] =
        res.exam.questions ?? [...(res.matchedQuestions ?? []), ...(res.generatedQuestions ?? [])];

      if (useCloud && auth.currentUser && user) {
        const fbUid = auth.currentUser.uid;
        const tempToSavedMap = new Map<string, Question>();
        const toSave = res.generatedQuestions ?? [];
        for (let i = 0; i < toSave.length; i += 5) {
          const chunk = toSave.slice(i, i + 5);
          const savedChunk = await Promise.all(
            chunk.map(async (gq) => {
              const saved = await saveFirestoreQuestion({
                grade: gq.grade,
                chapter: gq.chapter,
                topic: gq.topic,
                difficulty: gq.difficulty,
                questionType: gq.questionType || 'mcq',
                content: gq.content,
                options: gq.options,
                correctIndex: gq.correctIndex,
                trueFalseItems: gq.trueFalseItems,
                shortAnswer: gq.shortAnswer,
                points: gq.points,
                explanation: gq.explanation,
                visualSpec: gq.visualSpec,
                imageDataUrl: gq.imageDataUrl,
                solutionVisualSpec: gq.solutionVisualSpec,
                solutionImageDataUrl: gq.solutionImageDataUrl,
                createdBy: fbUid,
                createdByName: user.name,
                source: gq.source || `Sinh từ ma trận: ${examTitle.trim()}`,
              });
              return { tempId: gq.id, saved };
            })
          );
          savedChunk.forEach(({ tempId, saved }) => tempToSavedMap.set(tempId, saved));
        }
        allExamQuestions = allExamQuestions.map((q) => tempToSavedMap.get(q.id) ?? q);
        const allQuestionIds = allExamQuestions.map((q) => q.id);
        if (allQuestionIds.length > 0) {
          savedExam = await saveFirestoreExam({
            title: examTitle.trim(),
            grade: examGrade,
            durationMinutes: examDuration,
            matrixSummary: matrixRows,
            questionIds: allQuestionIds,
            createdBy: auth.currentUser.uid,
            createdByName: user.name,
            isPracticePublic: true,
          });
        }
      }

      // Exam finalized cleanly; clear temporary checkpoint
      persistCheckpoint(null);

      let autoPath = '';
      if (autoPublishExam) {
        try {
          const published = await publishAutoClassifiedMaterial({
            kind: 'exam',
            title: savedExam.title || examTitle.trim(),
            gradeHint: savedExam.grade || examGrade,
            user,
            exam: savedExam,
            examQuestions: allExamQuestions,
          });
          autoPath = published.classification.summaryPath;
          setPublishedExamPath(autoPath);
          showToast({
            variant: 'success',
            title: 'Đã lưu vào Kho học liệu',
            description:
              'Đề kiểm tra theo ma trận đã được lưu thành công vào Kho học liệu và tự động phân loại theo cấu trúc hệ thống.',
            classification: published.classification,
            actionLabel: onOpenMaterials ? 'Xem trong Kho học liệu' : undefined,
            onAction: onOpenMaterials,
          });
        } catch {
          // Non-fatal: exam still saved to practice bank
        }
      }

      setNotice(
        autoPath
          ? `Đã tạo đề gốc "${savedExam.title}" (${res.reusedFromBankCount} câu từ ngân hàng + ${res.generatedByAICount} câu AI mới) và tự động phân loại lên Kho Học Liệu: ${autoPath}`
          : `Đã tạo đề gốc "${savedExam.title}" (lấy ${res.reusedFromBankCount} câu có sẵn từ ngân hàng + AI bổ sung ${res.generatedByAICount} câu mới vào ngân hàng)!`
      );
      setLastCreatedExamBundle({ exam: savedExam, questions: allExamQuestions });
      await loadData();
      setTab('practice');
      if (autoOpenShuffleAfterMatrix && allExamQuestions.length > 0) {
        setShuffleTarget({ exam: savedExam, questions: allExamQuestions });
      } else if (allExamQuestions.length > 0) {
        setPreviewPaperTarget({ exam: savedExam, questions: allExamQuestions });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi sinh đề từ ma trận.');
    } finally {
      setMatrixLoading(false);
      setMatrixProgress(null);
      setMatrixStatusNote(null);
    }
  };

  const resolveExamQuestions = (ex: Exam & { questions?: Question[] }): Question[] =>
    ex.questions && ex.questions.length > 0
      ? ex.questions
      : ex.questionIds
          .map((id) => allQuestionsPool.find((q) => q.id === id))
          .filter((q): q is Question => Boolean(q));

  const openShuffleForExam = (ex: Exam & { questions?: Question[] }) => {
    setShuffleTarget({ exam: ex, questions: resolveExamQuestions(ex) });
  };

  const openPaperPreviewForExam = (
    ex: Exam & { questions?: Question[] },
    explicitQuestions?: Question[]
  ) => {
    const resolved =
      explicitQuestions && explicitQuestions.length > 0
        ? explicitQuestions
        : resolveExamQuestions(ex);
    setPreviewPaperTarget({ exam: ex, questions: resolved });
  };

  const handleDownloadExamDocx = async (
    ex: Exam & { questions?: Question[] },
    explicitQuestions?: Question[]
  ) => {
    const resolvedQs =
      explicitQuestions && explicitQuestions.length > 0
        ? explicitQuestions
        : resolveExamQuestions(ex);
    if (resolvedQs.length > 0) {
      const withPngs = await prepareQuestionsWithDiagramPngs(resolvedQs);
      await downloadBinaryFile('/api/export/exam-docx', `DeThi-${ex.id}.docx`, {
        method: 'POST',
        body: JSON.stringify({ exam: ex, questions: withPngs }),
      });
    } else {
      await downloadBinaryFile(`/api/exams/${ex.id}/export-docx`, `DeThi-${ex.id}.docx`);
    }
  };

  const applyVisualPatchToLocalState = (
    questionId: string,
    patch: {
      visualSpec?: SlideVisualSpec | null;
      imageDataUrl?: string | null;
      solutionVisualSpec?: SlideVisualSpec | null;
      solutionImageDataUrl?: string | null;
    }
  ) => {
    const patchQuestion = (q: Question): Question => {
      if (q.id !== questionId) return q;
      const next: Question = { ...q };
      if ('visualSpec' in patch) {
        next.visualSpec = patch.visualSpec ?? undefined;
        if (!('imageDataUrl' in patch)) next.imageDataUrl = undefined;
      }
      if ('imageDataUrl' in patch) {
        next.imageDataUrl = patch.imageDataUrl ?? undefined;
        if (patch.imageDataUrl && !('visualSpec' in patch)) next.visualSpec = undefined;
      }
      if ('solutionVisualSpec' in patch) {
        next.solutionVisualSpec = patch.solutionVisualSpec ?? undefined;
        if (!('solutionImageDataUrl' in patch)) next.solutionImageDataUrl = undefined;
      }
      if ('solutionImageDataUrl' in patch) {
        next.solutionImageDataUrl = patch.solutionImageDataUrl ?? undefined;
        if (patch.solutionImageDataUrl && !('solutionVisualSpec' in patch)) {
          next.solutionVisualSpec = undefined;
        }
      }
      return next;
    };

    setQuestions((prev) => prev.map(patchQuestion));
    setAllQuestionsPool((prev) => prev.map(patchQuestion));
    setExams((prev) =>
      prev.map((ex) =>
        ex.questions ? { ...ex, questions: ex.questions.map(patchQuestion) } : ex
      )
    );
    setActiveExam((prev) =>
      prev && prev.questions
        ? { ...prev, questions: prev.questions.map(patchQuestion) }
        : prev
    );
    setShuffleTarget((prev) =>
      prev ? { ...prev, questions: prev.questions.map(patchQuestion) } : prev
    );
    setLastCreatedExamBundle((prev) =>
      prev ? { ...prev, questions: prev.questions.map(patchQuestion) } : prev
    );
  };

  const handleGenerateDraftVisual = async (
    target: 'question' | 'solution' | 'both',
    customHint?: string,
    styleCategory?: VisualStyleCategory
  ) => {
    if (!qContent.trim()) {
      showToast({
        variant: 'info',
        title: 'Chưa có nội dung đề bài',
        description: 'Thầy/cô vui lòng nhập đề bài trước để AI phân tích và vẽ hình chính xác.',
      });
      return;
    }
    setQDraftGeneratingVisual(target);
    try {
      const res = await apiFetch<{
        visualSpec?: SlideVisualSpec;
        questionVisualSpec?: SlideVisualSpec;
        solutionVisualSpec?: SlideVisualSpec;
        solutionGuide?: string;
      }>('/api/questions/generate-solution-visual', {
        method: 'POST',
        body: JSON.stringify({
          grade: qGrade,
          chapter: qChapter.trim() || 'Toán THPT',
          topic: qTopic.trim() || 'Tổng hợp',
          questionType: qType,
          content: qContent.trim(),
          explanation: qExplain.trim(),
          target,
          styleCategory: styleCategory || 'auto',
          customHint,
          maxPoints: qPoints,
          alsoGenerateSolutionText: !qExplain.trim() && target === 'both',
        }),
      });
      if (target === 'question' || target === 'both') {
        const qSpec = res.questionVisualSpec || (target === 'question' ? res.visualSpec : undefined);
        if (qSpec) {
          setQVisualSpec(qSpec);
          setQImageDataUrl(undefined);
        }
      }
      if (target === 'solution' || target === 'both') {
        const sSpec = res.solutionVisualSpec || (target === 'solution' ? res.visualSpec : undefined);
        if (sSpec) {
          setQSolutionVisualSpec(sSpec);
          setQSolutionImageDataUrl(undefined);
        }
      }
      if (!qExplain.trim() && res.solutionGuide) {
        setQExplain(res.solutionGuide);
      }
      showToast({
        variant: 'success',
        title:
          target === 'both'
            ? 'AI đã vẽ xong Hình Đề bài & Hình Đáp án'
            : target === 'question'
              ? 'AI đã vẽ xong Hình minh họa Đề bài'
              : 'AI đã vẽ xong Hình minh họa Đáp án',
        description: 'Thầy/cô xem trước ngay bên dưới và bấm Lưu câu hỏi.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể tạo hình minh họa lúc này',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
    } finally {
      setQDraftGeneratingVisual(null);
    }
  };

  const handleGenerateVisualForQuestion = async (
    q: Question,
    target: 'question' | 'solution' | 'both' = 'solution',
    customHint?: string,
    styleCategory?: VisualStyleCategory
  ): Promise<SlideVisualSpec | null> => {
    if (!isTeacher) {
      onOpenAuth('login', 'teacher');
      return null;
    }
    setGeneratingVisualIds((prev) => new Set(prev).add(q.id));
    try {
      const res = await apiFetch<{
        visualSpec?: SlideVisualSpec;
        questionVisualSpec?: SlideVisualSpec;
        solutionVisualSpec?: SlideVisualSpec;
      }>('/api/questions/generate-solution-visual', {
        method: 'POST',
        body: JSON.stringify({
          questionId: q.id,
          grade: q.grade,
          chapter: q.chapter,
          topic: q.topic,
          questionType: q.questionType || 'essay',
          content: q.content,
          explanation: q.explanation,
          target,
          styleCategory: styleCategory || 'auto',
          customHint,
          maxPoints: q.points,
        }),
      });

      const qSpec = target === 'question' || target === 'both' ? res.questionVisualSpec : undefined;
      const sSpec =
        target === 'solution' || target === 'both'
          ? res.solutionVisualSpec || res.visualSpec
          : undefined;

      const patch: {
        visualSpec?: SlideVisualSpec | null;
        imageDataUrl?: string | null;
        solutionVisualSpec?: SlideVisualSpec | null;
        solutionImageDataUrl?: string | null;
      } = {};
      if (qSpec) {
        patch.visualSpec = qSpec;
        patch.imageDataUrl = null;
      }
      if (sSpec) {
        patch.solutionVisualSpec = sSpec;
        patch.solutionImageDataUrl = null;
      }

      if (cloudQuestionIds.has(q.id) && auth.currentUser) {
        const canWriteCloud = isAdmin || q.createdBy === auth.currentUser.uid;
        if (canWriteCloud) {
          try {
            await updateFirestoreQuestionVisuals(q.id, patch);
          } catch {
            // Non-fatal: still display locally for immediate use & Word export
          }
        }
      }

      applyVisualPatchToLocalState(q.id, patch);
      showToast({
        variant: 'success',
        title:
          target === 'both'
            ? 'AI đã vẽ cả Hình Đề bài & Hình Đáp án'
            : target === 'question'
              ? 'AI đã vẽ Hình minh họa Đề bài'
              : 'AI đã vẽ Hình minh họa Đáp án',
        description:
          sSpec?.caption ||
          qSpec?.caption ||
          'Hình vẽ sẽ tự động chèn vào đề thi trực tuyến và file Word (.docx).',
      });
      return sSpec || qSpec || null;
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể tạo hình vẽ minh họa',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại.',
      });
      return null;
    } finally {
      setGeneratingVisualIds((prev) => {
        const next = new Set(prev);
        next.delete(q.id);
        return next;
      });
    }
  };

  const handleUploadVisualForQuestion = async (
    q: Question,
    role: 'question' | 'solution',
    dataUrl: string
  ) => {
    if (!isTeacher) return;
    const patch =
      role === 'question'
        ? { imageDataUrl: dataUrl, visualSpec: null }
        : { solutionImageDataUrl: dataUrl, solutionVisualSpec: null };

    if (cloudQuestionIds.has(q.id) && auth.currentUser) {
      const canWriteCloud = isAdmin || q.createdBy === auth.currentUser.uid;
      if (canWriteCloud) {
        try {
          await updateFirestoreQuestionVisuals(q.id, patch);
        } catch {
          // Non-fatal
        }
      }
    }
    await apiFetch(`/api/questions/${q.id}/visuals`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }).catch(() => {});

    applyVisualPatchToLocalState(q.id, patch);
    showToast({
      variant: 'success',
      title: role === 'question' ? 'Đã tải ảnh minh họa Đề bài' : 'Đã tải ảnh minh họa Đáp án',
      description: 'Ảnh đã được tối ưu dung lượng và sẽ tự động chèn khi xuất Word (.docx).',
    });
  };

  const handleRemoveVisualForQuestion = async (
    q: Question,
    role: 'question' | 'solution' = 'solution'
  ) => {
    if (!isTeacher) return;
    const patch =
      role === 'question'
        ? { visualSpec: null, imageDataUrl: null }
        : { solutionVisualSpec: null, solutionImageDataUrl: null };

    if (cloudQuestionIds.has(q.id) && auth.currentUser) {
      const canWriteCloud = isAdmin || q.createdBy === auth.currentUser.uid;
      if (canWriteCloud) {
        try {
          await updateFirestoreQuestionVisuals(q.id, patch);
        } catch {
          // ignore
        }
      }
    }
    await apiFetch(`/api/questions/${q.id}/visuals`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }).catch(() => {});

    applyVisualPatchToLocalState(q.id, patch);
    showToast({
      variant: 'info',
      title: role === 'question' ? 'Đã gỡ Hình minh họa Đề bài' : 'Đã gỡ Hình minh họa Đáp án',
      description: 'Thầy/cô có thể dùng AI vẽ lại hoặc tải ảnh từ máy bất cứ lúc nào.',
    });
  };

  const handleBatchDrawEssayVisuals = async () => {
    if (!isTeacher || batchDrawingEssays) return;
    const targets = questions
      .filter(
        (q) =>
          q.questionType === 'essay' &&
          ((!q.visualSpec && !q.imageDataUrl) || (!q.solutionVisualSpec && !q.solutionImageDataUrl))
      )
      .slice(0, 6);
    if (targets.length === 0) return;

    setBatchDrawingEssays(true);
    let okCount = 0;
    try {
      for (const q of targets) {
        const res = await handleGenerateVisualForQuestion(q, 'both');
        if (res) okCount++;
      }
      if (okCount > 0) {
        setNotice(
          `AI đã tự động vẽ xong cả Hình Đề bài & Hình Đáp án cho ${okCount}/${targets.length} câu Tự luận! Hình vẽ sẽ tự động chèn vào file Word (.docx) khi thầy/cô tải đề.`
        );
      }
    } finally {
      setBatchDrawingEssays(false);
    }
  };

  const handleStartExam = (exam: Exam & { questions?: Question[] }) => {
    setActiveExam(exam);
    setAnswers({});
    setEssayAttachments({});
    setExamSubmitBlockingMsg('');
    setSubmittedResult(null);
  };

  useEffect(() => {
    if (!initialExamId || loading) return;
    const match = exams.find((e) => e.id === initialExamId);
    setTab('practice');
    if (match) {
      handleStartExam(match);
    }
    onConsumedInitialExam?.();
  }, [initialExamId, loading, exams]);

  const handleSubmitExam = async () => {
    if (!activeExam) return;
    if (!user) {
      onOpenAuth('register', 'student');
      return;
    }
    const qs = activeExam.questions ?? [];
    const essayQs = qs.filter((q) => q.questionType === 'essay');
    if (essayQs.length > 0) {
      const hasUploadedEssay = essayQs.some(
        (q) => (essayAttachments[q.id] || []).length > 0
      );
      if (!hasUploadedEssay) {
        const msg =
          'Phần Tự luận bắt buộc em phải bấm nút "Tải bài làm lên" (ảnh chụp vở viết tay hoặc tệp PDF/Word) thì mới nộp bài được!';
        setExamSubmitBlockingMsg(msg);
        showToast({
          variant: 'info',
          title: 'Chưa tải bài làm tự luận lên',
          description: msg,
        });
        return;
      }
    }
    setExamSubmitBlockingMsg('');
    if (auth.currentUser && !activeExam.id.startsWith('exam_12_gk1')) {
      const objectiveQs = qs.filter((q) => (q.questionType || 'mcq') !== 'essay');
      const hasExplicitPts = qs.some((q) => typeof q.points === 'number' && q.points > 0);
      let correctCount = 0;
      let earnedPts = 0;
      let maxAutoPts = 0;

      for (const q of objectiveQs) {
        const qt: QuestionType = q.questionType || 'mcq';
        const qPt = hasExplicitPts ? q.points ?? QUESTION_TYPE_META[qt].defaultPoints : 1;
        maxAutoPts += qPt;

        if (qt === 'mcq') {
          if (answers[q.id] === q.correctIndex) {
            correctCount++;
            earnedPts += qPt;
          }
        } else if (qt === 'true_false' && Array.isArray(q.trueFalseItems)) {
          const pickedArr = Array.isArray(answers[q.id])
            ? (answers[q.id] as Array<boolean | null>)
            : [];
          let subOk = 0;
          for (let i = 0; i < 4; i++) {
            if (pickedArr[i] === q.trueFalseItems[i]?.isTrue) subOk++;
          }
          if (subOk === 4) correctCount++;
          earnedPts += (subOk / 4) * qPt;
        } else if (qt === 'short_answer') {
          if (isShortAnsMatch(answers[q.id], q.shortAnswer)) {
            correctCount++;
            earnedPts += qPt;
          }
        }
      }

      const maxScore = hasExplicitPts ? Number(Math.max(1, maxAutoPts).toFixed(2)) : 10;
      const score = hasExplicitPts
        ? Number(earnedPts.toFixed(2))
        : maxAutoPts > 0
          ? Number(((earnedPts / maxAutoPts) * 10).toFixed(2))
          : 0;

      const attempt = await saveFirestoreExamAttempt({
        examId: activeExam.id,
        examTitle: activeExam.title,
        studentId: auth.currentUser.uid,
        studentName: user.name,
        answers,
        score,
        maxScore,
        correctCount,
        totalQuestions: Math.max(1, objectiveQs.length || qs.length),
      });
      setSubmittedResult({ attempt, questions: qs });
      return;
    }

    const res = await apiFetch<{ attempt: ExamAttempt; questions: Question[] }>(
      `/api/exams/${activeExam.id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ answers }),
      }
    );
    setSubmittedResult(res);
  };

  return (
    <div className="space-y-6">
      {/* Top Tabs & Summary */}
      <div className="rounded-2xl border border-blue-200/80 bg-white p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <Database className="h-5 w-5 text-blue-600" />
            Ngân Hàng Câu Hỏi & Tạo Đề Theo Ma Trận
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Câu hỏi giáo viên tạo hoặc tải lên liên tục đều tự động cập nhật vào ngân hàng · Sinh đề tự động từ ma trận · Học sinh luyện tập chấm điểm ngay.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200 overflow-x-auto">
            <button
              type="button"
              onClick={() => setTab('bank')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                tab === 'bank' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Ngân hàng ({questions.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('matrix')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                tab === 'matrix' ? 'bg-amber-400 text-slate-950 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tạo đề theo ma trận
            </button>
            <button
              type="button"
              onClick={() => setTab('practice')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                tab === 'practice' ? 'bg-teal-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Đề sẵn & Luyện thi ({exams.length})
            </button>
          </div>

          {showTeacherBankTools && (
            <>
              <button
                type="button"
                onClick={() => {
                  if (!isTeacher) {
                    onOpenAuth('login', 'teacher');
                    return;
                  }
                  if (exams.length === 0) {
                    setTab('matrix');
                    showToast({
                      variant: 'info',
                      title: 'Chưa có đề gốc để trộn',
                      description:
                        'Thầy/cô hãy bấm "Sinh Đề Thi Từ Ma Trận" để tạo đề gốc trước, hệ thống sẽ mở ngay cửa sổ Trộn nhiều mã đề.',
                    });
                    return;
                  }
                  openShuffleForExam(exams[0]);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:brightness-110 transition-all whitespace-nowrap shrink-0"
                title="Sinh nhiều mã đề (101, 102, 103, 104...) từ đề gốc kèm bảng đáp án tổng hợp"
              >
                <Shuffle className="h-4 w-4" />
                Trộn nhiều mã đề
              </button>

              <button
                type="button"
                onClick={() => {
                  setCleanupDefaultScope(tab === 'practice' ? 'exams' : 'questions');
                  setShowCleanupModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-rose-400 hover:text-rose-700 transition-colors whitespace-nowrap shrink-0"
                title="Lọc và xóa bớt đề thi, câu hỏi hoặc tài liệu quá cũ để giảm dung lượng"
              >
                <Archive className="h-4 w-4 text-slate-500" />
                Dọn dữ liệu cũ
              </button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{notice}</span>
          </div>
          {publishedExamPath && onOpenMaterials && (
            <button
              type="button"
              onClick={onOpenMaterials}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
            >
              Xem trong Kho học liệu
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-rose-600 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError('')}
            aria-label="Đóng thông báo lỗi"
            className="text-rose-400 hover:text-rose-700 p-0.5 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* TAB 1: QUESTION BANK */}
      {tab === 'bank' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Teacher Creation & Past Exam Importer Column */}
          {showTeacherBankTools && (
            <aside className="lg:col-span-4 space-y-4">
              {!isTeacher && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-xs space-y-2.5">
                  <div className="flex items-start gap-2.5 text-xs text-amber-900">
                    <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">Chế độ xem trước của Giáo viên: </span>
                      Thầy/cô cần đăng nhập tài khoản Giáo viên để AI đọc file đề thi và lưu câu hỏi vào Ngân hàng.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenAuth('login', 'teacher')}
                    className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    Đăng nhập Giáo viên ngay
                  </button>
                </div>
              )}

              {/* Past THPT Exam & Math Resource Uploader */}
              <div className="rounded-2xl border-2 border-blue-200 bg-gradient-to-b from-blue-50/70 to-white p-5 shadow-sm space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                      <Upload className="h-4 w-4 text-blue-600" />
                      Đưa Đề Thi THPT / Tài Liệu Vào Ngân Hàng
                    </h2>
                    <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">
                      Hỗ trợ đề thi PDF, Word (.docx), ảnh chụp đề (.png, .jpg), .txt, .json — AI tự tách câu hỏi, chuẩn hóa LaTeX & đối chiếu đáp án để thầy/cô duyệt trước khi lưu.
                    </p>
                  </div>
                </div>

                {/* Quick 3-step guide */}
                <div className="rounded-xl border border-blue-100 bg-white/90 px-3 py-2 text-[11px] text-slate-600 space-y-1">
                  <div className="font-semibold text-blue-800">Quy trình 3 bước nhanh:</div>
                  <div>1. Tải file đề thi (PDF / Word / Ảnh) hoặc dán nội dung</div>
                  <div>2. Gắn tên nguồn đề & đính kèm bảng đáp án (nếu có)</div>
                  <div>3. AI tách câu hỏi → Thầy/cô xem trước, sửa & lưu hàng loạt</div>
                </div>

                <input
                  ref={importFileRef}
                  type="file"
                  multiple
                  accept=".pdf,.docx,.txt,.csv,.json,.png,.jpg,.jpeg,.webp"
                  onChange={handleSelectExamFiles}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={importLoading || examFiles.length >= 5}
                  onClick={() => importFileRef.current?.click()}
                  className="w-full flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-blue-400 bg-blue-50/80 px-3 py-3 text-xs font-semibold text-blue-800 hover:bg-blue-100/80 transition-colors disabled:opacity-50"
                >
                  <Upload className="h-4 w-4 text-blue-600" />
                  <span>Chọn file đề thi / tài liệu Toán ({examFiles.length}/5)</span>
                  <span className="text-[10px] font-normal text-slate-500">
                    PDF, Word (.docx), Ảnh chụp đề, .txt, .json (tối đa 20MB/tệp)
                  </span>
                </button>

                {examFiles.length > 0 && (
                  <div className="space-y-1.5">
                    {examFiles.map((f, idx) => (
                      <div
                        key={`${f.fileName}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <FileText className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                          <span className="truncate font-medium text-slate-800">{f.fileName}</span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {formatFileSize(f.size)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setExamFiles((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-rose-600 shrink-0"
                          title="Xóa tệp"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nhãn nguồn đề / Năm thi (để dễ tìm & lọc lại)
                  </label>
                  <input
                    type="text"
                    value={importSourceLabel}
                    onChange={(e) => setImportSourceLabel(e.target.value)}
                    placeholder="VD: Đề thi THPT QG 2024 - Mã 101"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                {/* Optional Answer Key Section */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowAnswerKeyBox(!showAnswerKeyBox)}
                    className="w-full flex items-center justify-between text-xs font-semibold text-slate-700 hover:text-blue-700"
                  >
                    <span className="flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5 text-amber-500" />
                      Đính kèm bảng đáp án riêng (tùy chọn)
                    </span>
                    <span className="text-[11px] text-blue-600">
                      {showAnswerKeyBox ? 'Thu gọn' : 'Mở'}
                    </span>
                  </button>

                  {showAnswerKeyBox && (
                    <div className="space-y-2 pt-1">
                      <input
                        ref={answerKeyFileRef}
                        type="file"
                        multiple
                        accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp"
                        onChange={handleSelectAnswerKeyFiles}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => answerKeyFileRef.current?.click()}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700"
                      >
                        + Chọn file bảng đáp án / lời giải ({answerKeyFiles.length}/2)
                      </button>
                      {answerKeyFiles.map((kf, idx) => (
                        <div
                          key={`${kf.fileName}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px]"
                        >
                          <span className="truncate text-amber-900">{kf.fileName}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setAnswerKeyFiles((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-amber-700 hover:text-rose-600"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                      <textarea
                        rows={2}
                        value={answerKeyText}
                        onChange={(e) => setAnswerKeyText(e.target.value)}
                        placeholder="Hoặc dán nhanh đáp án: 1A 2C 3D 4B 5A..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  )}
                </div>

                <textarea
                  rows={3}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder="Hoặc dán trực tiếp câu hỏi từ Word/Web (Câu 1: ... A. ... B. ... C. ... D. ...)"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                />

                <button
                  type="button"
                  disabled={importLoading || (examFiles.length === 0 && !importText.trim())}
                  onClick={handleExtractExamForReview}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-teal-600 py-2.5 text-xs font-bold text-white shadow-sm hover:brightness-105 disabled:opacity-40"
                >
                  {importLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      AI đang đọc đề & tách câu hỏi...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      AI Đọc Đề & Xem Trước Câu Hỏi
                    </>
                  )}
                </button>
              </div>

              {/* Manual + Quick AI Creation Card */}
              <div className="rounded-2xl border border-blue-200/80 bg-white p-5 shadow-sm space-y-3.5">
                <div className="flex items-center justify-between">
                  <h2 className="font-bold text-slate-900 text-sm">Soạn nhanh / AI tạo câu mới</h2>
                  <button
                    type="button"
                    onClick={() => {
                      if (!isTeacher) {
                        onOpenAuth('login', 'teacher');
                        return;
                      }
                      setShowCreateQ(!showCreateQ);
                    }}
                    className="flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tạo câu hỏi
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Dạng câu hỏi (Cấu trúc 4 phần)
                  </label>
                  <select
                    value={qType}
                    onChange={(e) => handleSwitchQType(e.target.value as QuestionType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="mcq">Phần I · Trắc nghiệm 4 lựa chọn</option>
                    <option value="true_false">Phần II · Trắc nghiệm Đúng/Sai (4 ý)</option>
                    <option value="short_answer">Phần III · Trả lời ngắn (TLN)</option>
                    <option value="essay">Phần IV · Tự luận</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Khối mặc định</label>
                    <select
                      value={qGrade}
                      onChange={(e) => setQGrade(e.target.value as GradeLevel)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                    >
                      <option value="10">Toán 10</option>
                      <option value="11">Toán 11</option>
                      <option value="12">Toán 12</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Mức độ</label>
                    <select
                      value={qDiff}
                      onChange={(e) => setQDiff(e.target.value as DifficultyLevel)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                    >
                      <option value="Nhận biết">Nhận biết</option>
                      <option value="Thông hiểu">Thông hiểu</option>
                      <option value="Vận dụng">Vận dụng</option>
                      <option value="Vận dụng cao">Vận dụng cao</option>
                    </select>
                  </div>
                </div>

                <input
                  type="text"
                  value={qChapter}
                  onChange={(e) => setQChapter(e.target.value)}
                  placeholder="Chương học"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={qTopic}
                  onChange={(e) => setQTopic(e.target.value)}
                  placeholder="Chủ đề / Dạng toán"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                />

                <label className="flex items-start gap-2 rounded-xl border border-teal-200 bg-teal-50/60 p-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoPublishQuestions}
                    onChange={(e) => setAutoPublishQuestions(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  <span className="text-[11px] font-medium text-teal-950 leading-snug">
                    Tự động phân loại & cập nhật bộ câu hỏi lên Kho Học Liệu
                  </span>
                </label>

                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={aiCount}
                    onChange={(e) => setAiCount(Number(e.target.value))}
                    className="w-16 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={handleAIGenerateQuestions}
                    className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    AI tạo & lưu ngân hàng
                  </button>
                </div>
              </div>
            </aside>
          )}

          {/* Question List */}
          <section className={`${showTeacherBankTools ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-4`}>
            {showCreateQ && isTeacher && (
              <form
                onSubmit={handleSaveManualQuestion}
                className="rounded-2xl border-2 border-amber-300 bg-white shadow-md overflow-hidden"
              >
                {/* Crisp Header Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-amber-50 via-yellow-50/70 to-white px-5 py-3.5 border-b border-amber-200">
                  <div>
                    <div className="font-bold text-amber-900 text-sm">
                      Soạn câu hỏi mới — {QUESTION_TYPE_META[qType].fullLabel}
                    </div>
                    <p className="text-[11px] text-amber-800/80 mt-0.5">
                      Hỗ trợ đủ 4 dạng câu hỏi GDPT 2018 và thanh công thức Toán THPT đầy đủ (lớp 10–12).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {qType === 'mcq' && (
                      <button
                        type="button"
                        onClick={handleManualAutoSplit}
                        title="Tự tách đề bài, 4 đáp án A/B/C/D, đáp án đúng và lời giải từ nội dung đã dán"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-50 transition-colors"
                      >
                        <Scissors className="h-3.5 w-3.5 text-amber-600" />
                        Tự tách A/B/C/D
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowLivePreview((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                        showLivePreview
                          ? 'border-blue-300 bg-blue-50 text-blue-800'
                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {showLivePreview ? (
                        <Eye className="h-3.5 w-3.5 text-blue-600" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                      )}
                      Xem trước công thức
                    </button>
                  </div>
                </div>

                <div className="p-5 space-y-3.5">
                  {/* Question Type Selector + Points */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(['mcq', 'true_false', 'short_answer', 'essay'] as QuestionType[]).map((qt) => (
                        <button
                          key={qt}
                          type="button"
                          onClick={() => handleSwitchQType(qt)}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors ${
                            qType === qt
                              ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-400'
                          }`}
                        >
                          {QUESTION_TYPE_META[qt].partLabel}: {QUESTION_TYPE_META[qt].shortLabel}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="font-semibold text-slate-600">Điểm:</span>
                      <input
                        type="number"
                        step="0.25"
                        min={0.25}
                        max={10}
                        value={qPoints}
                        onChange={(e) => setQPoints(Number(e.target.value) || 0.25)}
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-center font-bold text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Full Vietnamese THPT Math Formula Keyboard */}
                  <MathSymbolToolbar
                    onInsert={handleInsertMathSymbol}
                    activeFieldLabel={activeMathFieldLabel}
                  />

                  {/* Question Content */}
                  <div>
                    <textarea
                      ref={qContentRef}
                      rows={3}
                      required
                      value={qContent}
                      onFocus={() => setActiveMathField('content')}
                      onPaste={handleQuestionPaste}
                      onChange={(e) => setQContent(e.target.value)}
                      placeholder={
                        qType === 'mcq'
                          ? 'Nhập đề bài (bấm nút trên thanh công thức để chèn ký hiệu) hoặc dán nguyên câu hỏi có A. ... B. ... C. ... D. ... để tự tách đáp án...'
                          : qType === 'true_false'
                            ? 'Nhập phần đề dẫn cho câu Trắc nghiệm Đúng/Sai (sau đó nhập 4 mệnh đề a, b, c, d bên dưới)...'
                            : qType === 'short_answer'
                              ? 'Nhập đề bài Trả lời ngắn (nêu rõ yêu cầu làm tròn nếu kết quả là số thập phân)...'
                              : 'Nhập đề bài Tự luận (có thể chia các ý a), b) rõ ràng)...'
                      }
                      className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none transition-colors ${
                        activeMathField === 'content'
                          ? 'border-blue-500 ring-2 ring-blue-100'
                          : 'border-slate-300 focus:border-blue-500'
                      }`}
                    />
                  </div>

                  {/* Type-specific inputs */}
                  {qType === 'mcq' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {(['A', 'B', 'C', 'D'] as const).map((lbl, idx) => {
                        const fieldKey = `opt${idx}` as 'opt0' | 'opt1' | 'opt2' | 'opt3';
                        const isCorrect = qCorrect === idx;
                        const isFocused = activeMathField === fieldKey;
                        return (
                          <div
                            key={lbl}
                            className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 transition-colors ${
                              isCorrect
                                ? 'border-emerald-400 bg-emerald-50/60'
                                : isFocused
                                  ? 'border-blue-400 bg-blue-50/30'
                                  : 'border-slate-200 bg-slate-50/40'
                            }`}
                          >
                            <label
                              title={`Chọn đáp án ${lbl} là đáp án đúng`}
                              className="inline-flex items-center gap-1.5 cursor-pointer select-none shrink-0"
                            >
                              <input
                                type="radio"
                                name="correctOpt"
                                checked={isCorrect}
                                onChange={() => setQCorrect(idx)}
                                className="accent-emerald-600"
                              />
                              <span
                                className={`text-xs font-extrabold ${
                                  isCorrect ? 'text-emerald-700' : 'text-slate-600'
                                }`}
                              >
                                {lbl}.
                              </span>
                            </label>
                            <input
                              ref={(el) => {
                                qOptRefs.current[idx] = el;
                              }}
                              type="text"
                              required
                              value={qOpts[idx]}
                              onFocus={() => setActiveMathField(fieldKey)}
                              onPaste={(e) =>
                                handleOptionOrExplainPaste(e, qOpts[idx], (nextVal) => {
                                  setQOpts((prev) => {
                                    const copy = [...prev] as [string, string, string, string];
                                    copy[idx] = nextVal;
                                    return copy;
                                  });
                                })
                              }
                              onChange={(e) => {
                                const next = [...qOpts] as [string, string, string, string];
                                next[idx] = e.target.value;
                                setQOpts(next);
                              }}
                              placeholder={`Nội dung đáp án ${lbl}`}
                              className="flex-1 bg-transparent px-1 py-1 text-xs text-slate-900 placeholder-slate-400 focus:outline-none"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {qType === 'true_false' && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold text-indigo-900">
                        4 mệnh đề Đúng / Sai (mỗi ý 0,25 điểm — tổng 1,0 điểm/câu):
                      </div>
                      {(['a', 'b', 'c', 'd'] as const).map((lbl, idx) => {
                        const fieldKey = `opt${idx}` as 'opt0' | 'opt1' | 'opt2' | 'opt3';
                        const item = qTfItems[idx];
                        const isFocused = activeMathField === fieldKey;
                        return (
                          <div
                            key={lbl}
                            className={`flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-xl border px-3 py-1.5 transition-colors ${
                              isFocused
                                ? 'border-blue-400 bg-blue-50/30'
                                : 'border-slate-200 bg-slate-50/40'
                            }`}
                          >
                            <span className="text-xs font-extrabold text-indigo-800 shrink-0">
                              {lbl})
                            </span>
                            <input
                              ref={(el) => {
                                qOptRefs.current[idx] = el;
                              }}
                              type="text"
                              required
                              value={item.text}
                              onFocus={() => setActiveMathField(fieldKey)}
                              onPaste={(e) =>
                                handleOptionOrExplainPaste(e, item.text, (nextVal) => {
                                  setQTfItems((prev) => {
                                    const copy = [...prev] as [
                                      TrueFalseStatement,
                                      TrueFalseStatement,
                                      TrueFalseStatement,
                                      TrueFalseStatement,
                                    ];
                                    copy[idx] = { ...copy[idx], text: nextVal };
                                    return copy;
                                  });
                                })
                              }
                              onChange={(e) => {
                                setQTfItems((prev) => {
                                  const copy = [...prev] as [
                                    TrueFalseStatement,
                                    TrueFalseStatement,
                                    TrueFalseStatement,
                                    TrueFalseStatement,
                                  ];
                                  copy[idx] = { ...copy[idx], text: e.target.value };
                                  return copy;
                                });
                              }}
                              placeholder={`Nội dung mệnh đề ${lbl})...`}
                              className="flex-1 min-w-[160px] bg-transparent px-1 py-1 text-xs text-slate-900 placeholder-slate-400 focus:outline-none"
                            />
                            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setQTfItems((prev) => {
                                    const copy = [...prev] as [
                                      TrueFalseStatement,
                                      TrueFalseStatement,
                                      TrueFalseStatement,
                                      TrueFalseStatement,
                                    ];
                                    copy[idx] = { ...copy[idx], isTrue: true };
                                    return copy;
                                  })
                                }
                                className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                                  item.isTrue
                                    ? 'bg-emerald-600 text-white'
                                    : 'text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                Đúng
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setQTfItems((prev) => {
                                    const copy = [...prev] as [
                                      TrueFalseStatement,
                                      TrueFalseStatement,
                                      TrueFalseStatement,
                                      TrueFalseStatement,
                                    ];
                                    copy[idx] = { ...copy[idx], isTrue: false };
                                    return copy;
                                  })
                                }
                                className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                                  !item.isTrue
                                    ? 'bg-rose-600 text-white'
                                    : 'text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                Sai
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {qType === 'short_answer' && (
                    <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-3 space-y-1.5">
                      <label className="block text-xs font-bold text-teal-900">
                        Đáp số Trả lời ngắn (tối đa 4 ký tự nếu tô phiếu, VD: 12 ; -3,5 ; 0,25)
                      </label>
                      <input
                        ref={qShortRef}
                        type="text"
                        required
                        value={qShortAnswer}
                        onFocus={() => setActiveMathField('shortAnswer')}
                        onChange={(e) => setQShortAnswer(e.target.value)}
                        placeholder="Nhập đáp số chính xác (VD: 12,5)"
                        className="w-full sm:w-64 rounded-lg border border-teal-300 bg-white px-3 py-2 text-sm font-bold text-teal-950 placeholder-slate-400 focus:border-teal-600 focus:outline-none"
                      />
                    </div>
                  )}

                  {/* Explanation / Grading Rubric */}
                  <textarea
                    ref={qExplainRef}
                    rows={qType === 'essay' ? 4 : 2}
                    value={qExplain}
                    onFocus={() => setActiveMathField('explain')}
                    onChange={(e) => setQExplain(e.target.value)}
                    placeholder={
                      qType === 'essay'
                        ? 'Nhập đáp án & hướng dẫn chấm chi tiết kèm biểu điểm từng bước (VD: +0,25đ, +0,5đ...)...'
                        : 'Lời giải chi tiết (tùy chọn — cũng hỗ trợ bấm chèn công thức toán)'
                    }
                    className={`w-full rounded-xl border bg-white px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none transition-colors ${
                      activeMathField === 'explain'
                        ? 'border-blue-500 ring-2 ring-blue-100'
                        : 'border-slate-300 focus:border-blue-500'
                    }`}
                  />

                  {/* Dual Illustration Builder (Question + Solution) */}
                  <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-indigo-950">
                          Hình minh họa Đề bài &amp; Đáp án (2D · 3D · Đồ thị · Thực tế)
                        </div>
                        <div className="text-[11px] text-slate-600">
                          AI tự vẽ đồng bộ 2 hình hoặc thầy/cô tải ảnh từ máy tính lên.
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={qDraftGeneratingVisual !== null || !qContent.trim()}
                        onClick={() => handleGenerateDraftVisual('both')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        {qDraftGeneratingVisual === 'both' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {qDraftGeneratingVisual === 'both'
                          ? 'AI đang vẽ 2 hình...'
                          : 'AI vẽ cả Hình Đề & Đáp án'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <MathDiagramPreview
                        role="question"
                        spec={qVisualSpec}
                        imageDataUrl={qImageDataUrl}
                        canEdit
                        compact
                        generating={
                          qDraftGeneratingVisual === 'question' ||
                          qDraftGeneratingVisual === 'both'
                        }
                        onGenerate={(hint, styleCat) =>
                          handleGenerateDraftVisual('question', hint, styleCat)
                        }
                        onUploadImage={(dataUrl) => {
                          setQImageDataUrl(dataUrl);
                          setQVisualSpec(undefined);
                        }}
                        onRemove={() => {
                          setQVisualSpec(undefined);
                          setQImageDataUrl(undefined);
                        }}
                      />
                      <MathDiagramPreview
                        role="solution"
                        spec={qSolutionVisualSpec}
                        imageDataUrl={qSolutionImageDataUrl}
                        canEdit
                        compact
                        generating={
                          qDraftGeneratingVisual === 'solution' ||
                          qDraftGeneratingVisual === 'both'
                        }
                        onGenerate={(hint, styleCat) =>
                          handleGenerateDraftVisual('solution', hint, styleCat)
                        }
                        onUploadImage={(dataUrl) => {
                          setQSolutionImageDataUrl(dataUrl);
                          setQSolutionVisualSpec(undefined);
                        }}
                        onRemove={() => {
                          setQSolutionVisualSpec(undefined);
                          setQSolutionImageDataUrl(undefined);
                        }}
                      />
                    </div>
                  </div>

                  {/* Live KaTeX Preview */}
                  {showLivePreview &&
                    (qContent.trim() ||
                      qOpts.some((o) => o.trim()) ||
                      qTfItems.some((it) => it.text.trim()) ||
                      qShortAnswer.trim() ||
                      qExplain.trim()) && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                          <span>Xem trước hiển thị thực tế ({QUESTION_TYPE_META[qType].partLabel})</span>
                          <span className="text-emerald-700 normal-case font-semibold">
                            {qType === 'mcq'
                              ? `Đáp án đúng: ${(['A', 'B', 'C', 'D'] as const)[qCorrect]}`
                              : qType === 'true_false'
                                ? `Đáp án: ${qTfItems.map((it) => (it.isTrue ? 'Đ' : 'S')).join('-')}`
                                : qType === 'short_answer'
                                  ? `Đáp số: ${qShortAnswer || '...'}`
                                  : `Tự luận (${fmtVnNum(qPoints)} điểm)`}
                          </span>
                        </div>
                        {qContent.trim() && (
                          <div className="text-sm text-slate-900 leading-relaxed">
                            <MathText text={qContent} />
                          </div>
                        )}
                        {qType === 'mcq' && qOpts.some((o) => o.trim()) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {(['A', 'B', 'C', 'D'] as const).map((lbl, idx) => (
                              <div
                                key={lbl}
                                className={`rounded-lg border px-3 py-1.5 text-xs flex items-baseline gap-1.5 ${
                                  qCorrect === idx
                                    ? 'border-emerald-400 bg-emerald-50 text-emerald-950 font-semibold'
                                    : 'border-slate-200 bg-white text-slate-800'
                                }`}
                              >
                                <span className="font-bold shrink-0">{lbl}.</span>
                                <MathText text={qOpts[idx] || '...'} />
                              </div>
                            ))}
                          </div>
                        )}
                        {qType === 'true_false' && qTfItems.some((it) => it.text.trim()) && (
                          <div className="space-y-1.5">
                            {(['a', 'b', 'c', 'd'] as const).map((lbl, idx) => (
                              <div
                                key={lbl}
                                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs flex items-center justify-between gap-2"
                              >
                                <div className="flex items-baseline gap-1.5">
                                  <span className="font-bold shrink-0">{lbl})</span>
                                  <MathText text={qTfItems[idx].text || '...'} />
                                </div>
                                <span
                                  className={`rounded px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                                    qTfItems[idx].isTrue
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-rose-100 text-rose-700'
                                  }`}
                                >
                                  {qTfItems[idx].isTrue ? 'Đúng' : 'Sai'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                        {qExplain.trim() && (
                          <div className="rounded-lg bg-blue-50/70 border border-blue-100 px-3 py-2 text-xs text-slate-700">
                            <span className="font-bold text-blue-800 mr-1.5">
                              {qType === 'essay' ? 'Hướng dẫn chấm:' : 'Lời giải:'}
                            </span>
                            <MathText text={qExplain} />
                          </div>
                        )}
                      </div>
                    )}

                  {/* Footer Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-500">
                      Mẹo: Copy từ MathType ở chế độ TeX (<code className="text-slate-700">\(...\)</code>) dán vào đây sẽ tự đổi sang công thức đẹp.
                    </span>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCreateQ(false)}
                        className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Đóng
                      </button>
                      <button
                        type="submit"
                        className="rounded-lg bg-amber-400 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 shadow-xs"
                      >
                        Lưu vào Ngân hàng
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            )}

            {/* Filters */}
            <div className="rounded-2xl border border-blue-200/80 bg-white p-4 shadow-sm flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadData()}
                  placeholder="Tìm câu hỏi, chủ đề, hoặc nguồn đề (VD: THPT 2024)..."
                  className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'all' | QuestionType)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">Tất cả 4 dạng câu</option>
                <option value="mcq">Phần I · TN 4 chọn 1</option>
                <option value="true_false">Phần II · Đúng/Sai</option>
                <option value="short_answer">Phần III · Trả lời ngắn</option>
                <option value="essay">Phần IV · Tự luận</option>
              </select>
              <select
                value={gradeFilter}
                onChange={(e) => setGradeFilter(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">Tất cả khối</option>
                <option value="12">Toán 12</option>
                <option value="11">Toán 11</option>
                <option value="10">Toán 10</option>
              </select>
              <select
                value={diffFilter}
                onChange={(e) => setDiffFilter(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">Mọi mức độ</option>
                <option value="Nhận biết">Nhận biết</option>
                <option value="Thông hiểu">Thông hiểu</option>
                <option value="Vận dụng">Vận dụng</option>
                <option value="Vận dụng cao">Vận dụng cao</option>
              </select>
              {Array.from(new Set(questions.map((q) => q.source).filter(Boolean))).length > 0 && (
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="max-w-[180px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
                >
                  <option value="all">Tất cả nguồn đề</option>
                  {Array.from(new Set(questions.map((q) => q.source).filter((s): s is string => Boolean(s)))).map(
                    (src) => (
                      <option key={src} value={src}>
                        {src}
                      </option>
                    )
                  )}
                </select>
              )}
              <button
                type="button"
                onClick={() => loadData()}
                className="rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Tìm
              </button>
              {isTeacher &&
                questions.some(
                  (q) =>
                    q.questionType === 'essay' &&
                    ((!q.visualSpec && !q.imageDataUrl) ||
                      (!q.solutionVisualSpec && !q.solutionImageDataUrl))
                ) && (
                  <button
                    type="button"
                    disabled={batchDrawingEssays}
                    onClick={handleBatchDrawEssayVisuals}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                    title="Tự động dùng AI phân tích và vẽ cả Hình Đề bài & Hình Đáp án (2D, 3D, Đồ thị, Thực tế) cho các câu Tự luận"
                  >
                    {batchDrawingEssays ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {batchDrawingEssays
                      ? 'AI đang vẽ Hình Đề & Đáp án...'
                      : `AI vẽ Hình Đề & Đáp án Tự luận (${questions.filter((q) => q.questionType === 'essay' && ((!q.visualSpec && !q.imageDataUrl) || (!q.solutionVisualSpec && !q.solutionImageDataUrl))).length})`}
                  </button>
                )}
            </div>

            {loading ? (
              <div className="h-40 flex items-center justify-center text-blue-700">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            ) : (
              <div className="space-y-3">
                {questions
                  .filter((q) => (sourceFilter === 'all' || q.source === sourceFilter) && (typeFilter === 'all' || (q.questionType || 'mcq') === typeFilter))
                  .map((q, idx, filteredArr) => {
                    const qt: QuestionType = q.questionType || 'mcq';
                    const meta = QUESTION_TYPE_META[qt];
                    return (
                      <article
                        key={q.id}
                        className="rounded-2xl border border-blue-100 bg-white p-5 shadow-sm space-y-3 hover:border-blue-300 transition-colors"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${meta.badgeCls}`}>
                              {meta.partLabel} · {meta.shortLabel}
                            </span>
                            <span className="font-semibold text-blue-700">
                              Câu #{filteredArr.length - idx} · Toán {q.grade} · {q.chapter} · {q.difficulty}
                              {typeof q.points === 'number' && q.points > 0 ? ` · ${fmtVnNum(q.points)}đ` : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSourceFilter((prev) => (prev === (q.source || '') ? 'all' : q.source || 'all'))}
                              className="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                              title="Lọc theo nguồn này"
                            >
                              {q.source || q.createdByName}
                            </button>
                            {isTeacher &&
                              (!cloudQuestionIds.has(q.id) ||
                                isAdmin ||
                                q.createdBy === auth.currentUser?.uid) && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (cloudQuestionIds.has(q.id)) {
                                      await deleteFirestoreQuestion(q.id);
                                    } else {
                                      await apiFetch(`/api/questions/${q.id}`, { method: 'DELETE' });
                                    }
                                    await loadData();
                                  }}
                                  className="text-slate-400 hover:text-rose-600"
                                  title="Xóa câu hỏi"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                          </div>
                        </div>

                        <div className="text-sm font-medium text-slate-900">
                          <MathText text={q.content} />
                        </div>

                        {(q.visualSpec || q.imageDataUrl) && (
                          <MathDiagramPreview
                            role="question"
                            spec={q.visualSpec}
                            imageDataUrl={q.imageDataUrl}
                            canEdit={isTeacher}
                            generating={generatingVisualIds.has(q.id)}
                            onGenerate={(hint, styleCat) =>
                              handleGenerateVisualForQuestion(q, 'question', hint, styleCat)
                            }
                            onUploadImage={(dataUrl) =>
                              handleUploadVisualForQuestion(q, 'question', dataUrl)
                            }
                            onRemove={() => handleRemoveVisualForQuestion(q, 'question')}
                            compact
                          />
                        )}

                        {qt === 'mcq' && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            {q.options.map((opt, oIdx) => (
                              <div
                                key={oIdx}
                                className={`rounded-xl border px-3 py-2 ${
                                  oIdx === q.correctIndex
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-medium'
                                    : 'border-slate-200 bg-slate-50 text-slate-700'
                                }`}
                              >
                                <span className="font-bold mr-1.5">{['A', 'B', 'C', 'D'][oIdx]}.</span>
                                <MathText text={opt} className="inline" />
                              </div>
                            ))}
                          </div>
                        )}

                        {qt === 'true_false' && Array.isArray(q.trueFalseItems) && (
                          <div className="space-y-1.5 text-xs">
                            {q.trueFalseItems.map((item, sIdx) => (
                              <div
                                key={sIdx}
                                className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 flex items-center justify-between gap-2"
                              >
                                <div className="text-slate-800">
                                  <span className="font-bold text-indigo-800 mr-1.5">
                                    {['a', 'b', 'c', 'd'][sIdx]})
                                  </span>
                                  <MathText text={item.text} className="inline" />
                                </div>
                                <span
                                  className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                    item.isTrue
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-rose-100 text-rose-700'
                                  }`}
                                >
                                  {item.isTrue ? 'Đúng' : 'Sai'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {qt === 'short_answer' && (
                          <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2 text-xs text-teal-950">
                            Đáp số trả lời ngắn:{' '}
                            <strong className="font-extrabold text-sm ml-1">{q.shortAnswer || '—'}</strong>
                          </div>
                        )}

                        {qt === 'essay' && (
                          <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3.5 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                            <span>
                              Bài tập Tự luận ({fmtVnNum(q.points ?? 1.5)} điểm) — Mở mục bên dưới để xem đáp án, biểu điểm &amp; hình minh họa.
                            </span>
                            {(q.visualSpec || q.imageDataUrl) && (q.solutionVisualSpec || q.solutionImageDataUrl) ? (
                              <span className="font-bold text-emerald-700">Đủ Hình Đề &amp; Hình Đáp án</span>
                            ) : (
                              isTeacher && (
                                <button
                                  type="button"
                                  disabled={generatingVisualIds.has(q.id)}
                                  onClick={() => handleGenerateVisualForQuestion(q, 'both')}
                                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                                >
                                  {generatingVisualIds.has(q.id) ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Sparkles className="h-3 w-3" />
                                  )}
                                  {generatingVisualIds.has(q.id)
                                    ? 'Đang vẽ hình...'
                                    : 'AI vẽ cả Hình Đề & Đáp án'}
                                </button>
                              )
                            )}
                          </div>
                        )}

                        <details
                          className="text-xs text-slate-700"
                          open={qt === 'essay' && Boolean(q.solutionVisualSpec || q.solutionImageDataUrl)}
                        >
                          <summary className="cursor-pointer font-semibold text-blue-700 hover:text-blue-800">
                            {qt === 'essay'
                              ? `Xem hướng dẫn chấm, biểu điểm${q.solutionVisualSpec || q.solutionImageDataUrl ? ' & hình vẽ minh họa' : ''}`
                              : `Xem hướng dẫn giải${q.solutionVisualSpec || q.solutionImageDataUrl ? ' & hình vẽ' : ''}`}
                          </summary>
                          <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                            <MathText text={q.explanation} />
                            {isTeacher && !q.visualSpec && !q.imageDataUrl && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200/80 bg-blue-50/50 px-2.5 py-2">
                                <span className="text-[11px] font-semibold text-blue-900">
                                  Câu này chưa có Hình minh họa Đề bài:
                                </span>
                                <button
                                  type="button"
                                  disabled={generatingVisualIds.has(q.id)}
                                  onClick={() => handleGenerateVisualForQuestion(q, 'both')}
                                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700 disabled:opacity-60"
                                >
                                  {generatingVisualIds.has(q.id) ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Sparkles className="h-3 w-3" />
                                  )}
                                  AI vẽ đồng bộ Hình Đề &amp; Đáp án
                                </button>
                              </div>
                            )}
                            {isTeacher && !q.visualSpec && !q.imageDataUrl && (
                              <MathDiagramPreview
                                role="question"
                                spec={q.visualSpec}
                                imageDataUrl={q.imageDataUrl}
                                canEdit={isTeacher}
                                generating={generatingVisualIds.has(q.id)}
                                onGenerate={(hint, styleCat) =>
                                  handleGenerateVisualForQuestion(q, 'question', hint, styleCat)
                                }
                                onUploadImage={(dataUrl) =>
                                  handleUploadVisualForQuestion(q, 'question', dataUrl)
                                }
                                onRemove={() => handleRemoveVisualForQuestion(q, 'question')}
                                compact
                              />
                            )}
                            <MathDiagramPreview
                              role="solution"
                              spec={q.solutionVisualSpec}
                              imageDataUrl={q.solutionImageDataUrl}
                              canEdit={isTeacher}
                              generating={generatingVisualIds.has(q.id)}
                              onGenerate={(hint, styleCat) =>
                                handleGenerateVisualForQuestion(q, 'solution', hint, styleCat)
                              }
                              onUploadImage={(dataUrl) =>
                                handleUploadVisualForQuestion(q, 'solution', dataUrl)
                              }
                              onRemove={() => handleRemoveVisualForQuestion(q, 'solution')}
                              compact
                            />
                          </div>
                        </details>
                      </article>
                    );
                  })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: MATRIX EXAM GENERATOR (FULL 4-PART GDPT 2018) */}
      {tab === 'matrix' && (() => {
        const calcPart = (t: QuestionType) => {
          const rows = matrixRows.filter((r) => (r.questionType || 'mcq') === t);
          const count = rows.reduce((s, r) => s + (Number(r.count) || 0), 0);
          const pts = rows.reduce(
            (s, r) =>
              s +
              (Number(r.count) || 0) *
                (typeof r.pointsPerQuestion === 'number' && r.pointsPerQuestion > 0
                  ? r.pointsPerQuestion
                  : QUESTION_TYPE_META[t].defaultPoints),
            0
          );
          return { count, pts: Number(pts.toFixed(2)) };
        };
        const p1 = calcPart('mcq');
        const p2 = calcPart('true_false');
        const p3 = calcPart('short_answer');
        const p4 = calcPart('essay');
        const totalQuestions = p1.count + p2.count + p3.count + p4.count;
        const totalPoints = Number((p1.pts + p2.pts + p3.pts + p4.pts).toFixed(2));
        const isExactTen = Math.abs(totalPoints - 10) < 0.01;

        const addRowForType = (qTypeToAdd: QuestionType) => {
          const defaultTopics: Record<GradeLevel, string> = {
            '10': 'Hàm số bậc hai & Tọa độ Oxy',
            '11': 'Đạo hàm & Quan hệ vuông góc',
            '12': 'Ứng dụng đạo hàm & Tích phân',
          };
          const topic = defaultTopics[examGrade];
          const defaultDiff: DifficultyLevel = qTypeToAdd === 'essay' ? 'Vận dụng' : 'Thông hiểu';
          const defaultPts = QUESTION_TYPE_META[qTypeToAdd].defaultPoints;
          const newRow: MatrixRow = {
            topic,
            grade: examGrade,
            difficulty: defaultDiff,
            questionType: qTypeToAdd,
            count: qTypeToAdd === 'mcq' ? 4 : qTypeToAdd === 'short_answer' ? 2 : 1,
            pointsPerQuestion: defaultPts,
            ...(qTypeToAdd === 'true_false'
              ? { subItems: createDefaultTfSubItems(topic) }
              : qTypeToAdd === 'essay'
              ? { subItems: createDefaultEssaySubItems(topic, defaultPts, defaultDiff) }
              : {}),
          };
          const newIdx = matrixRows.length;
          setMatrixRows((prev) => [...prev, newRow]);
          if (qTypeToAdd === 'true_false' || qTypeToAdd === 'essay') {
            setExpandedMatrixRows((prev) => {
              const next = new Set(prev);
              next.add(newIdx);
              return next;
            });
          }
        };

        const toggleRowExpand = (idx: number) => {
          setExpandedMatrixRows((prev) => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx);
            else next.add(idx);
            return next;
          });
        };

        const expandableCount = matrixRows.filter((r) => {
          const t = r.questionType || 'mcq';
          return t === 'true_false' || t === 'essay';
        }).length;
        const allExpanded =
          expandableCount > 0 &&
          matrixRows.every((r, i) => {
            const t = r.questionType || 'mcq';
            return (t !== 'true_false' && t !== 'essay') || expandedMatrixRows.has(i);
          });

        const handleRemoveMatrixRow = (idx: number) => {
          setMatrixRows((prev) => prev.filter((_, i) => i !== idx));
          setExpandedMatrixRows((prev) => {
            const next = new Set<number>();
            prev.forEach((openIdx) => {
              if (openIdx < idx) next.add(openIdx);
              else if (openIdx > idx) next.add(openIdx - 1);
            });
            return next;
          });
        };

        const updateRowSubItems = (rowIdx: number, nextSubItems: MatrixSubItem[]) => {
          setMatrixRows((prev) =>
            prev.map((r, i) => (i === rowIdx ? { ...r, subItems: nextSubItems } : r))
          );
        };

        return (
          <div className="rounded-2xl border border-blue-200/80 bg-white p-6 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-blue-100">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="h-5 w-5 text-amber-500" />
                  Tạo Đề Thi Theo Ma Trận Chuẩn 4 Phần (GDPT 2018)
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Hỗ trợ đầy đủ <strong>Phần I (TN 4 lựa chọn)</strong> · <strong>Phần II (Đúng/Sai 4 ý)</strong> ·{' '}
                  <strong>Phần III (Trả lời ngắn)</strong> · <strong>Phần IV (Tự luận)</strong>. Tự ghép ngân hàng &amp; AI sinh bù nhanh song song.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={matrixFileRef}
                  type="file"
                  accept=".docx,.xlsx,.pdf,.csv,.txt,.json,.png,.jpg,.jpeg,.webp"
                  onChange={handleUploadMatrixFile}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={matrixLoading}
                  onClick={() => matrixFileRef.current?.click()}
                  className="flex items-center gap-2 rounded-xl border border-blue-300 bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
                >
                  {matrixLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  Tải file Ma trận &amp; Đặc tả (.docx / .xlsx / .pdf / Ảnh)
                </button>
                <button
                  type="button"
                  disabled={matrixLoading}
                  onClick={() => setShowPasteMatrixBox((v) => !v)}
                  className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <FileText className="h-3.5 w-3.5 text-blue-600" />
                  {showPasteMatrixBox ? 'Đóng ô dán' : 'Dán bảng ma trận'}
                </button>
              </div>
            </div>

            {showPasteMatrixBox && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 space-y-2.5">
                <div className="text-xs font-bold text-blue-950">
                  Dán trực tiếp bảng Ma trận / Bản đặc tả copy từ Word hoặc Excel:
                </div>
                <textarea
                  rows={5}
                  value={pastedMatrixText}
                  onChange={(e) => setPastedMatrixText(e.target.value)}
                  placeholder="Dán toàn bộ nội dung bảng Ma trận & Bản đặc tả (gồm Chương/Chủ đề, Nội dung/đơn vị kiến thức, số câu các phần I, II, III, IV)..."
                  className="w-full rounded-xl border border-blue-200 bg-white p-3 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowPasteMatrixBox(false);
                      setPastedMatrixText('');
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={matrixLoading || !pastedMatrixText.trim()}
                    onClick={handleParsePastedMatrix}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {matrixLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    AI Phân Tích Bảng Ma Trận
                  </button>
                </div>
              </div>
            )}

            {uploadedMatrixMeta && (
              <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 px-4 py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold text-emerald-950">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span>Đã nhận diện cấu trúc ma trận từ: {uploadedMatrixMeta.fileName}</span>
                    {typeof uploadedMatrixMeta.tableCount === 'number' && uploadedMatrixMeta.tableCount > 0 && (
                      <span className="rounded-md bg-emerald-100 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                        {uploadedMatrixMeta.tableCount} bảng
                      </span>
                    )}
                  </div>
                  {uploadedMatrixMeta.summaryNote && (
                    <p className="text-xs text-emerald-900">{uploadedMatrixMeta.summaryNote}</p>
                  )}
                  <p className="text-[11px] text-emerald-800">
                    Thầy/cô rà soát nhanh cột <strong>Chương / Nội dung / Yêu cầu cần đạt</strong> và tổng 10 điểm bên dưới rồi bấm <strong>Sinh Đề Thi</strong> — đề sinh ra sẽ bám sát đúng từng dòng ma trận này!
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setUploadedMatrixMeta(null)}
                  className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100"
                  aria-label="Ẩn thông báo ma trận"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* 1-Click Official Presets (Khối 10 / 11 Cuối kỳ 4 phần & Khối 12 THPT QG) */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-700">
                Mẫu ma trận chuẩn 10 điểm (chọn nhanh 1 chạm):
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {MATRIX_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyMatrixPreset(preset)}
                    className={`text-left rounded-xl border p-3 transition-all hover:shadow-xs ${
                      examGrade === preset.grade && examTitle === preset.title
                        ? 'border-blue-500 bg-blue-50/80 ring-1 ring-blue-300'
                        : 'border-slate-200 bg-slate-50/70 hover:border-blue-400 hover:bg-white'
                    }`}
                  >
                    <div className="text-xs font-extrabold text-blue-950">{preset.label}</div>
                    <div className="mt-1 text-[11px] font-semibold text-slate-600">
                      {preset.badge}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Live 4-Part Score Breakdown Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="rounded-xl border border-blue-200 bg-blue-50/60 px-3 py-2.5">
                <div className="text-[11px] font-bold text-blue-800">Phần I · TN 4 chọn 1</div>
                <div className="mt-0.5 text-sm font-extrabold text-slate-900 tabular-nums">
                  {p1.count} câu · {fmtVnNum(p1.pts)}đ
                </div>
              </div>
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 py-2.5">
                <div className="text-[11px] font-bold text-indigo-800">Phần II · Đúng/Sai</div>
                <div className="mt-0.5 text-sm font-extrabold text-slate-900 tabular-nums">
                  {p2.count} câu ({p2.count * 4} ý) · {fmtVnNum(p2.pts)}đ
                </div>
              </div>
              <div className="rounded-xl border border-teal-200 bg-teal-50/60 px-3 py-2.5">
                <div className="text-[11px] font-bold text-teal-800">Phần III · Trả lời ngắn</div>
                <div className="mt-0.5 text-sm font-extrabold text-slate-900 tabular-nums">
                  {p3.count} câu · {fmtVnNum(p3.pts)}đ
                </div>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2.5">
                <div className="text-[11px] font-bold text-amber-900">Phần IV · Tự luận</div>
                <div className="mt-0.5 text-sm font-extrabold text-slate-900 tabular-nums">
                  {p4.count} câu · {fmtVnNum(p4.pts)}đ
                </div>
              </div>
              <div
                className={`col-span-2 sm:col-span-1 rounded-xl border px-3 py-2.5 ${
                  isExactTen
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    : 'border-rose-300 bg-rose-50 text-rose-900'
                }`}
              >
                <div className="text-[11px] font-bold">Tổng thang điểm</div>
                <div className="mt-0.5 text-sm font-extrabold tabular-nums">
                  {fmtVnNum(totalPoints)} / 10 điểm
                </div>
                {!isExactTen && (
                  <div className="text-[10px] font-semibold opacity-80">
                    Chỉnh điểm/câu để đủ 10đ
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tên đề thi</label>
                <input
                  type="text"
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Khối lớp</label>
                <select
                  value={examGrade}
                  onChange={(e) => setExamGrade(e.target.value as GradeLevel)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="10">Toán 10</option>
                  <option value="11">Toán 11</option>
                  <option value="12">Toán 12</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Thời gian (phút)</label>
                <input
                  type="number"
                  min={10}
                  max={180}
                  value={examDuration}
                  onChange={(e) => setExamDuration(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            {expandableCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200/80 bg-indigo-50/50 px-3.5 py-2 text-xs">
                <div className="flex items-center gap-2 text-slate-700">
                  <CornerDownRight className="h-4 w-4 text-indigo-600 shrink-0" />
                  <span>
                    Các câu <strong>Phần II (Đúng/Sai 4 ý)</strong> và <strong>Phần IV (Tự luận)</strong> có thể xổ xuống để kiểm tra chi tiết từng ý, mức độ và biểu điểm.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedMatrixRows(
                      allExpanded ? new Set() : getExpandableIndices(matrixRows)
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-50 whitespace-nowrap shrink-0"
                >
                  {allExpanded ? (
                    <>
                      <ChevronRight className="h-3.5 w-3.5" />
                      Thu gọn tất cả ý
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" />
                      Xổ tất cả ý ({expandableCount} dòng)
                    </>
                  )}
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2.5 min-w-[180px]">Phần / Dạng câu</th>
                    <th className="py-2 pr-2.5 min-w-[290px]">Chương · Nội dung / Đơn vị kiến thức · Đặc tả</th>
                    <th className="py-2 pr-2.5">Khối</th>
                    <th className="py-2 pr-2.5">Mức độ</th>
                    <th className="py-2 pr-2.5">Số câu</th>
                    <th className="py-2 pr-2.5">Điểm/câu</th>
                    <th className="py-2 pr-2.5 text-right">Thành điểm</th>
                    <th className="py-2 text-right">Xóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matrixRows.map((row, idx) => {
                    const rowType: QuestionType = row.questionType || 'mcq';
                    const rowPts =
                      typeof row.pointsPerQuestion === 'number' && row.pointsPerQuestion > 0
                        ? row.pointsPerQuestion
                        : QUESTION_TYPE_META[rowType].defaultPoints;
                    const rowSubtotal = Number(((Number(row.count) || 0) * rowPts).toFixed(2));
                    const supportsSubItems = rowType === 'true_false' || rowType === 'essay';
                    const subItems: MatrixSubItem[] = Array.isArray(row.subItems) ? row.subItems : [];
                    const isExpanded = supportsSubItems && expandedMatrixRows.has(idx);
                    const subLevelSummary =
                      subItems.length > 0 ? summarizeSubItemsLevels(subItems) : '';
                    const essaySubPointsTotal =
                      rowType === 'essay'
                        ? Number(
                            subItems
                              .reduce((s, si) => s + (Number(si.points) || 0), 0)
                              .toFixed(2)
                          )
                        : 0;
                    const essayPointsMismatch =
                      rowType === 'essay' &&
                      subItems.length > 0 &&
                      essaySubPointsTotal > 0 &&
                      Math.abs(essaySubPointsTotal - rowSubtotal) > 0.01;

                    return (
                      <React.Fragment key={idx}>
                        <tr className="align-top">
                          <td className="py-2 pr-2.5 space-y-1.5">
                            <select
                              value={rowType}
                              onChange={(e) => {
                                const nextType = e.target.value as QuestionType;
                                const nextPts = QUESTION_TYPE_META[nextType].defaultPoints;
                                const next = [...matrixRows];
                                next[idx] = {
                                  ...row,
                                  questionType: nextType,
                                  pointsPerQuestion: nextPts,
                                  subItems:
                                    nextType === 'true_false'
                                      ? row.subItems && row.subItems.length === 4
                                        ? row.subItems
                                        : createDefaultTfSubItems(row.topic)
                                      : nextType === 'essay'
                                      ? row.subItems && row.subItems.length > 0
                                        ? row.subItems
                                        : createDefaultEssaySubItems(
                                            row.topic,
                                            nextPts,
                                            row.difficulty
                                          )
                                      : undefined,
                                };
                                setMatrixRows(next);
                                if (nextType === 'true_false' || nextType === 'essay') {
                                  setExpandedMatrixRows((prev) => new Set(prev).add(idx));
                                }
                              }}
                              className={`w-full rounded-lg border px-2 py-1.5 font-bold focus:outline-none ${QUESTION_TYPE_META[rowType].badgeCls}`}
                            >
                              <option value="mcq">Phần I · TN 4 chọn 1</option>
                              <option value="true_false">Phần II · Đúng/Sai (4 ý)</option>
                              <option value="short_answer">Phần III · Trả lời ngắn</option>
                              <option value="essay">Phần IV · Tự luận</option>
                            </select>
                            {supportsSubItems && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (subItems.length === 0) {
                                    const generated =
                                      rowType === 'true_false'
                                        ? createDefaultTfSubItems(row.topic)
                                        : createDefaultEssaySubItems(
                                            row.topic,
                                            rowPts,
                                            row.difficulty
                                          );
                                    updateRowSubItems(idx, generated);
                                    setExpandedMatrixRows((prev) => new Set(prev).add(idx));
                                  } else {
                                    toggleRowExpand(idx);
                                  }
                                }}
                                className={`w-full flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-bold transition whitespace-nowrap ${
                                  rowType === 'true_false'
                                    ? 'border-indigo-200 bg-indigo-50/80 text-indigo-800 hover:bg-indigo-100'
                                    : 'border-amber-200 bg-amber-50/80 text-amber-900 hover:bg-amber-100'
                                }`}
                              >
                                <span className="inline-flex items-center gap-1">
                                  {isExpanded ? (
                                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                  {rowType === 'true_false'
                                    ? `${subItems.length || 4} ý Đúng/Sai`
                                    : `${subItems.length || 1} ý Tự luận`}
                                </span>
                                {subLevelSummary && (
                                  <span className="text-[10px] font-semibold opacity-80 tabular-nums">
                                    {subLevelSummary}
                                  </span>
                                )}
                              </button>
                            )}
                          </td>
                          <td className="py-2 pr-2.5 space-y-1.5">
                            <input
                              type="text"
                              value={row.chapter || ''}
                              placeholder="Chương / Chủ đề lớn (tùy chọn)"
                              onChange={(e) => {
                                const next = [...matrixRows];
                                next[idx] = { ...row, chapter: e.target.value };
                                setMatrixRows(next);
                              }}
                              className="w-full rounded-lg border border-blue-200/80 bg-blue-50/40 px-2.5 py-1 text-[11px] font-semibold text-blue-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                            />
                            <input
                              type="text"
                              value={row.topic}
                              placeholder="Nội dung / Đơn vị kiến thức cụ thể..."
                              onChange={(e) => {
                                const next = [...matrixRows];
                                next[idx] = { ...row, topic: e.target.value };
                                setMatrixRows(next);
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-900 focus:border-blue-500 focus:outline-none"
                            />
                            <input
                              type="text"
                              value={row.specification || ''}
                              placeholder="Yêu cầu cần đạt / Đặc tả chi tiết (tự động trích từ Bản đặc tả nếu có)..."
                              onChange={(e) => {
                                const next = [...matrixRows];
                                next[idx] = { ...row, specification: e.target.value };
                                setMatrixRows(next);
                              }}
                              className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1 text-[11px] text-slate-700 placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:outline-none"
                            />
                          </td>
                          <td className="py-2 pr-2.5">
                            <select
                              value={row.grade}
                              onChange={(e) => {
                                const next = [...matrixRows];
                                next[idx] = { ...row, grade: e.target.value as GradeLevel };
                                setMatrixRows(next);
                              }}
                              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-slate-900 focus:border-blue-500 focus:outline-none"
                            >
                              <option value="10">10</option>
                              <option value="11">11</option>
                              <option value="12">12</option>
                            </select>
                          </td>
                          <td className="py-2 pr-2.5">
                            <select
                              value={row.difficulty}
                              onChange={(e) => {
                                const next = [...matrixRows];
                                next[idx] = { ...row, difficulty: e.target.value as DifficultyLevel };
                                setMatrixRows(next);
                              }}
                              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-slate-900 focus:border-blue-500 focus:outline-none"
                            >
                              <option value="Nhận biết">Nhận biết</option>
                              <option value="Thông hiểu">Thông hiểu</option>
                              <option value="Vận dụng">Vận dụng</option>
                              <option value="Vận dụng cao">Vận dụng cao</option>
                            </select>
                          </td>
                          <td className="py-2 pr-2.5">
                            <input
                              type="number"
                              min={1}
                              max={20}
                              value={row.count}
                              onChange={(e) => {
                                const next = [...matrixRows];
                                next[idx] = { ...row, count: Math.max(1, Number(e.target.value) || 1) };
                                setMatrixRows(next);
                              }}
                              className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                            />
                          </td>
                          <td className="py-2 pr-2.5">
                            <input
                              type="number"
                              step="0.25"
                              min={0.25}
                              max={10}
                              value={rowPts}
                              onChange={(e) => {
                                const next = [...matrixRows];
                                next[idx] = {
                                  ...row,
                                  pointsPerQuestion: Math.max(0.1, Number(e.target.value) || 0.25),
                                };
                                setMatrixRows(next);
                              }}
                              className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                            />
                          </td>
                          <td className="py-2 pr-2.5 text-right font-bold text-slate-800 tabular-nums whitespace-nowrap">
                            {fmtVnNum(rowSubtotal)}đ
                          </td>
                          <td className="py-2 text-right">
                            <button
                              type="button"
                              onClick={() => handleRemoveMatrixRow(idx)}
                              className="text-slate-400 hover:text-rose-600 p-1"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="border-t-0">
                            <td colSpan={8} className="pb-3 pt-0.5 pl-4 pr-1">
                              <div
                                className={`rounded-xl border p-3 space-y-2 ${
                                  rowType === 'true_false'
                                    ? 'border-indigo-200/90 bg-indigo-50/45'
                                    : 'border-amber-200/90 bg-amber-50/45'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-200/70">
                                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                                    <CornerDownRight
                                      className={`h-3.5 w-3.5 ${
                                        rowType === 'true_false'
                                          ? 'text-indigo-600'
                                          : 'text-amber-700'
                                      }`}
                                    />
                                    {rowType === 'true_false' ? (
                                      <span>
                                        4 ý Trắc nghiệm Đúng/Sai &amp; Mức độ tư duy từng ý
                                      </span>
                                    ) : (
                                      <span>
                                        Chi tiết các ý Tự luận ({subItems.length} ý · Tổng ý:{' '}
                                        <span className="tabular-nums">
                                          {fmtVnNum(essaySubPointsTotal)}đ
                                        </span>
                                        )
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {rowType === 'true_false' && subItems.length < 4 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateRowSubItems(
                                            idx,
                                            createDefaultTfSubItems(row.topic)
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50 whitespace-nowrap"
                                      >
                                        <Plus className="h-3 w-3" />
                                        Tạo đủ 4 ý a–d
                                      </button>
                                    )}
                                    {rowType === 'essay' && essayPointsMismatch && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = [...matrixRows];
                                          const cnt = Math.max(1, Number(row.count) || 1);
                                          next[idx] = {
                                            ...row,
                                            pointsPerQuestion: Number(
                                              (essaySubPointsTotal / cnt).toFixed(2)
                                            ),
                                          };
                                          setMatrixRows(next);
                                        }}
                                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-100/80 px-2 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-200/80 whitespace-nowrap"
                                      >
                                        Đồng bộ điểm dòng ({fmtVnNum(essaySubPointsTotal)}đ)
                                      </button>
                                    )}
                                    {rowType === 'essay' && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextLabel = `Ý ${String.fromCharCode(
                                            97 + subItems.length
                                          )}`;
                                          updateRowSubItems(idx, [
                                            ...subItems,
                                            {
                                              label: nextLabel,
                                              content: '',
                                              difficulty: row.difficulty,
                                              points: 0.5,
                                            },
                                          ]);
                                        }}
                                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-50 whitespace-nowrap"
                                      >
                                        <Plus className="h-3 w-3" />
                                        Thêm ý tự luận
                                      </button>
                                    )}
                                  </div>
                                </div>

                                <div className="space-y-1.5">
                                  {(subItems.length > 0
                                    ? subItems
                                    : rowType === 'true_false'
                                    ? createDefaultTfSubItems(row.topic)
                                    : createDefaultEssaySubItems(row.topic, rowPts, row.difficulty)
                                  ).map((si, sIdx, arr) => (
                                    <div
                                      key={sIdx}
                                      className="flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5"
                                    >
                                      <input
                                        type="text"
                                        value={si.label}
                                        onChange={(e) => {
                                          const nextSubs = arr.map((item, k) =>
                                            k === sIdx ? { ...item, label: e.target.value } : item
                                          );
                                          updateRowSubItems(idx, nextSubs);
                                        }}
                                        aria-label="Ký hiệu ý"
                                        className={`w-16 shrink-0 rounded-md border px-2 py-1 text-center text-[11px] font-bold focus:outline-none ${
                                          rowType === 'true_false'
                                            ? 'border-indigo-200 bg-indigo-50 text-indigo-900 focus:border-indigo-500'
                                            : 'border-amber-200 bg-amber-50 text-amber-900 focus:border-amber-500'
                                        }`}
                                      />
                                      <input
                                        type="text"
                                        value={si.content}
                                        placeholder={
                                          rowType === 'true_false'
                                            ? `Nội dung mệnh đề ${si.label}...`
                                            : `Yêu cầu cần đạt của ${si.label}...`
                                        }
                                        onChange={(e) => {
                                          const nextSubs = arr.map((item, k) =>
                                            k === sIdx ? { ...item, content: e.target.value } : item
                                          );
                                          updateRowSubItems(idx, nextSubs);
                                        }}
                                        className="min-w-[200px] flex-1 rounded-md border border-slate-200 bg-slate-50/60 px-2.5 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                                      />
                                      <select
                                        value={si.difficulty}
                                        onChange={(e) => {
                                          const nextSubs = arr.map((item, k) =>
                                            k === sIdx
                                              ? {
                                                  ...item,
                                                  difficulty: e.target.value as DifficultyLevel,
                                                }
                                              : item
                                          );
                                          updateRowSubItems(idx, nextSubs);
                                        }}
                                        aria-label="Mức độ tư duy của ý"
                                        className={`w-36 shrink-0 rounded-md border px-2 py-1 text-[11px] font-bold focus:outline-none ${DIFFICULTY_SELECT_CLS[si.difficulty]}`}
                                      >
                                        <option value="Nhận biết">Nhận biết</option>
                                        <option value="Thông hiểu">Thông hiểu</option>
                                        <option value="Vận dụng">Vận dụng</option>
                                        <option value="Vận dụng cao">Vận dụng cao</option>
                                      </select>
                                      {rowType === 'essay' && (
                                        <div className="flex items-center gap-1 shrink-0">
                                          <input
                                            type="number"
                                            step="0.25"
                                            min={0.25}
                                            max={10}
                                            value={si.points ?? 0.5}
                                            onChange={(e) => {
                                              const val = Math.max(
                                                0.25,
                                                Number(e.target.value) || 0.25
                                              );
                                              const nextSubs = arr.map((item, k) =>
                                                k === sIdx ? { ...item, points: val } : item
                                              );
                                              updateRowSubItems(idx, nextSubs);
                                            }}
                                            aria-label="Điểm của ý tự luận"
                                            className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-900 tabular-nums focus:border-amber-500 focus:outline-none"
                                          />
                                          <span className="text-[11px] font-semibold text-slate-500">
                                            đ
                                          </span>
                                        </div>
                                      )}
                                      {rowType === 'essay' && arr.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const nextSubs = arr.filter((_, k) => k !== sIdx);
                                            updateRowSubItems(idx, nextSubs);
                                          }}
                                          title="Xóa ý này"
                                          className="p-1 text-slate-400 hover:text-rose-600 shrink-0"
                                        >
                                          <X className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">Thêm nhanh dòng:</span>
              <button
                type="button"
                onClick={() => addRowForType('mcq')}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Phần I (TN 4 chọn 1)
              </button>
              <button
                type="button"
                onClick={() => addRowForType('true_false')}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Phần II (Đúng/Sai 4 ý)
              </button>
              <button
                type="button"
                onClick={() => addRowForType('short_answer')}
                className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Phần III (Trả lời ngắn)
              </button>
              <button
                type="button"
                onClick={() => addRowForType('essay')}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Phần IV (Tự luận)
              </button>
            </div>

            <label className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={strictMatrixMode}
                onChange={(e) => setStrictMatrixMode(e.target.checked)}
                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span className="text-xs font-semibold text-amber-950">
                <strong>Soạn mới 100% bám sát từng dòng Ma trận &amp; Bản đặc tả</strong> (khuyên bật khi tải file ma trận lên; bỏ chọn nếu muốn ưu tiên lấy lại câu có sẵn trong Ngân hàng)
              </span>
            </label>

            <label className="flex items-center gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeVisuals}
                onChange={(e) => setIncludeVisuals(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-xs font-semibold text-blue-950">
                <strong>AI tự động vẽ hình hình học / đồ thị SVG vào lời giải Tự luận</strong> (tự động hiển thị trên web và chèn sẵn ảnh độ nét cao vào file Word .docx)
              </span>
            </label>

            <label className="flex items-center gap-2.5 rounded-xl border border-teal-200 bg-teal-50/60 px-3.5 py-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoPublishExam}
                onChange={(e) => setAutoPublishExam(e.target.checked)}
                className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              <span className="text-xs font-medium text-teal-950">
                Tự động phân loại đề kiểm tra (theo khối, kỳ thi/chương) & lưu lên Kho Học Liệu ngay sau khi sinh đề
              </span>
            </label>

            <label className="flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoOpenShuffleAfterMatrix}
                onChange={(e) => setAutoOpenShuffleAfterMatrix(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span className="text-xs font-semibold text-indigo-950">
                Tự động mở cửa sổ <strong>Trộn nhiều mã đề (101, 102, 103, 104…)</strong> ngay sau khi sinh xong đề gốc
              </span>
            </label>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
              {matrixLoading && matrixStatusNote && (
                <span className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                  {matrixStatusNote}
                </span>
              )}
              <button
                type="button"
                disabled={matrixLoading || matrixRows.length === 0}
                onClick={handleGenerateExamFromMatrix}
                className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 px-6 py-2.5 text-xs font-extrabold text-slate-950 shadow-sm hover:brightness-105 disabled:opacity-50"
              >
                {matrixLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {matrixLoading
                  ? matrixProgress && matrixProgress.total > 0
                    ? `Đang sinh đề 4 phần (${matrixProgress.done}/${matrixProgress.total} câu)...`
                    : 'Đang sinh đề đủ 4 phần từ ngân hàng & AI...'
                  : `Sinh Đề Thi Theo Ma Trận (${totalQuestions} câu · ${fmtVnNum(totalPoints)} điểm)`}
              </button>
            </div>
          </div>
        );
      })()}

      {/* TAB 3: PRACTICE EXAMS */}
      {tab === 'practice' && !activeExam && (
        <div className="space-y-4">
          {isTeacher && lastCreatedExamBundle && (
            <div className="rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-blue-50 to-amber-50 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase tracking-wider text-indigo-700">
                  Đề gốc vừa sinh từ ma trận
                </div>
                <div className="text-sm font-extrabold text-slate-900 truncate">
                  {lastCreatedExamBundle.exam.title} ({lastCreatedExamBundle.questions.length} câu)
                </div>
                <div className="text-xs text-slate-600">
                  Bấm nút bên cạnh để trộn ngay thành 4, 6, 8… mã đề (giữ chuẩn 4 phần) kèm bảng đáp án tổng hợp Word &amp; Excel.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    openPaperPreviewForExam(
                      lastCreatedExamBundle.exam,
                      lastCreatedExamBundle.questions
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3.5 py-2 text-xs font-extrabold text-blue-800 shadow-xs hover:bg-blue-50 transition-all"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Xem đề chuẩn in (TNR 13)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleDownloadExamDocx(
                      lastCreatedExamBundle.exam,
                      lastCreatedExamBundle.questions
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-emerald-700 transition-all"
                >
                  <Download className="h-3.5 w-3.5" />
                  Tải Word (.docx)
                </button>
                <button
                  type="button"
                  onClick={() => setShuffleTarget(lastCreatedExamBundle)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  Trộn nhiều mã đề ngay
                </button>
                <button
                  type="button"
                  onClick={() => setLastCreatedExamBundle(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700"
                  aria-label="Đóng gợi ý"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {exams.map((ex) => {
              const exQs = ex.questions ?? [];
              const cMcq = exQs.filter((q) => (q.questionType || 'mcq') === 'mcq').length;
              const cTf = exQs.filter((q) => q.questionType === 'true_false').length;
              const cSa = exQs.filter((q) => q.questionType === 'short_answer').length;
              const cEssay = exQs.filter((q) => q.questionType === 'essay').length;
              const partBadges = [
                cMcq > 0 ? `${cMcq} TN` : '',
                cTf > 0 ? `${cTf} Đ/S` : '',
                cSa > 0 ? `${cSa} TLN` : '',
                cEssay > 0 ? `${cEssay} Tự luận` : '',
              ].filter(Boolean);

              return (
                <article
                  key={ex.id}
                  className="rounded-2xl border border-blue-100 bg-white p-5 shadow-sm flex flex-col justify-between gap-4 hover:border-blue-400 hover:shadow-md transition-all"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-blue-700">
                      <span>
                        Toán {ex.grade} · {ex.questionIds.length} câu · {ex.durationMinutes} phút
                      </span>
                      {partBadges.length > 1 && (
                        <span className="rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                          {partBadges.join(' · ')}
                        </span>
                      )}
                    </div>
                    <h2 className="mt-1.5 font-bold text-slate-900 text-base">{ex.title}</h2>
                    <div className="mt-2 text-xs text-slate-500">
                      Biên soạn: {ex.createdByName}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openPaperPreviewForExam(ex)}
                        className="flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100 transition-colors"
                        title="Xem bản in đề thi chuẩn Times New Roman 13pt, giãn dòng 1.15"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Xem đề chuẩn in
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDownloadExamDocx(ex)}
                        className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-700"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Tải đề gốc (.docx)
                      </button>

                      {isTeacher && (
                        <button
                          type="button"
                          onClick={() => openShuffleForExam(ex)}
                          className="flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100 transition-colors"
                          title="Sinh nhiều mã đề (101, 102, 103, 104...) từ đề gốc kèm bảng đáp án tổng hợp"
                        >
                          <Shuffle className="h-3.5 w-3.5" />
                          Trộn nhiều mã đề
                        </button>
                      )}

                      {isTeacher &&
                        (!cloudExamIds.has(ex.id) ||
                          isAdmin ||
                          ex.createdBy === auth.currentUser?.uid) &&
                        (confirmDeleteExamId === ex.id ? (
                          <div className="flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2 py-1 text-[11px]">
                            <button
                              type="button"
                              onClick={async () => {
                                if (cloudExamIds.has(ex.id)) {
                                  await deleteFirestoreExam(ex.id);
                                } else {
                                  await apiFetch(`/api/exams/${ex.id}`, { method: 'DELETE' });
                                }
                                setConfirmDeleteExamId(null);
                                showToast({
                                  variant: 'info',
                                  title: 'Đã xóa đề thi cũ',
                                  description: `Đã xóa đề "${ex.title}" khỏi danh sách.`,
                                });
                                await loadData();
                              }}
                              className="font-bold text-rose-700 hover:underline"
                            >
                              Xác nhận xóa
                            </button>
                            <span className="text-slate-400">·</span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteExamId(null)}
                              className="text-slate-600 hover:text-slate-900"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteExamId(ex.id)}
                            className="rounded-xl p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                            title="Xóa đề thi này"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleStartExam(ex)}
                      className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-teal-700"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Vào làm bài ngay
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* ACTIVE EXAM TAKING VIEW (4-PART INTERACTIVE PLAYER) */}
      {tab === 'practice' && activeExam && (() => {
        const allQs = activeExam.questions ?? [];
        const p1Qs = allQs.filter((q) => (q.questionType || 'mcq') === 'mcq');
        const p2Qs = allQs.filter((q) => q.questionType === 'true_false');
        const p3Qs = allQs.filter((q) => q.questionType === 'short_answer');
        const p4Qs = allQs.filter((q) => q.questionType === 'essay');
        const sumPts = (arr: Question[], fallback: number) =>
          fmtVnNum(arr.reduce((s, q) => s + (q.points ?? fallback), 0));

        return (
          <div className="rounded-2xl border border-blue-200/80 bg-white p-6 shadow-sm space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-blue-100">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{activeExam.title}</h2>
                <div className="text-xs text-slate-500">
                  {allQs.length} câu hỏi · {activeExam.durationMinutes} phút
                  {p4Qs.length > 0 && ' (Phần I–III chấm tự động · Phần IV Tự luận tự đối chiếu biểu điểm)'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveExam(null);
                  setSubmittedResult(null);
                }}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-700"
              >
                Quay lại danh sách đề
              </button>
            </div>

            {submittedResult && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-bold text-emerald-800">
                    Kết quả tự động chấm (Trắc nghiệm I–III): {fmtVnNum(submittedResult.attempt.score)} /{' '}
                    {fmtVnNum(submittedResult.attempt.maxScore)} điểm
                  </div>
                  <div className="text-xs text-emerald-700 mt-1 tabular-nums">
                    Đạt trọn vẹn {submittedResult.attempt.correctCount} / {submittedResult.attempt.totalQuestions} câu khách quan · Đã lưu vào bảng điểm rèn luyện cá nhân.
                    {p4Qs.length > 0 && ' Xem hướng dẫn chấm & biểu điểm Phần IV Tự luận ngay bên dưới.'}
                  </div>
                </div>
              </div>
            )}

            {/* PHẦN I: MCQ */}
            {p1Qs.length > 0 && (
              <div className="space-y-3.5">
                <div className="rounded-xl bg-blue-50 border border-blue-200 px-4 py-2.5 text-xs font-extrabold text-blue-900">
                  PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn ({p1Qs.length} câu — {sumPts(p1Qs, 0.25)} điểm)
                </div>
                {p1Qs.map((q, idx) => {
                  const picked = answers[q.id];
                  return (
                    <div key={q.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                      <div className="text-sm font-semibold text-slate-900">
                        <span className="text-blue-700 mr-1.5">Câu {idx + 1}:</span>
                        <MathText text={q.content} className="inline" />
                      </div>
                      <MathDiagramPreview
                        role="question"
                        spec={q.visualSpec}
                        imageDataUrl={q.imageDataUrl}
                        hideWhenEmpty
                        compact
                      />
                      {(() => {
                        const cols = computeMcqOptionColumns(q.options);
                        const gridCls =
                          cols === 4
                            ? 'grid-cols-2 sm:grid-cols-4'
                            : cols === 2
                              ? 'grid-cols-1 sm:grid-cols-2'
                              : 'grid-cols-1';
                        return (
                          <div className={`grid ${gridCls} gap-2.5 text-xs`}>
                            {q.options.map((opt, oIdx) => {
                              const isPicked = picked === oIdx;
                              const isCorrect = q.correctIndex === oIdx;
                              let cls = 'border-slate-200 bg-white text-slate-700 hover:border-blue-400';
                              if (submittedResult) {
                                if (isCorrect) cls = 'border-emerald-400 bg-emerald-50 text-emerald-900 font-semibold';
                                else if (isPicked) cls = 'border-rose-400 bg-rose-50 text-rose-900';
                              } else if (isPicked) {
                                cls = 'border-blue-600 bg-blue-50 text-blue-900 font-semibold';
                              }
                              return (
                                <button
                                  key={oIdx}
                                  type="button"
                                  disabled={Boolean(submittedResult)}
                                  onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: oIdx }))}
                                  className={`text-left rounded-xl border px-3.5 py-2.5 transition-colors ${cls}`}
                                >
                                  <span className="font-bold mr-1.5">{['A', 'B', 'C', 'D'][oIdx]}.</span>
                                  <MathText text={stripLeadingOptionPrefix(opt)} className="inline" />
                                </button>
                              );
                            })}
                          </div>
                        );
                      })()}
                      {submittedResult && (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 space-y-2">
                          <div>
                            <span className="font-bold">Giải thích: </span>
                            <MathText text={q.explanation} className="inline" />
                          </div>
                          <MathDiagramPreview
                            role="solution"
                            spec={q.solutionVisualSpec}
                            imageDataUrl={q.solutionImageDataUrl}
                            canEdit={isTeacher}
                            generating={generatingVisualIds.has(q.id)}
                            onGenerate={(hint, styleCat) =>
                              handleGenerateVisualForQuestion(q, 'solution', hint, styleCat)
                            }
                            onUploadImage={(dataUrl) =>
                              handleUploadVisualForQuestion(q, 'solution', dataUrl)
                            }
                            onRemove={() => handleRemoveVisualForQuestion(q, 'solution')}
                            hideWhenEmpty={!isTeacher}
                            compact
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* PHẦN II: TRUE/FALSE */}
            {p2Qs.length > 0 && (
              <div className="space-y-4">
                <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-2.5 text-xs font-extrabold text-indigo-900">
                  PHẦN II. Câu trắc nghiệm Đúng / Sai ({p2Qs.length} câu × 4 ý — {sumPts(p2Qs, 1.0)} điểm)
                </div>
                {p2Qs.map((q, idx) => {
                  const pickedArr: Array<boolean | null> = Array.isArray(answers[q.id])
                    ? (answers[q.id] as Array<boolean | null>)
                    : [null, null, null, null];
                  const items =
                    Array.isArray(q.trueFalseItems) && q.trueFalseItems.length === 4
                      ? q.trueFalseItems
                      : q.options.map((t) => ({ text: t, isTrue: false }));

                  const setTfChoice = (sIdx: number, val: boolean) => {
                    const nextArr = [...pickedArr];
                    while (nextArr.length < 4) nextArr.push(null);
                    nextArr[sIdx] = val;
                    setAnswers((prev) => ({ ...prev, [q.id]: nextArr }));
                  };

                  return (
                    <div key={q.id} className="space-y-2.5">
                      <TrueFalseTable
                        questionLabel={`Câu ${idx + 1}`}
                        stem={q.content}
                        visualNode={
                          q.visualSpec || q.imageDataUrl ? (
                            <MathDiagramPreview
                              role="question"
                              spec={q.visualSpec}
                              imageDataUrl={q.imageDataUrl}
                              hideWhenEmpty
                              compact
                            />
                          ) : undefined
                        }
                        statements={items.map((stmt, sIdx) => ({
                          letter: ['a', 'b', 'c', 'd'][sIdx] || String(sIdx + 1),
                          text: stmt.text,
                          isTrue: stmt.isTrue,
                        }))}
                        choices={pickedArr}
                        disabled={Boolean(submittedResult)}
                        showResult={Boolean(submittedResult)}
                        onSelect={setTfChoice}
                      />
                      {submittedResult && (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 space-y-2">
                          <div>
                            <span className="font-bold">Giải thích: </span>
                            <MathText text={q.explanation} className="inline" />
                          </div>
                          <MathDiagramPreview
                            role="solution"
                            spec={q.solutionVisualSpec}
                            imageDataUrl={q.solutionImageDataUrl}
                            canEdit={isTeacher}
                            generating={generatingVisualIds.has(q.id)}
                            onGenerate={(hint, styleCat) =>
                              handleGenerateVisualForQuestion(q, 'solution', hint, styleCat)
                            }
                            onUploadImage={(dataUrl) =>
                              handleUploadVisualForQuestion(q, 'solution', dataUrl)
                            }
                            onRemove={() => handleRemoveVisualForQuestion(q, 'solution')}
                            hideWhenEmpty={!isTeacher}
                            compact
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* PHẦN III: SHORT ANSWER */}
            {p3Qs.length > 0 && (
              <div className="space-y-3.5">
                <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 text-xs font-extrabold text-teal-900">
                  PHẦN III. Câu trắc nghiệm Trả lời ngắn ({p3Qs.length} câu — {sumPts(p3Qs, 0.5)} điểm)
                </div>
                {p3Qs.map((q, idx) => {
                  const val = typeof answers[q.id] === 'string' ? (answers[q.id] as string) : '';
                  const matched = submittedResult ? isShortAnsMatch(val, q.shortAnswer) : null;
                  return (
                    <div key={q.id} className="rounded-xl border border-teal-100 bg-slate-50/70 p-4 space-y-3">
                      <div className="text-sm font-semibold text-slate-900">
                        <span className="text-teal-700 mr-1.5">Câu {idx + 1}:</span>
                        <MathText text={q.content} className="inline" />
                      </div>
                      <MathDiagramPreview
                        role="question"
                        spec={q.visualSpec}
                        imageDataUrl={q.imageDataUrl}
                        hideWhenEmpty
                        compact
                      />
                      <MathFormulaInput
                        value={val}
                        disabled={Boolean(submittedResult)}
                        statusState={
                          submittedResult ? (matched ? 'correct' : 'wrong') : 'neutral'
                        }
                        onChange={(nextVal) =>
                          setAnswers((prev) => ({ ...prev, [q.id]: nextVal }))
                        }
                        placeholder="Nhập đáp số hoặc bấm công thức toán bên dưới (VD: 12 ; -2,5 ; \\frac{3}{4})..."
                      />
                      {submittedResult && (
                        <div className="text-xs font-bold text-emerald-800 flex flex-wrap items-center gap-1.5">
                          <span>Đáp số đúng:</span>
                          <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-sm">
                            <MathText
                              text={
                                q.shortAnswer && /\\|\^|_|\$/.test(q.shortAnswer)
                                  ? q.shortAnswer.includes('$')
                                    ? q.shortAnswer
                                    : `$${q.shortAnswer}$`
                                  : q.shortAnswer || '—'
                              }
                              className="inline"
                            />
                          </span>
                        </div>
                      )}
                      {submittedResult && (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 space-y-2">
                          <div>
                            <span className="font-bold">Hướng dẫn giải: </span>
                            <MathText text={q.explanation} className="inline" />
                          </div>
                          <MathDiagramPreview
                            role="solution"
                            spec={q.solutionVisualSpec}
                            imageDataUrl={q.solutionImageDataUrl}
                            canEdit={isTeacher}
                            generating={generatingVisualIds.has(q.id)}
                            onGenerate={(hint, styleCat) =>
                              handleGenerateVisualForQuestion(q, 'solution', hint, styleCat)
                            }
                            onUploadImage={(dataUrl) =>
                              handleUploadVisualForQuestion(q, 'solution', dataUrl)
                            }
                            onRemove={() => handleRemoveVisualForQuestion(q, 'solution')}
                            hideWhenEmpty={!isTeacher}
                            compact
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* PHẦN IV: ESSAY */}
            {p4Qs.length > 0 && (() => {
              const totalEssayBytes = Object.values(essayAttachments)
                .flat()
                .reduce((sum, item) => sum + item.size, 0);
              return (
                <div className="space-y-3.5">
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs font-extrabold text-amber-950 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      PHẦN IV. Tự luận ({p4Qs.length} câu — {sumPts(p4Qs, 1.5)} điểm)
                    </span>
                    {!submittedResult && (
                      <span className="text-[11px] font-semibold text-amber-800">
                        Bắt buộc tải ảnh / tệp bài làm lên mới nộp được phần Tự luận
                      </span>
                    )}
                  </div>
                  {p4Qs.map((q, idx) => {
                    const essayVal = typeof answers[q.id] === 'string' ? (answers[q.id] as string) : '';
                    const qFiles = essayAttachments[q.id] || [];
                    return (
                      <div key={q.id} className="rounded-xl border border-amber-200/80 bg-slate-50/70 p-4 space-y-3">
                        <div className="text-sm font-semibold text-slate-900">
                          <span className="text-amber-800 mr-1.5">
                            Câu {idx + 1} ({fmtVnNum(q.points ?? 1.5)} điểm):
                          </span>
                          <MathText text={q.content} className="inline" />
                        </div>

                        <MathDiagramPreview
                          role="question"
                          spec={q.visualSpec}
                          imageDataUrl={q.imageDataUrl}
                          hideWhenEmpty
                          compact
                        />

                        {!submittedResult ? (
                          <EssayWorkUploader
                            attachments={qFiles}
                            totalUsedBytesAllSections={totalEssayBytes}
                            onChange={(nextFiles) => {
                              setEssayAttachments((prev) => ({ ...prev, [q.id]: nextFiles }));
                              if (nextFiles.length > 0) setExamSubmitBlockingMsg('');
                            }}
                          />
                        ) : (
                          qFiles.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-xs font-bold text-slate-700">
                                Bài làm tự luận em đã tải lên:
                              </div>
                              <EssayAttachmentGallery attachments={qFiles} />
                            </div>
                          )
                        )}

                        <textarea
                          rows={3}
                          disabled={Boolean(submittedResult)}
                          value={essayVal}
                          onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                          placeholder="Ghi chú thêm hoặc tóm tắt các bước giải nếu cần (không bắt buộc sau khi đã tải ảnh/tệp bài làm lên)..."
                          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
                        />
                        {submittedResult && (
                          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
                            <div className="font-bold text-amber-900">
                              Hướng dẫn chấm &amp; Biểu điểm chi tiết ({fmtVnNum(q.points ?? 1.5)} điểm):
                            </div>
                            <MathText text={q.explanation} />
                            <MathDiagramPreview
                              role="solution"
                              spec={q.solutionVisualSpec}
                              imageDataUrl={q.solutionImageDataUrl}
                              canEdit={isTeacher}
                              generating={generatingVisualIds.has(q.id)}
                              onGenerate={(hint, styleCat) =>
                                handleGenerateVisualForQuestion(q, 'solution', hint, styleCat)
                              }
                              onUploadImage={(dataUrl) =>
                                handleUploadVisualForQuestion(q, 'solution', dataUrl)
                              }
                              onRemove={() => handleRemoveVisualForQuestion(q, 'solution')}
                              compact
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {examSubmitBlockingMsg && !submittedResult && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                <span>{examSubmitBlockingMsg}</span>
              </div>
            )}

            {!submittedResult && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSubmitExam}
                  className="rounded-xl bg-teal-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-teal-700 shadow-xs"
                >
                  Nộp bài &amp; Chấm điểm ngay
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* STAGING REVIEW & EDIT MODAL BEFORE SAVING TO BANK */}
      {showStagingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-blue-200 bg-white shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-gradient-to-r from-blue-600 to-teal-600 text-white flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-amber-300" />
                  Duyệt & Chỉnh Sửa Câu Hỏi Trích Xuất ({stagedQuestions.length} câu)
                </h2>
                <p className="text-xs text-blue-100 mt-0.5">
                  Kiểm tra công thức LaTeX, chỉnh sửa nhanh đáp án hoặc bỏ chọn những câu chưa cần thiết trước khi lưu vào Ngân hàng.
                </p>
              </div>
              <button
                type="button"
                disabled={savingBatch}
                onClick={() => setShowStagingModal(false)}
                className="rounded-lg p-1 text-blue-100 hover:bg-white/15 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Bulk Source & Selection Controls */}
            <div className="px-6 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                <label className="text-xs font-semibold text-slate-700 shrink-0">Nguồn lưu:</label>
                <input
                  type="text"
                  value={stagingSourceLabel}
                  onChange={(e) => setStagingSourceLabel(e.target.value)}
                  placeholder="VD: Đề thi THPT QG 2024 - Mã 101"
                  className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={stagingDiffFilter}
                  onChange={(e) => setStagingDiffFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
                >
                  <option value="all">Mọi mức độ ({stagedQuestions.length})</option>
                  <option value="Nhận biết">Nhận biết</option>
                  <option value="Thông hiểu">Thông hiểu</option>
                  <option value="Vận dụng">Vận dụng</option>
                  <option value="Vận dụng cao">Vận dụng cao</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    setStagedQuestions((prev) => prev.map((q) => ({ ...q, selected: true })))
                  }
                  className="flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 font-semibold text-blue-700 hover:bg-blue-100"
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  Chọn tất cả
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStagedQuestions((prev) => prev.map((q) => ({ ...q, selected: false })))
                  }
                  className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Square className="h-3.5 w-3.5" />
                  Bỏ chọn hết
                </button>
              </div>
            </div>

            {/* Scrollable Staged Questions List */}
            <div className="flex-1 overflow-y-auto p-6 space-y-3.5 bg-slate-50/40">
              {stagedQuestions
                .filter((q) => stagingDiffFilter === 'all' || q.difficulty === stagingDiffFilter)
                .map((item, visibleIdx) => (
                  <div
                    key={item.tempId}
                    className={`rounded-2xl border p-4 transition-colors ${
                      item.selected
                        ? 'border-blue-200 bg-white shadow-xs'
                        : 'border-slate-200 bg-slate-100/70 opacity-65'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                      <label className="flex items-center gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            setStagedQuestions((prev) =>
                              prev.map((q) =>
                                q.tempId === item.tempId ? { ...q, selected: e.target.checked } : q
                              )
                            )
                          }
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span className="text-xs font-bold text-blue-700">
                          Câu #{visibleIdx + 1} · Toán {item.grade} · {item.chapter} · {item.difficulty}
                        </span>
                      </label>

                      <button
                        type="button"
                        onClick={() =>
                          setStagedQuestions((prev) =>
                            prev.map((q) =>
                              q.tempId === item.tempId ? { ...q, isEditing: !q.isEditing } : q
                            )
                          )
                        }
                        className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700"
                      >
                        <Edit3 className="h-3 w-3" />
                        {item.isEditing ? 'Xong' : 'Sửa nhanh'}
                      </button>
                    </div>

                    {item.isEditing ? (
                      <div className="mt-3 space-y-2.5 text-xs">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <select
                            value={item.grade}
                            onChange={(e) =>
                              setStagedQuestions((prev) =>
                                prev.map((q) =>
                                  q.tempId === item.tempId
                                    ? { ...q, grade: e.target.value as GradeLevel }
                                    : q
                                )
                              )
                            }
                            className="rounded-lg border border-slate-300 px-2 py-1.5"
                          >
                            <option value="10">Toán 10</option>
                            <option value="11">Toán 11</option>
                            <option value="12">Toán 12</option>
                          </select>
                          <select
                            value={item.difficulty}
                            onChange={(e) =>
                              setStagedQuestions((prev) =>
                                prev.map((q) =>
                                  q.tempId === item.tempId
                                    ? { ...q, difficulty: e.target.value as DifficultyLevel }
                                    : q
                                )
                              )
                            }
                            className="rounded-lg border border-slate-300 px-2 py-1.5"
                          >
                            <option value="Nhận biết">Nhận biết</option>
                            <option value="Thông hiểu">Thông hiểu</option>
                            <option value="Vận dụng">Vận dụng</option>
                            <option value="Vận dụng cao">Vận dụng cao</option>
                          </select>
                          <input
                            type="text"
                            value={item.chapter}
                            onChange={(e) =>
                              setStagedQuestions((prev) =>
                                prev.map((q) =>
                                  q.tempId === item.tempId ? { ...q, chapter: e.target.value } : q
                                )
                              )
                            }
                            placeholder="Chương"
                            className="rounded-lg border border-slate-300 px-2 py-1.5"
                          />
                          <input
                            type="text"
                            value={item.topic}
                            onChange={(e) =>
                              setStagedQuestions((prev) =>
                                prev.map((q) =>
                                  q.tempId === item.tempId ? { ...q, topic: e.target.value } : q
                                )
                              )
                            }
                            placeholder="Chủ đề"
                            className="rounded-lg border border-slate-300 px-2 py-1.5"
                          />
                        </div>

                        <textarea
                          rows={3}
                          value={item.content}
                          onChange={(e) =>
                            setStagedQuestions((prev) =>
                              prev.map((q) =>
                                q.tempId === item.tempId ? { ...q, content: e.target.value } : q
                              )
                            )
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2"
                        />

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {(['A', 'B', 'C', 'D'] as const).map((lbl, oIdx) => (
                            <div key={lbl} className="flex items-center gap-2">
                              <input
                                type="radio"
                                name={`staged-correct-${item.tempId}`}
                                checked={item.correctIndex === oIdx}
                                onChange={() =>
                                  setStagedQuestions((prev) =>
                                    prev.map((q) =>
                                      q.tempId === item.tempId ? { ...q, correctIndex: oIdx } : q
                                    )
                                  )
                                }
                              />
                              <span className="font-bold text-slate-700">{lbl}.</span>
                              <input
                                type="text"
                                value={item.options[oIdx]}
                                onChange={(e) =>
                                  setStagedQuestions((prev) =>
                                    prev.map((q) => {
                                      if (q.tempId !== item.tempId) return q;
                                      const nextOpts = [...q.options] as [
                                        string,
                                        string,
                                        string,
                                        string,
                                      ];
                                      nextOpts[oIdx] = e.target.value;
                                      return { ...q, options: nextOpts };
                                    })
                                  )
                                }
                                className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
                              />
                            </div>
                          ))}
                        </div>

                        <textarea
                          rows={2}
                          value={item.explanation}
                          onChange={(e) =>
                            setStagedQuestions((prev) =>
                              prev.map((q) =>
                                q.tempId === item.tempId
                                  ? { ...q, explanation: e.target.value }
                                  : q
                              )
                            )
                          }
                          placeholder="Hướng dẫn giải chi tiết"
                          className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                        />
                      </div>
                    ) : (
                      <div className="mt-3 space-y-2.5">
                        <div className="text-sm font-medium text-slate-900">
                          <MathText text={item.content} />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          {item.options.map((opt, oIdx) => (
                            <div
                              key={oIdx}
                              className={`rounded-xl border px-3 py-1.5 ${
                                oIdx === item.correctIndex
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-semibold'
                                  : 'border-slate-200 bg-slate-50 text-slate-700'
                              }`}
                            >
                              <span className="font-bold mr-1.5">
                                {['A', 'B', 'C', 'D'][oIdx]}.
                              </span>
                              <MathText text={opt} className="inline" />
                            </div>
                          ))}
                        </div>
                        {item.explanation && (
                          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                            <span className="font-semibold text-blue-700">Lời giải: </span>
                            <MathText text={item.explanation} className="inline" />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600">
                {saveProgress ? (
                  <span className="font-semibold text-blue-700">
                    Đang lưu {saveProgress.done}/{saveProgress.total} câu vào Ngân hàng...
                  </span>
                ) : (
                  <span>
                    Đã chọn{' '}
                    <strong className="text-blue-700">
                      {stagedQuestions.filter((q) => q.selected).length}
                    </strong>{' '}
                    / {stagedQuestions.length} câu hỏi
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={savingBatch}
                  onClick={() => setShowStagingModal(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  disabled={
                    savingBatch || stagedQuestions.filter((q) => q.selected).length === 0
                  }
                  onClick={handleCommitStagedQuestions}
                  className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-5 py-2 text-xs font-bold text-white hover:bg-teal-700 shadow-xs disabled:opacity-50"
                >
                  {savingBatch ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  Lưu {stagedQuestions.filter((q) => q.selected).length} câu vào Ngân hàng
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <StorageCleanupModal
        isOpen={showCleanupModal}
        defaultScope={cleanupDefaultScope}
        user={user}
        questions={allQuestionsPool}
        exams={exams}
        cloudQuestionIds={cloudQuestionIds}
        cloudExamIds={cloudExamIds}
        onClose={() => setShowCleanupModal(false)}
        onCleaned={loadData}
        onOpenAuth={onOpenAuth}
      />

      {shuffleTarget && (
        <ExamShuffleModal
          exam={shuffleTarget.exam}
          questions={shuffleTarget.questions}
          availableExams={exams}
          onSelectExam={openShuffleForExam}
          canDrawVisuals={isTeacher}
          generatingVisualIds={generatingVisualIds}
          onGenerateVisual={handleGenerateVisualForQuestion}
          onUploadVisual={handleUploadVisualForQuestion}
          onRemoveVisual={handleRemoveVisualForQuestion}
          onClose={() => setShuffleTarget(null)}
        />
      )}

      {previewPaperTarget && (
        <ExamPaperPreviewModal
          exam={previewPaperTarget.exam}
          questions={previewPaperTarget.questions}
          onClose={() => setPreviewPaperTarget(null)}
          onDownloadWord={() =>
            handleDownloadExamDocx(previewPaperTarget.exam, previewPaperTarget.questions)
          }
        />
      )}
    </div>
  );
};
