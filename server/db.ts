import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  AIPersonaConfig,
  Assignment,
  DigitalMaterial,
  Exam,
  ExamAttempt,
  HomeroomClass,
  HomeroomStudent,
  OnlineExamAttempt,
  OnlineExamRoom,
  Question,
  SubjectGradebookClass,
  SubjectGradebookStudent,
  Submission,
  User,
} from '../src/types.ts';
import type { OmrExam, OmrScanResult } from '../src/lib/omrTypes.ts';

export interface StoredUser extends User {
  passwordHash: string;
}

export interface DatabaseSchema {
  users: StoredUser[];
  questions: Question[];
  materials: DigitalMaterial[];
  exams: Exam[];
  examAttempts: ExamAttempt[];
  assignments: Assignment[];
  submissions: Submission[];
  homeroomClasses: HomeroomClass[];
  homeroomStudents: HomeroomStudent[];
  gradebookClasses?: SubjectGradebookClass[];
  gradebookStudents?: SubjectGradebookStudent[];
  gradebookSeededTeachers?: string[];
  onlineExamRooms?: OnlineExamRoom[];
  onlineExamAttempts?: OnlineExamAttempt[];
  onlineExamRoomQuestions?: Record<string, Question[]>;
  omrExams?: OmrExam[];
  omrResults?: OmrScanResult[];
  aiPersona?: AIPersonaConfig;
}

const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'binhlong_math_data')
  : path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'binhlong_math.json');

function createInitialSeed(): DatabaseSchema {
  const now = new Date().toISOString();

  const teacherId = 'gv_binhlong_01';
  const studentId = 'hs_binhlong_01';
  const student2Id = 'hs_binhlong_02';

  const users: StoredUser[] = [
    {
      id: teacherId,
      name: 'Thầy Nguyễn Minh Vũ',
      email: 'giaovien@thptbinhlong.edu.vn',
      role: 'teacher',
      school: 'THPT Bình Long',
      passwordHash: '',
      createdAt: now,
    },
    {
      id: studentId,
      name: 'Trần Hoàng Bảo Ngọc',
      email: 'hocsinh@thptbinhlong.edu.vn',
      role: 'student',
      school: 'THPT Bình Long',
      className: '12A1',
      passwordHash: '',
      createdAt: now,
    },
    {
      id: student2Id,
      name: 'Lê Quốc Khánh',
      email: 'khanh.12a1@thptbinhlong.edu.vn',
      role: 'student',
      school: 'THPT Bình Long',
      className: '12A1',
      passwordHash: '',
      createdAt: now,
    },
  ];

  const questions: Question[] = [
    {
      id: 'q_12_01',
      grade: '12',
      chapter: 'Ứng dụng đạo hàm',
      topic: 'Tính đơn điệu của hàm số',
      difficulty: 'Nhận biết',
      content: 'Cho hàm số $y = x^3 - 3x^2 + 2$. Hàm số nghịch biến trên khoảng nào dưới đây?',
      options: ['$(0; 2)$', '$(-\\infty; 0)$', '$(2; +\\infty)$', '$(-\\infty; 2)$'],
      correctIndex: 0,
      explanation: 'Ta có $y\' = 3x^2 - 6x = 3x(x - 2)$. Cho $y\' < 0 \\Leftrightarrow 0 < x < 2$. Vậy hàm số nghịch biến trên khoảng $(0; 2)$.',
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      source: 'Ngân hàng THPT Bình Long',
    },
    {
      id: 'q_12_02',
      grade: '12',
      chapter: 'Nguyên hàm - Tích phân',
      topic: 'Tính tích phân cơ bản',
      difficulty: 'Thông hiểu',
      content: 'Tính tích phân $I = \\int_0^1 (3x^2 + 2x - 1)\\,dx$.',
      options: ['$I = 1$', '$I = 2$', '$I = 0$', '$I = 3$'],
      correctIndex: 0,
      explanation: '$I = \\left.(x^3 + x^2 - x)\\right|_0^1 = (1 + 1 - 1) - 0 = 1$.',
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      source: 'Ngân hàng THPT Bình Long',
    },
    {
      id: 'q_12_03',
      grade: '12',
      chapter: 'Ứng dụng đạo hàm',
      topic: 'Cực trị hàm số',
      difficulty: 'Vận dụng',
      content: 'Tìm giá trị cực tiểu $y_{CT}$ của hàm số $y = \\frac{x^2 + 3}{x + 1}$.',
      options: ['$y_{CT} = 2$', '$y_{CT} = -6$', '$y_{CT} = 4$', '$y_{CT} = -2$'],
      correctIndex: 0,
      explanation: 'Tập xác định $D = \\mathbb{R} \\setminus \\{-1\\}$. Ta có $y\' = \\frac{x^2 + 2x - 3}{(x+1)^2} = 0 \\Leftrightarrow x = 1$ hoặc $x = -3$. Lập bảng biến thiên ta thu được hàm số đạt cực tiểu tại $x = 1$ với $y_{CT} = \\frac{1+3}{1+1} = 2$.',
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      source: 'Ngân hàng THPT Bình Long',
    },
    {
      id: 'q_12_04',
      grade: '12',
      chapter: 'Phương pháp tọa độ trong không gian Oxyz',
      topic: 'Phương trình mặt phẳng',
      difficulty: 'Nhận biết',
      content: 'Trong không gian $Oxyz$, cho mặt phẳng $(P): 2x - 3y + z - 5 = 0$. Một vectơ pháp tuyến của $(P)$ là:',
      options: ['$\\vec{n} = (2; -3; 1)$', '$\\vec{n} = (2; 3; 1)$', '$\\vec{n} = (-2; -3; 5)$', '$\\vec{n} = (2; -3; -5)$'],
      correctIndex: 0,
      explanation: 'Mặt phẳng $Ax + By + Cz + D = 0$ có vectơ pháp tuyến $\\vec{n} = (A; B; C) = (2; -3; 1)$.',
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      source: 'Ngân hàng THPT Bình Long',
    },
    {
      id: 'q_12_05',
      grade: '12',
      chapter: 'Nguyên hàm - Tích phân',
      topic: 'Ứng dụng tích phân tính diện tích',
      difficulty: 'Vận dụng',
      content: 'Diện tích hình phẳng giới hạn bởi đồ thị hàm số $y = x^2 - 4x + 3$ và trục hoành bằng:',
      options: ['$\\frac{4}{3}$', '$\\frac{8}{3}$', '$\\frac{2}{3}$', '$4$'],
      correctIndex: 0,
      explanation: 'Phương trình hoành độ giao điểm $x^2 - 4x + 3 = 0 \\Leftrightarrow x = 1$ hoặc $x = 3$. Diện tích $S = \\int_1^3 |x^2 - 4x + 3|\\,dx = \\left|\\left.\\left(\\frac{x^3}{3} - 2x^2 + 3x\\right)\\right|_1^3\\right| = \\frac{4}{3}$.',
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      source: 'Ngân hàng THPT Bình Long',
    },
    {
      id: 'q_11_01',
      grade: '11',
      chapter: 'Hàm số lượng giác và phương trình lượng giác',
      topic: 'Phương trình lượng giác cơ bản',
      difficulty: 'Thông hiểu',
      content: 'Số nghiệm của phương trình $\\sin 2x = \\frac{\\sqrt{3}}{2}$ trên đoạn $[0; \\pi]$ là:',
      options: ['$2$', '$1$', '$3$', '$4$'],
      correctIndex: 0,
      explanation: '$\\sin 2x = \\sin \\frac{\\pi}{3} \\Leftrightarrow x = \\frac{\\pi}{6} + k\\pi$ hoặc $x = \\frac{\\pi}{3} + k\\pi$. Trên $[0; \\pi]$ có 2 nghiệm là $x = \\frac{\\pi}{6}$ và $x = \\frac{\\pi}{3}$.',
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      source: 'Ngân hàng THPT Bình Long',
    },
    {
      id: 'q_11_02',
      grade: '11',
      chapter: 'Dãy số - Cấp số cộng và cấp số nhân',
      topic: 'Cấp số cộng',
      difficulty: 'Nhận biết',
      content: 'Cho cấp số cộng $(u_n)$ có $u_1 = 3$ và công sai $d = -2$. Giá trị của $u_5$ bằng:',
      options: ['$-5$', '$-7$', '$11$', '$13$'],
      correctIndex: 0,
      explanation: 'Ta có $u_5 = u_1 + 4d = 3 + 4(-2) = -5$.',
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      source: 'Ngân hàng THPT Bình Long',
    },
    {
      id: 'q_10_01',
      grade: '10',
      chapter: 'Hàm số bậc hai',
      topic: 'Đỉnh Parabol và trục đối xứng',
      difficulty: 'Thông hiểu',
      content: 'Tọa độ đỉnh $I$ của parabol $(P): y = 2x^2 - 4x + 5$ là:',
      options: ['$I(1; 3)$', '$I(-1; 11)$', '$I(1; 5)$', '$I(2; 5)$'],
      correctIndex: 0,
      explanation: 'Hoành độ đỉnh $x_I = -\\frac{b}{2a} = -\\frac{-4}{4} = 1$. Tung độ đỉnh $y_I = 2(1)^2 - 4(1) + 5 = 3$. Vậy $I(1; 3)$.',
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      source: 'Ngân hàng THPT Bình Long',
    },
  ];

  const materials: DigitalMaterial[] = [
    {
      id: 'mat_01',
      title: 'Bài giảng số: Tính đơn điệu và Cực trị của hàm số (GDPT 2018)',
      grade: '12',
      chapter: 'Ứng dụng đạo hàm',
      category: 'Bài giảng số',
      description: 'Hệ thống hóa lý thuyết xét dấu $y\'$, bảng biến thiên và các dạng bài tập chứa tham số $m$ thường gặp trong đề thi THPT.',
      durationMinutes: 35,
      contentMarkdown: `### 1. Định lý về tính đơn điệu
Cho hàm số $y = f(x)$ có đạo hàm trên khoảng $K$:
- Nếu $f'(x) > 0$ với mọi $x \\in K$ thì hàm số đồng biến trên $K$.
- Nếu $f'(x) < 0$ với mọi $x \\in K$ thì hàm số nghịch biến trên $K$.

### 2. Quy tắc tìm cực trị
1. Tìm tập xác định của hàm số.
2. Tính $f'(x)$, tìm các điểm $x_i$ tại đó $f'(x) = 0$ hoặc không xác định.
3. Lập bảng biến thiên để kết luận điểm cực đại, cực tiểu.

### 3. Ví dụ minh họa
Xét tính đơn điệu của hàm số $y = \\frac{2x - 1}{x + 1}$.
Ta có $y' = \\frac{3}{(x+1)^2} > 0, \\forall x \\neq -1$. Do đó hàm số đồng biến trên các khoảng $(-\\infty; -1)$ và $(-1; +\\infty)$.`,
      slides: [
        {
          slideNumber: 1,
          title: 'Tính đơn điệu & Cực trị của hàm số',
          layout: 'title',
          bulletPoints: ['Chương trình Toán 12 — Trường THPT Bình Long', 'Giáo viên biên soạn: Tổ Toán THPT Bình Long'],
          mathFormula: "y' = f'(x) \\ge 0 \\Rightarrow \\text{Đồng biến}",
          speakerNotes: 'Giới thiệu tổng quan bài học và mục tiêu cần đạt.',
        },
        {
          slideNumber: 2,
          title: 'Ví dụ phân tích nhanh',
          layout: 'example',
          bulletPoints: ['Xét hàm bậc ba $y = x^3 - 3x^2 + 2$', 'Tính đạo hàm $y\' = 3x^2 - 6x$', 'Lập bảng xét dấu và kết luận cực trị'],
          mathFormula: 'x = 0 \\Rightarrow y_{CD} = 2; \\quad x = 2 \\Rightarrow y_{CT} = -2',
          speakerNotes: 'Nhấn mạnh bước xét dấu đổi chiều từ dương sang âm tại x=0.',
        },
      ],
      authorId: teacherId,
      authorName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      completedByStudentIds: [],
    },
    {
      id: 'mat_02',
      title: 'Tự học: Nguyên hàm, Tích phân và Ứng dụng tính thể tích khối tròn xoay',
      grade: '12',
      chapter: 'Nguyên hàm - Tích phân',
      category: 'Bài giảng tự học',
      description: 'Tài liệu tự học kèm bài tập rèn luyện công thức $\\int_a^b f(x)\\,dx$ và thể tích $V = \\pi \\int_a^b f^2(x)\\,dx$.',
      durationMinutes: 45,
      contentMarkdown: `### 1. Bảng nguyên hàm cơ bản
- $\\int x^\\alpha\\,dx = \\frac{x^{\\alpha+1}}{\\alpha+1} + C \\quad (\\alpha \\neq -1)$
- $\\int \\frac{1}{x}\\,dx = \\ln|x| + C$
- $\\int e^x\\,dx = e^x + C$

### 2. Công thức tính diện tích và thể tích
- Diện tích hình phẳng giới hạn bởi $y = f(x)$, $y = g(x)$, $x = a$, $x = b$:
$$S = \\int_a^b |f(x) - g(x)|\\,dx$$
- Thể tích khối tròn xoay khi quay quanh trục $Ox$:
$$V = \\pi \\int_a^b [f(x)]^2\\,dx$$`,
      authorId: teacherId,
      authorName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      completedByStudentIds: [studentId],
    },
    {
      id: 'mat_03',
      title: 'Học liệu số: Phương trình lượng giác & Dãy số lớp 11',
      grade: '11',
      chapter: 'Hàm số lượng giác và phương trình lượng giác',
      category: 'Học liệu số',
      description: 'Tổng hợp công thức nghiệm lượng giác, cung liên kết và phương pháp tìm số hạng tổng quát cấp số cộng, cấp số nhân.',
      durationMinutes: 30,
      contentMarkdown: `### Công thức nghiệm lượng giác cơ bản
- $\\sin x = \\sin \\alpha \\Leftrightarrow x = \\alpha + k2\\pi$ hoặc $x = \\pi - \\alpha + k2\\pi$
- $\\cos x = \\cos \\alpha \\Leftrightarrow x = \\pm \\alpha + k2\\pi$
- $\\tan x = \\tan \\alpha \\Leftrightarrow x = \\alpha + k\\pi$`,
      authorId: teacherId,
      authorName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      completedByStudentIds: [],
    },
  ];

  const exams: Exam[] = [
    {
      id: 'exam_12_gk1',
      title: 'Đề ôn tập Giữa kỳ I — Toán 12 THPT Bình Long',
      grade: '12',
      durationMinutes: 30,
      matrixSummary: [
        { topic: 'Tính đơn điệu & Cực trị', grade: '12', difficulty: 'Nhận biết', count: 2 },
        { topic: 'Nguyên hàm - Tích phân', grade: '12', difficulty: 'Thông hiểu', count: 2 },
        { topic: 'Ứng dụng đạo hàm', grade: '12', difficulty: 'Vận dụng', count: 1 },
      ],
      questionIds: ['q_12_01', 'q_12_02', 'q_12_03', 'q_12_04', 'q_12_05'],
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
      isPracticePublic: true,
    },
  ];

  const assignments: Assignment[] = [
    {
      id: 'assign_01',
      title: 'Bài tập Tuần 10: Khảo sát hàm số & Tích phân (Lớp 12A1)',
      description: 'Học sinh hoàn thành 3 câu trắc nghiệm (chấm điểm tự động) và trình bày chi tiết 1 bài tự luận (giáo viên chấm).',
      grade: '12',
      className: '12A1',
      dueDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
      mcqQuestionIds: ['q_12_01', 'q_12_02', 'q_12_04'],
      essayPrompts: [
        {
          id: 'ep_1',
          prompt: 'Tìm tất cả giá trị thực của tham số $m$ để hàm số $y = \\frac{1}{3}x^3 - mx^2 + (m^2 - 4)x + 3$ đạt cực đại tại $x = 3$. Trình bày rõ các bước kiểm tra điều kiện đủ.',
          maxPoints: 4,
        },
      ],
      createdBy: teacherId,
      createdByName: 'Thầy Nguyễn Minh Vũ',
      createdAt: now,
    },
  ];

  const submissions: Submission[] = [
    {
      id: 'sub_demo_01',
      assignmentId: 'assign_01',
      assignmentTitle: 'Bài tập Tuần 10: Khảo sát hàm số & Tích phân (Lớp 12A1)',
      studentId: student2Id,
      studentName: 'Lê Quốc Khánh',
      studentClass: '12A1',
      mcqAnswers: { q_12_01: 0, q_12_02: 0, q_12_04: 0 },
      mcqScore: 6,
      mcqMaxScore: 6,
      essayAnswers: {
        ep_1: 'Ta có y\' = x^2 - 2mx + m^2 - 4. Để hàm số đạt cực đại tại x=3 thì y\'(3)=0 => 9 - 6m + m^2 - 4 = 0 => m^2 - 6m + 5 = 0 => m=1 hoặc m=5. Tính y\'\' = 2x - 2m. Tại x=3: với m=1 => y\'\'(3)=4 > 0 (cực tiểu, loại); với m=5 => y\'\'(3)=-4 < 0 (cực đại, nhận). Vậy m = 5.',
      },
      essayScores: { ep_1: 4 },
      essayMaxScore: 4,
      essayFeedback: 'Trình bày chính xác, kiểm tra đầy đủ điều kiện y\'\'(3) < 0. Tuyên dương!',
      totalScore: 10,
      maxTotalScore: 10,
      status: 'graded',
      submittedAt: new Date(Date.now() - 86400000).toISOString(),
      gradedAt: new Date(Date.now() - 43200000).toISOString(),
    },
  ];

  const examAttempts: ExamAttempt[] = [
    {
      id: 'att_01',
      examId: 'exam_12_gk1',
      examTitle: 'Đề ôn tập Giữa kỳ I — Toán 12 THPT Bình Long',
      studentId,
      studentName: 'Trần Hoàng Bảo Ngọc',
      answers: { q_12_01: 0, q_12_02: 0, q_12_03: 0, q_12_04: 0, q_12_05: 1 },
      score: 8,
      maxScore: 10,
      correctCount: 4,
      totalQuestions: 5,
      completedAt: new Date(Date.now() - 2 * 86400000).toISOString(),
    },
  ];

  const homeroomClasses: HomeroomClass[] = [
    {
      id: 'cls_12a1',
      name: '12A1',
      schoolYear: '2026 - 2027',
      teacherId,
      teacherName: 'Thầy Nguyễn Minh Vũ',
    },
  ];

  const homeroomStudents: HomeroomStudent[] = [
    {
      id: 'hs_hr_01',
      classId: 'cls_12a1',
      studentCode: 'BL1201',
      fullName: 'Trần Hoàng Bảo Ngọc',
      gender: 'Nữ',
      attendanceExcused: 1,
      attendanceUnexcused: 0,
      academicLevel: 'Tốt',
      conductLevel: 'Tốt',
      mathAvgScore: 8.9,
      parentPhone: '0912345678',
      merits: 'Giải Nhì HSG Toán cấp Tỉnh',
      violations: 'Không',
      notes: 'Chuyên cần, tích cực hỗ trợ bạn học tập.',
      updatedAt: now,
    },
    {
      id: 'hs_hr_02',
      classId: 'cls_12a1',
      studentCode: 'BL1202',
      fullName: 'Lê Quốc Khánh',
      gender: 'Nam',
      attendanceExcused: 0,
      attendanceUnexcused: 0,
      academicLevel: 'Tốt',
      conductLevel: 'Tốt',
      mathAvgScore: 9.2,
      parentPhone: '0987654321',
      merits: 'Lớp trưởng gương mẫu',
      violations: 'Không',
      notes: 'Tư duy hình học không gian rất tốt.',
      updatedAt: now,
    },
    {
      id: 'hs_hr_03',
      classId: 'cls_12a1',
      studentCode: 'BL1203',
      fullName: 'Phạm Gia Huy',
      gender: 'Nam',
      attendanceExcused: 2,
      attendanceUnexcused: 1,
      academicLevel: 'Khá',
      conductLevel: 'Khá',
      mathAvgScore: 7.4,
      parentPhone: '0933445566',
      merits: 'Tham gia đội văn nghệ 20/11',
      violations: 'Đi học muộn 1 buổi (10/11)',
      notes: 'Cần ôn kỹ phần Nguyên hàm - Tích phân.',
      updatedAt: now,
    },
    {
      id: 'hs_hr_04',
      classId: 'cls_12a1',
      studentCode: 'BL1204',
      fullName: 'Nguyễn Thảo Vy',
      gender: 'Nữ',
      attendanceExcused: 0,
      attendanceUnexcused: 0,
      academicLevel: 'Khá',
      conductLevel: 'Tốt',
      mathAvgScore: 7.8,
      parentPhone: '0909112233',
      merits: 'Tổ trưởng tổ 2 năng nổ',
      violations: 'Không',
      notes: 'Hoàn thành bài tập đúng hạn.',
      updatedAt: now,
    },
  ];

  return {
    users,
    questions,
    materials,
    exams,
    examAttempts,
    assignments,
    submissions,
    homeroomClasses,
    homeroomStudents,
  };
}

let cachedDb: DatabaseSchema | null = null;

export function getDb(): DatabaseSchema {
  if (cachedDb) return cachedDb;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    cachedDb = createInitialSeed();
    saveDb(cachedDb);
    return cachedDb;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    cachedDb = JSON.parse(raw) as DatabaseSchema;
    if (!Array.isArray(cachedDb.gradebookClasses)) cachedDb.gradebookClasses = [];
    if (!Array.isArray(cachedDb.gradebookSeededTeachers)) cachedDb.gradebookSeededTeachers = [];
    if (!Array.isArray(cachedDb.gradebookStudents)) {
      cachedDb.gradebookStudents = [];
    } else {
      cachedDb.gradebookStudents.forEach((st) => {
        if (st.tx5 === undefined) st.tx5 = null;
      });
    }
    return cachedDb;
  } catch {
    cachedDb = createInitialSeed();
    cachedDb.gradebookClasses = [];
    cachedDb.gradebookStudents = [];
    cachedDb.gradebookSeededTeachers = [];
    saveDb(cachedDb);
    return cachedDb;
  }
}

type DbSaveListener = (db: DatabaseSchema) => void;
const dbSaveListeners: DbSaveListener[] = [];

export function registerDbSaveListener(listener: DbSaveListener): void {
  if (!dbSaveListeners.includes(listener)) {
    dbSaveListeners.push(listener);
  }
}

export function saveDbLocalOnly(db: DatabaseSchema): void {
  cachedDb = db;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.warn('Local cache write skipped:', err instanceof Error ? err.message : err);
  }
}

export function saveDb(db: DatabaseSchema): void {
  saveDbLocalOnly(db);
  for (const listener of dbSaveListeners) {
    try {
      listener(db);
    } catch {
      // keep local save resilient
    }
  }
}

export function sanitizeUser(u: StoredUser): User {
  const { passwordHash: _ignored, ...safe } = u;
  return safe;
}
