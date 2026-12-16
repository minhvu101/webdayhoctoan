export type UserRole = 'teacher' | 'student';

export interface User {
  id: string;
  name: string;
  email: string;
  username?: string;
  role: UserRole;
  school: string;
  className?: string;
  createdAt: string;
}

export type GradeLevel = '10' | '11' | '12';
export type DifficultyLevel = 'Nhận biết' | 'Thông hiểu' | 'Vận dụng' | 'Vận dụng cao';
export type QuestionType = 'mcq' | 'true_false' | 'short_answer' | 'essay';

export interface TrueFalseStatement {
  text: string;
  isTrue: boolean;
}

export interface Question {
  id: string;
  grade: GradeLevel;
  chapter: string;
  topic: string;
  difficulty: DifficultyLevel;
  questionType?: QuestionType;
  content: string;
  options: [string, string, string, string];
  correctIndex: number;
  trueFalseItems?: [
    TrueFalseStatement,
    TrueFalseStatement,
    TrueFalseStatement,
    TrueFalseStatement,
  ];
  shortAnswer?: string;
  points?: number;
  explanation: string;
  visualSpec?: SlideVisualSpec;
  imageDataUrl?: string;
  solutionVisualSpec?: SlideVisualSpec;
  solutionImageDataUrl?: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  source?: string;
}

export type MaterialCategory = 'Bài giảng số' | 'Học liệu số' | 'Bài giảng tự học';

export interface DigitalMaterial {
  id: string;
  title: string;
  grade: GradeLevel;
  chapter: string;
  category: MaterialCategory;
  description: string;
  contentMarkdown: string;
  durationMinutes: number;
  videoUrl?: string;
  slides?: SlideItem[];
  authorId: string;
  authorName: string;
  createdAt: string;
  completedByStudentIds: string[];
}

export interface MatrixSubItem {
  label: string;
  content: string;
  difficulty: DifficultyLevel;
  points?: number;
}

export interface MatrixRow {
  chapter?: string;
  topic: string;
  specification?: string;
  grade: GradeLevel;
  difficulty: DifficultyLevel;
  count: number;
  questionType?: QuestionType;
  pointsPerQuestion?: number;
  subItems?: MatrixSubItem[];
}

export interface Exam {
  id: string;
  title: string;
  grade: GradeLevel;
  durationMinutes: number;
  matrixSummary: MatrixRow[];
  questionIds: string[];
  createdBy: string;
  createdByName: string;
  createdAt: string;
  isPracticePublic: boolean;
}

export interface ExamAttempt {
  id: string;
  examId: string;
  examTitle: string;
  studentId: string;
  studentName: string;
  answers: Record<string, number | string | Array<boolean | null>>;
  score: number;
  maxScore: number;
  correctCount: number;
  totalQuestions: number;
  completedAt: string;
}

export interface EssayPrompt {
  id: string;
  prompt: string;
  maxPoints: number;
  visualSpec?: SlideVisualSpec;
  imageDataUrl?: string;
  solutionGuide?: string;
  solutionVisualSpec?: SlideVisualSpec;
  solutionImageDataUrl?: string;
}

export interface Assignment {
  id: string;
  title: string;
  description: string;
  grade: GradeLevel;
  className: string;
  dueDate: string;
  mcqQuestionIds: string[];
  essayPrompts: EssayPrompt[];
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface EssayAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  dataUrl: string;
}

export interface Submission {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  studentId: string;
  studentName: string;
  studentClass: string;
  mcqAnswers: Record<string, number | string | Array<boolean | null>>;
  mcqScore: number;
  mcqMaxScore: number;
  part1Score?: number;
  part1Max?: number;
  part2Score?: number;
  part2Max?: number;
  part3Score?: number;
  part3Max?: number;
  essayAnswers: Record<string, string>;
  essayAttachments?: Record<string, EssayAttachment[]>;
  essayScores: Record<string, number>;
  essayMaxScore: number;
  essayFeedback: string;
  totalScore: number;
  maxTotalScore: number;
  status: 'pending_grading' | 'graded';
  submittedAt: string;
  gradedAt?: string;
}

export type MoetRating = 'Tốt' | 'Khá' | 'Đạt' | 'Chưa đạt';

export interface HomeroomClass {
  id: string;
  name: string;
  schoolYear: string;
  teacherId: string;
  teacherName: string;
}

export type HomeroomCommentType =
  | 'contact_book'
  | 'comprehensive_conduct'
  | 'transcript'
  | 'gradebook_tt22';

export interface HomeroomStudent {
  id: string;
  classId: string;
  studentCode: string;
  fullName: string;
  gender: 'Nam' | 'Nữ';
  attendanceExcused: number;
  attendanceUnexcused: number;
  academicLevel: MoetRating;
  conductLevel: MoetRating;
  mathAvgScore: number;
  parentPhone: string;
  merits: string;
  violations: string;
  notes: string;
  contactBookComment?: string;
  comprehensiveConductComment?: string;
  transcriptComment?: string;
  gradebookTt22Comment?: string;
  updatedAt: string;
}

export interface ReferenceDocumentInput {
  fileName: string;
  mimeType: string;
  contentBase64?: string;
  rawText?: string;
  fileUri?: string;
}

export interface LessonPlanData {
  title: string;
  grade: GradeLevel;
  duration: string;
  textbook: string;
  objectives: {
    knowledge: string[];
    competencies: string[];
    qualities: string[];
  };
  equipment: string[];
  activities: {
    name: string;
    objective: string;
    content: string;
    product: string;
    implementation: string;
  }[];
  homework: string;
  referencedSources?: string[];
}

export interface SlideVisualPoint {
  label: string;
  x: number;
  y: number;
  z?: number;
}

export interface SlideVisualSegment {
  from: string;
  to: string;
  dashed?: boolean;
  arrow?: boolean;
  color?: string;
  label?: string;
}

export interface SlideVisualCircle {
  cx: number;
  cy: number;
  r: number;
  dashed?: boolean;
  label?: string;
}

export interface SlideVisualCurve {
  expr: string;
  label?: string;
  color?: string;
}

export interface SlideVisualPolygon {
  points: string[];
  fill?: string;
  stroke?: string;
  opacity?: number;
  label?: string;
}

export interface SlideVisualFace {
  points: string[];
  fill?: string;
  opacity?: number;
  label?: string;
}

export interface SlideVisualRightAngle {
  vertex: string;
  from: string;
  to: string;
  color?: string;
}

export interface SlideVisualAngle {
  vertex: string;
  from: string;
  to: string;
  label?: string;
  color?: string;
}

export interface SlideVisualEllipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  dashed?: boolean;
  dashedTop?: boolean;
  fill?: string;
  color?: string;
  label?: string;
}

export interface SlideVisualAnnotation {
  x: number;
  y: number;
  z?: number;
  text: string;
  color?: string;
  align?: 'left' | 'center' | 'right';
}

export interface SlideVisualViewAngle {
  azimuthDeg?: number;
  elevationDeg?: number;
}

export interface SlideVisualSpec {
  kind:
    | 'coordinate_graph'
    | 'geometry_2d'
    | 'geometry_3d'
    | 'real_world_model'
    | 'number_line'
    | 'flow_diagram'
    | 'roadmap_stages'
    | 'mind_map';
  caption: string;
  xRange?: [number, number];
  yRange?: [number, number];
  curves?: SlideVisualCurve[];
  points?: SlideVisualPoint[];
  segments?: SlideVisualSegment[];
  faces?: SlideVisualFace[];
  circles?: SlideVisualCircle[];
  ellipses?: SlideVisualEllipse[];
  polygons?: SlideVisualPolygon[];
  rightAngles?: SlideVisualRightAngle[];
  angles?: SlideVisualAngle[];
  annotations?: SlideVisualAnnotation[];
  viewAngle?: SlideVisualViewAngle;
  marks?: string[];
  signs?: string[];
  steps?: string[];
}

export interface ExtractedDocImage {
  id: string;
  sourceName: string;
  hint: string;
  dataUrl: string;
  slideHint?: number;
}

export type SlideVisualTheme =
  | 'royal_modern'
  | 'game_arena'
  | 'emerald_stem'
  | 'warm_editorial';

export type SlideVisualStyle =
  | 'bento_cards'
  | 'story_journey'
  | 'step_solution'
  | 'formula_spotlight'
  | 'split_visual'
  | 'quiz_arena'
  | 'summary_pillars';

export interface SlideHighlightCard {
  heading: string;
  body: string;
  tag?: string;
}

export interface SlideItem {
  slideNumber: number;
  title: string;
  layout: 'title' | 'concept' | 'example' | 'quiz' | 'summary';
  visualStyle?: SlideVisualStyle;
  bulletPoints: string[];
  highlightCards?: SlideHighlightCard[];
  callout?: string;
  mathFormula?: string;
  interactiveQuestion?: {
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  };
  sourceImageId?: string;
  imageDataUrl?: string;
  imageCaption?: string;
  visualSpec?: SlideVisualSpec;
  speakerNotes: string;
}

export interface SlideDeckData {
  topic: string;
  grade: GradeLevel;
  subtitle: string;
  theme?: SlideVisualTheme;
  slides: SlideItem[];
  referencedSources?: string[];
  optimizationSummary?: string;
}

export interface AIPersonaConfig {
  title: string;
  defaultTextbook: string;
  roles: string[];
  customStandards: string;
  updatedAt: string;
  updatedBy?: string;
}

export type GradebookTerm = 'HK1' | 'HK2' | 'CN';
export type GradebookCommentStyle = 'concise_vnedu' | 'detailed_encouraging' | 'competency_2018';

export interface SubjectGradebookClass {
  id: string;
  className: string;
  subjectName: string;
  schoolYear: string;
  term: GradebookTerm;
  teacherId: string;
  teacherName: string;
  createdAt: string;
}

export interface SubjectGradebookStudent {
  id: string;
  gradebookClassId: string;
  studentCode: string;
  fullName: string;
  tx1: number | null;
  tx2: number | null;
  tx3: number | null;
  tx4: number | null;
  tx5: number | null;
  gk: number | null;
  ck: number | null;
  hk1Avg: number | null;
  termAvg: number | null;
  yearAvg: number | null;
  rating: MoetRating | null;
  aiComment: string;
  updatedAt: string;
}

export type ExamShuffleMode = 'group_by_difficulty' | 'full_random' | 'keep_order';

export interface ShuffledExamVariant {
  code: string;
  questions: Question[];
  answerKey: string[];
  answerLabels?: string[];
}

export type ClassExamTerm =
  | 'Ôn tập Giữa kỳ I'
  | 'Ôn tập Cuối kỳ I'
  | 'Ôn tập Giữa kỳ II'
  | 'Ôn tập Cuối kỳ II'
  | 'Kiểm tra thử 4 phần'
  | 'Ôn tập Chuyên đề';

export interface ClassExamAssignment {
  id: string;
  examId: string;
  examTitle: string;
  examTerm: string;
  grade: GradeLevel;
  className: string;
  durationMinutes: number;
  dueDate: string;
  instructions: string;
  allowRetake: boolean;
  questionIds: string[];
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface ClassExamAttempt {
  id: string;
  classExamId: string;
  classExamOwnerId: string;
  examId: string;
  examTitle: string;
  studentId: string;
  studentName: string;
  studentClass: string;
  answers: Record<string, number | string | Array<boolean | null>>;
  part1Score: number;
  part1Max: number;
  part2Score: number;
  part2Max: number;
  part3Score: number;
  part3Max: number;
  part4Score: number;
  part4Max: number;
  essayScores: Record<string, number>;
  essayFeedback: string;
  totalScore: number;
  maxTotalScore: number;
  correctCount: number;
  totalQuestions: number;
  durationUsedSec: number;
  status: 'graded' | 'pending_grading';
  submittedAt: string;
  gradedAt?: string;
}

export type OnlineExamCategory = 'quick_test' | 'midterm_final' | 'thpt_qg';
export type OnlineExamMode = 'exam' | 'practice';
export type OnlineExamRoomStatus = 'waiting' | 'open' | 'closed';

export interface OnlineExamRoom {
  id: string;
  title: string;
  category: OnlineExamCategory;
  mode: OnlineExamMode;
  grade: GradeLevel;
  targetClass: string;
  termLabel: string;
  examId: string;
  examTitle: string;
  questionIds: string[];
  durationMinutes: number;
  accessCode: string;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  allowRetake: boolean;
  showSolutionsAfterSubmit: boolean;
  detectTabSwitch: boolean;
  status: OnlineExamRoomStatus;
  scheduledStartAt?: string;
  scheduledEndAt?: string;
  startedAt?: string;
  instructions: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface OnlineExamAttempt {
  id: string;
  roomId: string;
  roomOwnerId: string;
  roomTitle: string;
  examId: string;
  studentId: string;
  studentName: string;
  studentClass: string;
  attemptNumber: number;
  answers: Record<string, number | string | Array<boolean | null>>;
  essayAttachments?: Record<string, EssayAttachment[]>;
  part1Score: number;
  part1Max: number;
  part2Score: number;
  part2Max: number;
  part3Score: number;
  part3Max: number;
  part4Score: number;
  part4Max: number;
  essayScores: Record<string, number>;
  essayFeedback: string;
  totalScore: number;
  maxTotalScore: number;
  correctCount: number;
  totalQuestions: number;
  durationUsedSec: number;
  tabSwitchCount: number;
  autoSubmitted: boolean;
  status: 'graded' | 'pending_grading';
  submittedAt: string;
  gradedAt?: string;
}

export interface DeepLinkTarget {
  kind: 'assignment' | 'exam' | 'classExam' | 'examRoom';
  id: string;
}
