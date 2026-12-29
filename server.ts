import 'dotenv/config';
import crypto from 'crypto';
import path from 'path';
import express from 'express';
import http from 'http';
import cookieParser from 'cookie-parser';
import {
  getDb,
  registerDbSaveListener,
  saveDb,
  saveDbLocalOnly,
  sanitizeUser,
} from './server/db.ts';
import {
  checkSupabaseStatus,
  deleteOmrResultsFromSupabase,
  deleteOnlineExamRoomQuestionsFromSupabase,
  fetchOmrExamsFromSupabase,
  fetchOmrResultsFromSupabase,
  fetchOnlineExamDataFromSupabase,
  fetchOnlineExamRoomQuestionsFromSupabase,
  flushAutoSyncNow,
  hydrateDbFromSupabaseOnBoot,
  pullDbFromSupabase,
  pushDbToSupabase,
  saveOmrExamsToSupabase,
  saveOmrResultsToSupabase,
  saveOnlineExamRoomQuestionsToSupabase,
  scheduleAutoSyncToSupabase,
  SUPABASE_SCHEMA_SQL,
  syncOnlineExamBatchToSupabase,
  syncOnlineExamMutationToSupabase,
} from './server/supabase.ts';
import { exportOmrResultsExcel, scanOmrSheetWithAI } from './server/omrGrader.ts';
import {
  OMR_TEMPLATES,
  createEmptyTfAnswer,
  gradeOmrSheet,
  normalizeOmrExamCode,
  normalizeOmrMcq,
  normalizeOmrSbd,
  normalizeOmrShortAnswer,
  normalizeOmrTf,
  roundOmrScore,
  type OmrAnswerKey,
  type OmrExam,
  type OmrExamWithStats,
  type OmrMcqChoice,
  type OmrScanResult,
  type OmrScoringConfig,
  type OmrTemplateId,
  type OmrTfAnswer,
} from './src/lib/omrTypes.ts';
import {
  attachUser,
  checkAuthRateLimit,
  clearAuthFailures,
  COOKIE_NAME,
  extractSessionUserId,
  hashPassword,
  recordAuthFailure,
  requireAuth,
  requireTeacher,
  sealServerPayload,
  signToken,
  unsealServerPayload,
  verifyFirebaseIdToken,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import {
  getActiveAIPersona,
  resetActiveAIPersona,
  updateActiveAIPersona,
} from './server/aiPersona.ts';
import type {
  IndexedMatrixSlot,
  MatchedBankQuestion,
  SlideOutlineItem,
} from './server/gemini.ts';
import type {
  Assignment,
  DigitalMaterial,
  EssayAttachment,
  Exam,
  ExamAttempt,
  ExamShuffleMode,
  GradebookCommentStyle,
  GradebookTerm,
  GradeLevel,
  HomeroomClass,
  HomeroomCommentType,
  HomeroomStudent,
  LessonPlanData,
  MaterialCategory,
  MatrixRow,
  MoetRating,
  OnlineExamAttempt,
  OnlineExamCategory,
  OnlineExamMode,
  OnlineExamRoom,
  OnlineExamRoomStatus,
  Question,
  QuestionType,
  ReferenceDocumentInput,
  ShuffledExamVariant,
  SlideDeckData,
  SlideItem,
  SubjectGradebookClass,
  SubjectGradebookStudent,
  Submission,
  TrueFalseStatement,
} from './src/types.ts';
import {
  gradeAssignmentSubmission,
  gradeFourPartExam,
  isShortAnswerMatch,
} from './src/lib/examGrading.ts';

// Lazy-load heavy server modules (exceljs, docx, mammoth, pptxgenjs, jszip, @google/genai)
// on first API use so cold-start boot binds port 3000 in <400ms with minimal memory.
type GeminiModule = typeof import('./server/gemini.ts');
type MatrixExtractorModule = typeof import('./server/matrixExtractor.ts');
type ExportWordModule = typeof import('./server/exportWord.ts');
type ExamShuffleModule = typeof import('./server/examShuffle.ts');
type ExportPptxModule = typeof import('./server/exportPptx.ts');
type ExportHtmlModule = typeof import('./server/exportHtml.ts');
type PptxParserModule = typeof import('./server/pptxParser.ts');
type GradebookExcelModule = typeof import('./server/gradebookExcel.ts');
type OnlineExamExcelModule = typeof import('./server/onlineExamExcel.ts');
type VnEduSyncModule = typeof import('./server/vneduSync.ts');

let _geminiMod: Promise<GeminiModule> | null = null;
const loadGemini = () => (_geminiMod ??= import('./server/gemini.ts'));
let _matrixExtractorMod: Promise<MatrixExtractorModule> | null = null;
const loadMatrixExtractor = () => (_matrixExtractorMod ??= import('./server/matrixExtractor.ts'));
let _exportWordMod: Promise<ExportWordModule> | null = null;
const loadExportWord = () => (_exportWordMod ??= import('./server/exportWord.ts'));
let _examShuffleMod: Promise<ExamShuffleModule> | null = null;
const loadExamShuffle = () => (_examShuffleMod ??= import('./server/examShuffle.ts'));
let _exportPptxMod: Promise<ExportPptxModule> | null = null;
const loadExportPptx = () => (_exportPptxMod ??= import('./server/exportPptx.ts'));
let _exportHtmlMod: Promise<ExportHtmlModule> | null = null;
const loadExportHtml = () => (_exportHtmlMod ??= import('./server/exportHtml.ts'));
let _pptxParserMod: Promise<PptxParserModule> | null = null;
const loadPptxParser = () => (_pptxParserMod ??= import('./server/pptxParser.ts'));
let _gradebookExcelMod: Promise<GradebookExcelModule> | null = null;
const loadGradebookExcel = () => (_gradebookExcelMod ??= import('./server/gradebookExcel.ts'));
let _onlineExamExcelMod: Promise<OnlineExamExcelModule> | null = null;
const loadOnlineExamExcel = () => (_onlineExamExcelMod ??= import('./server/onlineExamExcel.ts'));
let _vneduSyncMod: Promise<VnEduSyncModule> | null = null;
const loadVnEduSync = () => (_vneduSyncMod ??= import('./server/vneduSync.ts'));

const exportOnlineExamRoomExcel = async (
  ...args: Parameters<OnlineExamExcelModule['exportOnlineExamRoomExcel']>
) => (await loadOnlineExamExcel()).exportOnlineExamRoomExcel(...args);

const chatWithMathAI = async (...args: Parameters<GeminiModule['chatWithMathAI']>) =>
  (await loadGemini()).chatWithMathAI(...args);
const formatMaterialFromUploadAI = async (...args: Parameters<GeminiModule['formatMaterialFromUploadAI']>) =>
  (await loadGemini()).formatMaterialFromUploadAI(...args);
const generateGradebookCommentsAI = async (...args: Parameters<GeminiModule['generateGradebookCommentsAI']>) =>
  (await loadGemini()).generateGradebookCommentsAI(...args);
const generateHomeroomCommentsAI = async (...args: Parameters<GeminiModule['generateHomeroomCommentsAI']>) =>
  (await loadGemini()).generateHomeroomCommentsAI(...args);
const generateLessonPlanAI = async (...args: Parameters<GeminiModule['generateLessonPlanAI']>) =>
  (await loadGemini()).generateLessonPlanAI(...args);
const generateInteractiveSlidesAI = async (...args: Parameters<GeminiModule['generateInteractiveSlidesAI']>) =>
  (await loadGemini()).generateInteractiveSlidesAI(...args);
const generateSlideOutlineAI = async (...args: Parameters<GeminiModule['generateSlideOutlineAI']>) =>
  (await loadGemini()).generateSlideOutlineAI(...args);
const generateSlideChunkAI = async (...args: Parameters<GeminiModule['generateSlideChunkAI']>) =>
  (await loadGemini()).generateSlideChunkAI(...args);
const enrichSingleSlideAI = async (...args: Parameters<GeminiModule['enrichSingleSlideAI']>) =>
  (await loadGemini()).enrichSingleSlideAI(...args);
const runKtsbgArchitectChatAI = async (
  ...args: Parameters<GeminiModule['runKtsbgArchitectChatAI']>
) => (await loadGemini()).runKtsbgArchitectChatAI(...args);
const buildKtsbgMovieHtmlAI = async (
  ...args: Parameters<GeminiModule['buildKtsbgMovieHtmlAI']>
) => (await loadGemini()).buildKtsbgMovieHtmlAI(...args);
const generateQuestionsAI = async (...args: Parameters<GeminiModule['generateQuestionsAI']>) =>
  (await loadGemini()).generateQuestionsAI(...args);
const generateMultiSlotQuestionsAI = async (
  ...args: Parameters<GeminiModule['generateMultiSlotQuestionsAI']>
) => (await loadGemini()).generateMultiSlotQuestionsAI(...args);
const generateSolutionVisualAI = async (
  ...args: Parameters<GeminiModule['generateSolutionVisualAI']>
) => (await loadGemini()).generateSolutionVisualAI(...args);
const generateQuestionVisualPairAI = async (
  ...args: Parameters<GeminiModule['generateQuestionVisualPairAI']>
) => (await loadGemini()).generateQuestionVisualPairAI(...args);
const matchQuestionsFromBank = async (...args: Parameters<GeminiModule['matchQuestionsFromBank']>) =>
  (await loadGemini()).matchQuestionsFromBank(...args);
const parseExamDocumentsWithAI = async (...args: Parameters<GeminiModule['parseExamDocumentsWithAI']>) =>
  (await loadGemini()).parseExamDocumentsWithAI(...args);
const parseMatrixDocumentWithAI = async (...args: Parameters<GeminiModule['parseMatrixDocumentWithAI']>) =>
  (await loadGemini()).parseMatrixDocumentWithAI(...args);
const startGeminiResumableUpload = async (...args: Parameters<GeminiModule['startGeminiResumableUpload']>) =>
  (await loadGemini()).startGeminiResumableUpload(...args);
const uploadGeminiResumableChunk = async (...args: Parameters<GeminiModule['uploadGeminiResumableChunk']>) =>
  (await loadGemini()).uploadGeminiResumableChunk(...args);
const isValidGeminiFileUri = async (...args: Parameters<GeminiModule['isValidGeminiFileUri']>) =>
  (await loadGemini()).isValidGeminiFileUri(...args);
const isValidGeminiUploadUrl = async (...args: Parameters<GeminiModule['isValidGeminiUploadUrl']>) =>
  (await loadGemini()).isValidGeminiUploadUrl(...args);
const getGeminiFileStatus = async (...args: Parameters<GeminiModule['getGeminiFileStatus']>) =>
  (await loadGemini()).getGeminiFileStatus(...args);
const getGeminiErrorStatus = async (err: unknown): Promise<number> => {
  try {
    return (await loadGemini()).getGeminiErrorStatus(err);
  } catch {
    return 500;
  }
};
const extractMatrixDocument = async (...args: Parameters<MatrixExtractorModule['extractMatrixDocument']>) =>
  (await loadMatrixExtractor()).extractMatrixDocument(...args);
const exportExamToDocx = async (...args: Parameters<ExportWordModule['exportExamToDocx']>) =>
  (await loadExportWord()).exportExamToDocx(...args);
const exportLessonPlanToDocx = async (...args: Parameters<ExportWordModule['exportLessonPlanToDocx']>) =>
  (await loadExportWord()).exportLessonPlanToDocx(...args);
const exportExamVariantToDocx = async (...args: Parameters<ExamShuffleModule['exportExamVariantToDocx']>) =>
  (await loadExamShuffle()).exportExamVariantToDocx(...args);
const exportMasterAnswerKeyDocx = async (...args: Parameters<ExamShuffleModule['exportMasterAnswerKeyDocx']>) =>
  (await loadExamShuffle()).exportMasterAnswerKeyDocx(...args);
const exportShuffledExamBundleZip = async (...args: Parameters<ExamShuffleModule['exportShuffledExamBundleZip']>) =>
  (await loadExamShuffle()).exportShuffledExamBundleZip(...args);
const generateShuffledExamVariants = async (...args: Parameters<ExamShuffleModule['generateShuffledExamVariants']>) =>
  (await loadExamShuffle()).generateShuffledExamVariants(...args);
const exportSlideDeckToPptx = async (...args: Parameters<ExportPptxModule['exportSlideDeckToPptx']>) =>
  (await loadExportPptx()).exportSlideDeckToPptx(...args);
const exportSlideDeckToHtml = async (...args: Parameters<ExportHtmlModule['exportSlideDeckToHtml']>) =>
  (await loadExportHtml()).exportSlideDeckToHtml(...args);
const extractTextFromPptx = async (...args: Parameters<PptxParserModule['extractTextFromPptx']>) =>
  (await loadPptxParser()).extractTextFromPptx(...args);
const exportSubjectGradebookExcel = async (...args: Parameters<GradebookExcelModule['exportSubjectGradebookExcel']>) =>
  (await loadGradebookExcel()).exportSubjectGradebookExcel(...args);
const parseGradebookExcelFile = async (...args: Parameters<GradebookExcelModule['parseGradebookExcelFile']>) =>
  (await loadGradebookExcel()).parseGradebookExcelFile(...args);
const exportVnEduStandardWorkbook = async (...args: Parameters<VnEduSyncModule['exportVnEduStandardWorkbook']>) =>
  (await loadVnEduSync()).exportVnEduStandardWorkbook(...args);
const fillVnEduTemplateWorkbook = async (...args: Parameters<VnEduSyncModule['fillVnEduTemplateWorkbook']>) =>
  (await loadVnEduSync()).fillVnEduTemplateWorkbook(...args);
const parseVnEduRosterFile = async (...args: Parameters<VnEduSyncModule['parseVnEduRosterFile']>) =>
  (await loadVnEduSync()).parseVnEduRosterFile(...args);

async function extractTextFromUpload(fileName: string, contentBase64?: string, rawText?: string): Promise<string> {
  if (rawText && rawText.trim().length > 0) return rawText;
  if (!contentBase64) return '';
  const buffer = Buffer.from(contentBase64, 'base64');
  if (fileName.toLowerCase().endsWith('.docx')) {
    const { default: mammoth } = await import('mammoth');
    const res = await mammoth.extractRawText({ buffer });
    return res.value || '';
  }
  return buffer.toString('utf-8');
}

const IS_VERCEL = process.env.VERCEL === '1';
let vercelHydrationPromise: Promise<void> | null = null;
let vercelLastHydratedAt = 0;

async function ensureVercelSupabaseHydrated(force = false): Promise<void> {
  if (!IS_VERCEL) return;
  const now = Date.now();
  if (!force && vercelLastHydratedAt > 0 && now - vercelLastHydratedAt < 20_000) {
    return;
  }
  if (!vercelHydrationPromise || force) {
    vercelHydrationPromise = hydrateDbFromSupabaseOnBoot(getDb, saveDbLocalOnly)
      .then(() => {
        vercelLastHydratedAt = Date.now();
      })
      .catch(() => {})
      .finally(() => {
        vercelHydrationPromise = null;
      });
  }
  await vercelHydrationPromise;
}

export function createApiApp(options: { includeFrontend?: boolean } = {}): express.Express {
  const app = express();

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50mb' }));
  app.use(cookieParser());
  if (IS_VERCEL) {
    app.use('/api', async (req, _res, next) => {
      if (req.path === '/health') {
        next();
        return;
      }
      try {
        await ensureVercelSupabaseHydrated(false);
        const sessionUid = extractSessionUserId(req);
        if (sessionUid && !getDb().users.some((u) => u.id === sessionUid)) {
          await ensureVercelSupabaseHydrated(true);
        }
      } catch {
        // Proceed with local cache if Supabase is temporarily unreachable
      }
      next();
    });
  }
  app.use(attachUser);

  // ==========================================
  // 1. AUTHENTICATION (Official Google Sign-In Only)
  // ==========================================
  const ADMIN_EMAIL = 'minhvu101@gmail.com';
  const MIN_PASSWORD_LENGTH = 6;
  const isAdminUser = (user?: { email?: string }) =>
    Boolean(user?.email && user.email.toLowerCase() === ADMIN_EMAIL);

  const sanitizeHttpUrl = (raw?: string): string | undefined => {
    const trimmed = raw?.trim();
    if (!trimmed) return undefined;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
      return undefined;
    } catch {
      return undefined;
    }
  };

  app.get('/api/auth/me', (req: AuthedRequest, res) => {
    res.json({
      user: req.user ?? null,
      token: req.user ? signToken(req.user) : null,
    });
  });

  app.post('/api/auth/firebase-sync', async (req, res) => {
    try {
      const { idToken, name, role, className, lookupOnly } = req.body as {
        idToken?: string;
        name?: string;
        role?: 'teacher' | 'student';
        className?: string;
        lookupOnly?: boolean;
      };
      if (!idToken || typeof idToken !== 'string') {
        res.status(401).json({ error: 'Vui lòng đăng nhập bằng tài khoản Google chính thức.' });
        return;
      }

      const verified = await verifyFirebaseIdToken(idToken);
      if (IS_VERCEL) {
        await ensureVercelSupabaseHydrated(false);
      }
      let db = getDb();
      const requestedRole = role === 'teacher' ? 'teacher' : 'student';
      const isAdminEmail = verified.email === ADMIN_EMAIL;
      const cleanName = typeof name === 'string' ? name.trim().slice(0, 120) : '';
      const cleanClass = typeof className === 'string' ? className.trim().toUpperCase().slice(0, 32) : '';
      const normalizedEmail = verified.email.trim().toLowerCase();

      const findByUidOrEmail = () =>
        db.users.find((u) => u.id === verified.uid) ||
        (normalizedEmail
          ? db.users.find((u) => u.email.trim().toLowerCase() === normalizedEmail)
          : undefined);

      let existing = findByUidOrEmail();
      if (!existing && IS_VERCEL) {
        await ensureVercelSupabaseHydrated(true);
        db = getDb();
        existing = findByUidOrEmail();
      }

      if (!existing && lookupOnly) {
        res.json({ registered: false, user: null, token: null });
        return;
      }

      if (!existing) {
        const finalRole = isAdminEmail ? 'teacher' : requestedRole;
        const resolvedName = cleanName || verified.name;
        if (!resolvedName || resolvedName.length < 2) {
          res.status(400).json({ error: 'Vui lòng nhập đầy đủ họ và tên để hoàn tất đăng ký.' });
          return;
        }
        if (finalRole === 'student' && cleanClass.length < 2) {
          res.status(400).json({
            error: 'Học sinh bắt buộc phải ghi rõ tên lớp (VD: 10A1, 11A3, 12A2) trước khi vào web.',
          });
          return;
        }
        existing = {
          id: verified.uid,
          name: resolvedName,
          email: verified.email,
          role: finalRole,
          school: 'THPT Bình Long',
          className: finalRole === 'student' ? cleanClass : undefined,
          passwordHash: '',
          createdAt: new Date().toISOString(),
        };
        db.users.push(existing);
      } else {
        if (existing.id !== verified.uid) {
          const oldId = existing.id;
          existing.id = verified.uid;
          for (const q of db.questions) {
            if (q.createdBy === oldId) q.createdBy = verified.uid;
          }
          for (const m of db.materials) {
            if (m.authorId === oldId) m.authorId = verified.uid;
          }
          for (const ex of db.exams) {
            if (ex.createdBy === oldId) ex.createdBy = verified.uid;
          }
          for (const att of db.examAttempts) {
            if (att.studentId === oldId) att.studentId = verified.uid;
          }
          for (const a of db.assignments) {
            if (a.createdBy === oldId) a.createdBy = verified.uid;
          }
          for (const sub of db.submissions) {
            if (sub.studentId === oldId) {
              sub.studentId = verified.uid;
              if (sub.id === oldId) sub.id = verified.uid;
            }
          }
          for (const hc of db.homeroomClasses) {
            if (hc.teacherId === oldId) hc.teacherId = verified.uid;
          }
          for (const gc of db.gradebookClasses || []) {
            if (gc.teacherId === oldId) gc.teacherId = verified.uid;
          }
        }
        existing.email = verified.email;
        if (!lookupOnly && cleanName.length >= 2) {
          existing.name = cleanName;
        } else if (!existing.name) {
          existing.name = verified.name;
        }
        if (isAdminEmail) {
          existing.role = 'teacher';
        }
        if (existing.role === 'student') {
          if (!lookupOnly && cleanClass.length >= 2) {
            existing.className = cleanClass;
          } else if (!existing.className || existing.className.trim().length < 2) {
            if (lookupOnly) {
              res.json({ registered: false, user: null, token: null });
              return;
            }
            res.status(400).json({
              error: 'Học sinh bắt buộc phải cập nhật tên lớp (VD: 10A1, 11A3, 12A2) để vào web.',
            });
            return;
          }
        }
      }
      saveDb(db);
      if (IS_VERCEL) {
        await flushAutoSyncNow(db);
      }

      const token = signToken(existing);
      res.setHeader(
        'Set-Cookie',
        `${COOKIE_NAME}=${token}; Max-Age=${7 * 24 * 60 * 60}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`
      );
      res.json({ registered: true, user: sanitizeUser(existing), token });
    } catch (err) {
      res.status(401).json({
        error:
          err instanceof Error
            ? err.message
            : 'Không thể xác thực tài khoản Google. Vui lòng thử lại.',
      });
    }
  });

  const normalizeLoginKey = (val: string): string =>
    val.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi-VN');

  app.post('/api/auth/register', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    const rateKey = `register:${clientIp}`;
    const rate = checkAuthRateLimit(rateKey);
    if (!rate.allowed) {
      res.status(429).json({
        error: `Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ${Math.ceil((rate.retryAfterSec || 60) / 60)} phút.`,
      });
      return;
    }
    if (IS_VERCEL) {
      await ensureVercelSupabaseHydrated(true);
    }

    const { name, email, username, password, role, className } = (req.body || {}) as {
      name?: unknown;
      email?: unknown;
      username?: unknown;
      password?: unknown;
      role?: unknown;
      className?: unknown;
    };

    const rawDisplayName =
      typeof name === 'string' && name.trim().length > 0
        ? name
        : typeof username === 'string'
          ? username
          : '';
    const cleanName = rawDisplayName.trim().replace(/\s+/g, ' ').slice(0, 120);
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 160) : '';
    const cleanPassword = typeof password === 'string' ? password : '';
    const requestedRole = role === 'teacher' ? 'teacher' : 'student';
    const cleanClass = typeof className === 'string' ? className.trim().toUpperCase().slice(0, 32) : '';

    if (cleanName.length < 2) {
      res.status(400).json({
        error:
          requestedRole === 'teacher'
            ? 'Vui lòng nhập Tên đăng nhập (Họ và tên Giáo viên, tối thiểu 2 ký tự).'
            : 'Vui lòng nhập Tên đăng nhập (Họ và tên Học sinh, tối thiểu 2 ký tự).',
      });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Vui lòng nhập địa chỉ Gmail hợp lệ (VD: nguyenvana@gmail.com).' });
      return;
    }
    if (cleanPassword.length < MIN_PASSWORD_LENGTH || cleanPassword.length > 128) {
      res.status(400).json({
        error: `Mật khẩu phải có từ ${MIN_PASSWORD_LENGTH} đến 128 ký tự.`,
      });
      return;
    }
    if (requestedRole === 'student') {
      if (cleanClass.length < 2 || !/^(10|11|12)[A-Z0-9\s._-]{1,10}$/i.test(cleanClass)) {
        res.status(400).json({
          error: 'Học sinh bắt buộc phải ghi rõ tên Lớp THPT hợp lệ (VD: 10A1, 11A3, 12A2).',
        });
        return;
      }
    }

    const db = getDb();
    const emailTaken = db.users.some((u) => u.email.trim().toLowerCase() === cleanEmail);
    if (emailTaken) {
      recordAuthFailure(rateKey);
      res.status(409).json({
        error: 'Địa chỉ Gmail này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập và bấm Đăng nhập bằng Google (Gmail).',
      });
      return;
    }

    const newUser = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      name: cleanName,
      email: cleanEmail,
      username: cleanName,
      role: requestedRole as 'teacher' | 'student',
      school: 'THPT Bình Long',
      className: requestedRole === 'student' ? cleanClass : undefined,
      passwordHash: hashPassword(cleanPassword),
      createdAt: new Date().toISOString(),
    };

    db.users.push(newUser);
    saveDb(db);
    if (IS_VERCEL) {
      await flushAutoSyncNow(db);
    }
    clearAuthFailures(rateKey);

    const token = signToken(newUser);
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${token}; Max-Age=${7 * 24 * 60 * 60}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`
    );
    res.status(201).json({ user: sanitizeUser(newUser), token });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { identifier, username, email, password } = (req.body || {}) as {
      identifier?: unknown;
      username?: unknown;
      email?: unknown;
      password?: unknown;
    };

    const rawId =
      typeof identifier === 'string'
        ? identifier
        : typeof username === 'string'
          ? username
          : typeof email === 'string'
            ? email
            : '';
    const loginKey = normalizeLoginKey(rawId);
    const cleanPassword = typeof password === 'string' ? password : '';

    if (!loginKey || !cleanPassword) {
      res.status(400).json({
        error: 'Vui lòng nhập đầy đủ Tên đăng nhập (Họ và tên hoặc Gmail) và Mật khẩu.',
      });
      return;
    }

    const clientIp = req.ip || 'unknown';
    const rateKey = `login:${clientIp}:${loginKey}`;
    const rate = checkAuthRateLimit(rateKey);
    if (!rate.allowed) {
      res.status(429).json({
        error: `Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${Math.ceil((rate.retryAfterSec || 60) / 60)} phút.`,
      });
      return;
    }

    const findMatchingUser = () =>
      getDb().users.find(
        (u) =>
          u.email.trim().toLowerCase() === loginKey ||
          (u.username && normalizeLoginKey(u.username) === loginKey) ||
          normalizeLoginKey(u.name) === loginKey
      );

    let found = findMatchingUser();
    if (!found && IS_VERCEL) {
      await ensureVercelSupabaseHydrated(true);
      found = findMatchingUser();
    }

    if (!found || !found.passwordHash || !verifyPassword(cleanPassword, found.passwordHash)) {
      recordAuthFailure(rateKey);
      res.status(401).json({
        error:
          'Tên đăng nhập/Gmail hoặc mật khẩu không chính xác. (Nếu tài khoản trước đây đăng ký bằng Google 1 chạm, vui lòng dùng nút "Đăng nhập nhanh bằng Google".)',
      });
      return;
    }

    clearAuthFailures(rateKey);
    const token = signToken(found);
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${token}; Max-Age=${7 * 24 * 60 * 60}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`
    );
    res.json({ user: sanitizeUser(found), token });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`
    );
    res.json({ ok: true });
  });

  // ==========================================
  // 2. SMART MATH AI ASSISTANT & GENERATORS
  // ==========================================
  app.get('/api/ai/persona', (_req, res) => {
    res.json({ persona: getActiveAIPersona() });
  });

  app.put('/api/ai/persona', requireTeacher, (req: AuthedRequest, res) => {
    const body = req.body as {
      title?: string;
      defaultTextbook?: string;
      roles?: string[];
      customStandards?: string;
    };
    const persona = updateActiveAIPersona(body, req.user?.name);
    res.json({ persona });
  });

  app.post('/api/ai/persona/reset', requireTeacher, (req: AuthedRequest, res) => {
    const persona = resetActiveAIPersona(req.user?.name);
    res.json({ persona });
  });

  app.post('/api/ai/chat', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { history, message, imageBase64, imageMimeType } = req.body as {
        history?: { role: 'user' | 'model'; text: string }[];
        message?: string;
        imageBase64?: string;
        imageMimeType?: string;
      };
      if (!message?.trim() && !imageBase64) {
        res.status(400).json({ error: 'Vui lòng nhập câu hỏi hoặc tải ảnh bài toán.' });
        return;
      }
      const reply = await chatWithMathAI({
        history: history ?? [],
        message: message ?? '',
        userRole: req.user?.role === 'teacher' ? 'teacher' : 'student',
        imageBase64,
        imageMimeType,
      });
      res.json({ reply });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi kết nối Trợ lý AI.' });
    }
  });

  app.post('/api/uploads/gemini/start', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { fileName, mimeType, totalBytes } = req.body as {
        fileName?: unknown;
        mimeType?: unknown;
        totalBytes?: unknown;
      };
      if (typeof fileName !== 'string' || !fileName.trim()) {
        res.status(400).json({ error: 'Thiếu tên tệp cần tải lên.' });
        return;
      }
      if (typeof mimeType !== 'string' || !mimeType.trim()) {
        res.status(400).json({ error: 'Thiếu định dạng MIME của tệp.' });
        return;
      }
      if (typeof totalBytes !== 'number' || !Number.isInteger(totalBytes) || totalBytes <= 0) {
        res.status(400).json({ error: 'Dung lượng tệp không hợp lệ.' });
        return;
      }

      const { uploadUrl } = await startGeminiResumableUpload({
        fileName: fileName.trim(),
        mimeType: mimeType.trim().toLowerCase(),
        totalBytes,
      });

      const uploadSession = sealServerPayload(
        JSON.stringify({
          url: uploadUrl,
          totalBytes,
          mimeType: mimeType.trim().toLowerCase(),
          userId: req.user!.id,
          exp: Date.now() + 60 * 60 * 1000,
        })
      );

      res.json({ uploadSession });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Không thể khởi tạo phiên tải tệp lớn.',
      });
    }
  });

  app.post(
    '/api/uploads/gemini/chunk',
    requireTeacher,
    express.raw({ type: 'application/octet-stream', limit: IS_VERCEL ? '4mb' : '16mb' }),
    async (req: AuthedRequest, res) => {
      try {
        const sessionToken = String(req.headers['x-upload-session'] || '').trim();
        const offsetRaw = String(req.headers['x-upload-offset'] || '').trim();
        const finalRaw = String(req.headers['x-upload-final'] || '0').trim();

        if (!sessionToken) {
          res.status(400).json({ error: 'Thiếu mã phiên tải tệp.' });
          return;
        }
        const unsealed = unsealServerPayload(sessionToken);
        if (!unsealed) {
          res.status(403).json({ error: 'Phiên tải tệp không hợp lệ hoặc đã hết hạn.' });
          return;
        }

        const session = JSON.parse(unsealed) as {
          url?: string;
          totalBytes?: number;
          mimeType?: string;
          userId?: string;
          exp?: number;
        };
        if (
          !session.url ||
          !(await isValidGeminiUploadUrl(session.url)) ||
          !session.totalBytes ||
          session.userId !== req.user!.id ||
          !session.exp ||
          session.exp < Date.now()
        ) {
          res.status(403).json({ error: 'Phiên tải tệp không hợp lệ hoặc đã hết hạn.' });
          return;
        }

        const offset = Number(offsetRaw);
        if (!Number.isInteger(offset) || offset < 0 || offset >= session.totalBytes) {
          res.status(400).json({ error: 'Vị trí dữ liệu (offset) không hợp lệ.' });
          return;
        }

        const chunkBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (chunkBuffer.length === 0 || offset + chunkBuffer.length > session.totalBytes) {
          res.status(400).json({ error: 'Kích thước mảnh dữ liệu không khớp dung lượng tệp.' });
          return;
        }

        const isFinal = finalRaw === '1' || finalRaw === 'true';
        if (isFinal !== (offset + chunkBuffer.length === session.totalBytes)) {
          res.status(400).json({ error: 'Trạng thái kết thúc tệp không khớp tổng dung lượng.' });
          return;
        }
        if (!isFinal && chunkBuffer.length % (8 * 1024 * 1024) !== 0) {
          res.status(400).json({
            error:
              'Trình duyệt đang giữ phiên bản trang web cũ trước lúc nâng cấp tải tệp 250 MB. Thầy/cô vui lòng bấm tải lại trang (F5 hoặc Ctrl+R) một lần rồi thực hiện lại nhé!',
          });
          return;
        }

        const result = await uploadGeminiResumableChunk({
          uploadUrl: session.url,
          chunkBuffer,
          offset,
          isFinal,
        });
        res.json(result);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Lỗi tải mảnh tệp lên máy chủ AI.',
        });
      }
    }
  );

  app.get('/api/uploads/gemini/status', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const name = typeof req.query.name === 'string' ? req.query.name : '';
      if (!name) {
        res.status(400).json({ error: 'Thiếu mã tệp cần kiểm tra.' });
        return;
      }
      const status = await getGeminiFileStatus(name);
      res.json(status);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Không thể kiểm tra trạng thái tệp AI.',
      });
    }
  });

  app.post('/api/ai/lesson-plan', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const {
        topic,
        grade,
        duration,
        textbook,
        extraNotes,
        referenceDocs,
        referenceText,
        strictFollowDocs,
      } = req.body as {
        topic?: string;
        grade?: GradeLevel;
        duration?: string;
        textbook?: string;
        extraNotes?: string;
        referenceDocs?: ReferenceDocumentInput[];
        referenceText?: string;
        strictFollowDocs?: boolean;
        preferTextOnly?: boolean;
      };
      if (!topic?.trim()) {
        res.status(400).json({ error: 'Vui lòng nhập tên bài dạy / chủ đề.' });
        return;
      }

      const extractedTexts: string[] = [];
      const binaryFiles: Array<{
        fileName: string;
        mimeType: string;
        dataBase64?: string;
        fileUri?: string;
      }> = [];
      const referenceNames: string[] = [];

      if (referenceText?.trim()) {
        extractedTexts.push(`--- Nội dung văn bản giáo viên cung cấp ---\n${referenceText.trim()}`);
        referenceNames.push('Văn bản dán trực tiếp');
      }

      if (Array.isArray(referenceDocs)) {
        for (const doc of referenceDocs.slice(0, 4)) {
          if (!doc?.fileName) continue;
          const lower = doc.fileName.toLowerCase();
          const mime = (doc.mimeType || '').toLowerCase();

          if (lower.endsWith('.doc') && !lower.endsWith('.docx')) {
            res.status(400).json({
              error: `Tệp "${doc.fileName}" ở định dạng .doc cũ. Vui lòng lưu lại thành .docx hoặc .pdf để hệ thống đọc chính xác công thức.`,
            });
            return;
          }

          if (mime === 'application/pdf' || lower.endsWith('.pdf') || mime.startsWith('image/')) {
            const resolvedMime =
              mime === 'application/pdf' || lower.endsWith('.pdf')
                ? 'application/pdf'
                : mime || 'image/png';
            if (doc.fileUri) {
              if (!(await isValidGeminiFileUri(doc.fileUri))) {
                res.status(400).json({ error: `Đường dẫn tệp AI của "${doc.fileName}" không hợp lệ.` });
                return;
              }
              binaryFiles.push({
                fileName: doc.fileName,
                mimeType: resolvedMime,
                fileUri: doc.fileUri,
              });
              if (doc.rawText && doc.rawText.trim()) {
                extractedTexts.push(
                  `--- Văn bản trích theo chủ đề từ "${doc.fileName}" ---\n${doc.rawText.trim().slice(0, 40000)}`
                );
              }
              referenceNames.push(doc.fileName);
            } else if (doc.contentBase64) {
              binaryFiles.push({
                fileName: doc.fileName,
                mimeType: resolvedMime,
                dataBase64: doc.contentBase64,
              });
              if (doc.rawText && doc.rawText.trim()) {
                extractedTexts.push(
                  `--- Văn bản trích theo chủ đề từ "${doc.fileName}" ---\n${doc.rawText.trim().slice(0, 40000)}`
                );
              }
              referenceNames.push(doc.fileName);
            } else if (doc.rawText && doc.rawText.trim()) {
              extractedTexts.push(
                `--- Văn bản trích theo chủ đề từ "${doc.fileName}" ---\n${doc.rawText.trim().slice(0, 40000)}`
              );
              referenceNames.push(doc.fileName);
            }
          } else {
            const text = await extractTextFromUpload(doc.fileName, doc.contentBase64, doc.rawText);
            if (text.trim()) {
              extractedTexts.push(`--- Tài liệu: ${doc.fileName} ---\n${text.trim()}`);
              referenceNames.push(doc.fileName);
            }
          }
        }
      }

      const plan = await generateLessonPlanAI({
        topic: topic.trim(),
        grade: grade || '12',
        duration: duration || '2 tiết (90 phút)',
        textbook: textbook || 'Kết nối tri thức với cuộc sống',
        extraNotes,
        referenceText: extractedTexts.join('\n\n'),
        referenceFiles: binaryFiles,
        referenceNames,
        strictFollowDocs: strictFollowDocs !== false,
        preferTextOnly: Boolean(req.body?.preferTextOnly),
      });
      res.json({ plan });
    } catch (err) {
      const status = await getGeminiErrorStatus(err);
      res.status(status).json({ error: err instanceof Error ? err.message : 'Lỗi tạo kế hoạch bài dạy AI.' });
    }
  });

  app.post('/api/export/lesson-plan-docx', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { plan } = req.body as { plan?: LessonPlanData };
      if (!plan || !plan.title) {
        res.status(400).json({ error: 'Thiếu dữ liệu kế hoạch bài dạy.' });
        return;
      }
      const buffer = await exportLessonPlanToDocx(plan, req.user!.name);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', 'attachment; filename="ke-hoach-bai-day-toan.docx"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi xuất file Word.' });
    }
  });

  const parseSlideRequestPayload = async (body: {
    topic?: string;
    grade?: GradeLevel;
    slideCount?: number;
    extraNotes?: string;
    referenceDocs?: ReferenceDocumentInput[];
    referenceText?: string;
    availableImages?: Array<{ id: string; hint: string; slideHint?: number }>;
    optimizeMode?: boolean;
    preferTextOnly?: boolean;
  }) => {
    const {
      topic,
      grade,
      slideCount,
      extraNotes,
      referenceDocs,
      referenceText,
      availableImages,
      optimizeMode,
      preferTextOnly,
    } = body;

    if (!topic?.trim()) {
      return { errorStatus: 400, error: 'Vui lòng nhập chủ đề bài giảng.' as const };
    }

    const extractedTexts: string[] = [];
    const binaryFiles: Array<{
      fileName: string;
      mimeType: string;
      dataBase64?: string;
      fileUri?: string;
    }> = [];
    const referenceNames: string[] = [];

    if (referenceText?.trim()) {
      extractedTexts.push(`--- Nội dung giáo viên dán trực tiếp ---\n${referenceText.trim()}`);
      referenceNames.push('Văn bản dán trực tiếp');
    }

    if (Array.isArray(referenceDocs)) {
      for (const doc of referenceDocs.slice(0, 4)) {
        if (!doc?.fileName) continue;
        const lower = doc.fileName.toLowerCase();
        const mime = (doc.mimeType || '').toLowerCase();

        if (lower.endsWith('.ppt') && !lower.endsWith('.pptx')) {
          return {
            errorStatus: 400,
            error: `Tệp "${doc.fileName}" ở định dạng .ppt cũ. Vui lòng lưu lại thành .pptx hoặc .pdf để hệ thống phân tích và tối ưu hóa.`,
          };
        }
        if (lower.endsWith('.doc') && !lower.endsWith('.docx')) {
          return {
            errorStatus: 400,
            error: `Tệp "${doc.fileName}" ở định dạng .doc cũ. Vui lòng lưu lại thành .docx hoặc .pdf.`,
          };
        }

        if (lower.endsWith('.pptx')) {
          if (doc.rawText && doc.rawText.trim()) {
            extractedTexts.push(`--- File PowerPoint cũ: ${doc.fileName} ---\n${doc.rawText.trim()}`);
            referenceNames.push(doc.fileName);
          } else if (doc.contentBase64) {
            const buffer = Buffer.from(doc.contentBase64, 'base64');
            const parsedPptx = await extractTextFromPptx(buffer);
            if (parsedPptx.summaryText.trim()) {
              extractedTexts.push(
                `--- File PowerPoint cũ: ${doc.fileName} (${parsedPptx.slideCount} slide) ---\n${parsedPptx.summaryText}`
              );
              referenceNames.push(`${doc.fileName} (${parsedPptx.slideCount} slide)`);
            } else {
              return {
                errorStatus: 400,
                error: `File "${doc.fileName}" chưa trích xuất được chữ (có thể các slide chỉ chứa ảnh chụp). Thầy/cô hãy xuất sang PDF để AI đọc trực tiếp hình ảnh trong từng slide.`,
              };
            }
          }
        } else if (mime === 'application/pdf' || lower.endsWith('.pdf') || mime.startsWith('image/')) {
          const resolvedMime =
            mime === 'application/pdf' || lower.endsWith('.pdf')
              ? 'application/pdf'
              : mime || 'image/png';
          if (doc.fileUri) {
            if (!(await isValidGeminiFileUri(doc.fileUri))) {
              return {
                errorStatus: 400,
                error: `Đường dẫn tệp AI của "${doc.fileName}" không hợp lệ.`,
              };
            }
            binaryFiles.push({
              fileName: doc.fileName,
              mimeType: resolvedMime,
              fileUri: doc.fileUri,
            });
            if (doc.rawText && doc.rawText.trim()) {
              extractedTexts.push(
                `--- Văn bản trích theo chủ đề từ "${doc.fileName}" ---\n${doc.rawText.trim().slice(0, 40000)}`
              );
            }
            referenceNames.push(doc.fileName);
            } else if (doc.contentBase64) {
              binaryFiles.push({
                fileName: doc.fileName,
                mimeType: resolvedMime,
                dataBase64: doc.contentBase64,
              });
              if (doc.rawText && doc.rawText.trim()) {
                extractedTexts.push(
                  `--- Văn bản trích theo chủ đề từ "${doc.fileName}" ---\n${doc.rawText.trim().slice(0, 40000)}`
                );
              }
              referenceNames.push(doc.fileName);
            } else if (doc.rawText && doc.rawText.trim()) {
              extractedTexts.push(
                `--- Văn bản trích theo chủ đề từ "${doc.fileName}" ---\n${doc.rawText.trim().slice(0, 40000)}`
              );
              referenceNames.push(doc.fileName);
            }
          } else {
            const text = await extractTextFromUpload(doc.fileName, doc.contentBase64, doc.rawText);
            if (text.trim()) {
              extractedTexts.push(`--- Tài liệu: ${doc.fileName} ---\n${text.trim()}`);
              referenceNames.push(doc.fileName);
            }
          }
        }
      }

    const safeCount = Math.min(Math.max(Math.round(Number(slideCount) || 8), 4), 50);
    const cleanAvailableImages = Array.isArray(availableImages)
      ? availableImages
          .filter((img) => img && typeof img.id === 'string' && typeof img.hint === 'string')
          .slice(0, 20)
          .map((img) => ({
            id: img.id.slice(0, 80),
            hint: img.hint.slice(0, 120),
            ...(Number.isFinite(img.slideHint) ? { slideHint: Number(img.slideHint) } : {}),
          }))
      : undefined;

    return {
      payload: {
        topic: topic.trim(),
        grade: (grade || '12') as GradeLevel,
        slideCount: safeCount,
        extraNotes,
        referenceText: extractedTexts.join('\n\n'),
        referenceFiles: binaryFiles,
        referenceNames,
        availableImages: cleanAvailableImages,
        optimizeMode: optimizeMode !== false,
        preferTextOnly: Boolean(preferTextOnly),
      },
    };
  };

  app.post('/api/ai/slides', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const parsed = await parseSlideRequestPayload(req.body || {});
      if ('error' in parsed && parsed.error) {
        res.status(parsed.errorStatus ?? 400).json({ error: parsed.error });
        return;
      }
      const deck = await generateInteractiveSlidesAI(parsed.payload!);
      res.json({ deck });
    } catch (err) {
      const status = await getGeminiErrorStatus(err);
      res.status(status).json({ error: err instanceof Error ? err.message : 'Lỗi tạo bài giảng tương tác AI.' });
    }
  });

  app.post('/api/ai/slides/outline', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const parsed = await parseSlideRequestPayload(req.body || {});
      if ('error' in parsed && parsed.error) {
        res.status(parsed.errorStatus ?? 400).json({ error: parsed.error });
        return;
      }
      const outlineData = await generateSlideOutlineAI(parsed.payload!);
      const combinedReferenceText = [outlineData.pdfDigest, parsed.payload!.referenceText]
        .filter((s) => Boolean(s && s.trim()))
        .join('\n\n')
        .slice(0, 60000);

      res.json({
        outlineData,
        combinedReferenceText,
      });
    } catch (err) {
      const status = await getGeminiErrorStatus(err);
      res.status(status).json({ error: err instanceof Error ? err.message : 'Lỗi lập dàn ý bài giảng AI.' });
    }
  });

  app.post('/api/ai/slides/chunk', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const {
        topic,
        grade,
        totalSlides,
        chunk,
        extraNotes,
        referenceSlice,
        availableImages,
      } = req.body as {
        topic?: string;
        grade?: GradeLevel;
        totalSlides?: number;
        chunk?: SlideOutlineItem[];
        extraNotes?: string;
        referenceSlice?: string;
        availableImages?: Array<{ id: string; hint: string; slideHint?: number }>;
      };

      if (!topic?.trim() || !Array.isArray(chunk) || chunk.length === 0) {
        res.status(400).json({ error: 'Thiếu thông tin nhóm slide cần biên soạn.' });
        return;
      }

      const cleanChunk: SlideOutlineItem[] = chunk.slice(0, 6).map((item, idx) => ({
        slideNumber: Number(item.slideNumber) || idx + 1,
        layout: (['title', 'concept', 'example', 'quiz', 'summary'].includes(item.layout)
          ? item.layout
          : 'concept') as SlideOutlineItem['layout'],
        title: String(item.title || '').slice(0, 180),
        keyFocus: String(item.keyFocus || '').slice(0, 300),
      }));

      const cleanAvailableImages = Array.isArray(availableImages)
        ? availableImages
            .filter((img) => img && typeof img.id === 'string' && typeof img.hint === 'string')
            .slice(0, 20)
            .map((img) => ({
              id: img.id.slice(0, 80),
              hint: img.hint.slice(0, 120),
              ...(Number.isFinite(img.slideHint) ? { slideHint: Number(img.slideHint) } : {}),
            }))
        : undefined;

      const slides = await generateSlideChunkAI({
        topic: topic.trim(),
        grade: (grade || '12') as GradeLevel,
        totalSlides: Math.min(Math.max(Math.round(Number(totalSlides) || cleanChunk.length), 4), 50),
        chunk: cleanChunk,
        extraNotes: typeof extraNotes === 'string' ? extraNotes.slice(0, 800) : undefined,
        referenceSlice: typeof referenceSlice === 'string' ? referenceSlice.slice(0, 5200) : undefined,
        availableImages: cleanAvailableImages,
      });

      res.json({ slides });
    } catch (err) {
      const status = await getGeminiErrorStatus(err);
      res.status(status).json({ error: err instanceof Error ? err.message : 'Lỗi biên soạn nhóm slide AI.' });
    }
  });

  app.post('/api/ai/slides/enrich-slide', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const {
        slide,
        topic,
        grade,
        extraNotes,
        goal,
        teacherInstruction,
        preferredVisualKind,
        prevSlideTitle,
        nextSlideTitle,
      } = req.body as {
        slide?: SlideItem;
        topic?: string;
        grade?: GradeLevel;
        extraNotes?: string;
        goal?: 'auto' | 'more_visual' | 'gamify' | 'add_example' | 'simulation';
        teacherInstruction?: string;
        preferredVisualKind?:
          | 'auto'
          | 'coordinate_graph'
          | 'geometry_2d'
          | 'geometry_3d'
          | 'roadmap_stages'
          | 'flow_diagram'
          | 'mind_map'
          | 'number_line';
        prevSlideTitle?: string;
        nextSlideTitle?: string;
      };
      if (!slide || !topic?.trim()) {
        res.status(400).json({ error: 'Thiếu dữ liệu slide cần nâng cấp.' });
        return;
      }
      const allowedGoals = new Set(['auto', 'more_visual', 'gamify', 'add_example', 'simulation']);
      const safeGoal = (goal && allowedGoals.has(goal) ? goal : 'auto') as
        | 'auto'
        | 'more_visual'
        | 'gamify'
        | 'add_example'
        | 'simulation';
      const allowedKinds = new Set([
        'auto',
        'coordinate_graph',
        'geometry_2d',
        'geometry_3d',
        'roadmap_stages',
        'flow_diagram',
        'mind_map',
        'number_line',
      ]);
      const safeKind = (preferredVisualKind && allowedKinds.has(preferredVisualKind)
        ? preferredVisualKind
        : 'auto') as
        | 'auto'
        | 'coordinate_graph'
        | 'geometry_2d'
        | 'geometry_3d'
        | 'roadmap_stages'
        | 'flow_diagram'
        | 'mind_map'
        | 'number_line';

      const enriched = await enrichSingleSlideAI({
        slide,
        topic: topic.trim(),
        grade: (grade || '12') as GradeLevel,
        extraNotes: typeof extraNotes === 'string' ? extraNotes.slice(0, 600) : undefined,
        goal: safeGoal,
        teacherInstruction:
          typeof teacherInstruction === 'string' ? teacherInstruction.trim().slice(0, 1000) : undefined,
        preferredVisualKind: safeKind,
        prevSlideTitle:
          typeof prevSlideTitle === 'string' ? prevSlideTitle.trim().slice(0, 180) : undefined,
        nextSlideTitle:
          typeof nextSlideTitle === 'string' ? nextSlideTitle.trim().slice(0, 180) : undefined,
      });
      res.json({ slide: enriched });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể nâng cấp slide bằng AI lúc này.',
      });
    }
  });

  app.post('/api/ai/slides/ktsbg-chat', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const {
        message,
        history,
        supremeDirective,
        topic,
        grade,
        extraNotes,
        movieBrief,
        knttReferenceText,
        attachments,
        deckSummary,
        activeSlide,
      } = req.body as {
        message?: string;
        history?: Array<{ role?: string; content?: string }>;
        supremeDirective?: string;
        topic?: string;
        grade?: GradeLevel;
        extraNotes?: string;
        movieBrief?: {
          textbook?: string;
          durationMinutes?: number;
          sceneCount?: number;
          studentLevel?: string;
          style?: string;
          devices?: string;
        };
        knttReferenceText?: string;
        attachments?: Array<{
          name?: string;
          mimeType?: string;
          dataBase64?: string;
          extractedText?: string;
        }>;
        deckSummary?: {
          subtitle?: string;
          totalSlides?: number;
          outline?: Array<{ slideNumber: number; title: string; layout: string; hasVisual?: boolean }>;
        };
        activeSlide?: SlideItem | null;
      };

      const allowedMimeTypes = new Set([
        'image/png',
        'image/jpeg',
        'image/webp',
        'image/gif',
        'application/pdf',
      ]);
      const safeAttachments = Array.isArray(attachments)
        ? attachments
            .slice(0, 4)
            .filter((a) => a && typeof a.name === 'string' && a.name.trim())
            .map((a) => {
              const rawMime = typeof a.mimeType === 'string' ? a.mimeType.toLowerCase().trim() : '';
              const safeMime = allowedMimeTypes.has(rawMime) ? rawMime : '';
              const safeBase64 =
                safeMime && typeof a.dataBase64 === 'string' && a.dataBase64.length <= 4_200_000
                  ? a.dataBase64.replace(/^data:[^;]+;base64,/i, '')
                  : undefined;
              const safeText =
                typeof a.extractedText === 'string' && a.extractedText.trim()
                  ? a.extractedText.trim().slice(0, 6000)
                  : undefined;
              return {
                name: a.name!.trim().slice(0, 140),
                mimeType: safeMime || 'text/plain',
                ...(safeBase64 ? { dataBase64: safeBase64 } : {}),
                ...(safeText ? { extractedText: safeText } : {}),
              };
            })
            .filter((a) => Boolean(a.dataBase64 || a.extractedText))
        : [];

      const effectiveMessage =
        typeof message === 'string' && message.trim()
          ? message.trim().slice(0, 2000)
          : safeAttachments.length > 0
            ? 'Hãy đọc kỹ tệp/hình ảnh đính kèm này và phân tích nội dung, gợi ý hoặc thiết kế mô phỏng phù hợp trên slide.'
            : '';

      if (!effectiveMessage) {
        res.status(400).json({ error: 'Vui lòng nhập yêu cầu hoặc đính kèm tệp gửi KTSBG.' });
        return;
      }

      const safeHistory = Array.isArray(history)
        ? history
            .filter(
              (m) =>
                m &&
                (m.role === 'user' || m.role === 'assistant') &&
                typeof m.content === 'string' &&
                m.content.trim()
            )
            .slice(-10)
            .map((m) => ({
              role: m.role as 'user' | 'assistant',
              content: String(m.content).trim().slice(0, 4500),
            }))
        : [];

      const safeDeckSummary =
        deckSummary && Array.isArray(deckSummary.outline)
          ? {
              subtitle:
                typeof deckSummary.subtitle === 'string'
                  ? deckSummary.subtitle.slice(0, 220)
                  : undefined,
              totalSlides: Number(deckSummary.totalSlides) || deckSummary.outline.length,
              outline: deckSummary.outline.slice(0, 50).map((s) => ({
                slideNumber: Number(s.slideNumber) || 1,
                title: String(s.title || '').slice(0, 180),
                layout: String(s.layout || 'concept').slice(0, 30),
                hasVisual: Boolean(s.hasVisual),
              })),
            }
          : undefined;

      const safeGrade = grade === '10' || grade === '11' || grade === '12' ? grade : '12';
      const lockedBrief = {
        ...(movieBrief && typeof movieBrief === 'object' ? movieBrief : {}),
        textbook: 'Kết nối tri thức với cuộc sống (KNTT)',
      };

      const result = await runKtsbgArchitectChatAI({
        message: effectiveMessage,
        history: safeHistory,
        supremeDirective:
          typeof supremeDirective === 'string' ? supremeDirective.trim().slice(0, 4500) : undefined,
        topic: typeof topic === 'string' ? topic.trim().slice(0, 200) : undefined,
        grade: safeGrade,
        extraNotes: typeof extraNotes === 'string' ? extraNotes.trim().slice(0, 800) : undefined,
        movieBrief: lockedBrief,
        knttReferenceText:
          typeof knttReferenceText === 'string' ? knttReferenceText.trim().slice(0, 12000) : undefined,
        attachments: safeAttachments.length > 0 ? safeAttachments : undefined,
        deckSummary: safeDeckSummary,
        activeSlide: activeSlide && typeof activeSlide === 'object' ? activeSlide : null,
      });

      res.json(result);
    } catch (err) {
      const status = await getGeminiErrorStatus(err);
      res.status(status).json({
        error: err instanceof Error ? err.message : 'KTSBG chưa phản hồi được lúc này. Thầy/cô thử lại giúp em nhé.',
      });
    }
  });

  app.post('/api/ai/slides/ktsbg-build-movie', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const {
        topic,
        grade,
        movieBrief,
        storyboardContext,
        knttReferenceText,
        extraNotes,
        supremeDirective,
      } = req.body as {
        topic?: string;
        grade?: GradeLevel;
        movieBrief?: {
          textbook?: string;
          durationMinutes?: number;
          sceneCount?: number;
          studentLevel?: string;
          style?: string;
          devices?: string;
        };
        storyboardContext?: string;
        knttReferenceText?: string;
        extraNotes?: string;
        supremeDirective?: string;
      };
      if (!topic || !topic.trim()) {
        res.status(400).json({ error: 'Vui lòng nhập tên bài dạy trước khi xuất phim HTML.' });
        return;
      }
      const safeGrade = grade === '10' || grade === '11' || grade === '12' ? grade : '10';
      const lockedBrief = {
        ...(movieBrief && typeof movieBrief === 'object' ? movieBrief : {}),
        textbook: 'Kết nối tri thức với cuộc sống (KNTT)',
      };
      const built = await buildKtsbgMovieHtmlAI({
        topic: topic.trim().slice(0, 200),
        grade: safeGrade,
        movieBrief: lockedBrief,
        storyboardContext: typeof storyboardContext === 'string' ? storyboardContext.slice(0, 6000) : undefined,
        knttReferenceText:
          typeof knttReferenceText === 'string' ? knttReferenceText.trim().slice(0, 12000) : undefined,
        extraNotes: typeof extraNotes === 'string' ? extraNotes.slice(0, 800) : undefined,
        supremeDirective: typeof supremeDirective === 'string' ? supremeDirective.slice(0, 4500) : undefined,
      });
      res.json(built);
    } catch (err) {
      const status = await getGeminiErrorStatus(err);
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Không thể xuất phim bài học HTML lúc này.',
      });
    }
  });

  app.post('/api/export/slides-pptx', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { deck } = req.body as { deck?: SlideDeckData };
      if (!deck || !Array.isArray(deck.slides) || deck.slides.length === 0 || deck.slides.length > 40) {
        res.status(400).json({ error: 'Dữ liệu bài giảng không hợp lệ hoặc vượt quá 40 slide.' });
        return;
      }
      const authorName = req.user?.name || 'Tổ Toán THPT Bình Long';
      const buffer = await exportSlideDeckToPptx(deck, authorName);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      );
      res.setHeader('Content-Disposition', 'attachment; filename="bai-giang-tuong-tac.pptx"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi xuất file PowerPoint.' });
    }
  });

  app.post('/api/export/slides-html', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { deck, mode } = req.body as { deck?: SlideDeckData; mode?: 'download' | 'preview' };
      if (!deck || !Array.isArray(deck.slides) || deck.slides.length === 0 || deck.slides.length > 40) {
        res.status(400).json({ error: 'Dữ liệu bài giảng không hợp lệ để xuất HTML.' });
        return;
      }
      const authorName = req.user?.name || 'Tổ Toán THPT Bình Long';
      const html = await exportSlideDeckToHtml(deck, authorName);
      if (mode === 'preview') {
        res.json({ html });
        return;
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="bai-giang-tuong-tac.html"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(Buffer.from(html, 'utf-8'));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi xuất bài giảng HTML tương tác.',
      });
    }
  });

  // ==========================================
  // 3. QUESTION BANK (Create + AI + Continuous Upload)
  // ==========================================
  app.get('/api/questions', requireAuth, (req, res) => {
    const db = getDb();
    const { grade, difficulty, q } = req.query as {
      grade?: string;
      difficulty?: string;
      q?: string;
    };
    let list = [...db.questions];
    if (grade && grade !== 'all') {
      list = list.filter((item) => item.grade === grade);
    }
    if (difficulty && difficulty !== 'all') {
      list = list.filter((item) => item.difficulty === difficulty);
    }
    if (q && q.trim()) {
      const s = q.trim().toLowerCase();
      list = list.filter(
        (item) =>
          item.content.toLowerCase().includes(s) ||
          item.topic.toLowerCase().includes(s) ||
          item.chapter.toLowerCase().includes(s) ||
          (item.source || '').toLowerCase().includes(s)
      );
    }
    res.json({ questions: list.reverse() });
  });

  app.post('/api/questions', requireTeacher, (req: AuthedRequest, res) => {
    const body = req.body as Partial<Question>;
    const qType: QuestionType = (
      ['mcq', 'true_false', 'short_answer', 'essay'].includes(body.questionType || '')
        ? body.questionType
        : 'mcq'
    ) as QuestionType;

    if (!body.content?.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập nội dung câu hỏi.' });
      return;
    }
    if (qType === 'mcq' && (!Array.isArray(body.options) || body.options.length !== 4)) {
      res.status(400).json({ error: 'Vui lòng nhập đủ 4 phương án A, B, C, D cho câu trắc nghiệm.' });
      return;
    }
    if (
      qType === 'true_false' &&
      (!Array.isArray(body.trueFalseItems) || body.trueFalseItems.length !== 4)
    ) {
      res.status(400).json({ error: 'Vui lòng nhập đủ 4 mệnh đề a, b, c, d cho câu Đúng/Sai.' });
      return;
    }
    if (qType === 'short_answer' && !body.shortAnswer?.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập đáp án ngắn cho câu Trả lời ngắn.' });
      return;
    }

    const tfItems:
      | [TrueFalseStatement, TrueFalseStatement, TrueFalseStatement, TrueFalseStatement]
      | undefined =
      qType === 'true_false' && Array.isArray(body.trueFalseItems)
        ? [
            { text: String(body.trueFalseItems[0]?.text || 'Mệnh đề a').trim(), isTrue: Boolean(body.trueFalseItems[0]?.isTrue) },
            { text: String(body.trueFalseItems[1]?.text || 'Mệnh đề b').trim(), isTrue: Boolean(body.trueFalseItems[1]?.isTrue) },
            { text: String(body.trueFalseItems[2]?.text || 'Mệnh đề c').trim(), isTrue: Boolean(body.trueFalseItems[2]?.isTrue) },
            { text: String(body.trueFalseItems[3]?.text || 'Mệnh đề d').trim(), isTrue: Boolean(body.trueFalseItems[3]?.isTrue) },
          ]
        : undefined;

    const options: [string, string, string, string] =
      qType === 'true_false' && tfItems
        ? [tfItems[0].text, tfItems[1].text, tfItems[2].text, tfItems[3].text]
        : qType === 'mcq'
          ? [
              body.options?.[0]?.trim() || 'A',
              body.options?.[1]?.trim() || 'B',
              body.options?.[2]?.trim() || 'C',
              body.options?.[3]?.trim() || 'D',
            ]
          : ['', '', '', ''];

    const db = getDb();
    const q: Question = {
      id: `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      grade: body.grade || '12',
      chapter: body.chapter?.trim() || 'Chuyên đề Toán THPT',
      topic: body.topic?.trim() || 'Tổng hợp',
      difficulty: body.difficulty || 'Thông hiểu',
      questionType: qType,
      content: body.content.trim(),
      options,
      correctIndex: qType === 'mcq' && typeof body.correctIndex === 'number'
        ? Math.min(Math.max(body.correctIndex, 0), 3)
        : 0,
      ...(tfItems ? { trueFalseItems: tfItems } : {}),
      ...(qType === 'short_answer' ? { shortAnswer: body.shortAnswer?.trim().slice(0, 120) } : {}),
      ...(typeof body.points === 'number' && body.points > 0 ? { points: Number(body.points.toFixed(2)) } : {}),
      explanation: body.explanation?.trim() || 'Đáp án chuẩn theo chương trình Toán THPT.',
      createdBy: req.user!.id,
      createdByName: req.user!.name,
      createdAt: new Date().toISOString(),
      source: 'Giáo viên tạo trực tiếp trên web',
    };
    db.questions.push(q);
    saveDb(db);
    res.status(201).json({ question: q });
  });

  app.post('/api/ai/generate-questions', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const {
        grade,
        chapter,
        topic,
        difficulty,
        count,
        questionType,
        pointsPerQuestion,
        saveToBank,
        includeVisuals,
      } = req.body as {
        grade?: GradeLevel;
        chapter?: string;
        topic?: string;
        difficulty?: Question['difficulty'];
        count?: number;
        questionType?: QuestionType;
        pointsPerQuestion?: number;
        saveToBank?: boolean;
        includeVisuals?: boolean;
      };
      if (!topic?.trim()) {
        res.status(400).json({ error: 'Vui lòng nhập chủ đề câu hỏi.' });
        return;
      }
      const generated = await generateQuestionsAI({
        grade: grade || '12',
        chapter: chapter?.trim() || 'Chuyên đề Toán THPT',
        topic: topic.trim(),
        difficulty: difficulty || 'Thông hiểu',
        count: count || 3,
        questionType: questionType || 'mcq',
        pointsPerQuestion,
        includeVisuals: includeVisuals !== false,
      });

      const db = getDb();
      const created: Question[] = generated.map((g, i) => ({
        ...g,
        id: `q_ai_${Date.now().toString(36)}_${i}`,
        createdBy: req.user!.id,
        createdByName: req.user!.name,
        createdAt: new Date().toISOString(),
        source: 'AI biên soạn & cập nhật ngân hàng',
      }));

      if (saveToBank !== false) {
        db.questions.push(...created);
        saveDb(db);
      }

      res.status(201).json({ questions: created, savedToBank: saveToBank !== false });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tạo câu hỏi bằng AI.' });
    }
  });

  app.post('/api/questions/generate-solution-visual', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const {
        questionId,
        grade,
        chapter,
        topic,
        questionType,
        content,
        explanation,
        customHint,
        target,
        styleCategory,
        maxPoints,
        alsoGenerateSolutionText,
      } = req.body as {
        questionId?: string;
        grade?: GradeLevel;
        chapter?: string;
        topic?: string;
        questionType?: QuestionType;
        content?: string;
        explanation?: string;
        customHint?: string;
        target?: 'question' | 'solution' | 'both';
        styleCategory?: 'auto' | 'geometry_2d' | 'geometry_3d' | 'coordinate_graph' | 'real_world_model';
        maxPoints?: number;
        alsoGenerateSolutionText?: boolean;
      };
      if (!content?.trim()) {
        res.status(400).json({ error: 'Thiếu nội dung câu hỏi để AI phân tích và vẽ hình.' });
        return;
      }

      const resolvedTarget: 'question' | 'solution' | 'both' =
        target === 'question' || target === 'both' ? target : 'solution';

      const result = await generateQuestionVisualPairAI({
        grade: grade || '12',
        chapter: chapter || 'Toán THPT',
        topic: topic || '',
        questionType: questionType || 'essay',
        content: content.trim(),
        explanation: explanation?.trim() || '',
        target: resolvedTarget,
        styleCategory: styleCategory || 'auto',
        customHint: customHint?.trim(),
        maxPoints: typeof maxPoints === 'number' ? maxPoints : undefined,
        alsoGenerateSolutionText: Boolean(alsoGenerateSolutionText),
      });

      if (questionId) {
        const db = getDb();
        const existingQ = db.questions.find((q) => q.id === questionId);
        if (existingQ) {
          if (result.visualSpec) {
            existingQ.visualSpec = result.visualSpec;
            existingQ.imageDataUrl = undefined;
          }
          if (result.solutionVisualSpec) {
            existingQ.solutionVisualSpec = result.solutionVisualSpec;
            existingQ.solutionImageDataUrl = undefined;
          }
          saveDb(db);
        }
      }

      res.json({
        visualSpec: result.solutionVisualSpec || result.visualSpec,
        questionVisualSpec: result.visualSpec,
        solutionVisualSpec: result.solutionVisualSpec,
        ...(result.solutionGuide ? { solutionGuide: result.solutionGuide } : {}),
      });
    } catch (err) {
      const status = await getGeminiErrorStatus(err);
      res
        .status(status)
        .json({ error: err instanceof Error ? err.message : 'Lỗi AI vẽ hình minh họa.' });
    }
  });

  app.put('/api/questions/:id/visuals', requireTeacher, (req: AuthedRequest, res) => {
    const qId = String(req.params.id || '').trim();
    const {
      visualSpec,
      imageDataUrl,
      solutionVisualSpec,
      solutionImageDataUrl,
    } = req.body as {
      visualSpec?: Question['visualSpec'] | null;
      imageDataUrl?: string | null;
      solutionVisualSpec?: Question['solutionVisualSpec'] | null;
      solutionImageDataUrl?: string | null;
    };

    const db = getDb();
    const existingQ = db.questions.find((q) => q.id === qId);
    if (existingQ) {
      if (visualSpec !== undefined) {
        existingQ.visualSpec = visualSpec ?? undefined;
      }
      if (imageDataUrl !== undefined) {
        existingQ.imageDataUrl =
          typeof imageDataUrl === 'string' && imageDataUrl.startsWith('data:image/')
            ? imageDataUrl.slice(0, 260_000)
            : undefined;
      }
      if (solutionVisualSpec !== undefined) {
        existingQ.solutionVisualSpec = solutionVisualSpec ?? undefined;
      }
      if (solutionImageDataUrl !== undefined) {
        existingQ.solutionImageDataUrl =
          typeof solutionImageDataUrl === 'string' && solutionImageDataUrl.startsWith('data:image/')
            ? solutionImageDataUrl.slice(0, 260_000)
            : undefined;
      }
      saveDb(db);
    }
    res.json({ ok: true });
  });

  app.post('/api/questions/batch', requireTeacher, (req: AuthedRequest, res) => {
    const { questions: incoming, sourceLabel } = req.body as {
      questions?: Array<Partial<Question>>;
      sourceLabel?: string;
    };
    if (!Array.isArray(incoming) || incoming.length === 0) {
      res.status(400).json({ error: 'Không có câu hỏi hợp lệ để lưu vào ngân hàng.' });
      return;
    }

    const db = getDb();
    const now = Date.now();
    const added: Question[] = [];
    incoming.slice(0, 100).forEach((item, idx) => {
      const content = item.content?.trim();
      if (!content) return;
      const qType: QuestionType = (
        ['mcq', 'true_false', 'short_answer', 'essay'].includes(item.questionType || '')
          ? item.questionType
          : 'mcq'
      ) as QuestionType;
      const opts = Array.isArray(item.options) ? item.options : [];
      const q: Question = {
        id: `q_batch_${now.toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        grade: (['10', '11', '12'].includes(item.grade || '') ? item.grade : '12') as GradeLevel,
        chapter: item.chapter?.trim() || 'Chuyên đề Toán THPT',
        topic: item.topic?.trim() || 'Tổng hợp',
        difficulty: (['Nhận biết', 'Thông hiểu', 'Vận dụng', 'Vận dụng cao'].includes(item.difficulty || '')
          ? item.difficulty
          : 'Thông hiểu') as Question['difficulty'],
        questionType: qType,
        content,
        options: [
          opts[0]?.trim() || (qType === 'mcq' ? 'A' : ''),
          opts[1]?.trim() || (qType === 'mcq' ? 'B' : ''),
          opts[2]?.trim() || (qType === 'mcq' ? 'C' : ''),
          opts[3]?.trim() || (qType === 'mcq' ? 'D' : ''),
        ],
        correctIndex: Math.min(Math.max(Number(item.correctIndex ?? 0), 0), 3),
        ...(qType === 'true_false' && Array.isArray(item.trueFalseItems) && item.trueFalseItems.length === 4
          ? { trueFalseItems: item.trueFalseItems }
          : {}),
        ...(qType === 'short_answer' && item.shortAnswer
          ? { shortAnswer: item.shortAnswer.trim().slice(0, 120) }
          : {}),
        ...(typeof item.points === 'number' && item.points > 0 ? { points: item.points } : {}),
        explanation: item.explanation?.trim() || 'Đáp án chuẩn theo chương trình Toán THPT.',
        ...(item.visualSpec ? { visualSpec: item.visualSpec } : {}),
        ...(typeof item.imageDataUrl === 'string' && item.imageDataUrl.startsWith('data:image/')
          ? { imageDataUrl: item.imageDataUrl.slice(0, 260_000) }
          : {}),
        ...(item.solutionVisualSpec ? { solutionVisualSpec: item.solutionVisualSpec } : {}),
        ...(typeof item.solutionImageDataUrl === 'string' && item.solutionImageDataUrl.startsWith('data:image/')
          ? { solutionImageDataUrl: item.solutionImageDataUrl.slice(0, 260_000) }
          : {}),
        createdBy: req.user!.id,
        createdByName: req.user!.name,
        createdAt: new Date().toISOString(),
        source: item.source?.trim() || sourceLabel?.trim() || 'Đề thi / Tài liệu tải lên',
      };
      db.questions.push(q);
      added.push(q);
    });

    if (added.length === 0) {
      res.status(400).json({ error: 'Không có câu hỏi hợp lệ để lưu.' });
      return;
    }

    saveDb(db);
    res.status(201).json({ importedCount: added.length, questions: added });
  });

  app.post('/api/questions/import', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const {
        fileName,
        contentBase64,
        rawText,
        referenceDocs,
        answerKeyDocs,
        answerKeyText,
        defaultGrade,
        defaultChapter,
        defaultTopic,
        sourceLabel,
        saveToBank,
      } = req.body as {
        fileName?: string;
        contentBase64?: string;
        rawText?: string;
        referenceDocs?: ReferenceDocumentInput[];
        answerKeyDocs?: ReferenceDocumentInput[];
        answerKeyText?: string;
        defaultGrade?: GradeLevel;
        defaultChapter?: string;
        defaultTopic?: string;
        sourceLabel?: string;
        saveToBank?: boolean;
      };

      const docsToProcess: ReferenceDocumentInput[] = Array.isArray(referenceDocs) && referenceDocs.length > 0
        ? referenceDocs
        : fileName || contentBase64
          ? [
              {
                fileName: fileName || 'upload.txt',
                mimeType: '',
                contentBase64,
                rawText,
              },
            ]
          : [];

      const extractedTexts: string[] = [];
      const binaryFiles: Array<{ fileName: string; mimeType: string; dataBase64: string }> = [];
      const sourceNames: string[] = [];

      if (rawText?.trim()) {
        extractedTexts.push(rawText.trim());
        sourceNames.push(fileName || 'Văn bản dán trực tiếp');
      }

      for (const doc of docsToProcess.slice(0, 5)) {
        if (!doc?.fileName) continue;
        const lower = doc.fileName.toLowerCase();
        const mime = (doc.mimeType || '').toLowerCase();

        if (lower.endsWith('.doc') && !lower.endsWith('.docx')) {
          res.status(400).json({
            error: `Tệp "${doc.fileName}" ở định dạng .doc cũ. Thầy/cô vui lòng lưu lại thành .docx hoặc .pdf để hệ thống trích xuất công thức chính xác.`,
          });
          return;
        }

        if (mime === 'application/pdf' || lower.endsWith('.pdf') || mime.startsWith('image/') || /\.(png|jpg|jpeg|webp)$/i.test(lower)) {
          if (doc.contentBase64) {
            const resolvedMime =
              mime === 'application/pdf' || lower.endsWith('.pdf')
                ? 'application/pdf'
                : mime || (lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
            binaryFiles.push({
              fileName: doc.fileName,
              mimeType: resolvedMime,
              dataBase64: doc.contentBase64,
            });
            sourceNames.push(doc.fileName);
          }
        } else {
          const text = await extractTextFromUpload(doc.fileName, doc.contentBase64, doc.rawText);
          if (text.trim()) {
            extractedTexts.push(text.trim());
            sourceNames.push(doc.fileName);
          }
        }
      }

      const answerKeyTexts: string[] = [];
      if (answerKeyText?.trim()) {
        answerKeyTexts.push(answerKeyText.trim());
      }

      if (Array.isArray(answerKeyDocs)) {
        for (const kDoc of answerKeyDocs.slice(0, 2)) {
          if (!kDoc?.fileName) continue;
          const lower = kDoc.fileName.toLowerCase();
          const mime = (kDoc.mimeType || '').toLowerCase();
          if (mime === 'application/pdf' || lower.endsWith('.pdf') || mime.startsWith('image/') || /\.(png|jpg|jpeg|webp)$/i.test(lower)) {
            if (kDoc.contentBase64) {
              const resolvedMime =
                mime === 'application/pdf' || lower.endsWith('.pdf')
                  ? 'application/pdf'
                  : mime || 'image/png';
              binaryFiles.push({
                fileName: `[ĐÁP ÁN] ${kDoc.fileName}`,
                mimeType: resolvedMime,
                dataBase64: kDoc.contentBase64,
              });
            }
          } else {
            const kText = await extractTextFromUpload(kDoc.fileName, kDoc.contentBase64, kDoc.rawText);
            if (kText.trim()) {
              answerKeyTexts.push(`--- File đáp án ${kDoc.fileName} ---\n${kText.trim()}`);
            }
          }
        }
      }

      const combinedText = extractedTexts.join('\n\n');
      if (!combinedText.trim() && binaryFiles.length === 0) {
        res.status(400).json({ error: 'Không tìm thấy nội dung đề thi hoặc tài liệu hợp lệ để phân tích.' });
        return;
      }

      const resolvedSource =
        sourceLabel?.trim() ||
        (sourceNames.length > 0 ? `Tải lên (${sourceNames.join(', ')})` : 'Tải lên từ tài liệu');

      let parsedQuestions: Array<Omit<Question, 'id' | 'createdBy' | 'createdByName' | 'createdAt' | 'source'>> = [];

      // Direct JSON array import shortcut
      if (binaryFiles.length === 0 && combinedText.trim().startsWith('[')) {
        try {
          const jsonArr = JSON.parse(combinedText) as Array<Partial<Question>>;
          if (Array.isArray(jsonArr) && jsonArr.length > 0 && jsonArr[0].content) {
            parsedQuestions = jsonArr.map((item) => ({
              grade: (item.grade || defaultGrade || '12') as GradeLevel,
              chapter: item.chapter || defaultChapter || 'Nguồn tải lên',
              topic: item.topic || defaultTopic || 'Tổng hợp',
              difficulty: item.difficulty || 'Thông hiểu',
              content: item.content || '',
              options: [
                item.options?.[0] ?? 'A',
                item.options?.[1] ?? 'B',
                item.options?.[2] ?? 'C',
                item.options?.[3] ?? 'D',
              ],
              correctIndex: typeof item.correctIndex === 'number' ? item.correctIndex : 0,
              explanation: item.explanation || 'Theo đáp án nguồn tải lên.',
            }));
          }
        } catch {
          // Fall back to AI extraction
        }
      }

      if (parsedQuestions.length === 0) {
        parsedQuestions = await parseExamDocumentsWithAI({
          rawText: combinedText,
          referenceFiles: binaryFiles,
          answerKeyText: answerKeyTexts.join('\n\n'),
          defaultGrade: defaultGrade || '12',
          defaultChapter: defaultChapter?.trim() || undefined,
          defaultTopic: defaultTopic?.trim() || undefined,
          sourceLabel: resolvedSource,
        });
      }

      if (parsedQuestions.length === 0) {
        res.status(400).json({
          error: 'Chưa nhận diện được câu hỏi trắc nghiệm nào từ tài liệu. Thầy/cô kiểm tra lại chất lượng file PDF/ảnh hoặc dán trực tiếp nội dung câu hỏi.',
        });
        return;
      }

      const db = getDb();
      const added: Question[] = parsedQuestions.map((pq, i) => ({
        ...pq,
        id: `q_imp_${Date.now().toString(36)}_${i}`,
        createdBy: req.user!.id,
        createdByName: req.user!.name,
        createdAt: new Date().toISOString(),
        source: resolvedSource,
      }));

      if (saveToBank !== false) {
        db.questions.push(...added);
        saveDb(db);
      }

      res.status(201).json({
        importedCount: added.length,
        questions: added,
        sourceLabel: resolvedSource,
        savedToBank: saveToBank !== false,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tải câu hỏi lên ngân hàng.' });
    }
  });

  app.delete('/api/questions/:id', requireTeacher, (req: AuthedRequest, res) => {
    const db = getDb();
    const target = db.questions.find((q) => q.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy câu hỏi.' });
      return;
    }
    if (target.createdBy !== req.user!.id && !isAdminUser(req.user)) {
      res.status(403).json({ error: 'Thầy/cô chỉ có thể xóa câu hỏi do chính mình tạo.' });
      return;
    }
    db.questions = db.questions.filter((q) => q.id !== target.id);
    saveDb(db);
    res.json({ ok: true });
  });

  app.post('/api/questions/batch-delete', requireTeacher, (req: AuthedRequest, res) => {
    const { ids } = req.body as { ids?: string[] };
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 câu hỏi cần xóa.' });
      return;
    }
    const idSet = new Set(ids.map(String));
    const db = getDb();
    const admin = isAdminUser(req.user);
    const before = db.questions.length;
    db.questions = db.questions.filter(
      (q) => !(idSet.has(q.id) && (admin || q.createdBy === req.user!.id))
    );
    const deletedCount = before - db.questions.length;
    if (deletedCount > 0) saveDb(db);
    res.json({ ok: true, deletedCount });
  });

  // ==========================================
  // 4. DIGITAL MATERIALS & SELF-STUDY REPO
  // ==========================================
  app.get('/api/materials', requireAuth, (req, res) => {
    const db = getDb();
    const { grade, category, q } = req.query as { grade?: string; category?: string; q?: string };
    let list = [...db.materials];
    if (grade && grade !== 'all') list = list.filter((m) => m.grade === grade);
    if (category && category !== 'all') list = list.filter((m) => m.category === category);
    if (q && q.trim()) {
      const s = q.trim().toLowerCase();
      list = list.filter(
        (m) =>
          m.title.toLowerCase().includes(s) ||
          m.chapter.toLowerCase().includes(s) ||
          m.description.toLowerCase().includes(s)
      );
    }
    res.json({ materials: list.reverse() });
  });

  app.post('/api/materials', requireTeacher, (req: AuthedRequest, res) => {
    const body = req.body as Partial<DigitalMaterial>;
    if (!body.title?.trim() || !body.contentMarkdown?.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập tiêu đề và nội dung bài giảng/học liệu.' });
      return;
    }
    const db = getDb();
    const item: DigitalMaterial = {
      id: `mat_${Date.now().toString(36)}`,
      title: body.title.trim(),
      grade: body.grade || '12',
      chapter: body.chapter?.trim() || 'Chuyên đề Toán',
      category: body.category || 'Bài giảng số',
      description: body.description?.trim() || 'Tài liệu học tập Toán THPT Bình Long.',
      contentMarkdown: body.contentMarkdown,
      durationMinutes: body.durationMinutes || 35,
      videoUrl: sanitizeHttpUrl(body.videoUrl),
      slides: body.slides,
      authorId: req.user!.id,
      authorName: req.user!.name,
      createdAt: new Date().toISOString(),
      completedByStudentIds: [],
    };
    db.materials.push(item);
    saveDb(db);
    res.status(201).json({ material: item });
  });

  app.patch('/api/materials/:id', requireTeacher, (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.materials.findIndex((m) => m.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Không tìm thấy học liệu cần cập nhật.' });
      return;
    }
    const existing = db.materials[idx];
    if (existing.authorId !== req.user!.id && !isAdminUser(req.user)) {
      res.status(403).json({ error: 'Thầy/cô chỉ được chỉnh sửa tài liệu do chính mình tải lên.' });
      return;
    }
    const body = req.body as Partial<DigitalMaterial>;
    if (!body.title?.trim() || !body.contentMarkdown?.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ tiêu đề và nội dung bài giảng.' });
      return;
    }
    db.materials[idx] = {
      ...existing,
      title: body.title.trim(),
      grade: body.grade || existing.grade,
      chapter: body.chapter?.trim() || existing.chapter,
      category: body.category || existing.category,
      description: body.description?.trim() || existing.description,
      contentMarkdown: body.contentMarkdown,
      durationMinutes: Number(body.durationMinutes || existing.durationMinutes || 35),
      videoUrl: sanitizeHttpUrl(body.videoUrl),
      slides: Array.isArray(body.slides) ? body.slides : existing.slides,
    };
    saveDb(db);
    res.json({ material: db.materials[idx] });
  });

  app.post('/api/ai/format-material', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { titleHint, grade, category, referenceDocs, rawText } = req.body as {
        titleHint?: string;
        grade?: GradeLevel;
        category?: MaterialCategory;
        referenceDocs?: ReferenceDocumentInput[];
        rawText?: string;
      };

      const extractedTexts: string[] = [];
      const binaryFiles: Array<{ fileName: string; mimeType: string; dataBase64: string }> = [];

      if (rawText?.trim()) {
        extractedTexts.push(rawText.trim());
      }

      if (Array.isArray(referenceDocs)) {
        for (const doc of referenceDocs.slice(0, 3)) {
          if (!doc?.fileName) continue;
          const lower = doc.fileName.toLowerCase();
          const mime = (doc.mimeType || '').toLowerCase();

          if ((lower.endsWith('.ppt') && !lower.endsWith('.pptx')) || (lower.endsWith('.doc') && !lower.endsWith('.docx'))) {
            res.status(400).json({
              error: `Tệp "${doc.fileName}" ở định dạng cũ (.ppt/.doc). Vui lòng lưu lại thành .pptx, .docx hoặc .pdf.`,
            });
            return;
          }

          if (lower.endsWith('.pptx') && doc.contentBase64) {
            const buffer = Buffer.from(doc.contentBase64, 'base64');
            const parsedPptx = await extractTextFromPptx(buffer);
            if (parsedPptx.summaryText.trim()) {
              extractedTexts.push(`--- Slide PowerPoint: ${doc.fileName} ---\n${parsedPptx.summaryText}`);
            }
          } else if ((mime === 'application/pdf' || lower.endsWith('.pdf') || mime.startsWith('image/')) && doc.contentBase64) {
            binaryFiles.push({
              fileName: doc.fileName,
              mimeType: mime === 'application/pdf' || lower.endsWith('.pdf') ? 'application/pdf' : mime || 'image/png',
              dataBase64: doc.contentBase64,
            });
          } else {
            const text = await extractTextFromUpload(doc.fileName, doc.contentBase64, doc.rawText);
            if (text.trim()) {
              extractedTexts.push(`--- Tài liệu: ${doc.fileName} ---\n${text.trim()}`);
            }
          }
        }
      }

      if (extractedTexts.length === 0 && binaryFiles.length === 0) {
        res.status(400).json({ error: 'Vui lòng tải lên ít nhất 1 tệp (.pptx, .pdf, .docx, ảnh) hoặc dán nội dung để AI biên tập.' });
        return;
      }

      const formatted = await formatMaterialFromUploadAI({
        titleHint,
        grade,
        category,
        referenceText: extractedTexts.join('\n\n'),
        referenceFiles: binaryFiles,
      });

      res.json({ material: formatted });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi phân tích tệp bài giảng bằng AI.' });
    }
  });

  app.post('/api/materials/:id/complete', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const mat = db.materials.find((m) => m.id === req.params.id);
    if (!mat) {
      res.status(404).json({ error: 'Không tìm thấy học liệu.' });
      return;
    }
    if (!mat.completedByStudentIds.includes(req.user!.id)) {
      mat.completedByStudentIds.push(req.user!.id);
      saveDb(db);
    }
    res.json({ material: mat });
  });

  app.delete('/api/materials/:id', requireTeacher, (req: AuthedRequest, res) => {
    const db = getDb();
    const target = db.materials.find((m) => m.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy học liệu.' });
      return;
    }
    if (target.authorId !== req.user!.id && !isAdminUser(req.user)) {
      res.status(403).json({ error: 'Thầy/cô chỉ được xóa tài liệu do chính mình tải lên.' });
      return;
    }
    db.materials = db.materials.filter((m) => m.id !== target.id);
    saveDb(db);
    res.json({ ok: true });
  });

  app.post('/api/materials/batch-delete', requireTeacher, (req: AuthedRequest, res) => {
    const { ids } = req.body as { ids?: string[] };
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 học liệu cần xóa.' });
      return;
    }
    const idSet = new Set(ids.map(String));
    const db = getDb();
    const admin = isAdminUser(req.user);
    const before = db.materials.length;
    db.materials = db.materials.filter(
      (m) => !(idSet.has(m.id) && (admin || m.authorId === req.user!.id))
    );
    const deletedCount = before - db.materials.length;
    if (deletedCount > 0) saveDb(db);
    res.json({ ok: true, deletedCount });
  });

  // ==========================================
  // 5. EXAMS & MATRIX GENERATOR
  // ==========================================
  app.get('/api/exams', requireAuth, (_req, res) => {
    const db = getDb();
    const enriched = db.exams
      .map((ex) => ({
        ...ex,
        questions: ex.questionIds
          .map((id) => db.questions.find((q) => q.id === id))
          .filter((q): q is Question => Boolean(q)),
      }))
      .reverse();
    res.json({ exams: enriched });
  });

  const runWithKeepAliveJson = async (
    res: express.Response,
    task: () => Promise<{ status?: number; body: Record<string, unknown> }>
  ) => {
    // On Vercel serverless (@vercel/node), flushing 200 headers early with whitespace chunks
    // masks timeouts/errors as truncated HTTP 200 empty bodies. Send atomic JSON on Vercel instead.
    if (IS_VERCEL) {
      try {
        const result = await task();
        const status = result.status ?? 200;
        if (!res.headersSent) {
          res.status(status).json(result.body);
        }
      } catch (err) {
        const status = await getGeminiErrorStatus(err);
        if (!res.headersSent) {
          res.status(status).json({
            error:
              err instanceof Error
                ? err.message
                : 'Hệ thống gặp gián đoạn khi xử lý AI, thầy/cô vui lòng thử lại nhé.',
          });
        }
      }
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const timer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(' ');
      }
    }, 8000);
    res.on('close', () => clearInterval(timer));
    try {
      const result = await task();
      clearInterval(timer);
      if (!res.writableEnded) {
        const status = result.status ?? 200;
        const payload =
          status >= 400 ? { ...result.body, __httpStatus: status } : result.body;
        res.end(JSON.stringify(payload));
      }
    } catch (err) {
      clearInterval(timer);
      if (!res.writableEnded) {
        const status = await getGeminiErrorStatus(err);
        res.end(
          JSON.stringify({
            error:
              err instanceof Error
                ? err.message
                : 'Hệ thống gặp gián đoạn khi xử lý AI, thầy/cô vui lòng thử lại nhé.',
            __httpStatus: status,
          })
        );
      }
    }
  };

  app.post('/api/exams/parse-matrix', requireTeacher, async (req, res) => {
    const { fileName, contentBase64, rawText, defaultGrade } = req.body as {
      fileName?: string;
      contentBase64?: string;
      rawText?: string;
      defaultGrade?: GradeLevel;
    };
    await runWithKeepAliveJson(res, async () => {
      const extractedDoc = await extractMatrixDocument({
        fileName: fileName || 'matrix.txt',
        contentBase64,
        rawText,
      });

      if (!extractedDoc.multimodalFile && !extractedDoc.structuredText.trim()) {
        return {
          status: 400,
          body: { error: 'Không tìm thấy nội dung ma trận đề thi trong tệp tải lên.' },
        };
      }

      if (
        !extractedDoc.multimodalFile &&
        extractedDoc.structuredText.trim().startsWith('[')
      ) {
        try {
          const parsed = JSON.parse(extractedDoc.structuredText) as MatrixRow[];
          if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].topic) {
            return {
              body: {
                matrix: parsed,
                grade: defaultGrade || '12',
                tableCount: 1,
              },
            };
          }
        } catch {
          // continue to AI parser
        }
      }

      const result = await parseMatrixDocumentWithAI({
        structuredText: extractedDoc.structuredText,
        multimodalFile: extractedDoc.multimodalFile,
        defaultGrade: defaultGrade || '12',
      });

      if (!result.matrix || result.matrix.length === 0) {
        return {
          status: 422,
          body: {
            error:
              'AI chưa nhận diện được dòng câu hỏi nào trong tệp này. Thầy/cô vui lòng kiểm tra lại đúng file Ma trận đề kiểm tra (.docx, .xlsx, .pdf hoặc ảnh rõ nét) nhé!',
          },
        };
      }

      return {
        body: {
          matrix: result.matrix,
          examTitle: result.examTitle,
          grade: result.grade,
          durationMinutes: result.durationMinutes,
          summaryNote: result.summaryNote,
          tableCount: extractedDoc.tableCount,
          fileKind: extractedDoc.fileKind,
        },
      };
    });
  });

  const buildSortedExamBundle = (params: {
    title: string;
    grade?: GradeLevel;
    durationMinutes?: number;
    matrix: MatrixRow[];
    isPracticePublic?: boolean;
    saveToBank?: boolean;
    matchedWithIndex: MatchedBankQuestion[];
    generatedWithIndex: Array<{ question: Question; rowIndex: number }>;
    user: { id: string; name: string };
  }) => {
    const partOrder: Record<QuestionType, number> = {
      mcq: 0,
      true_false: 1,
      short_answer: 2,
      essay: 3,
    };
    const allExamQuestions = [...params.matchedWithIndex, ...params.generatedWithIndex]
      .sort((a, b) => {
        const partDiff =
          partOrder[a.question.questionType || 'mcq'] - partOrder[b.question.questionType || 'mcq'];
        if (partDiff !== 0) return partDiff;
        return a.rowIndex - b.rowIndex;
      })
      .map((x) => x.question);

    const matched = params.matchedWithIndex.map((x) => x.question);
    const newlyGenerated = params.generatedWithIndex.map((x) => x.question);

    const exam: Exam = {
      id: `exam_${Date.now().toString(36)}`,
      title: params.title.trim(),
      grade: params.grade || '12',
      durationMinutes: params.durationMinutes || 90,
      matrixSummary: params.matrix,
      questionIds: allExamQuestions.map((q) => q.id),
      createdBy: params.user.id,
      createdByName: params.user.name,
      createdAt: new Date().toISOString(),
      isPracticePublic: params.isPracticePublic !== false,
    };

    return { exam, allExamQuestions, matched, newlyGenerated };
  };

  app.post('/api/exams/prepare-matrix', requireTeacher, async (req: AuthedRequest, res) => {
    const { title, matrix, strictMatrixMode, extraBankQuestions } = req.body as {
      title?: string;
      matrix?: MatrixRow[];
      strictMatrixMode?: boolean;
      extraBankQuestions?: Question[];
    };
    if (!title?.trim() || !Array.isArray(matrix) || matrix.length === 0) {
      res.status(400).json({ error: 'Vui lòng nhập tên đề thi và ít nhất 1 dòng ma trận.' });
      return;
    }
    const db = getDb();
    const mergedMap = new Map<string, Question>();
    for (const q of db.questions) {
      mergedMap.set(q.id, q);
    }
    if (!strictMatrixMode && Array.isArray(extraBankQuestions)) {
      for (const raw of extraBankQuestions.slice(0, 500)) {
        if (
          raw &&
          typeof raw === 'object' &&
          typeof raw.id === 'string' &&
          raw.id.trim().length > 0 &&
          typeof raw.content === 'string' &&
          raw.content.trim().length > 0 &&
          typeof raw.topic === 'string' &&
          typeof raw.grade === 'string' &&
          typeof raw.difficulty === 'string' &&
          !mergedMap.has(raw.id)
        ) {
          mergedMap.set(raw.id, raw);
        }
      }
    }
    const { matched, matchedWithIndex, missingSlots } = await matchQuestionsFromBank(
      Array.from(mergedMap.values()),
      matrix,
      { strictMatrixMode: Boolean(strictMatrixMode) }
    );
    res.json({
      matchedCount: matched.length,
      matchedWithIndex,
      missingSlots,
    });
  });

  app.post('/api/exams/generate-slot-batch', requireTeacher, async (req: AuthedRequest, res) => {
    const { title, slots, includeVisuals } = req.body as {
      title?: string;
      slots?: IndexedMatrixSlot[];
      includeVisuals?: boolean;
    };
    if (!title?.trim() || !Array.isArray(slots) || slots.length === 0) {
      res.status(400).json({ error: 'Thiếu danh sách dòng ma trận cần AI sinh câu hỏi.' });
      return;
    }
    const safeSlots = slots.slice(0, 6);

    try {
      const runTs = `${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const generatedItems = await generateMultiSlotQuestionsAI(safeSlots, {
        includeVisuals: includeVisuals !== false,
        fastMode: true,
      });

      const generatedWithIndex = generatedItems.map((item, idx) => ({
        rowIndex: Number(item.rowIndex) || 0,
        question: {
          ...item.question,
          id: `q_mx_${runTs}_${idx}`,
          createdBy: req.user!.id,
          createdByName: req.user!.name,
          createdAt: new Date().toISOString(),
          source: `Sinh từ ma trận: ${title.trim()}`,
        } as Question,
      }));

      res.json({
        generatedWithIndex,
      });
    } catch (err) {
      const status = await getGeminiErrorStatus(err);
      res.status(status).json({
        error:
          err instanceof Error
            ? err.message
            : 'Hệ thống gặp gián đoạn khi sinh câu hỏi từ ma trận, thầy/cô vui lòng thử lại.',
      });
    }
  });

  app.post('/api/exams/finalize-matrix', requireTeacher, async (req: AuthedRequest, res) => {
    const {
      title,
      grade,
      durationMinutes,
      matrix,
      isPracticePublic,
      saveToBank,
      matchedWithIndex,
      generatedWithIndex,
    } = req.body as {
      title?: string;
      grade?: GradeLevel;
      durationMinutes?: number;
      matrix?: MatrixRow[];
      isPracticePublic?: boolean;
      saveToBank?: boolean;
      matchedWithIndex?: MatchedBankQuestion[];
      generatedWithIndex?: Array<{ question: Question; rowIndex: number }>;
    };

    if (!title?.trim() || !Array.isArray(matrix) || matrix.length === 0) {
      res.status(400).json({ error: 'Vui lòng nhập tên đề thi và ma trận hợp lệ.' });
      return;
    }

    const safeMatched = Array.isArray(matchedWithIndex) ? matchedWithIndex : [];
    const safeGenerated = (Array.isArray(generatedWithIndex) ? generatedWithIndex : []).map(
      (item, idx) => ({
        rowIndex: Number(item.rowIndex) || 0,
        question: {
          ...item.question,
          id: item.question?.id || `q_mx_${Date.now().toString(36)}_${idx}`,
          createdBy: req.user!.id,
          createdByName: req.user!.name,
          createdAt: item.question?.createdAt || new Date().toISOString(),
          source: item.question?.source || `Sinh từ ma trận: ${title.trim()}`,
        } as Question,
      })
    );

    const { exam, allExamQuestions, matched, newlyGenerated } = buildSortedExamBundle({
      title,
      grade,
      durationMinutes,
      matrix,
      isPracticePublic,
      saveToBank,
      matchedWithIndex: safeMatched,
      generatedWithIndex: safeGenerated,
      user: { id: req.user!.id, name: req.user!.name },
    });

    if (allExamQuestions.length === 0) {
      res.status(422).json({
        error: 'Chưa sinh được câu hỏi nào từ ma trận. Thầy/cô vui lòng kiểm tra lại cấu hình ma trận và thử lại.',
      });
      return;
    }

    if (saveToBank !== false) {
      const db = getDb();
      const existingIds = new Set(db.questions.map((q) => q.id));
      const freshQuestions = newlyGenerated.filter((q) => !existingIds.has(q.id));
      if (freshQuestions.length > 0) {
        db.questions.push(...freshQuestions);
      }
      db.exams.push(exam);
      saveDb(db);
      if (IS_VERCEL) {
        await flushAutoSyncNow(db);
      }
    }

    res.status(201).json({
      exam: { ...exam, questions: allExamQuestions },
      matchedQuestions: matched,
      generatedQuestions: newlyGenerated,
      reusedFromBankCount: matched.length,
      generatedByAICount: newlyGenerated.length,
    });
  });

  app.post('/api/exams/generate-from-matrix', requireTeacher, async (req: AuthedRequest, res) => {
    const {
      title,
      grade,
      durationMinutes,
      matrix,
      isPracticePublic,
      saveToBank,
      strictMatrixMode,
      includeVisuals,
    } = req.body as {
      title?: string;
      grade?: GradeLevel;
      durationMinutes?: number;
      matrix?: MatrixRow[];
      isPracticePublic?: boolean;
      saveToBank?: boolean;
      strictMatrixMode?: boolean;
      includeVisuals?: boolean;
    };
    if (!title?.trim() || !Array.isArray(matrix) || matrix.length === 0) {
      res.status(400).json({ error: 'Vui lòng nhập tên đề thi và ít nhất 1 dòng ma trận.' });
      return;
    }

    await runWithKeepAliveJson(res, async () => {
      const db = getDb();
      const { matched, matchedWithIndex, missingSlots } = await matchQuestionsFromBank(
        db.questions,
        matrix,
        {
          strictMatrixMode: Boolean(strictMatrixMode),
        }
      );

      // Generate missing slots concurrently (up to 6 in parallel with brief stagger)
      const slotBuckets: Array<{ question: Question; rowIndex: number }[]> = new Array(
        missingSlots.length
      ).fill([]);
      const concurrency = 6;
      let cursor = 0;
      const runTs = Date.now().toString(36);
      const workers = Array.from(
        { length: Math.min(concurrency, missingSlots.length) },
        async (_, workerIdx) => {
          if (workerIdx > 0) {
            await new Promise((r) => setTimeout(r, workerIdx * 80));
          }
          while (cursor < missingSlots.length) {
            const slotIdx = cursor++;
            const slot = missingSlots[slotIdx];
            const aiQuestions = await generateQuestionsAI({
              grade: slot.grade,
              chapter: slot.chapter?.trim() || slot.topic,
              topic: slot.topic,
              specification: slot.specification,
              difficulty: slot.difficulty,
              count: slot.count,
              questionType: slot.questionType || 'mcq',
              pointsPerQuestion: slot.pointsPerQuestion,
              subItems: slot.subItems,
              includeVisuals: includeVisuals !== false,
              fastMode: true,
            });
            slotBuckets[slotIdx] = aiQuestions.map((aq, idx) => ({
              rowIndex: slot.rowIndex,
              question: {
                ...aq,
                id: `q_mx_${runTs}_${slotIdx}_${idx}`,
                createdBy: req.user!.id,
                createdByName: req.user!.name,
                createdAt: new Date().toISOString(),
                source: `Sinh từ ma trận: ${title.trim()}`,
              },
            }));
          }
        }
      );
      await Promise.all(workers);

      const generatedWithIndex = slotBuckets.flat();
      const { exam, allExamQuestions, newlyGenerated } = buildSortedExamBundle({
        title,
        grade,
        durationMinutes,
        matrix,
        isPracticePublic,
        saveToBank,
        matchedWithIndex,
        generatedWithIndex,
        user: { id: req.user!.id, name: req.user!.name },
      });

      if (saveToBank !== false) {
        if (newlyGenerated.length > 0) {
          db.questions.push(...newlyGenerated);
        }
        db.exams.push(exam);
        saveDb(db);
        if (IS_VERCEL) {
          await flushAutoSyncNow(db);
        }
      }

      return {
        status: 201,
        body: {
          exam: { ...exam, questions: allExamQuestions },
          matchedQuestions: matched,
          generatedQuestions: newlyGenerated,
          reusedFromBankCount: matched.length,
          generatedByAICount: newlyGenerated.length,
        },
      };
    });
  });

  app.get('/api/exams/:id/export-docx', requireAuth, async (req, res) => {
    try {
      const db = getDb();
      const exam = db.exams.find((e) => e.id === req.params.id);
      if (!exam) {
        res.status(404).json({ error: 'Không tìm thấy đề thi.' });
        return;
      }
      const questions = exam.questionIds
        .map((id) => db.questions.find((q) => q.id === id))
        .filter((q): q is Question => Boolean(q));
      const buffer = await exportExamToDocx(exam, questions);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', `attachment; filename="de-thi-${exam.id}.docx"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi xuất đề thi Word.' });
    }
  });

  app.post('/api/export/exam-docx', requireAuth, async (req, res) => {
    try {
      const { exam, questions } = req.body as { exam?: Exam; questions?: Question[] };
      if (!exam || !Array.isArray(questions) || questions.length === 0) {
        res.status(400).json({ error: 'Thiếu dữ liệu đề thi để xuất Word.' });
        return;
      }
      const buffer = await exportExamToDocx(exam, questions);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', `attachment; filename="de-thi-${exam.id}.docx"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi xuất đề thi Word.' });
    }
  });

  app.post('/api/exams/shuffle-preview', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const {
        exam,
        examId,
        questions: providedQuestions,
        variantCount,
        startCode,
        customCodes,
        shuffleMode,
        shuffleOptions,
      } = req.body as {
        exam?: Exam;
        examId?: string;
        questions?: Question[];
        variantCount?: number;
        startCode?: number;
        customCodes?: string[];
        shuffleMode?: ExamShuffleMode;
        shuffleOptions?: boolean;
      };

      const db = getDb();
      let resolvedQuestions: Question[] = Array.isArray(providedQuestions)
        ? providedQuestions
        : [];
      if (resolvedQuestions.length === 0 && (examId || exam?.id)) {
        const foundExam = db.exams.find((e) => e.id === (examId || exam?.id));
        if (foundExam) {
          resolvedQuestions = foundExam.questionIds
            .map((id) => db.questions.find((q) => q.id === id))
            .filter((q): q is Question => Boolean(q));
        }
      }

      if (resolvedQuestions.length === 0) {
        res.status(400).json({ error: 'Đề gốc chưa có câu hỏi nào để trộn mã đề.' });
        return;
      }

      const variants = await generateShuffledExamVariants({
        questions: resolvedQuestions,
        variantCount,
        startCode,
        customCodes,
        shuffleMode,
        shuffleOptions,
      });

      res.json({ variants, questionCount: resolvedQuestions.length });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi sinh nhiều mã đề từ đề gốc.',
      });
    }
  });

  app.post('/api/exams/export-variant-docx', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { exam, variant, includeAnswerKey } = req.body as {
        exam?: Exam;
        variant?: ShuffledExamVariant;
        includeAnswerKey?: boolean;
      };
      if (!exam || !variant || !Array.isArray(variant.questions) || variant.questions.length === 0) {
        res.status(400).json({ error: 'Thiếu dữ liệu mã đề để xuất Word.' });
        return;
      }
      const safeCode = String(variant.code || '101').replace(/[^a-zA-Z0-9_-]/g, '') || '101';
      const buffer = await exportExamVariantToDocx(exam, variant, Boolean(includeAnswerKey));
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', `attachment; filename="MaDe-${safeCode}.docx"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi xuất file Word mã đề.',
      });
    }
  });

  app.post('/api/exams/export-answer-key-docx', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { exam, variants, originalQuestions } = req.body as {
        exam?: Exam;
        variants?: ShuffledExamVariant[];
        originalQuestions?: Question[];
      };
      if (!exam || !Array.isArray(variants) || variants.length === 0) {
        res.status(400).json({ error: 'Thiếu dữ liệu các mã đề để xuất bảng đáp án.' });
        return;
      }
      const buffer = await exportMasterAnswerKeyDocx(exam, variants.slice(0, 24), originalQuestions);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', 'attachment; filename="BangDapAn-TongHop.docx"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi xuất bảng đáp án tổng hợp.',
      });
    }
  });

  app.post('/api/exams/export-variants-zip', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { exam, originalQuestions, variants, includeKeyInEachDocx } = req.body as {
        exam?: Exam;
        originalQuestions?: Question[];
        variants?: ShuffledExamVariant[];
        includeKeyInEachDocx?: boolean;
      };
      if (!exam || !Array.isArray(variants) || variants.length === 0) {
        res.status(400).json({ error: 'Thiếu dữ liệu các mã đề để đóng gói ZIP.' });
        return;
      }
      const safeVariants = variants.slice(0, 24);
      const baseQuestions =
        Array.isArray(originalQuestions) && originalQuestions.length > 0
          ? originalQuestions
          : safeVariants[0].questions;

      const zipBuffer = await exportShuffledExamBundleZip({
        exam,
        originalQuestions: baseQuestions,
        variants: safeVariants,
        includeKeyInEachDocx: Boolean(includeKeyInEachDocx),
      });

      const safeId = String(exam.id || 'exam').replace(/[^a-zA-Z0-9_-]/g, '');
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="BoMaDe-${safeId}-${safeVariants.length}Ma.zip"`
      );
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi đóng gói bộ mã đề ZIP.',
      });
    }
  });

  app.post('/api/exams/:id/submit', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const exam = db.exams.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }
    const { answers } = req.body as {
      answers?: Record<string, number | string | Array<boolean | null>>;
    };
    const ansMap = answers ?? {};
    const questions = exam.questionIds
      .map((id) => db.questions.find((q) => q.id === id))
      .filter((q): q is Question => Boolean(q));

    const hasExplicitPoints = questions.some(
      (q) => typeof q.points === 'number' && q.points > 0
    );
    const objectiveQuestions = questions.filter((q) => (q.questionType || 'mcq') !== 'essay');

    let correctCount = 0;
    let earnedPoints = 0;
    let maxAutoPoints = 0;

    for (const q of objectiveQuestions) {
      const qType: QuestionType = q.questionType || 'mcq';
      const defaultPt =
        qType === 'true_false' ? 1.0 : qType === 'short_answer' ? 0.5 : 0.25;
      const qPts = hasExplicitPoints ? q.points ?? defaultPt : 1;
      maxAutoPoints += qPts;

      if (qType === 'mcq') {
        if (ansMap[q.id] === q.correctIndex) {
          correctCount++;
          earnedPoints += qPts;
        }
      } else if (qType === 'true_false' && Array.isArray(q.trueFalseItems)) {
        const userArr = Array.isArray(ansMap[q.id]) ? (ansMap[q.id] as Array<boolean | null>) : [];
        let subCorrect = 0;
        for (let i = 0; i < 4; i++) {
          if (userArr[i] === q.trueFalseItems[i]?.isTrue) subCorrect++;
        }
        if (subCorrect === 4) correctCount++;
        earnedPoints += (subCorrect / 4) * qPts;
      } else if (qType === 'short_answer') {
        if (isShortAnswerMatch(ansMap[q.id], q.shortAnswer)) {
          correctCount++;
          earnedPoints += qPts;
        }
      }
    }

    const maxScore = hasExplicitPoints
      ? Number(Math.max(1, maxAutoPoints).toFixed(2))
      : 10;
    const score = hasExplicitPoints
      ? Number(earnedPoints.toFixed(2))
      : maxAutoPoints > 0
        ? Number(((earnedPoints / maxAutoPoints) * 10).toFixed(2))
        : 0;

    const attempt: ExamAttempt = {
      id: `att_${Date.now().toString(36)}`,
      examId: exam.id,
      examTitle: exam.title,
      studentId: req.user!.id,
      studentName: req.user!.name,
      answers: ansMap,
      score,
      maxScore,
      correctCount,
      totalQuestions: objectiveQuestions.length || questions.length,
      completedAt: new Date().toISOString(),
    };
    db.examAttempts.push(attempt);
    saveDb(db);

    res.status(201).json({ attempt, questions });
  });

  app.delete('/api/exams/:id', requireTeacher, (req: AuthedRequest, res) => {
    const db = getDb();
    const target = db.exams.find((e) => e.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy đề thi.' });
      return;
    }
    if (target.createdBy !== req.user!.id && !isAdminUser(req.user)) {
      res.status(403).json({ error: 'Thầy/cô chỉ được xóa đề thi do chính mình tạo.' });
      return;
    }
    db.exams = db.exams.filter((e) => e.id !== target.id);
    saveDb(db);
    res.json({ ok: true });
  });

  app.post('/api/exams/batch-delete', requireTeacher, (req: AuthedRequest, res) => {
    const { ids } = req.body as { ids?: string[] };
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 đề thi cần xóa.' });
      return;
    }
    const idSet = new Set(ids.map(String));
    const db = getDb();
    const admin = isAdminUser(req.user);
    const before = db.exams.length;
    db.exams = db.exams.filter(
      (e) => !(idSet.has(e.id) && (admin || e.createdBy === req.user!.id))
    );
    const deletedCount = before - db.exams.length;
    if (deletedCount > 0) saveDb(db);
    res.json({ ok: true, deletedCount });
  });

  // ==========================================
  // 6. ASSIGNMENTS & AUTO/MANUAL GRADING
  // ==========================================
  app.get('/api/assignments', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const list = [...db.assignments].reverse().map((a) => {
      const mcqQuestions = a.mcqQuestionIds
        .map((id) => db.questions.find((q) => q.id === id))
        .filter((q): q is Question => Boolean(q));
      const subs = db.submissions.filter((s) => s.assignmentId === a.id);
      const mySubmission = req.user ? subs.find((s) => s.studentId === req.user!.id) ?? null : null;
      return {
        ...a,
        mcqQuestions,
        submissionCount: subs.length,
        pendingCount: subs.filter((s) => s.status === 'pending_grading').length,
        gradedCount: subs.filter((s) => s.status === 'graded').length,
        mySubmission,
      };
    });
    res.json({ assignments: list });
  });

  app.post('/api/assignments', requireTeacher, async (req: AuthedRequest, res) => {
    const body = req.body as Partial<Assignment> & { questionsData?: Question[] };
    if (!body.title?.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập tiêu đề bài tập.' });
      return;
    }
    const db = getDb();
    let changed = false;

    if (Array.isArray(body.questionsData) && body.questionsData.length > 0) {
      const existingQIds = new Set(db.questions.map((q) => q.id));
      for (const q of body.questionsData.slice(0, 100)) {
        if (q && typeof q.id === 'string' && q.id.trim() && !existingQIds.has(q.id)) {
          db.questions.push(q);
          existingQIds.add(q.id);
          changed = true;
        }
      }
    }

    const requestedId =
      typeof body.id === 'string' && /^[a-zA-Z0-9_-]{3,128}$/.test(body.id) ? body.id : null;
    if (requestedId) {
      const existing = db.assignments.find((a) => a.id === requestedId);
      if (existing) {
        if (changed) {
          saveDb(db);
          if (IS_VERCEL) await flushAutoSyncNow(db);
        }
        res.json({ assignment: existing });
        return;
      }
    }

    const assignment: Assignment = {
      id: requestedId || `assign_${Date.now().toString(36)}`,
      title: body.title.trim(),
      description: body.description?.trim() || 'Hoàn thành phần trắc nghiệm và tự luận đúng hạn.',
      grade: body.grade || '12',
      className: body.className?.trim() || '12A1',
      dueDate: body.dueDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      mcqQuestionIds: Array.isArray(body.mcqQuestionIds) ? body.mcqQuestionIds : [],
      essayPrompts: Array.isArray(body.essayPrompts) ? body.essayPrompts : [],
      createdBy: req.user!.id,
      createdByName: body.createdByName?.trim() || req.user!.name,
      createdAt:
        typeof body.createdAt === 'string' && body.createdAt.trim()
          ? body.createdAt
          : new Date().toISOString(),
    };
    db.assignments.push(assignment);
    saveDb(db);
    if (IS_VERCEL) await flushAutoSyncNow(db);
    res.status(201).json({ assignment });
  });

  app.post('/api/assignments/sync-batch', requireTeacher, async (req: AuthedRequest, res) => {
    const body = req.body as {
      assignments?: Assignment[];
      questions?: Question[];
    };
    const incomingAssignments = Array.isArray(body.assignments) ? body.assignments.slice(0, 200) : [];
    const incomingQuestions = Array.isArray(body.questions) ? body.questions.slice(0, 400) : [];
    const db = getDb();
    let addedAssignments = 0;
    let addedQuestions = 0;

    const existingQIds = new Set(db.questions.map((q) => q.id));
    for (const q of incomingQuestions) {
      if (q && typeof q.id === 'string' && q.id.trim() && !existingQIds.has(q.id)) {
        db.questions.push(q);
        existingQIds.add(q.id);
        addedQuestions += 1;
      }
    }

    const existingAIds = new Set(db.assignments.map((a) => a.id));
    for (const a of incomingAssignments) {
      if (
        a &&
        typeof a.id === 'string' &&
        a.id.trim() &&
        typeof a.title === 'string' &&
        a.title.trim() &&
        !existingAIds.has(a.id)
      ) {
        db.assignments.push({
          ...a,
          createdBy: a.createdBy || req.user!.id,
          createdByName: a.createdByName || req.user!.name,
        });
        existingAIds.add(a.id);
        addedAssignments += 1;
      }
    }

    if (addedAssignments > 0 || addedQuestions > 0) {
      saveDb(db);
      if (IS_VERCEL) await flushAutoSyncNow(db);
    }
    res.json({ ok: true, addedAssignments, addedQuestions });
  });

  app.post('/api/exams/sync-batch', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const body = (req.body || {}) as {
        exams?: Exam[];
        questions?: Question[];
      };
      const incomingExams = Array.isArray(body.exams) ? body.exams.slice(0, 120) : [];
      const incomingQuestions = Array.isArray(body.questions) ? body.questions.slice(0, 500) : [];
      const db = getDb();
      let addedExams = 0;
      let addedQuestions = 0;

      const existingQIds = new Set(db.questions.map((q) => q.id));
      for (const q of incomingQuestions) {
        if (
          q &&
          typeof q.id === 'string' &&
          q.id.trim() &&
          typeof q.content === 'string' &&
          q.content.trim() &&
          !existingQIds.has(q.id)
        ) {
          db.questions.push({
            ...q,
            grade: q.grade === '10' || q.grade === '11' ? q.grade : '12',
            createdBy: q.createdBy || req.user!.id,
            createdByName: q.createdByName || req.user!.name,
            createdAt:
              typeof q.createdAt === 'string' && !Number.isNaN(Date.parse(q.createdAt))
                ? q.createdAt
                : new Date().toISOString(),
          });
          existingQIds.add(q.id);
          addedQuestions += 1;
        }
      }

      const existingExIds = new Set(db.exams.map((ex) => ex.id));
      for (const ex of incomingExams) {
        if (
          ex &&
          typeof ex.id === 'string' &&
          ex.id.trim() &&
          typeof ex.title === 'string' &&
          ex.title.trim() &&
          !existingExIds.has(ex.id)
        ) {
          const qIds = Array.isArray(ex.questionIds)
            ? ex.questionIds.map(String).filter(Boolean).slice(0, 150)
            : [];
          db.exams.push({
            id: ex.id.trim().slice(0, 128),
            title: ex.title.trim().slice(0, 240),
            grade: ex.grade === '10' || ex.grade === '11' ? ex.grade : '12',
            durationMinutes: Math.min(240, Math.max(5, Math.round(Number(ex.durationMinutes) || 45))),
            matrixSummary: Array.isArray(ex.matrixSummary) ? ex.matrixSummary.slice(0, 50) : [],
            questionIds: qIds,
            createdBy: ex.createdBy || req.user!.id,
            createdByName: ex.createdByName || req.user!.name,
            createdAt:
              typeof ex.createdAt === 'string' && !Number.isNaN(Date.parse(ex.createdAt))
                ? ex.createdAt
                : new Date().toISOString(),
            isPracticePublic: ex.isPracticePublic !== false,
          });
          existingExIds.add(ex.id);
          addedExams += 1;
        }
      }

      if (addedExams > 0 || addedQuestions > 0) {
        saveDb(db);
        await flushAutoSyncNow(db);
      }
      res.json({ ok: true, addedExams, addedQuestions, totalExams: db.exams.length });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể đồng bộ đề thi lên Supabase.',
      });
    }
  });

  app.delete('/api/assignments/:id', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    const target = db.assignments.find((a) => a.id === req.params.id);
    if (!target) {
      res.json({ ok: true });
      return;
    }
    if (target.createdBy !== req.user!.id && !isAdminUser(req.user)) {
      res.status(403).json({ error: 'Thầy/cô chỉ được gỡ bài tập do mình giao.' });
      return;
    }
    db.assignments = db.assignments.filter((a) => a.id !== target.id);
    db.submissions = db.submissions.filter((s) => s.assignmentId !== target.id);
    saveDb(db);
    if (IS_VERCEL) await flushAutoSyncNow(db);
    res.json({ ok: true });
  });

  app.get('/api/assignments/:id/submissions', requireTeacher, (req, res) => {
    const db = getDb();
    const assignment = db.assignments.find((a) => a.id === req.params.id);
    if (!assignment) {
      res.json({ assignment: null, submissions: [], pendingStudents: [] });
      return;
    }
    const submissions = db.submissions.filter((s) => s.assignmentId === assignment.id);
    const targetClassNorm = (assignment.className || '').trim().toUpperCase();

    // Track registered students to show who has NOT completed yet in this class
    const registeredStudents = db.users.filter((u) => {
      if (u.role !== 'student') return false;
      if (!targetClassNorm || !u.className) return true;
      return u.className.trim().toUpperCase() === targetClassNorm;
    });
    const submittedIds = new Set(submissions.map((s) => s.studentId));
    const pendingStudents = registeredStudents
      .filter((u) => !submittedIds.has(u.id))
      .map((u) => ({ id: u.id, name: u.name, className: u.className || assignment.className }));

    res.json({ assignment, submissions, pendingStudents });
  });

  app.post('/api/assignments/:id/submit', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const { mcqAnswers, essayAnswers, essayAttachments, assignmentMeta, questionsData } = req.body as {
      mcqAnswers?: Record<string, number | string | Array<boolean | null>>;
      essayAnswers?: Record<string, string>;
      essayAttachments?: Record<string, EssayAttachment[]>;
      assignmentMeta?: Assignment;
      questionsData?: Question[];
    };

    const incomingQMap = new Map<string, Question>();
    if (Array.isArray(questionsData) && questionsData.length > 0) {
      const existingQIds = new Set(db.questions.map((q) => q.id));
      for (const q of questionsData.slice(0, 100)) {
        if (q && typeof q.id === 'string' && q.id.trim()) {
          incomingQMap.set(q.id, q);
          if (!existingQIds.has(q.id)) {
            db.questions.push(q);
            existingQIds.add(q.id);
          }
        }
      }
    }

    let assignment = db.assignments.find((a) => a.id === req.params.id);
    if (!assignment && assignmentMeta && assignmentMeta.id === req.params.id && assignmentMeta.title) {
      assignment = assignmentMeta;
      db.assignments.push(assignment);
    }
    if (!assignment) {
      res.status(404).json({ error: 'Không tìm thấy bài tập.' });
      return;
    }

    const mcqAns = mcqAnswers ?? {};
    const essayAns = essayAnswers ?? {};
    const sanitizedAttachments: Record<string, EssayAttachment[]> = {};
    if (essayAttachments && typeof essayAttachments === 'object') {
      for (const [epId, list] of Object.entries(essayAttachments)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        sanitizedAttachments[epId] = list
          .slice(0, 4)
          .filter(
            (att) =>
              att &&
              typeof att.name === 'string' &&
              typeof att.dataUrl === 'string' &&
              att.dataUrl.startsWith('data:') &&
              att.dataUrl.length <= 700_000
          )
          .map((att) => ({
            id: String(att.id || `att_${Date.now().toString(36)}`).slice(0, 64),
            name: String(att.name).slice(0, 140),
            mimeType: String(att.mimeType || 'application/octet-stream').slice(0, 100),
            size: Number(att.size) || 0,
            dataUrl: att.dataUrl,
          }));
      }
    }

    const dbQMap = new Map(db.questions.map((item) => [item.id, item]));
    const objectiveQuestions: Question[] = assignment.mcqQuestionIds
      .map((qId) => dbQMap.get(qId) || incomingQMap.get(qId))
      .filter((q): q is Question => Boolean(q));

    const gradeRes = gradeAssignmentSubmission({
      objectiveQuestions,
      mcqAnswers: mcqAns,
      essayPrompts: assignment.essayPrompts,
    });

    // Remove previous submission by same student for this assignment if resubmitting
    db.submissions = db.submissions.filter(
      (s) => !(s.assignmentId === assignment!.id && s.studentId === req.user!.id)
    );

    const submission: Submission = {
      id: `sub_${Date.now().toString(36)}`,
      assignmentId: assignment.id,
      assignmentTitle: assignment.title,
      studentId: req.user!.id,
      studentName: req.user!.name,
      studentClass: req.user!.className || assignment.className,
      mcqAnswers: mcqAns,
      mcqScore: gradeRes.mcqScore,
      mcqMaxScore: gradeRes.mcqMaxScore,
      part1Score: gradeRes.part1Score,
      part1Max: gradeRes.part1Max,
      part2Score: gradeRes.part2Score,
      part2Max: gradeRes.part2Max,
      part3Score: gradeRes.part3Score,
      part3Max: gradeRes.part3Max,
      essayAnswers: essayAns,
      ...(Object.keys(sanitizedAttachments).length > 0 ? { essayAttachments: sanitizedAttachments } : {}),
      essayScores: {},
      essayMaxScore: gradeRes.essayMaxScore,
      essayFeedback: '',
      totalScore: gradeRes.totalScore,
      maxTotalScore: gradeRes.maxTotalScore,
      status: gradeRes.status,
      submittedAt: new Date().toISOString(),
      gradedAt: gradeRes.hasEssays ? undefined : new Date().toISOString(),
    };
    db.submissions.push(submission);
    saveDb(db);
    if (IS_VERCEL) await flushAutoSyncNow(db);
    res.status(201).json({ submission });
  });

  app.patch('/api/submissions/:id/grade', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    const sub = db.submissions.find((s) => s.id === req.params.id);
    if (!sub) {
      res.status(404).json({ error: 'Không tìm thấy bài nộp.' });
      return;
    }
    const parentAssign = db.assignments.find((a) => a.id === sub.assignmentId);
    if (
      parentAssign &&
      parentAssign.createdBy !== req.user!.id &&
      !isAdminUser(req.user)
    ) {
      res.status(403).json({ error: 'Thầy/cô chỉ được chấm bài thuộc lớp mình giao.' });
      return;
    }
    const { essayScores, essayFeedback } = req.body as {
      essayScores?: Record<string, number>;
      essayFeedback?: string;
    };
    sub.essayScores = essayScores ?? sub.essayScores;
    sub.essayFeedback = essayFeedback ?? sub.essayFeedback;
    const essaySum = Object.values(sub.essayScores).reduce((acc, v) => acc + Number(v || 0), 0);
    sub.totalScore = Number((sub.mcqScore + essaySum).toFixed(2));
    sub.status = 'graded';
    sub.gradedAt = new Date().toISOString();
    saveDb(db);
    if (IS_VERCEL) await flushAutoSyncNow(db);
    res.json({ submission: sub });
  });

  // ==========================================
  // 7. HOMEROOM CLASS MANAGEMENT (MOET)
  // ==========================================
  const canAccessHomeroomClass = (cls: HomeroomClass, user: AuthedRequest['user']): boolean => {
    if (!user) return false;
    return cls.teacherId === user.id || (isAdminUser(user) && cls.teacherId === 'gv_binhlong_01');
  };

  app.get('/api/homeroom/classes', requireTeacher, (req: AuthedRequest, res) => {
    const db = getDb();
    const mine = db.homeroomClasses.filter((c) => canAccessHomeroomClass(c, req.user));
    res.json({ classes: mine });
  });

  app.post('/api/homeroom/classes', requireTeacher, (req: AuthedRequest, res) => {
    const { name, schoolYear } = req.body as { name?: string; schoolYear?: string };
    if (!name?.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập tên lớp chủ nhiệm.' });
      return;
    }
    const db = getDb();
    const cls: HomeroomClass = {
      id: `cls_${Date.now().toString(36)}`,
      name: name.trim(),
      schoolYear: schoolYear?.trim() || '2026 - 2027',
      teacherId: req.user!.id,
      teacherName: req.user!.name,
    };
    db.homeroomClasses.push(cls);
    saveDb(db);
    res.status(201).json({ homeroomClass: cls });
  });

  app.get('/api/homeroom/classes/:classId/students', requireTeacher, (req: AuthedRequest, res) => {
    const db = getDb();
    const cls = db.homeroomClasses.find(
      (c) => c.id === req.params.classId && canAccessHomeroomClass(c, req.user)
    );
    if (!cls) {
      res.status(403).json({ error: 'Thầy/cô không có quyền xem lớp chủ nhiệm này.' });
      return;
    }
    const students = db.homeroomStudents.filter((s) => s.classId === cls.id);
    res.json({ students });
  });

  app.post('/api/homeroom/classes/:classId/students', requireTeacher, (req: AuthedRequest, res) => {
    const body = req.body as Partial<HomeroomStudent>;
    if (!body.fullName?.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập họ tên học sinh.' });
      return;
    }
    const db = getDb();
    const cls = db.homeroomClasses.find(
      (c) => c.id === req.params.classId && canAccessHomeroomClass(c, req.user)
    );
    if (!cls) {
      res.status(403).json({ error: 'Thầy/cô không có quyền thêm học sinh vào lớp chủ nhiệm này.' });
      return;
    }
    const student: HomeroomStudent = {
      id: `hr_${Date.now().toString(36)}`,
      classId: cls.id,
      studentCode: body.studentCode?.trim() || `BL${Math.floor(1000 + Math.random() * 9000)}`,
      fullName: body.fullName.trim(),
      gender: body.gender === 'Nữ' ? 'Nữ' : 'Nam',
      attendanceExcused: Number(body.attendanceExcused ?? 0),
      attendanceUnexcused: Number(body.attendanceUnexcused ?? 0),
      academicLevel: body.academicLevel || 'Khá',
      conductLevel: body.conductLevel || 'Tốt',
      mathAvgScore: Number(body.mathAvgScore ?? 7.5),
      parentPhone: body.parentPhone?.trim() || '',
      merits: body.merits?.trim() || 'Không',
      violations: body.violations?.trim() || 'Không',
      notes: body.notes?.trim() || '',
      updatedAt: new Date().toISOString(),
    };
    db.homeroomStudents.push(student);
    saveDb(db);
    res.status(201).json({ student });
  });

  app.patch('/api/homeroom/students/:studentId', requireTeacher, (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.homeroomStudents.findIndex((s) => s.id === req.params.studentId);
    if (idx === -1) {
      res.status(404).json({ error: 'Không tìm thấy học sinh.' });
      return;
    }
    const cls = db.homeroomClasses.find(
      (c) => c.id === db.homeroomStudents[idx].classId && canAccessHomeroomClass(c, req.user)
    );
    if (!cls) {
      res.status(403).json({ error: 'Thầy/cô không có quyền sửa học sinh ở lớp chủ nhiệm này.' });
      return;
    }
    const patchBody = req.body as Partial<HomeroomStudent>;
    db.homeroomStudents[idx] = {
      ...db.homeroomStudents[idx],
      ...patchBody,
      id: db.homeroomStudents[idx].id,
      classId: db.homeroomStudents[idx].classId,
      updatedAt: new Date().toISOString(),
    };
    saveDb(db);
    res.json({ student: db.homeroomStudents[idx] });
  });

  app.delete('/api/homeroom/students/:studentId', requireTeacher, (req: AuthedRequest, res) => {
    const db = getDb();
    const target = db.homeroomStudents.find((s) => s.id === req.params.studentId);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy học sinh.' });
      return;
    }
    const cls = db.homeroomClasses.find(
      (c) => c.id === target.classId && canAccessHomeroomClass(c, req.user)
    );
    if (!cls) {
      res.status(403).json({ error: 'Thầy/cô không có quyền xóa học sinh ở lớp chủ nhiệm này.' });
      return;
    }
    db.homeroomStudents = db.homeroomStudents.filter((s) => s.id !== target.id);
    saveDb(db);
    res.json({ ok: true });
  });

  app.post('/api/homeroom/classes/:classId/students/batch', requireTeacher, (req: AuthedRequest, res) => {
    const { students: incoming } = req.body as {
      students?: Array<Partial<HomeroomStudent>>;
    };
    if (!Array.isArray(incoming) || incoming.length === 0) {
      res.status(400).json({ error: 'Không có danh sách học sinh để nhập.' });
      return;
    }

    const db = getDb();
    const cls = db.homeroomClasses.find(
      (c) => c.id === req.params.classId && canAccessHomeroomClass(c, req.user)
    );
    if (!cls) {
      res.status(403).json({ error: 'Thầy/cô không có quyền cập nhật lớp chủ nhiệm này.' });
      return;
    }
    const classId = cls.id;
    const nowIso = new Date().toISOString();
    let createdCount = 0;
    let updatedCount = 0;

    for (const item of incoming.slice(0, 120)) {
      const fullName = item.fullName?.trim();
      if (!fullName) continue;
      const code = item.studentCode?.trim() || `BL${Math.floor(1000 + Math.random() * 9000)}`;
      const existingIdx = db.homeroomStudents.findIndex(
        (s) =>
          s.classId === classId &&
          ((code && s.studentCode.toLowerCase() === code.toLowerCase()) ||
            s.fullName.toLowerCase() === fullName.toLowerCase())
      );

      if (existingIdx >= 0) {
        db.homeroomStudents[existingIdx] = {
          ...db.homeroomStudents[existingIdx],
          studentCode: code,
          fullName,
          gender: item.gender === 'Nữ' ? 'Nữ' : 'Nam',
          parentPhone: item.parentPhone?.trim() ?? db.homeroomStudents[existingIdx].parentPhone,
          academicLevel: item.academicLevel || db.homeroomStudents[existingIdx].academicLevel,
          conductLevel: item.conductLevel || db.homeroomStudents[existingIdx].conductLevel,
          mathAvgScore:
            typeof item.mathAvgScore === 'number'
              ? item.mathAvgScore
              : db.homeroomStudents[existingIdx].mathAvgScore,
          attendanceExcused:
            typeof item.attendanceExcused === 'number'
              ? item.attendanceExcused
              : db.homeroomStudents[existingIdx].attendanceExcused,
          attendanceUnexcused:
            typeof item.attendanceUnexcused === 'number'
              ? item.attendanceUnexcused
              : db.homeroomStudents[existingIdx].attendanceUnexcused,
          merits: item.merits?.trim() || db.homeroomStudents[existingIdx].merits,
          violations: item.violations?.trim() || db.homeroomStudents[existingIdx].violations,
          notes: item.notes?.trim() ?? db.homeroomStudents[existingIdx].notes,
          updatedAt: nowIso,
        };
        updatedCount++;
      } else {
        db.homeroomStudents.push({
          id: `hr_${Date.now().toString(36)}_${createdCount}_${Math.random().toString(36).slice(2, 5)}`,
          classId,
          studentCode: code,
          fullName,
          gender: item.gender === 'Nữ' ? 'Nữ' : 'Nam',
          attendanceExcused: Number(item.attendanceExcused ?? 0),
          attendanceUnexcused: Number(item.attendanceUnexcused ?? 0),
          academicLevel: item.academicLevel || 'Khá',
          conductLevel: item.conductLevel || 'Tốt',
          mathAvgScore: Number(item.mathAvgScore ?? 7.5),
          parentPhone: item.parentPhone?.trim() || '',
          merits: item.merits?.trim() || 'Không',
          violations: item.violations?.trim() || 'Không',
          notes: item.notes?.trim() || '',
          updatedAt: nowIso,
        });
        createdCount++;
      }
    }

    saveDb(db);
    res.status(201).json({ createdCount, updatedCount });
  });

  app.post('/api/homeroom/vnedu/parse-roster', requireTeacher, async (req, res) => {
    try {
      const { fileName, contentBase64 } = req.body as {
        fileName?: string;
        contentBase64?: string;
      };
      if (!fileName || !contentBase64) {
        res.status(400).json({ error: 'Vui lòng chọn tệp danh sách lớp từ vnEdu (.xlsx hoặc .csv).' });
        return;
      }
      const students = await parseVnEduRosterFile({ fileName, contentBase64 });
      res.json({ students });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không đọc được file danh sách vnEdu.' });
    }
  });

  app.post('/api/homeroom/vnedu/export-standard', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { className, schoolYear, term, students } = req.body as {
        className?: string;
        schoolYear?: string;
        term?: string;
        students?: HomeroomStudent[];
      };
      if (!Array.isArray(students) || students.length === 0) {
        res.status(400).json({ error: 'Lớp hiện chưa có dữ liệu học sinh để xuất đồng bộ.' });
        return;
      }
      const buffer = await exportVnEduStandardWorkbook({
        className: className?.trim() || '12A1',
        schoolYear: schoolYear?.trim() || '2026 - 2027',
        teacherName: req.user!.name,
        term: term?.trim() || 'Cả năm',
        students,
      });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', 'attachment; filename="vnEdu-DongBo-LopChuNhiem.xlsx"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi xuất file Excel chuẩn vnEdu.' });
    }
  });

  app.post('/api/homeroom/generate-comments', requireTeacher, async (req: AuthedRequest, res) => {
    const { className, term, target, students } = req.body as {
      className?: string;
      term?: string;
      target?: HomeroomCommentType | 'all';
      students?: HomeroomStudent[];
    };

    const validTargets = new Set<string>([
      'all',
      'contact_book',
      'comprehensive_conduct',
      'transcript',
      'gradebook_tt22',
    ]);
    const resolvedTarget = (target && validTargets.has(target) ? target : 'all') as
      | HomeroomCommentType
      | 'all';

    if (!Array.isArray(students) || students.length === 0) {
      res.status(400).json({ error: 'Lớp hiện chưa có học sinh để viết nhận xét.' });
      return;
    }

    await runWithKeepAliveJson(res, async () => {
      const sanitized = students.slice(0, 65).map((s) => ({
        id: String(s.id),
        studentCode: String(s.studentCode || ''),
        fullName: String(s.fullName || 'Học sinh'),
        gender: s.gender === 'Nữ' ? ('Nữ' as const) : ('Nam' as const),
        academicLevel: s.academicLevel || 'Khá',
        conductLevel: s.conductLevel || 'Tốt',
        mathAvgScore: Number.isFinite(Number(s.mathAvgScore)) ? Number(s.mathAvgScore) : 7.0,
        attendanceExcused: Math.max(0, Math.round(Number(s.attendanceExcused) || 0)),
        attendanceUnexcused: Math.max(0, Math.round(Number(s.attendanceUnexcused) || 0)),
        merits: String(s.merits || 'Không'),
        violations: String(s.violations || 'Không'),
      }));

      const existingCommentsSample = Array.isArray(req.body?.existingCommentsSample)
        ? (req.body.existingCommentsSample as unknown[])
            .map((v) => String(v ?? '').trim().slice(0, 140))
            .filter(Boolean)
            .slice(0, 16)
        : undefined;

      const commentsByStudentId = await generateHomeroomCommentsAI({
        className: className?.trim() || 'Lớp chủ nhiệm',
        term: term?.trim() || 'Cả năm',
        target: resolvedTarget,
        students: sanitized,
        existingCommentsSample,
      });

      return {
        body: {
          commentsByStudentId,
          target: resolvedTarget,
          generatedCount: Object.keys(commentsByStudentId).length,
        },
      };
    });
  });

  app.post('/api/homeroom/vnedu/fill-template', requireTeacher, async (req, res) => {
    try {
      const { fileName, contentBase64, term, commentType, students } = req.body as {
        fileName?: string;
        contentBase64?: string;
        term?: string;
        commentType?: HomeroomCommentType;
        students?: HomeroomStudent[];
      };
      if (!fileName || !contentBase64) {
        res.status(400).json({ error: 'Vui lòng tải lên file mẫu Excel (.xlsx) tải từ vnEdu.vn.' });
        return;
      }
      if (fileName.toLowerCase().endsWith('.xls') && !fileName.toLowerCase().endsWith('.xlsx')) {
        res.status(400).json({
          error: `Tệp "${fileName}" ở định dạng .xls cũ. Thầy/cô vui lòng mở bằng Excel → Save As → chọn ".xlsx" rồi tải lên để giữ nguyên 100% định dạng mẫu vnEdu.`,
        });
        return;
      }
      if (!Array.isArray(students) || students.length === 0) {
        res.status(400).json({ error: 'Lớp hiện chưa có học sinh để điền vào file mẫu.' });
        return;
      }

      const result = await fillVnEduTemplateWorkbook({
        templateBase64: contentBase64,
        term: term?.trim() || 'Cả năm',
        commentType,
        students,
      });

      res.json({
        fileName: `DaDongBo-vnEdu-${fileName.replace(/\.xlsx$/i, '')}.xlsx`,
        contentBase64: result.buffer.toString('base64'),
        matchedCount: result.matchedCount,
        totalTemplateRows: result.totalTemplateRows,
        updatedColumns: result.updatedColumns,
        unmatchedNames: result.unmatchedNames,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lỗi điền dữ liệu vào file mẫu vnEdu.' });
    }
  });

  // ==========================================
  // 7B. SUBJECT TEACHER GRADEBOOK & AI COMMENTS (SỔ ĐIỂM GVBM)
  // ==========================================
  const normalizeScoreInput = (val: unknown): number | null => {
    if (val === null || val === undefined || val === '') return null;
    const n = typeof val === 'number' ? val : Number(String(val).trim().replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 10) return null;
    return Math.round(n * 100) / 100;
  };

  const computeGradebookMetrics = (
    st: Pick<SubjectGradebookStudent, 'tx1' | 'tx2' | 'tx3' | 'tx4' | 'tx5' | 'gk' | 'ck' | 'hk1Avg'>,
    term: GradebookTerm
  ): { termAvg: number | null; yearAvg: number | null; rating: MoetRating | null } => {
    const txValues = [st.tx1, st.tx2, st.tx3, st.tx4, st.tx5].filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v)
    );
    let termAvg: number | null = null;
    if (txValues.length >= 1 && st.gk !== null && st.ck !== null) {
      const txSum = txValues.reduce((acc, n) => acc + n, 0);
      termAvg = Math.round(((txSum + 2 * st.gk + 3 * st.ck) / (txValues.length + 5)) * 10) / 10;
    }

    let yearAvg: number | null = null;
    if (st.hk1Avg !== null && termAvg !== null) {
      yearAvg = Math.round(((st.hk1Avg + 2 * termAvg) / 3) * 10) / 10;
    }

    const effective = term === 'CN' ? yearAvg ?? termAvg : termAvg;
    let rating: MoetRating | null = null;
    if (effective !== null) {
      if (effective >= 8.0) rating = 'Tốt';
      else if (effective >= 6.5) rating = 'Khá';
      else if (effective >= 5.0) rating = 'Đạt';
      else rating = 'Chưa đạt';
    }
    return { termAvg, yearAvg, rating };
  };

  const ensureTeacherGradebookSeed = (teacherId: string, teacherName: string): SubjectGradebookClass[] => {
    const db = getDb();
    db.gradebookClasses = db.gradebookClasses ?? [];
    db.gradebookStudents = db.gradebookStudents ?? [];
    db.gradebookSeededTeachers = db.gradebookSeededTeachers ?? [];

    let mine = db.gradebookClasses.filter((c) => c.teacherId === teacherId);
    if (mine.length === 0 && !db.gradebookSeededTeachers.includes(teacherId)) {
      const now = new Date().toISOString();
      const clsId = `gb_cls_${Date.now().toString(36)}`;
      const starter: SubjectGradebookClass = {
        id: clsId,
        className: '12A1',
        subjectName: 'Toán',
        schoolYear: '2025-2026',
        term: 'HK2',
        teacherId,
        teacherName,
        createdAt: now,
      };
      db.gradebookClasses.push(starter);

      const sampleSeeds: Array<{
        code: string;
        name: string;
        tx1: number | null;
        tx2: number | null;
        tx3: number | null;
        tx4: number | null;
        tx5: number | null;
        gk: number | null;
        ck: number | null;
        hk1Avg: number | null;
        comment: string;
      }> = [
        {
          code: 'BL1201',
          name: 'Trần Hoàng Bảo Ngọc',
          tx1: 9.0,
          tx2: 9.5,
          tx3: 9.0,
          tx4: 9.5,
          tx5: null,
          gk: 9.0,
          ck: 9.5,
          hk1Avg: 9.1,
          comment:
            'Nắm vững kiến thức trọng tâm, tư duy Toán học sắc bén và ổn định qua các bài kiểm tra. Phát huy tốt khả năng giải các bài toán vận dụng cao.',
        },
        {
          code: 'BL1202',
          name: 'Lê Quốc Khánh',
          tx1: 7.0,
          tx2: 7.5,
          tx3: 8.0,
          tx4: null,
          tx5: null,
          gk: 7.5,
          ck: 8.5,
          hk1Avg: 7.4,
          comment:
            'Có ý thức học tập tốt và tiến bộ rõ rệt ở bài kiểm tra cuối kỳ. Cần tiếp tục phát huy sự cẩn thận khi trình bày để giữ vững kết quả cao.',
        },
        {
          code: 'BL1203',
          name: 'Phạm Minh Quân',
          tx1: 6.5,
          tx2: 6.0,
          tx3: null,
          tx4: null,
          tx5: null,
          gk: 6.0,
          ck: null,
          hk1Avg: 6.2,
          comment: '',
        },
      ];

      sampleSeeds.forEach((s, idx) => {
        const metrics = computeGradebookMetrics(
          {
            tx1: s.tx1,
            tx2: s.tx2,
            tx3: s.tx3,
            tx4: s.tx4,
            tx5: s.tx5,
            gk: s.gk,
            ck: s.ck,
            hk1Avg: s.hk1Avg,
          },
          starter.term
        );
        db.gradebookStudents!.push({
          id: `gb_st_${Date.now().toString(36)}_${idx}`,
          gradebookClassId: clsId,
          studentCode: s.code,
          fullName: s.name,
          tx1: s.tx1,
          tx2: s.tx2,
          tx3: s.tx3,
          tx4: s.tx4,
          tx5: s.tx5,
          gk: s.gk,
          ck: s.ck,
          hk1Avg: s.hk1Avg,
          ...metrics,
          aiComment: s.comment,
          updatedAt: now,
        });
      });

      if (!db.gradebookSeededTeachers.includes(teacherId)) {
        db.gradebookSeededTeachers.push(teacherId);
      }
      saveDb(db);
      mine = [starter];
    }
    return mine;
  };

  app.get('/api/gradebook/classes', requireTeacher, (req: AuthedRequest, res) => {
    const classes = ensureTeacherGradebookSeed(req.user!.id, req.user!.name);
    res.json({ classes });
  });

  app.post('/api/gradebook/classes', requireTeacher, async (req: AuthedRequest, res) => {
    const { className, subjectName, schoolYear, term } = req.body as {
      className?: string;
      subjectName?: string;
      schoolYear?: string;
      term?: GradebookTerm;
    };
    const cleanClass = (className ?? '').trim().slice(0, 40);
    if (!cleanClass) {
      res.status(400).json({ error: 'Vui lòng nhập tên lớp giảng dạy (VD: 12A1, 11A3).' });
      return;
    }
    const safeTerm: GradebookTerm = term === 'HK1' || term === 'HK2' || term === 'CN' ? term : 'HK2';
    const db = getDb();
    db.gradebookClasses = db.gradebookClasses ?? [];
    db.gradebookSeededTeachers = db.gradebookSeededTeachers ?? [];
    const created: SubjectGradebookClass = {
      id: `gb_cls_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      className: cleanClass,
      subjectName: (subjectName ?? 'Toán').trim().slice(0, 60) || 'Toán',
      schoolYear: (schoolYear ?? '2025-2026').trim().slice(0, 32) || '2025-2026',
      term: safeTerm,
      teacherId: req.user!.id,
      teacherName: req.user!.name,
      createdAt: new Date().toISOString(),
    };
    db.gradebookClasses.push(created);
    if (!db.gradebookSeededTeachers.includes(req.user!.id)) {
      db.gradebookSeededTeachers.push(req.user!.id);
    }
    saveDb(db);
    if (IS_VERCEL) await flushAutoSyncNow(db);
    res.status(201).json({ gradebookClass: created });
  });

  app.patch('/api/gradebook/classes/:classId', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.gradebookClasses = db.gradebookClasses ?? [];
    db.gradebookStudents = db.gradebookStudents ?? [];
    const cls = db.gradebookClasses.find(
      (c) => c.id === req.params.classId && c.teacherId === req.user!.id
    );
    if (!cls) {
      res.status(404).json({ error: 'Không tìm thấy lớp sổ điểm của thầy/cô.' });
      return;
    }
    const body = req.body as Partial<Pick<SubjectGradebookClass, 'className' | 'subjectName' | 'schoolYear' | 'term'>>;
    if (body.className?.trim()) cls.className = body.className.trim().slice(0, 40);
    if (body.subjectName?.trim()) cls.subjectName = body.subjectName.trim().slice(0, 60);
    if (body.schoolYear?.trim()) cls.schoolYear = body.schoolYear.trim().slice(0, 32);
    if (body.term === 'HK1' || body.term === 'HK2' || body.term === 'CN') {
      cls.term = body.term;
      // Recompute ratings for all students in this class when switching term mode
      db.gradebookStudents
        .filter((s) => s.gradebookClassId === cls.id)
        .forEach((st) => {
          const metrics = computeGradebookMetrics(st, cls.term);
          st.termAvg = metrics.termAvg;
          st.yearAvg = metrics.yearAvg;
          st.rating = metrics.rating;
        });
    }
    saveDb(db);
    if (IS_VERCEL) await flushAutoSyncNow(db);
    res.json({ gradebookClass: cls });
  });

  app.delete('/api/gradebook/classes/:classId', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.gradebookClasses = db.gradebookClasses ?? [];
    db.gradebookStudents = db.gradebookStudents ?? [];
    const cls = db.gradebookClasses.find(
      (c) => c.id === req.params.classId && c.teacherId === req.user!.id
    );
    if (!cls) {
      res.status(404).json({ error: 'Không tìm thấy lớp sổ điểm của thầy/cô.' });
      return;
    }
    db.gradebookClasses = db.gradebookClasses.filter((c) => c.id !== cls.id);
    db.gradebookStudents = db.gradebookStudents.filter((s) => s.gradebookClassId !== cls.id);
    db.gradebookSeededTeachers = db.gradebookSeededTeachers ?? [];
    if (!db.gradebookSeededTeachers.includes(req.user!.id)) {
      db.gradebookSeededTeachers.push(req.user!.id);
    }
    saveDb(db);
    if (IS_VERCEL) await flushAutoSyncNow(db);
    res.json({ ok: true });
  });

  app.get('/api/gradebook/classes/:classId/students', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.gradebookClasses = db.gradebookClasses ?? [];
    db.gradebookStudents = db.gradebookStudents ?? [];
    let cls = db.gradebookClasses.find(
      (c) => c.id === req.params.classId && c.teacherId === req.user!.id
    );
    if (!cls && IS_VERCEL) {
      await ensureVercelSupabaseHydrated(true);
      const freshDb = getDb();
      cls = (freshDb.gradebookClasses ?? []).find(
        (c) => c.id === req.params.classId && c.teacherId === req.user!.id
      );
    }
    if (!cls) {
      res.status(404).json({ error: 'Không tìm thấy lớp sổ điểm của thầy/cô.' });
      return;
    }
    const students = (getDb().gradebookStudents ?? [])
      .filter((s) => s.gradebookClassId === cls!.id)
      .map((s) => ({ ...s, tx5: s.tx5 ?? null }));
    res.json({ students });
  });

  app.post('/api/gradebook/classes/:classId/students', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.gradebookClasses = db.gradebookClasses ?? [];
    db.gradebookStudents = db.gradebookStudents ?? [];
    const body = req.body as Partial<SubjectGradebookStudent> & {
      classMeta?: Partial<Pick<SubjectGradebookClass, 'className' | 'subjectName' | 'schoolYear' | 'term'>>;
    };
    let cls = db.gradebookClasses.find(
      (c) => c.id === req.params.classId && c.teacherId === req.user!.id
    );
    if (!cls && IS_VERCEL) {
      await ensureVercelSupabaseHydrated(true);
      cls = (getDb().gradebookClasses ?? []).find(
        (c) => c.id === req.params.classId && c.teacherId === req.user!.id
      );
    }
    if (!cls && body.classMeta && /^[a-zA-Z0-9_-]{3,128}$/.test(req.params.classId)) {
      const safeTerm: GradebookTerm =
        body.classMeta.term === 'HK1' || body.classMeta.term === 'HK2' || body.classMeta.term === 'CN'
          ? body.classMeta.term
          : 'HK2';
      cls = {
        id: req.params.classId,
        className: (body.classMeta.className ?? '12A1').trim().slice(0, 40) || '12A1',
        subjectName: (body.classMeta.subjectName ?? 'Toán').trim().slice(0, 60) || 'Toán',
        schoolYear: (body.classMeta.schoolYear ?? '2025-2026').trim().slice(0, 32) || '2025-2026',
        term: safeTerm,
        teacherId: req.user!.id,
        teacherName: req.user!.name,
        createdAt: new Date().toISOString(),
      };
      getDb().gradebookClasses!.push(cls);
    }
    if (!cls) {
      res.status(404).json({ error: 'Không tìm thấy lớp sổ điểm của thầy/cô.' });
      return;
    }
    const activeDb = getDb();
    activeDb.gradebookStudents = activeDb.gradebookStudents ?? [];
    const fullName = (body.fullName ?? '').trim().slice(0, 120);
    if (!fullName) {
      res.status(400).json({ error: 'Vui lòng nhập họ và tên học sinh.' });
      return;
    }
    const scores = {
      tx1: normalizeScoreInput(body.tx1),
      tx2: normalizeScoreInput(body.tx2),
      tx3: normalizeScoreInput(body.tx3),
      tx4: normalizeScoreInput(body.tx4),
      tx5: normalizeScoreInput(body.tx5),
      gk: normalizeScoreInput(body.gk),
      ck: normalizeScoreInput(body.ck),
      hk1Avg: normalizeScoreInput(body.hk1Avg),
    };
    const metrics = computeGradebookMetrics(scores, cls.term);
    const created: SubjectGradebookStudent = {
      id: `gb_st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      gradebookClassId: cls.id,
      studentCode: (body.studentCode ?? '').trim().slice(0, 32),
      fullName,
      ...scores,
      ...metrics,
      aiComment: (body.aiComment ?? '').trim().slice(0, 800),
      updatedAt: new Date().toISOString(),
    };
    activeDb.gradebookStudents.push(created);
    saveDb(activeDb);
    if (IS_VERCEL) await flushAutoSyncNow(activeDb);
    res.status(201).json({ student: created });
  });

  app.post('/api/gradebook/classes/:classId/students/batch', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.gradebookClasses = db.gradebookClasses ?? [];
    db.gradebookStudents = db.gradebookStudents ?? [];
    const { students, replaceExisting, classMeta } = req.body as {
      students?: Array<Partial<SubjectGradebookStudent>>;
      replaceExisting?: boolean;
      classMeta?: Partial<Pick<SubjectGradebookClass, 'className' | 'subjectName' | 'schoolYear' | 'term'>>;
    };
    let cls = db.gradebookClasses.find(
      (c) => c.id === req.params.classId && c.teacherId === req.user!.id
    );
    if (!cls && IS_VERCEL) {
      await ensureVercelSupabaseHydrated(true);
      cls = (getDb().gradebookClasses ?? []).find(
        (c) => c.id === req.params.classId && c.teacherId === req.user!.id
      );
    }
    if (!cls && classMeta && /^[a-zA-Z0-9_-]{3,128}$/.test(req.params.classId)) {
      const safeTerm: GradebookTerm =
        classMeta.term === 'HK1' || classMeta.term === 'HK2' || classMeta.term === 'CN'
          ? classMeta.term
          : 'HK2';
      cls = {
        id: req.params.classId,
        className: (classMeta.className ?? '12A1').trim().slice(0, 40) || '12A1',
        subjectName: (classMeta.subjectName ?? 'Toán').trim().slice(0, 60) || 'Toán',
        schoolYear: (classMeta.schoolYear ?? '2025-2026').trim().slice(0, 32) || '2025-2026',
        term: safeTerm,
        teacherId: req.user!.id,
        teacherName: req.user!.name,
        createdAt: new Date().toISOString(),
      };
      getDb().gradebookClasses!.push(cls);
    }
    if (!cls) {
      res.status(404).json({ error: 'Không tìm thấy lớp sổ điểm của thầy/cô.' });
      return;
    }
    if (!Array.isArray(students) || students.length === 0) {
      res.status(400).json({ error: 'Danh sách nhập vào không có học sinh hợp lệ.' });
      return;
    }
    const activeDb = getDb();
    activeDb.gradebookStudents = activeDb.gradebookStudents ?? [];
    if (replaceExisting) {
      activeDb.gradebookStudents = activeDb.gradebookStudents.filter((s) => s.gradebookClassId !== cls!.id);
    }
    const now = new Date().toISOString();
    const added: SubjectGradebookStudent[] = [];
    students.slice(0, 150).forEach((item, idx) => {
      const fullName = (item.fullName ?? '').trim().slice(0, 120);
      if (!fullName) return;
      const scores = {
        tx1: normalizeScoreInput(item.tx1),
        tx2: normalizeScoreInput(item.tx2),
        tx3: normalizeScoreInput(item.tx3),
        tx4: normalizeScoreInput(item.tx4),
        tx5: normalizeScoreInput(item.tx5),
        gk: normalizeScoreInput(item.gk),
        ck: normalizeScoreInput(item.ck),
        hk1Avg: normalizeScoreInput(item.hk1Avg),
      };
      const metrics = computeGradebookMetrics(scores, cls!.term);
      const st: SubjectGradebookStudent = {
        id: `gb_st_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        gradebookClassId: cls!.id,
        studentCode: (item.studentCode ?? '').trim().slice(0, 32),
        fullName,
        ...scores,
        ...metrics,
        aiComment: (item.aiComment ?? '').trim().slice(0, 800),
        updatedAt: now,
      };
      activeDb.gradebookStudents!.push(st);
      added.push(st);
    });
    saveDb(activeDb);
    if (IS_VERCEL) await flushAutoSyncNow(activeDb);
    res.status(201).json({ addedCount: added.length, students: added });
  });

  app.patch('/api/gradebook/students/:studentId', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.gradebookClasses = db.gradebookClasses ?? [];
    db.gradebookStudents = db.gradebookStudents ?? [];
    const st = db.gradebookStudents.find((s) => s.id === req.params.studentId);
    if (!st) {
      res.status(404).json({ error: 'Không tìm thấy học sinh trong sổ điểm.' });
      return;
    }
    const cls = db.gradebookClasses.find(
      (c) => c.id === st.gradebookClassId && c.teacherId === req.user!.id
    );
    if (!cls) {
      res.status(403).json({ error: 'Thầy/cô không có quyền chỉnh sửa sổ điểm này.' });
      return;
    }
    const body = req.body as Partial<SubjectGradebookStudent>;
    if (body.fullName !== undefined && body.fullName.trim()) {
      st.fullName = body.fullName.trim().slice(0, 120);
    }
    if (body.studentCode !== undefined) {
      st.studentCode = String(body.studentCode).trim().slice(0, 32);
    }
    if ('tx1' in body) st.tx1 = normalizeScoreInput(body.tx1);
    if ('tx2' in body) st.tx2 = normalizeScoreInput(body.tx2);
    if ('tx3' in body) st.tx3 = normalizeScoreInput(body.tx3);
    if ('tx4' in body) st.tx4 = normalizeScoreInput(body.tx4);
    if ('tx5' in body) st.tx5 = normalizeScoreInput(body.tx5);
    if (st.tx5 === undefined) st.tx5 = null;
    if ('gk' in body) st.gk = normalizeScoreInput(body.gk);
    if ('ck' in body) st.ck = normalizeScoreInput(body.ck);
    if ('hk1Avg' in body) st.hk1Avg = normalizeScoreInput(body.hk1Avg);
    if (body.aiComment !== undefined) {
      st.aiComment = String(body.aiComment).trim().slice(0, 800);
    }

    const metrics = computeGradebookMetrics(st, cls.term);
    st.termAvg = metrics.termAvg;
    st.yearAvg = metrics.yearAvg;
    st.rating = metrics.rating;
    st.updatedAt = new Date().toISOString();
    saveDb(db);
    if (IS_VERCEL) await flushAutoSyncNow(db);
    res.json({ student: st });
  });

  app.delete('/api/gradebook/students/:studentId', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.gradebookClasses = db.gradebookClasses ?? [];
    db.gradebookStudents = db.gradebookStudents ?? [];
    const st = db.gradebookStudents.find((s) => s.id === req.params.studentId);
    if (!st) {
      res.status(404).json({ error: 'Không tìm thấy học sinh.' });
      return;
    }
    const cls = db.gradebookClasses.find(
      (c) => c.id === st.gradebookClassId && c.teacherId === req.user!.id
    );
    if (!cls) {
      res.status(403).json({ error: 'Thầy/cô không có quyền xóa học sinh ở lớp này.' });
      return;
    }
    db.gradebookStudents = db.gradebookStudents.filter((s) => s.id !== st.id);
    saveDb(db);
    if (IS_VERCEL) await flushAutoSyncNow(db);
    res.json({ ok: true });
  });

  app.post('/api/gradebook/classes/:classId/ai-comments', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { studentIds, style, overwriteExisting, classMeta, students: bodyStudents } = req.body as {
        studentIds?: string[];
        style?: GradebookCommentStyle;
        overwriteExisting?: boolean;
        classMeta?: Partial<SubjectGradebookClass>;
        students?: SubjectGradebookStudent[];
      };

      const db = getDb();
      db.gradebookClasses = db.gradebookClasses ?? [];
      db.gradebookStudents = db.gradebookStudents ?? [];
      const dbCls = db.gradebookClasses.find(
        (c) => c.id === req.params.classId && c.teacherId === req.user!.id
      );

      const resolvedCls: SubjectGradebookClass | null = dbCls
        ? dbCls
        : classMeta && Array.isArray(bodyStudents)
          ? {
              id: req.params.classId,
              className: (classMeta.className ?? '12A1').trim().slice(0, 40) || '12A1',
              subjectName: (classMeta.subjectName ?? 'Toán').trim().slice(0, 60) || 'Toán',
              schoolYear: (classMeta.schoolYear ?? '2025-2026').trim().slice(0, 32) || '2025-2026',
              term:
                classMeta.term === 'HK1' || classMeta.term === 'HK2' || classMeta.term === 'CN'
                  ? classMeta.term
                  : 'HK2',
              teacherId: req.user!.id,
              teacherName: req.user!.name,
              createdAt: classMeta.createdAt || new Date().toISOString(),
            }
          : null;

      if (!resolvedCls) {
        res.status(404).json({ error: 'Không tìm thấy lớp sổ điểm của thầy/cô.' });
        return;
      }

      const safeStyle: GradebookCommentStyle =
        style === 'detailed_encouraging' || style === 'competency_2018'
          ? style
          : 'concise_vnedu';

      const sourceStudents: SubjectGradebookStudent[] = Array.isArray(bodyStudents)
        ? bodyStudents.map((s) => ({
            ...s,
            gradebookClassId: resolvedCls.id,
            tx1: normalizeScoreInput(s.tx1),
            tx2: normalizeScoreInput(s.tx2),
            tx3: normalizeScoreInput(s.tx3),
            tx4: normalizeScoreInput(s.tx4),
            tx5: normalizeScoreInput(s.tx5),
            gk: normalizeScoreInput(s.gk),
            ck: normalizeScoreInput(s.ck),
            hk1Avg: normalizeScoreInput(s.hk1Avg),
            aiComment: String(s.aiComment ?? ''),
          }))
        : db.gradebookStudents.filter((s) => s.gradebookClassId === resolvedCls.id);

      const targeted = sourceStudents.filter((st) => {
        if (Array.isArray(studentIds) && studentIds.length > 0 && !studentIds.includes(st.id)) {
          return false;
        }
        const metrics = computeGradebookMetrics(st, resolvedCls.term);
        st.termAvg = metrics.termAvg;
        st.yearAvg = metrics.yearAvg;
        st.rating = metrics.rating;

        const effectiveAvg = resolvedCls.term === 'CN' ? st.yearAvg ?? st.termAvg : st.termAvg;
        if (effectiveAvg === null || !st.rating) return false;

        if (!overwriteExisting && (!studentIds || studentIds.length === 0) && st.aiComment.trim()) {
          return false;
        }
        return true;
      });

      if (targeted.length === 0) {
        res.status(400).json({
          error:
            'Chưa có học sinh nào đủ điểm thành phần (ít nhất 1 điểm TX + GK + CK) cần viết nhận xét.',
        });
        return;
      }

      const existingCommentsSample = Array.isArray(req.body?.existingCommentsSample)
        ? (req.body.existingCommentsSample as unknown[])
            .map((v) => String(v ?? '').trim().slice(0, 140))
            .filter(Boolean)
            .slice(0, 16)
        : undefined;

      const aiMap = await generateGradebookCommentsAI({
        className: resolvedCls.className,
        subjectName: resolvedCls.subjectName,
        term: resolvedCls.term,
        style: safeStyle,
        existingCommentsSample,
        students: targeted.map((st) => ({
          id: st.id,
          fullName: st.fullName,
          txScores: [st.tx1, st.tx2, st.tx3, st.tx4, st.tx5].filter(
            (v): v is number => typeof v === 'number' && Number.isFinite(v)
          ),
          gk: st.gk,
          ck: st.ck,
          hk1Avg: st.hk1Avg,
          finalAvg: (resolvedCls.term === 'CN' ? st.yearAvg ?? st.termAvg : st.termAvg) ?? 0,
          rating: st.rating ?? 'Đạt',
        })),
      });

      const now = new Date().toISOString();
      const updatedStudents: SubjectGradebookStudent[] = [];
      for (const st of targeted) {
        if (aiMap[st.id]) {
          st.aiComment = aiMap[st.id];
          st.updatedAt = now;
          updatedStudents.push(st);
          if (dbCls) {
            const dbSt = db.gradebookStudents.find((d) => d.id === st.id);
            if (dbSt) {
              dbSt.termAvg = st.termAvg;
              dbSt.yearAvg = st.yearAvg;
              dbSt.rating = st.rating;
              dbSt.aiComment = st.aiComment;
              dbSt.updatedAt = now;
            }
          }
        }
      }
      if (dbCls && updatedStudents.length > 0) {
        saveDb(db);
        if (IS_VERCEL) await flushAutoSyncNow(db);
      }

      res.json({
        generatedCount: updatedStudents.length,
        updatedStudents,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi AI viết nhận xét sổ điểm.',
      });
    }
  });

  app.post('/api/gradebook/parse-excel', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { fileName, contentBase64 } = req.body as {
        fileName?: string;
        contentBase64?: string;
      };
      if (!fileName || !contentBase64) {
        res.status(400).json({ error: 'Vui lòng chọn tệp Excel (.xlsx).' });
        return;
      }
      if (fileName.toLowerCase().endsWith('.xls') && !fileName.toLowerCase().endsWith('.xlsx')) {
        res.status(400).json({
          error: 'Vui lòng lưu tệp dưới dạng ".xlsx" trong Excel trước khi tải lên.',
        });
        return;
      }
      const rows = await parseGradebookExcelFile(contentBase64);
      res.json({ rows });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Không thể đọc tệp Excel bảng điểm.',
      });
    }
  });

  app.post('/api/gradebook/classes/:classId/export-excel', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const { classMeta, students: bodyStudents } = (req.body || {}) as {
        classMeta?: Partial<SubjectGradebookClass>;
        students?: SubjectGradebookStudent[];
      };
      const db = getDb();
      db.gradebookClasses = db.gradebookClasses ?? [];
      db.gradebookStudents = db.gradebookStudents ?? [];
      const dbCls = db.gradebookClasses.find(
        (c) => c.id === req.params.classId && c.teacherId === req.user!.id
      );

      const cls: SubjectGradebookClass | null = dbCls
        ? dbCls
        : classMeta && Array.isArray(bodyStudents)
          ? {
              id: req.params.classId,
              className: (classMeta.className ?? '12A1').trim().slice(0, 40) || '12A1',
              subjectName: (classMeta.subjectName ?? 'Toán').trim().slice(0, 60) || 'Toán',
              schoolYear: (classMeta.schoolYear ?? '2025-2026').trim().slice(0, 32) || '2025-2026',
              term:
                classMeta.term === 'HK1' || classMeta.term === 'HK2' || classMeta.term === 'CN'
                  ? classMeta.term
                  : 'HK2',
              teacherId: req.user!.id,
              teacherName: classMeta.teacherName || req.user!.name,
              createdAt: classMeta.createdAt || new Date().toISOString(),
            }
          : null;

      if (!cls) {
        res.status(404).json({ error: 'Không tìm thấy lớp sổ điểm của thầy/cô.' });
        return;
      }
      const rawStudents = Array.isArray(bodyStudents)
        ? bodyStudents
        : db.gradebookStudents.filter((s) => s.gradebookClassId === cls.id);
      const students = rawStudents.map((s) => {
        const metrics = computeGradebookMetrics(s, cls.term);
        return {
          ...s,
          tx5: s.tx5 ?? null,
          termAvg: s.termAvg ?? metrics.termAvg,
          yearAvg: s.yearAvg ?? metrics.yearAvg,
          rating: s.rating ?? metrics.rating,
        };
      });
      const buffer = await exportSubjectGradebookExcel({
        cls,
        students,
        term: cls.term,
      });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SoDiem-GVBM-${cls.className.replace(/[^a-zA-Z0-9_-]/g, '')}-${cls.term}.xlsx"`
      );
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi xuất tệp Excel sổ điểm GVBM.',
      });
    }
  });

  // ==========================================
  // 7C. ONLINE EXAM ROOMS (PHÒNG THI TRỰC TUYẾN)
  // ==========================================
  app.get('/api/exam-rooms', async (req: AuthedRequest, res) => {
    const db = getDb();
    db.onlineExamRooms = db.onlineExamRooms ?? [];
    db.onlineExamAttempts = db.onlineExamAttempts ?? [];
    const remote = await fetchOnlineExamDataFromSupabase();
    if (remote) {
      const roomsMap = new Map<string, OnlineExamRoom>();
      for (const r of db.onlineExamRooms) roomsMap.set(r.id, r);
      for (const r of remote.rooms) roomsMap.set(r.id, r);
      const attemptsMap = new Map<string, OnlineExamAttempt>();
      for (const a of db.onlineExamAttempts) attemptsMap.set(a.id, a);
      for (const a of remote.attempts) attemptsMap.set(a.id, a);
      db.onlineExamRooms = Array.from(roomsMap.values());
      db.onlineExamAttempts = Array.from(attemptsMap.values());
      saveDbLocalOnly(db);
    }
    const uid = req.user?.id;
    const isTeacherUser = req.user?.role === 'teacher';

    const rooms = db.onlineExamRooms.map((room) => {
      const roomAttempts = db.onlineExamAttempts!.filter((a) => a.roomId === room.id);
      const myAttempts = uid
        ? roomAttempts
            .filter((a) => a.studentId === uid)
            .sort((a, b) => a.attemptNumber - b.attemptNumber)
        : [];
      return {
        ...room,
        attemptCount: roomAttempts.length,
        uniqueStudentCount: new Set(roomAttempts.map((a) => a.studentId)).size,
        myAttempts,
        ...(isTeacherUser ? { attempts: roomAttempts } : {}),
      };
    });

    res.json({ rooms });
  });

  const sanitizeSnapshotQuestions = (
    raw: unknown,
    fallbackCreatorId: string,
    fallbackCreatorName: string
  ): Question[] => {
    if (!Array.isArray(raw)) return [];
    const safeList: Question[] = [];
    for (const item of raw.slice(0, 120)) {
      if (!item || typeof item !== 'object') continue;
      const q = item as Partial<Question>;
      const id = typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 128) : '';
      const content = typeof q.content === 'string' ? q.content.slice(0, 6000) : '';
      if (!id || !content) continue;
      const qType: Question['questionType'] =
        q.questionType === 'true_false' ||
        q.questionType === 'short_answer' ||
        q.questionType === 'essay'
          ? q.questionType
          : 'mcq';
      const grade: GradeLevel = q.grade === '10' || q.grade === '11' ? q.grade : '12';
      const difficulty: Question['difficulty'] =
        q.difficulty === 'Nhận biết' ||
        q.difficulty === 'Thông hiểu' ||
        q.difficulty === 'Vận dụng' ||
        q.difficulty === 'Vận dụng cao'
          ? q.difficulty
          : 'Thông hiểu';
      const opts = Array.isArray(q.options) ? q.options : ['', '', '', ''];
      const options: [string, string, string, string] = [
        String(opts[0] ?? '').slice(0, 1500),
        String(opts[1] ?? '').slice(0, 1500),
        String(opts[2] ?? '').slice(0, 1500),
        String(opts[3] ?? '').slice(0, 1500),
      ];
      const safeQ: Question = {
        id,
        grade,
        chapter: String(q.chapter || 'Chuyên đề Toán THPT').slice(0, 200),
        topic: String(q.topic || 'Tổng hợp').slice(0, 200),
        difficulty,
        questionType: qType,
        content,
        options,
        correctIndex: Math.min(Math.max(Math.round(Number(q.correctIndex ?? 0)), 0), 3),
        explanation: String(q.explanation || '').slice(0, 6000),
        createdBy: typeof q.createdBy === 'string' && q.createdBy ? q.createdBy.slice(0, 128) : fallbackCreatorId,
        createdByName:
          typeof q.createdByName === 'string' && q.createdByName
            ? q.createdByName.slice(0, 120)
            : fallbackCreatorName,
        createdAt:
          typeof q.createdAt === 'string' && !Number.isNaN(Date.parse(q.createdAt))
            ? q.createdAt
            : new Date().toISOString(),
      };
      if (q.source) safeQ.source = String(q.source).slice(0, 160);
      if (qType === 'true_false' && Array.isArray(q.trueFalseItems) && q.trueFalseItems.length >= 4) {
        safeQ.trueFalseItems = [
          { text: String(q.trueFalseItems[0]?.text || '').slice(0, 1000), isTrue: Boolean(q.trueFalseItems[0]?.isTrue) },
          { text: String(q.trueFalseItems[1]?.text || '').slice(0, 1000), isTrue: Boolean(q.trueFalseItems[1]?.isTrue) },
          { text: String(q.trueFalseItems[2]?.text || '').slice(0, 1000), isTrue: Boolean(q.trueFalseItems[2]?.isTrue) },
          { text: String(q.trueFalseItems[3]?.text || '').slice(0, 1000), isTrue: Boolean(q.trueFalseItems[3]?.isTrue) },
        ];
      }
      if (qType === 'short_answer' && typeof q.shortAnswer === 'string') {
        safeQ.shortAnswer = q.shortAnswer.slice(0, 160);
      }
      if (typeof q.points === 'number' && Number.isFinite(q.points) && q.points >= 0 && q.points <= 10) {
        safeQ.points = Number(q.points.toFixed(2));
      }
      if (q.visualSpec && typeof q.visualSpec === 'object' && q.visualSpec.kind) {
        safeQ.visualSpec = q.visualSpec;
      }
      if (
        typeof q.imageDataUrl === 'string' &&
        (q.imageDataUrl.startsWith('data:image/') || q.imageDataUrl.startsWith('https://')) &&
        q.imageDataUrl.length <= 350_000
      ) {
        safeQ.imageDataUrl = q.imageDataUrl;
      }
      if (q.solutionVisualSpec && typeof q.solutionVisualSpec === 'object' && q.solutionVisualSpec.kind) {
        safeQ.solutionVisualSpec = q.solutionVisualSpec;
      }
      if (
        typeof q.solutionImageDataUrl === 'string' &&
        (q.solutionImageDataUrl.startsWith('data:image/') ||
          q.solutionImageDataUrl.startsWith('https://')) &&
        q.solutionImageDataUrl.length <= 350_000
      ) {
        safeQ.solutionImageDataUrl = q.solutionImageDataUrl;
      }
      safeList.push(safeQ);
    }
    return safeList;
  };

  app.post('/api/exam-rooms', requireTeacher, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as Partial<OnlineExamRoom> & { questionsSnapshot?: unknown };
    const db = getDb();
    db.onlineExamRooms = db.onlineExamRooms ?? [];

    const title = String(body.title || '').trim().slice(0, 240);
    const questionIds = Array.isArray(body.questionIds)
      ? body.questionIds.map(String).filter(Boolean).slice(0, 100)
      : [];
    if (!title || questionIds.length === 0) {
      res.status(400).json({ error: 'Vui lòng nhập tên phòng thi và chọn đề thi có câu hỏi.' });
      return;
    }

    const category: OnlineExamCategory =
      body.category === 'quick_test' || body.category === 'midterm_final' || body.category === 'thpt_qg'
        ? body.category
        : 'midterm_final';
    const mode: OnlineExamMode = body.mode === 'exam' ? 'exam' : 'practice';
    const status: OnlineExamRoomStatus =
      body.status === 'waiting' || body.status === 'closed' ? body.status : 'open';
    const grade: GradeLevel = body.grade === '10' || body.grade === '11' ? body.grade : '12';
    const durationMinutes = Math.min(240, Math.max(5, Math.round(Number(body.durationMinutes) || 20)));

    const requestedId =
      typeof body.id === 'string' && /^[a-zA-Z0-9_-]{4,128}$/.test(body.id)
        ? body.id
        : `room_${crypto.randomBytes(5).toString('hex')}`;

    const room: OnlineExamRoom = {
      id: requestedId,
      title,
      category,
      mode,
      grade,
      targetClass: String(body.targetClass || 'Tất cả').trim().slice(0, 40) || 'Tất cả',
      termLabel: String(body.termLabel || 'Ôn thi').trim().slice(0, 80) || 'Ôn thi',
      examId: String(body.examId || `exam_${crypto.randomBytes(4).toString('hex')}`).slice(0, 128),
      examTitle: String(body.examTitle || title).trim().slice(0, 240),
      questionIds,
      durationMinutes,
      accessCode: String(body.accessCode || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 16),
      shuffleQuestions: Boolean(body.shuffleQuestions),
      shuffleOptions: Boolean(body.shuffleOptions),
      allowRetake: Boolean(body.allowRetake),
      showSolutionsAfterSubmit: body.showSolutionsAfterSubmit !== false,
      detectTabSwitch: Boolean(body.detectTabSwitch),
      status,
      scheduledStartAt: body.scheduledStartAt ? String(body.scheduledStartAt).slice(0, 40) : undefined,
      scheduledEndAt: body.scheduledEndAt ? String(body.scheduledEndAt).slice(0, 40) : undefined,
      startedAt:
        typeof body.startedAt === 'string' && body.startedAt
          ? body.startedAt.slice(0, 40)
          : status === 'open'
            ? new Date().toISOString()
            : undefined,
      instructions: String(body.instructions || '').trim().slice(0, 1000),
      createdBy:
        typeof body.createdBy === 'string' && /^[a-zA-Z0-9_-]{3,128}$/.test(body.createdBy)
          ? body.createdBy
          : req.user!.id,
      createdByName: String(body.createdByName || req.user!.name).trim().slice(0, 120),
      createdAt:
        typeof body.createdAt === 'string' && !Number.isNaN(Date.parse(body.createdAt))
          ? body.createdAt
          : new Date().toISOString(),
    };

    const existingIdx = db.onlineExamRooms.findIndex((r) => r.id === room.id);
    if (existingIdx >= 0) {
      db.onlineExamRooms[existingIdx] = room;
    } else {
      db.onlineExamRooms.unshift(room);
    }
    await syncOnlineExamMutationToSupabase(db, { upsertRoom: room });

    const sanitizedSnapshot = sanitizeSnapshotQuestions(
      body.questionsSnapshot,
      req.user!.id,
      req.user!.name
    );
    if (sanitizedSnapshot.length > 0) {
      db.onlineExamRoomQuestions = db.onlineExamRoomQuestions ?? {};
      db.onlineExamRoomQuestions[room.id] = sanitizedSnapshot;
      await saveOnlineExamRoomQuestionsToSupabase(room.id, sanitizedSnapshot);
    }

    saveDbLocalOnly(db);
    res.status(201).json({ room, snapshotSavedCount: sanitizedSnapshot.length });
  });

  app.post('/api/exam-rooms/sync-batch', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const body = (req.body || {}) as {
        rooms?: unknown;
        attempts?: unknown;
      };
      const db = getDb();
      db.onlineExamRooms = db.onlineExamRooms ?? [];
      db.onlineExamAttempts = db.onlineExamAttempts ?? [];

      const admin = isAdminUser(req.user);
      const safeRooms: OnlineExamRoom[] = [];
      const rawRooms = Array.isArray(body.rooms) ? body.rooms.slice(0, 60) : [];
      for (const item of rawRooms) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Partial<OnlineExamRoom>;
        const id = typeof r.id === 'string' && /^[a-zA-Z0-9_-]{3,128}$/.test(r.id) ? r.id : '';
        const title = String(r.title || '').trim().slice(0, 240);
        if (!id || !title) continue;
        const ownerId =
          typeof r.createdBy === 'string' && /^[a-zA-Z0-9_-]{3,128}$/.test(r.createdBy)
            ? r.createdBy
            : req.user!.id;
        if (!admin && ownerId !== req.user!.id) continue;

        const qIds = Array.isArray(r.questionIds)
          ? r.questionIds.map(String).filter(Boolean).slice(0, 120)
          : [];
        safeRooms.push({
          id,
          title,
          category:
            r.category === 'quick_test' || r.category === 'midterm_final' || r.category === 'thpt_qg'
              ? r.category
              : 'midterm_final',
          mode: r.mode === 'exam' ? 'exam' : 'practice',
          grade: r.grade === '10' || r.grade === '11' ? r.grade : '12',
          targetClass: String(r.targetClass || 'Tất cả').trim().slice(0, 40) || 'Tất cả',
          termLabel: String(r.termLabel || 'Ôn thi').trim().slice(0, 80) || 'Ôn thi',
          examId: String(r.examId || 'exam_synced').slice(0, 128),
          examTitle: String(r.examTitle || title).trim().slice(0, 240),
          questionIds: qIds,
          durationMinutes: Math.min(240, Math.max(5, Math.round(Number(r.durationMinutes) || 20))),
          accessCode: String(r.accessCode || '')
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9_-]/g, '')
            .slice(0, 16),
          shuffleQuestions: Boolean(r.shuffleQuestions),
          shuffleOptions: Boolean(r.shuffleOptions),
          allowRetake: Boolean(r.allowRetake),
          showSolutionsAfterSubmit: r.showSolutionsAfterSubmit !== false,
          detectTabSwitch: Boolean(r.detectTabSwitch),
          status: r.status === 'waiting' || r.status === 'closed' ? r.status : 'open',
          scheduledStartAt: r.scheduledStartAt ? String(r.scheduledStartAt).slice(0, 40) : undefined,
          scheduledEndAt: r.scheduledEndAt ? String(r.scheduledEndAt).slice(0, 40) : undefined,
          startedAt: r.startedAt ? String(r.startedAt).slice(0, 40) : undefined,
          instructions: String(r.instructions || '').trim().slice(0, 1000),
          createdBy: ownerId,
          createdByName: String(r.createdByName || req.user!.name).trim().slice(0, 120),
          createdAt:
            typeof r.createdAt === 'string' && !Number.isNaN(Date.parse(r.createdAt))
              ? r.createdAt
              : new Date().toISOString(),
        });
      }

      const safeAttempts: OnlineExamAttempt[] = [];
      const rawAttempts = Array.isArray(body.attempts) ? body.attempts.slice(0, 500) : [];
      for (const item of rawAttempts) {
        if (!item || typeof item !== 'object') continue;
        const a = item as Partial<OnlineExamAttempt>;
        const id = typeof a.id === 'string' && /^[a-zA-Z0-9_-]{3,160}$/.test(a.id) ? a.id : '';
        const roomId = typeof a.roomId === 'string' && /^[a-zA-Z0-9_-]{3,128}$/.test(a.roomId) ? a.roomId : '';
        if (!id || !roomId) continue;
        const ownerId = typeof a.roomOwnerId === 'string' ? a.roomOwnerId : req.user!.id;
        if (!admin && ownerId !== req.user!.id) continue;

        const safeNum = (v: unknown, fallback = 0) => {
          const n = Number(v);
          return Number.isFinite(n) ? n : fallback;
        };
        safeAttempts.push({
          id,
          roomId,
          roomOwnerId: ownerId,
          roomTitle: String(a.roomTitle || 'Phòng thi').trim().slice(0, 240),
          examId: String(a.examId || 'exam_synced').slice(0, 128),
          studentId: String(a.studentId || 'unknown').slice(0, 128),
          studentName: String(a.studentName || 'Học sinh').trim().slice(0, 120),
          studentClass: String(a.studentClass || '').trim().slice(0, 32),
          attemptNumber: Math.max(1, Math.min(200, Math.round(safeNum(a.attemptNumber, 1)))),
          answers: a.answers && typeof a.answers === 'object' ? a.answers : {},
          part1Score: Math.max(0, Math.min(100, safeNum(a.part1Score, 0))),
          part1Max: Math.max(0, Math.min(100, safeNum(a.part1Max, 0))),
          part2Score: Math.max(0, Math.min(100, safeNum(a.part2Score, 0))),
          part2Max: Math.max(0, Math.min(100, safeNum(a.part2Max, 0))),
          part3Score: Math.max(0, Math.min(100, safeNum(a.part3Score, 0))),
          part3Max: Math.max(0, Math.min(100, safeNum(a.part3Max, 0))),
          part4Score: Math.max(0, Math.min(100, safeNum(a.part4Score, 0))),
          part4Max: Math.max(0, Math.min(100, safeNum(a.part4Max, 0))),
          essayScores: a.essayScores && typeof a.essayScores === 'object' ? a.essayScores : {},
          essayFeedback: String(a.essayFeedback || '').slice(0, 2000),
          totalScore: Math.max(0, Math.min(100, safeNum(a.totalScore, 0))),
          maxTotalScore: Math.max(1, Math.min(100, safeNum(a.maxTotalScore, 10))),
          correctCount: Math.max(0, Math.round(safeNum(a.correctCount, 0))),
          totalQuestions: Math.max(1, Math.round(safeNum(a.totalQuestions, 1))),
          durationUsedSec: Math.max(0, Math.min(86400, Math.round(safeNum(a.durationUsedSec, 0)))),
          tabSwitchCount: Math.max(0, Math.min(500, Math.round(safeNum(a.tabSwitchCount, 0)))),
          autoSubmitted: Boolean(a.autoSubmitted),
          status: a.status === 'pending_grading' ? 'pending_grading' : 'graded',
          submittedAt:
            typeof a.submittedAt === 'string' && !Number.isNaN(Date.parse(a.submittedAt))
              ? a.submittedAt
              : new Date().toISOString(),
          gradedAt:
            typeof a.gradedAt === 'string' && !Number.isNaN(Date.parse(a.gradedAt))
              ? a.gradedAt
              : undefined,
        });
      }

      if (safeRooms.length === 0 && safeAttempts.length === 0) {
        res.json({ ok: true, roomsCount: db.onlineExamRooms.length, attemptsCount: db.onlineExamAttempts.length, saved: true });
        return;
      }

      const result = await syncOnlineExamBatchToSupabase(db, {
        rooms: safeRooms,
        attempts: safeAttempts,
      });
      saveDbLocalOnly(db);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể đồng bộ hàng loạt phòng thi lên Supabase.',
      });
    }
  });

  app.get('/api/exam-rooms/:roomId/questions', requireAuth, async (req: AuthedRequest, res) => {
    const roomId = String(req.params.roomId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(roomId)) {
      res.status(400).json({ error: 'Mã phòng thi không hợp lệ.' });
      return;
    }

    const db = getDb();
    db.onlineExamRooms = db.onlineExamRooms ?? [];
    db.onlineExamRoomQuestions = db.onlineExamRoomQuestions ?? {};

    const qIdsParam =
      typeof req.query.questionIds === 'string' && req.query.questionIds.trim()
        ? req.query.questionIds
            .split(',')
            .map((s) => s.trim())
            .filter((s) => /^[a-zA-Z0-9_-]{2,128}$/.test(s))
            .slice(0, 120)
        : [];
    const examIdParam =
      typeof req.query.examId === 'string' && /^[a-zA-Z0-9_-]{2,128}$/.test(req.query.examId.trim())
        ? req.query.examId.trim()
        : '';

    const localSnapshot = db.onlineExamRoomQuestions[roomId];
    if (Array.isArray(localSnapshot) && localSnapshot.length > 0) {
      res.json({ questions: localSnapshot, source: 'room_snapshot' });
      return;
    }

    let room = db.onlineExamRooms.find((r) => r.id === roomId);
    if (!room && IS_VERCEL) {
      const remote = await fetchOnlineExamDataFromSupabase();
      if (remote) {
        db.onlineExamRooms = remote.rooms;
        db.onlineExamAttempts = remote.attempts;
        room = db.onlineExamRooms.find((r) => r.id === roomId);
      }
    }

    const lookupQuestionIds =
      room?.questionIds && room.questionIds.length > 0 ? room.questionIds : qIdsParam;
    const lookupExamId = room?.examId || examIdParam;

    const qMap = new Map(db.questions.map((q) => [q.id, q]));
    if (lookupQuestionIds.length > 0) {
      const fromLocalBank = lookupQuestionIds
        .map((id) => qMap.get(id))
        .filter((q): q is Question => Boolean(q));
      if (fromLocalBank.length > 0 && fromLocalBank.length >= lookupQuestionIds.length) {
        res.json({ questions: fromLocalBank, source: 'local_bank' });
        return;
      }
    }

    const remoteQuestions = await fetchOnlineExamRoomQuestionsFromSupabase(
      roomId,
      lookupQuestionIds,
      lookupExamId
    );
    if (remoteQuestions.length > 0) {
      db.onlineExamRoomQuestions[roomId] = remoteQuestions;
      saveDbLocalOnly(db);
      res.json({ questions: remoteQuestions, source: 'supabase' });
      return;
    }

    // Partial local bank fallback if Supabase did not return anything
    if (lookupQuestionIds.length > 0) {
      const partial = lookupQuestionIds
        .map((id) => qMap.get(id))
        .filter((q): q is Question => Boolean(q));
      if (partial.length > 0) {
        res.json({ questions: partial, source: 'local_partial' });
        return;
      }
    }

    res.json({ questions: [], source: 'empty' });
  });

  app.post('/api/exam-rooms/:roomId/sync-questions', requireTeacher, async (req: AuthedRequest, res) => {
    const roomId = String(req.params.roomId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(roomId)) {
      res.status(400).json({ error: 'Mã phòng thi không hợp lệ.' });
      return;
    }

    const db = getDb();
    db.onlineExamRooms = db.onlineExamRooms ?? [];
    db.onlineExamRoomQuestions = db.onlineExamRoomQuestions ?? {};

    let room = db.onlineExamRooms.find((r) => r.id === roomId);
    if (!room && IS_VERCEL) {
      const remote = await fetchOnlineExamDataFromSupabase();
      if (remote) {
        db.onlineExamRooms = remote.rooms;
        db.onlineExamAttempts = remote.attempts;
        room = db.onlineExamRooms.find((r) => r.id === roomId);
      }
    }

    const isAdminUser = req.user!.email?.toLowerCase() === 'minhvu101@gmail.com';
    if (room && room.createdBy !== req.user!.id && !isAdminUser) {
      res.status(403).json({ error: 'Chỉ giáo viên tạo phòng mới có quyền đồng bộ câu hỏi.' });
      return;
    }

    const body = (req.body || {}) as { questions?: unknown };
    const sanitized = sanitizeSnapshotQuestions(body.questions, req.user!.id, req.user!.name);
    if (sanitized.length === 0) {
      res.status(400).json({ error: 'Không có câu hỏi hợp lệ để đồng bộ.' });
      return;
    }

    db.onlineExamRoomQuestions[roomId] = sanitized;
    const savedRemote = await saveOnlineExamRoomQuestionsToSupabase(roomId, sanitized);
    saveDbLocalOnly(db);
    res.json({ ok: true, count: sanitized.length, supabaseSynced: savedRemote });
  });

  app.patch('/api/exam-rooms/:roomId', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.onlineExamRooms = db.onlineExamRooms ?? [];
    if (IS_VERCEL) {
      const remote = await fetchOnlineExamDataFromSupabase();
      if (remote) {
        db.onlineExamRooms = remote.rooms;
        db.onlineExamAttempts = remote.attempts;
      }
    }
    const room = db.onlineExamRooms.find((r) => r.id === req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'Không tìm thấy phòng thi.' });
      return;
    }
    const isAdminUser = req.user!.email?.toLowerCase() === 'minhvu101@gmail.com';
    if (room.createdBy !== req.user!.id && !isAdminUser) {
      res.status(403).json({ error: 'Chỉ giáo viên tạo phòng mới có quyền điều chỉnh.' });
      return;
    }

    const patch = (req.body || {}) as Partial<OnlineExamRoom>;
    if (patch.title !== undefined) room.title = String(patch.title).trim().slice(0, 240) || room.title;
    if (patch.status === 'waiting' || patch.status === 'open' || patch.status === 'closed') {
      room.status = patch.status;
    }
    if (patch.startedAt !== undefined) room.startedAt = String(patch.startedAt).slice(0, 40);
    if (patch.durationMinutes !== undefined) {
      room.durationMinutes = Math.min(240, Math.max(5, Math.round(Number(patch.durationMinutes) || room.durationMinutes)));
    }
    if (patch.accessCode !== undefined) {
      room.accessCode = String(patch.accessCode).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
    }
    if (patch.allowRetake !== undefined) room.allowRetake = Boolean(patch.allowRetake);
    if (patch.showSolutionsAfterSubmit !== undefined) {
      room.showSolutionsAfterSubmit = Boolean(patch.showSolutionsAfterSubmit);
    }
    if (patch.detectTabSwitch !== undefined) room.detectTabSwitch = Boolean(patch.detectTabSwitch);
    if (patch.instructions !== undefined) room.instructions = String(patch.instructions).trim().slice(0, 1000);

    await syncOnlineExamMutationToSupabase(db, { upsertRoom: room });
    saveDbLocalOnly(db);
    res.json({ room });
  });

  app.delete('/api/exam-rooms/:roomId', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.onlineExamRooms = db.onlineExamRooms ?? [];
    db.onlineExamAttempts = db.onlineExamAttempts ?? [];
    if (IS_VERCEL) {
      const remote = await fetchOnlineExamDataFromSupabase();
      if (remote) {
        db.onlineExamRooms = remote.rooms;
        db.onlineExamAttempts = remote.attempts;
      }
    }
    const idx = db.onlineExamRooms.findIndex((r) => r.id === req.params.roomId);
    if (idx === -1) {
      res.status(404).json({ error: 'Không tìm thấy phòng thi.' });
      return;
    }
    const isAdminUser = req.user!.email?.toLowerCase() === 'minhvu101@gmail.com';
    if (db.onlineExamRooms[idx].createdBy !== req.user!.id && !isAdminUser) {
      res.status(403).json({ error: 'Chỉ giáo viên tạo phòng mới được xóa.' });
      return;
    }
    const [removed] = db.onlineExamRooms.splice(idx, 1);
    db.onlineExamAttempts = db.onlineExamAttempts.filter((a) => a.roomId !== removed.id);
    if (db.onlineExamRoomQuestions) {
      delete db.onlineExamRoomQuestions[removed.id];
    }
    await syncOnlineExamMutationToSupabase(db, { deleteRoomId: removed.id });
    await deleteOnlineExamRoomQuestionsFromSupabase(removed.id);
    saveDbLocalOnly(db);
    res.json({ ok: true });
  });

  app.get('/api/exam-rooms/:roomId/attempts', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.onlineExamAttempts = db.onlineExamAttempts ?? [];
    const remote = await fetchOnlineExamDataFromSupabase();
    if (remote) {
      const roomsMap = new Map<string, OnlineExamRoom>();
      for (const r of db.onlineExamRooms ?? []) roomsMap.set(r.id, r);
      for (const r of remote.rooms) roomsMap.set(r.id, r);
      const attemptsMap = new Map<string, OnlineExamAttempt>();
      for (const a of db.onlineExamAttempts) attemptsMap.set(a.id, a);
      for (const a of remote.attempts) attemptsMap.set(a.id, a);
      db.onlineExamRooms = Array.from(roomsMap.values());
      db.onlineExamAttempts = Array.from(attemptsMap.values());
      saveDbLocalOnly(db);
    }
    const roomId = req.params.roomId;
    const allForRoom = db.onlineExamAttempts.filter((a) => a.roomId === roomId);
    const filtered =
      req.user!.role === 'teacher'
        ? allForRoom
        : allForRoom.filter((a) => a.studentId === req.user!.id);
    res.json({ attempts: filtered, supabaseBacked: Boolean(remote) });
  });

  app.post('/api/exam-rooms/:roomId/attempts', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.onlineExamRooms = db.onlineExamRooms ?? [];
    db.onlineExamAttempts = db.onlineExamAttempts ?? [];
    if (IS_VERCEL) {
      const remote = await fetchOnlineExamDataFromSupabase();
      if (remote) {
        db.onlineExamRooms = remote.rooms;
        db.onlineExamAttempts = remote.attempts;
      }
    }

    const body = (req.body || {}) as {
      attemptId?: string;
      studentIdOverride?: string;
      answers?: Record<string, number | string | Array<boolean | null>>;
      essayAttachments?: Record<string, EssayAttachment[]>;
      durationUsedSec?: number;
      tabSwitchCount?: number;
      autoSubmitted?: boolean;
      studentClass?: string;
      roomSnapshot?: Partial<OnlineExamRoom>;
      gradedSnapshot?: {
        part1Score: number;
        part1Max: number;
        part2Score: number;
        part2Max: number;
        part3Score: number;
        part3Max: number;
        part4Score: number;
        part4Max: number;
        totalScore: number;
        maxTotalScore: number;
        correctCount: number;
        totalQuestions: number;
        status: 'pending_grading' | 'graded';
      };
    };

    let room = db.onlineExamRooms.find((r) => r.id === req.params.roomId);
    if (!room && body.roomSnapshot && body.roomSnapshot.title) {
      // Room was created in Firestore and not yet mirrored locally — synthesize safe local record so student submission never fails with 404
      const snap = body.roomSnapshot;
      room = {
        id: req.params.roomId,
        title: String(snap.title || 'Phòng thi trực tuyến').slice(0, 240),
        category:
          snap.category === 'quick_test' ||
          snap.category === 'midterm_final' ||
          snap.category === 'thpt_qg'
            ? snap.category
            : 'midterm_final',
        mode: snap.mode === 'exam' ? 'exam' : 'practice',
        grade: snap.grade === '10' || snap.grade === '11' ? snap.grade : '12',
        targetClass: String(snap.targetClass || 'Tất cả').slice(0, 40),
        termLabel: String(snap.termLabel || 'Ôn thi').slice(0, 80),
        examId: String(snap.examId || 'exam_cloud').slice(0, 128),
        examTitle: String(snap.examTitle || snap.title || 'Đề thi').slice(0, 240),
        questionIds: Array.isArray(snap.questionIds)
          ? snap.questionIds.map(String).filter(Boolean).slice(0, 100)
          : [],
        durationMinutes: Math.min(240, Math.max(5, Math.round(Number(snap.durationMinutes) || 20))),
        accessCode: String(snap.accessCode || '').slice(0, 16),
        shuffleQuestions: Boolean(snap.shuffleQuestions),
        shuffleOptions: Boolean(snap.shuffleOptions),
        allowRetake: Boolean(snap.allowRetake),
        showSolutionsAfterSubmit: snap.showSolutionsAfterSubmit !== false,
        detectTabSwitch: Boolean(snap.detectTabSwitch),
        status: snap.status === 'waiting' || snap.status === 'closed' ? snap.status : 'open',
        instructions: String(snap.instructions || '').slice(0, 1000),
        createdBy: String(snap.createdBy || 'teacher').slice(0, 128),
        createdByName: String(snap.createdByName || 'Giáo viên').slice(0, 120),
        createdAt:
          typeof snap.createdAt === 'string' && !Number.isNaN(Date.parse(snap.createdAt))
            ? snap.createdAt
            : new Date().toISOString(),
      };
      db.onlineExamRooms.unshift(room);
    }

    if (!room) {
      res.status(404).json({ error: 'Không tìm thấy phòng thi.' });
      return;
    }

    const effectiveStudentId = req.user!.id;
    const requestedAttemptId =
      typeof body.attemptId === 'string' && /^[a-zA-Z0-9_-]{3,128}$/.test(body.attemptId)
        ? body.attemptId
        : undefined;

    // If mirroring an already-submitted Firestore attempt with the same ID, return/upsert cleanly
    if (requestedAttemptId) {
      const dup = db.onlineExamAttempts.find(
        (a) => a.roomId === room!.id && a.id === requestedAttemptId && a.studentId === effectiveStudentId
      );
      if (dup) {
        res.status(200).json({ attempt: dup });
        return;
      }
    }

    const existingMine = db.onlineExamAttempts.filter(
      (a) => a.roomId === room!.id && a.studentId === effectiveStudentId
    );
    if (!room.allowRetake && existingMine.length > 0) {
      res.status(200).json({ attempt: existingMine[0] });
      return;
    }

    const qMap = new Map(db.questions.map((q) => [q.id, q]));
    let roomQuestions = room.questionIds
      .map((id) => qMap.get(id))
      .filter((q): q is Question => Boolean(q));
    if (roomQuestions.length === 0 && db.onlineExamRoomQuestions?.[room.id]?.length) {
      roomQuestions = db.onlineExamRoomQuestions[room.id];
    }

    const answers = body.answers || {};
    const gradeRes =
      roomQuestions.length > 0
        ? gradeFourPartExam(roomQuestions, answers)
        : body.gradedSnapshot
          ? body.gradedSnapshot
          : gradeFourPartExam([], answers);
    const attemptNumber = existingMine.length + 1;

    const attempt: OnlineExamAttempt = {
      id: requestedAttemptId || `att_${crypto.randomBytes(5).toString('hex')}`,
      roomId: room.id,
      roomOwnerId: room.createdBy,
      roomTitle: room.title,
      examId: room.examId,
      studentId: effectiveStudentId,
      studentName: req.user!.name,
      studentClass: (body.studentClass || req.user!.className || room.targetClass || '').slice(0, 32),
      attemptNumber,
      answers,
      essayAttachments: body.essayAttachments,
      part1Score: Math.max(0, Math.min(100, Number(gradeRes.part1Score || 0))),
      part1Max: Math.max(0, Math.min(100, Number(gradeRes.part1Max || 0))),
      part2Score: Math.max(0, Math.min(100, Number(gradeRes.part2Score || 0))),
      part2Max: Math.max(0, Math.min(100, Number(gradeRes.part2Max || 0))),
      part3Score: Math.max(0, Math.min(100, Number(gradeRes.part3Score || 0))),
      part3Max: Math.max(0, Math.min(100, Number(gradeRes.part3Max || 0))),
      part4Score: Math.max(0, Math.min(100, Number(gradeRes.part4Score || 0))),
      part4Max: Math.max(0, Math.min(100, Number(gradeRes.part4Max || 0))),
      essayScores: {},
      essayFeedback: '',
      totalScore: Math.max(0, Math.min(100, Number(gradeRes.totalScore || 0))),
      maxTotalScore: Math.max(1, Math.min(100, Number(gradeRes.maxTotalScore || 10))),
      correctCount: Math.max(0, Math.round(Number(gradeRes.correctCount || 0))),
      totalQuestions: Math.max(1, Math.round(Number(gradeRes.totalQuestions || 1))),
      durationUsedSec: Math.max(0, Math.min(86400, Math.round(Number(body.durationUsedSec) || 0))),
      tabSwitchCount: Math.max(0, Math.min(500, Math.round(Number(body.tabSwitchCount) || 0))),
      autoSubmitted: Boolean(body.autoSubmitted),
      status: gradeRes.status === 'pending_grading' ? 'pending_grading' : 'graded',
      submittedAt: new Date().toISOString(),
    };

    db.onlineExamAttempts.unshift(attempt);
    const syncRes = await syncOnlineExamMutationToSupabase(db, {
      upsertRoom: room,
      upsertAttempt: attempt,
    });
    saveDbLocalOnly(db);
    res.status(201).json({
      attempt,
      persistedToSupabase: syncRes.saved,
      syncError: syncRes.error,
    });
  });

  app.post('/api/exam-rooms/:roomId/attempts/:attemptId/grade', requireTeacher, async (req: AuthedRequest, res) => {
    const db = getDb();
    db.onlineExamAttempts = db.onlineExamAttempts ?? [];
    if (IS_VERCEL) {
      const remote = await fetchOnlineExamDataFromSupabase();
      if (remote) {
        db.onlineExamRooms = remote.rooms;
        db.onlineExamAttempts = remote.attempts;
      }
    }
    const attempt = db.onlineExamAttempts.find(
      (a) => a.roomId === req.params.roomId && a.id === req.params.attemptId
    );
    if (!attempt) {
      res.status(404).json({ error: 'Không tìm thấy bài làm của học sinh.' });
      return;
    }

    const body = (req.body || {}) as {
      essayScores?: Record<string, number>;
      part4Score?: number;
      essayFeedback?: string;
    };
    const essayScores = body.essayScores || {};
    const part4Score =
      typeof body.part4Score === 'number'
        ? Math.max(0, Math.min(attempt.part4Max || 10, body.part4Score))
        : Object.values(essayScores).reduce((acc, v) => acc + (Number(v) || 0), 0);

    attempt.essayScores = essayScores;
    attempt.part4Score = Number(part4Score.toFixed(2));
    attempt.essayFeedback = String(body.essayFeedback || '').slice(0, 2000);
    attempt.totalScore = Number(
      (attempt.part1Score + attempt.part2Score + attempt.part3Score + attempt.part4Score).toFixed(2)
    );
    attempt.status = 'graded';
    attempt.gradedAt = new Date().toISOString();
    await syncOnlineExamMutationToSupabase(db, { upsertAttempt: attempt });
    saveDbLocalOnly(db);
    res.json({ attempt });
  });

  app.post('/api/exam-rooms/:roomId/export-excel', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const body = (req.body || {}) as {
        room?: OnlineExamRoom;
        attempts?: OnlineExamAttempt[];
        questions?: Question[];
      };
      const db = getDb();
      let dbRooms = db.onlineExamRooms ?? [];
      let dbAttempts = db.onlineExamAttempts ?? [];

      // Always hydrate & merge latest attempts from Supabase so Excel export never drops any student
      const remote = await fetchOnlineExamDataFromSupabase();
      if (remote) {
        const roomsMap = new Map<string, OnlineExamRoom>();
        for (const r of dbRooms) roomsMap.set(r.id, r);
        for (const r of remote.rooms) roomsMap.set(r.id, r);
        dbRooms = Array.from(roomsMap.values());
        const attemptsMap = new Map<string, OnlineExamAttempt>();
        for (const a of dbAttempts) attemptsMap.set(a.id, a);
        for (const a of remote.attempts) attemptsMap.set(a.id, a);
        dbAttempts = Array.from(attemptsMap.values());
        db.onlineExamRooms = dbRooms;
        db.onlineExamAttempts = dbAttempts;
      }

      const room =
        body.room ?? dbRooms.find((r) => r.id === req.params.roomId) ?? null;
      if (!room) {
        res.status(404).json({ error: 'Không tìm thấy thông tin phòng thi để xuất Excel.' });
        return;
      }

      const serverAttemptsForRoom = dbAttempts.filter((a) => a.roomId === room.id);
      const clientAttemptsForRoom = Array.isArray(body.attempts) ? body.attempts : [];
      const mergedExportMap = new Map<string, OnlineExamAttempt>();
      for (const a of serverAttemptsForRoom) mergedExportMap.set(a.id, a);
      for (const a of clientAttemptsForRoom) {
        if (!a?.id) continue;
        const existing = mergedExportMap.get(a.id);
        if (!existing || (existing.status !== 'graded' && a.status === 'graded')) {
          mergedExportMap.set(a.id, a);
        }
      }
      const attempts = Array.from(mergedExportMap.values());

      const qMap = new Map((db.questions || []).map((q) => [q.id, q]));
      const roomQuestionIds = Array.isArray(room.questionIds) ? room.questionIds : [];
      const questions = Array.isArray(body.questions)
        ? body.questions
        : roomQuestionIds.map((id) => qMap.get(id)).filter((q): q is Question => Boolean(q));

      const buffer = await exportOnlineExamRoomExcel({ room, attempts, questions });
      const safeName =
        String(room.targetClass || room.grade || 'Lop').replace(/[^a-zA-Z0-9_-]/g, '') || 'PhongThi';
      const dur = Number(room.durationMinutes) || 45;

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="BangDiem-PhongThi-${safeName}-${dur}p.xlsx"`
      );
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi xuất tệp Excel bảng điểm phòng thi.',
      });
    }
  });

  // ==========================================
  // 8. STUDENT ANALYTICS & PROGRESS
  // ==========================================
  app.get('/api/student/analytics', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    const examAttempts = db.examAttempts.filter((a) => a.studentId === uid).reverse();
    const submissions = db.submissions.filter((s) => s.studentId === uid).reverse();
    const completedMaterials = db.materials.filter((m) => m.completedByStudentIds.includes(uid));

    const allScores = [
      ...examAttempts.map((a) => ({
        label: a.examTitle.slice(0, 22),
        score: a.score,
        date: a.completedAt.slice(0, 10),
        type: 'Đề luyện',
      })),
      ...submissions
        .filter((s) => s.status === 'graded')
        .map((s) => ({
          label: s.assignmentTitle.slice(0, 22),
          score: s.totalScore,
          date: s.submittedAt.slice(0, 10),
          type: 'Bài tập',
        })),
    ];

    const avgScore =
      allScores.length > 0
        ? Number((allScores.reduce((acc, s) => acc + s.score, 0) / allScores.length).toFixed(2))
        : 0;

    res.json({
      examAttempts,
      submissions,
      completedMaterialsCount: completedMaterials.length,
      totalMaterialsCount: db.materials.length,
      avgScore,
      scoreHistory: allScores.reverse(),
    });
  });

  // ==========================================
  // 9. SUPABASE CLOUD DATABASE SYNC (Teacher Only)
  // ==========================================
  app.get('/api/supabase/status', requireTeacher, async (_req: AuthedRequest, res) => {
    try {
      const status = await checkSupabaseStatus();
      res.json({
        status,
        schemaSql: SUPABASE_SCHEMA_SQL,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể kiểm tra trạng thái kết nối Supabase.',
      });
    }
  });

  app.post('/api/supabase/push', requireTeacher, async (_req: AuthedRequest, res) => {
    try {
      const db = getDb();
      const result = await pushDbToSupabase(db, 'push');
      const status = await checkSupabaseStatus();
      res.json({
        ok: true,
        ...result,
        status,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Không thể đẩy dữ liệu lên Supabase. Thầy hãy kiểm tra đã chạy mã SQL tạo bảng chưa.',
      });
    }
  });

  app.post('/api/supabase/pull', requireTeacher, async (_req: AuthedRequest, res) => {
    try {
      const { db, totalRows, pulledAt } = await pullDbFromSupabase(getDb());
      if (totalRows > 0) {
        saveDbLocalOnly(db);
      }
      const status = await checkSupabaseStatus();
      res.json({
        ok: true,
        totalRows,
        pulledAt,
        status,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Không thể tải dữ liệu từ Supabase về ứng dụng.',
      });
    }
  });

  // ==================== CHẤM PHIẾU TRẮC NGHIỆM (OMR) ====================
  const sanitizeOmrScoring = (raw: unknown, templateId: OmrTemplateId): OmrScoringConfig => {
    const def = OMR_TEMPLATES[templateId].defaultScoring;
    const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const clampWeight = (val: unknown, fallback: number) => {
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0 || n > 10) return fallback;
      return roundOmrScore(n);
    };
    return {
      part1PerQuestion: clampWeight(obj.part1PerQuestion, def.part1PerQuestion),
      part2FullScore: clampWeight(obj.part2FullScore, def.part2FullScore),
      useMoetTieredPart2: obj.useMoetTieredPart2 !== false,
      part3PerQuestion: clampWeight(obj.part3PerQuestion, def.part3PerQuestion),
    };
  };

  const sanitizeOmrAnswerKeys = (raw: unknown, templateId: OmrTemplateId): OmrAnswerKey[] => {
    if (!Array.isArray(raw)) return [];
    const tpl = OMR_TEMPLATES[templateId];
    const seenCodes = new Set<string>();
    const out: OmrAnswerKey[] = [];
    for (const entry of raw.slice(0, 24)) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const code = normalizeOmrExamCode(String(obj.examCode || '')).slice(0, 12);
      if (!code || seenCodes.has(code)) continue;
      seenCodes.add(code);

      const p1Raw = obj.part1 && typeof obj.part1 === 'object' ? (obj.part1 as Record<string, unknown>) : {};
      const part1: OmrAnswerKey['part1'] = {};
      for (let i = 1; i <= tpl.part1Count; i++) {
        const v = normalizeOmrMcq(p1Raw[String(i)]);
        part1[String(i)] = v === 'MULTI' ? '' : v;
      }

      const p2Raw = obj.part2 && typeof obj.part2 === 'object' ? (obj.part2 as Record<string, unknown>) : {};
      const part2: OmrAnswerKey['part2'] = {};
      for (let i = 1; i <= tpl.part2Count; i++) {
        const item = p2Raw[String(i)];
        const t = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        const normTf = (val: unknown) => {
          const c = normalizeOmrTf(val);
          return c === 'MULTI' ? '' : c;
        };
        part2[String(i)] = {
          a: normTf(t.a),
          b: normTf(t.b),
          c: normTf(t.c),
          d: normTf(t.d),
        };
      }

      const p3Raw = obj.part3 && typeof obj.part3 === 'object' ? (obj.part3 as Record<string, unknown>) : {};
      const part3: OmrAnswerKey['part3'] = {};
      for (let i = 1; i <= tpl.part3Count; i++) {
        part3[String(i)] = String(p3Raw[String(i)] || '').trim().slice(0, 40);
      }

      out.push({ examCode: code, part1, part2, part3 });
    }
    return out;
  };

  const loadOmrExams = async (): Promise<OmrExam[]> => {
    const db = getDb();
    const remote = await fetchOmrExamsFromSupabase();
    if (remote !== null) {
      db.omrExams = remote;
      return remote;
    }
    return Array.isArray(db.omrExams) ? db.omrExams : [];
  };

  const loadOmrResults = async (examId: string): Promise<OmrScanResult[]> => {
    const db = getDb();
    const remote = await fetchOmrResultsFromSupabase(examId);
    if (remote !== null) {
      const others = (db.omrResults || []).filter((r) => r.omrExamId !== examId);
      db.omrResults = [...others, ...remote];
      return remote;
    }
    return (db.omrResults || []).filter((r) => r.omrExamId === examId);
  };

  const canAccessOmrExam = (exam: OmrExam, user: { id: string; email?: string }) =>
    exam.createdBy === user.id || isAdminUser(user);

  app.get('/api/omr/exams', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const allExams = await loadOmrExams();
      const mine = allExams
        .filter((e) => canAccessOmrExam(e, req.user!))
        .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));

      const enriched: OmrExamWithStats[] = await Promise.all(
        mine.map(async (exam) => {
          const results = await loadOmrResults(exam.id);
          const avgScore =
            results.length > 0
              ? roundOmrScore(results.reduce((sum, r) => sum + (Number(r.totalScore) || 0), 0) / results.length)
              : null;
          return { ...exam, resultCount: results.length, avgScore };
        })
      );

      res.json({ exams: enriched });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể tải danh sách đề chấm phiếu.',
      });
    }
  });

  app.post('/api/omr/exams', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const body = req.body as Partial<OmrExam>;
      const templateId: OmrTemplateId = body.templateId === 'color_12' ? 'color_12' : 'bw_10_11';
      const title = String(body.title || '').trim().slice(0, 140);
      if (!title) {
        res.status(400).json({ error: 'Thầy vui lòng nhập tên đợt kiểm tra / đề chấm phiếu.' });
        return;
      }
      const grade: '10' | '11' | '12' =
        body.grade === '10' || body.grade === '11' || body.grade === '12'
          ? body.grade
          : templateId === 'color_12'
            ? '12'
            : '10';
      const targetClass = String(body.targetClass || '').trim().slice(0, 40);
      const scoring = sanitizeOmrScoring(body.scoring, templateId);
      const answerKeys = sanitizeOmrAnswerKeys(body.answerKeys, templateId);
      if (answerKeys.length === 0) {
        res.status(400).json({ error: 'Thầy cần ít nhất 1 Mã đề có đáp án hợp lệ.' });
        return;
      }

      const allExams = await loadOmrExams();
      const now = new Date().toISOString();
      const incomingId = typeof body.id === 'string' ? body.id.trim().slice(0, 80) : '';
      const existingIdx = incomingId ? allExams.findIndex((e) => e.id === incomingId) : -1;

      let savedExam: OmrExam;
      if (existingIdx >= 0) {
        const existing = allExams[existingIdx];
        if (!canAccessOmrExam(existing, req.user!)) {
          res.status(403).json({ error: 'Thầy không có quyền chỉnh sửa đề chấm này.' });
          return;
        }
        savedExam = {
          ...existing,
          title,
          grade,
          targetClass,
          templateId,
          scoring,
          answerKeys,
          updatedAt: now,
        };
        allExams[existingIdx] = savedExam;
      } else {
        savedExam = {
          id: `omr_${crypto.randomBytes(6).toString('hex')}`,
          title,
          grade,
          targetClass,
          templateId,
          scoring,
          answerKeys,
          createdBy: req.user!.id,
          createdByName: req.user!.name || 'Giáo viên',
          createdAt: now,
          updatedAt: now,
        };
        allExams.unshift(savedExam);
      }

      const db = getDb();
      db.omrExams = allExams;
      saveDbLocalOnly(db);
      await saveOmrExamsToSupabase(allExams);

      // Re-grade existing results for this exam when answer keys or scoring change
      const existingResults = await loadOmrResults(savedExam.id);
      if (existingResults.length > 0) {
        const regraded = existingResults.map((r) => {
          const g = gradeOmrSheet({
            exam: savedExam,
            examCode: r.matchedExamCode || r.examCode,
            part1: r.part1,
            part2: r.part2,
            part3: r.part3,
          });
          return {
            ...r,
            matchedExamCode: g.matchedExamCode,
            part1Correct: g.part1Correct,
            part1Total: g.part1Total,
            part1Score: g.part1Score,
            part1Max: g.part1Max,
            part2Score: g.part2Score,
            part2Max: g.part2Max,
            part3Correct: g.part3Correct,
            part3Total: g.part3Total,
            part3Score: g.part3Score,
            part3Max: g.part3Max,
            totalScore: g.totalScore,
            maxTotalScore: g.maxTotalScore,
          };
        });
        await saveOmrResultsToSupabase(savedExam.id, regraded);
      }

      res.json({ exam: savedExam });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể lưu đề chấm phiếu.',
      });
    }
  });

  app.delete('/api/omr/exams/:examId', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const allExams = await loadOmrExams();
      const target = allExams.find((e) => e.id === req.params.examId);
      if (!target) {
        res.status(404).json({ error: 'Không tìm thấy đề chấm phiếu.' });
        return;
      }
      if (!canAccessOmrExam(target, req.user!)) {
        res.status(403).json({ error: 'Thầy không có quyền xóa đề chấm này.' });
        return;
      }
      const nextExams = allExams.filter((e) => e.id !== target.id);
      const db = getDb();
      db.omrExams = nextExams;
      db.omrResults = (db.omrResults || []).filter((r) => r.omrExamId !== target.id);
      saveDbLocalOnly(db);
      await Promise.all([
        saveOmrExamsToSupabase(nextExams),
        deleteOmrResultsFromSupabase(target.id),
      ]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể xóa đề chấm phiếu.',
      });
    }
  });

  app.get('/api/omr/exams/:examId/results', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const allExams = await loadOmrExams();
      const exam = allExams.find((e) => e.id === req.params.examId);
      if (!exam) {
        res.status(404).json({ error: 'Không tìm thấy đề chấm phiếu.' });
        return;
      }
      if (!canAccessOmrExam(exam, req.user!)) {
        res.status(403).json({ error: 'Thầy không có quyền xem bảng điểm này.' });
        return;
      }
      const results = await loadOmrResults(exam.id);
      res.json({ exam, results });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể tải danh sách bài đã chấm.',
      });
    }
  });

  app.post('/api/omr/exams/:examId/scan', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const allExams = await loadOmrExams();
      const exam = allExams.find((e) => e.id === req.params.examId);
      if (!exam) {
        res.status(404).json({ error: 'Không tìm thấy đề chấm phiếu.' });
        return;
      }
      if (!canAccessOmrExam(exam, req.user!)) {
        res.status(403).json({ error: 'Thầy không có quyền chấm bài vào đề này.' });
        return;
      }

      const { imageBase64, mimeType, examCodeOverride } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        examCodeOverride?: string;
      };
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'Chưa có ảnh phiếu bài làm gửi lên.' });
        return;
      }

      const scanned = await scanOmrSheetWithAI({
        imageBase64,
        mimeType: mimeType || 'image/jpeg',
        templateId: exam.templateId,
      });

      const effectiveExamCode = examCodeOverride
        ? normalizeOmrExamCode(examCodeOverride)
        : scanned.examCode;

      const graded = gradeOmrSheet({
        exam,
        examCode: effectiveExamCode,
        part1: scanned.part1,
        part2: scanned.part2,
        part3: scanned.part3,
      });

      const warnings = [...scanned.warnings, ...graded.warnings];
      if (!scanned.sbd) {
        warnings.push('Chưa đọc được Số báo danh — thầy điền bổ sung giúp em nếu cần.');
      }

      const result: OmrScanResult = {
        id: `omr_res_${crypto.randomBytes(6).toString('hex')}`,
        omrExamId: exam.id,
        sbd: scanned.sbd,
        studentName: scanned.studentName,
        studentClass: scanned.studentClass || exam.targetClass || '',
        examCode: effectiveExamCode,
        matchedExamCode: graded.matchedExamCode,
        detectedTemplate: scanned.detectedTemplate,
        part1: scanned.part1,
        part2: scanned.part2,
        part3: scanned.part3,
        part1Correct: graded.part1Correct,
        part1Total: graded.part1Total,
        part1Score: graded.part1Score,
        part1Max: graded.part1Max,
        part2Score: graded.part2Score,
        part2Max: graded.part2Max,
        part3Correct: graded.part3Correct,
        part3Total: graded.part3Total,
        part3Score: graded.part3Score,
        part3Max: graded.part3Max,
        totalScore: graded.totalScore,
        maxTotalScore: graded.maxTotalScore,
        warnings: [...new Set(warnings)],
        createdAt: new Date().toISOString(),
        createdBy: req.user!.id,
      };

      const existingResults = await loadOmrResults(exam.id);
      const nextResults = [result, ...existingResults].slice(0, 500);
      const db = getDb();
      db.omrResults = [...(db.omrResults || []).filter((r) => r.omrExamId !== exam.id), ...nextResults];
      saveDbLocalOnly(db);
      await saveOmrResultsToSupabase(exam.id, nextResults);

      res.json({ result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi nhận diện và chấm phiếu trắc nghiệm.',
      });
    }
  });

  app.put('/api/omr/exams/:examId/results/:resultId', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const allExams = await loadOmrExams();
      const exam = allExams.find((e) => e.id === req.params.examId);
      if (!exam) {
        res.status(404).json({ error: 'Không tìm thấy đề chấm phiếu.' });
        return;
      }
      if (!canAccessOmrExam(exam, req.user!)) {
        res.status(403).json({ error: 'Thầy không có quyền chỉnh sửa bài này.' });
        return;
      }

      const existingResults = await loadOmrResults(exam.id);
      const idx = existingResults.findIndex((r) => r.id === req.params.resultId);
      if (idx === -1) {
        res.status(404).json({ error: 'Không tìm thấy bài đã chấm.' });
        return;
      }

      const prev = existingResults[idx];
      const tpl = OMR_TEMPLATES[exam.templateId];
      const body = req.body as Partial<OmrScanResult>;

      const part1: Record<string, OmrMcqChoice> = { ...prev.part1 };
      if (body.part1 && typeof body.part1 === 'object') {
        for (let i = 1; i <= tpl.part1Count; i++) {
          part1[String(i)] = normalizeOmrMcq((body.part1 as Record<string, unknown>)[String(i)]);
        }
      }
      const part2: Record<string, OmrTfAnswer> = { ...prev.part2 };
      if (body.part2 && typeof body.part2 === 'object') {
        for (let i = 1; i <= tpl.part2Count; i++) {
          const item = (body.part2 as Record<string, unknown>)[String(i)];
          if (item && typeof item === 'object') {
            const t = item as Record<string, unknown>;
            part2[String(i)] = {
              a: normalizeOmrTf(t.a),
              b: normalizeOmrTf(t.b),
              c: normalizeOmrTf(t.c),
              d: normalizeOmrTf(t.d),
            };
          } else if (!part2[String(i)]) {
            part2[String(i)] = createEmptyTfAnswer();
          }
        }
      }
      const part3: Record<string, string> = { ...prev.part3 };
      if (body.part3 && typeof body.part3 === 'object') {
        for (let i = 1; i <= tpl.part3Count; i++) {
          part3[String(i)] = normalizeOmrShortAnswer(
            String((body.part3 as Record<string, unknown>)[String(i)] || '')
          ).slice(0, 12);
        }
      }

      const examCode = normalizeOmrExamCode(
        typeof body.examCode === 'string' ? body.examCode : prev.matchedExamCode || prev.examCode
      ).slice(0, 12);

      const graded = gradeOmrSheet({ exam, examCode, part1, part2, part3 });
      const updated: OmrScanResult = {
        ...prev,
        sbd: normalizeOmrSbd(typeof body.sbd === 'string' ? body.sbd : prev.sbd).slice(0, 16),
        studentName: String(typeof body.studentName === 'string' ? body.studentName : prev.studentName).trim().slice(0, 80),
        studentClass: String(typeof body.studentClass === 'string' ? body.studentClass : prev.studentClass).trim().slice(0, 24),
        examCode,
        matchedExamCode: graded.matchedExamCode,
        part1,
        part2,
        part3,
        part1Correct: graded.part1Correct,
        part1Total: graded.part1Total,
        part1Score: graded.part1Score,
        part1Max: graded.part1Max,
        part2Score: graded.part2Score,
        part2Max: graded.part2Max,
        part3Correct: graded.part3Correct,
        part3Total: graded.part3Total,
        part3Score: graded.part3Score,
        part3Max: graded.part3Max,
        totalScore: graded.totalScore,
        maxTotalScore: graded.maxTotalScore,
        warnings: graded.warnings,
        manuallyEdited: true,
      };

      const nextResults = [...existingResults];
      nextResults[idx] = updated;
      const db = getDb();
      db.omrResults = [...(db.omrResults || []).filter((r) => r.omrExamId !== exam.id), ...nextResults];
      saveDbLocalOnly(db);
      await saveOmrResultsToSupabase(exam.id, nextResults);

      res.json({ result: updated });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể lưu chỉnh sửa bài chấm.',
      });
    }
  });

  app.delete('/api/omr/exams/:examId/results/:resultId', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const allExams = await loadOmrExams();
      const exam = allExams.find((e) => e.id === req.params.examId);
      if (!exam) {
        res.status(404).json({ error: 'Không tìm thấy đề chấm phiếu.' });
        return;
      }
      if (!canAccessOmrExam(exam, req.user!)) {
        res.status(403).json({ error: 'Thầy không có quyền xóa bài này.' });
        return;
      }
      const existingResults = await loadOmrResults(exam.id);
      const nextResults = existingResults.filter((r) => r.id !== req.params.resultId);
      const db = getDb();
      db.omrResults = [...(db.omrResults || []).filter((r) => r.omrExamId !== exam.id), ...nextResults];
      saveDbLocalOnly(db);
      await saveOmrResultsToSupabase(exam.id, nextResults);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể xóa kết quả chấm.',
      });
    }
  });

  app.post('/api/omr/exams/:examId/export-excel', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const allExams = await loadOmrExams();
      const exam = allExams.find((e) => e.id === req.params.examId);
      if (!exam) {
        res.status(404).json({ error: 'Không tìm thấy đề chấm phiếu.' });
        return;
      }
      if (!canAccessOmrExam(exam, req.user!)) {
        res.status(403).json({ error: 'Thầy không có quyền xuất Excel đề này.' });
        return;
      }
      const results = await loadOmrResults(exam.id);
      const buffer = await exportOmrResultsExcel({ exam, results });
      const safeTitle = exam.title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) || 'BangDiem_OMR';
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="OMR_${safeTitle}.xlsx"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể xuất tệp Excel bảng điểm.',
      });
    }
  });

  // Healthcheck endpoint for uptime monitoring
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      supabaseConfigured: Boolean(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) &&
        Boolean(
          process.env.SUPABASE_SERVICE_ROLE_KEY ||
            process.env.VITE_SUPABASE_ANON_KEY ||
            process.env.SUPABASE_ANON_KEY
        ),
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // Return JSON 404 for unknown API paths instead of falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Không tìm thấy đường dẫn API yêu cầu.' });
  });

  // Vite middleware in development or static dist/ serve in standalone production (not on Vercel CDN)
  if (options.includeFrontend) {
    if (process.env.NODE_ENV !== 'production') {
      let viteMiddleware: express.RequestHandler | null = null;
      const viteReady = import('vite').then(async ({ createServer: createViteServer }) => {
        const vite = await createViteServer({
          server: {
            middlewareMode: true,
            ws: false,
          },
          appType: 'spa',
        });
        viteMiddleware = vite.middlewares;
      });
      viteReady.catch((err) => {
        console.error('Vite dev middleware failed to initialize:', err);
      });
      app.use((req, res, next) => {
        if (viteMiddleware) {
          viteMiddleware(req, res, next);
          return;
        }
        viteReady
          .then(() => {
            if (viteMiddleware) {
              viteMiddleware(req, res, next);
            } else {
              next();
            }
          })
          .catch(next);
      });
    } else {
      const distPath = path.resolve(process.cwd(), 'dist');
      app.use(
        express.static(distPath, {
          etag: true,
          setHeaders: (res, filePath) => {
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
            } else if (filePath.endsWith('.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  // Global Express error handler so malformed requests never crash the server
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('Unhandled Express error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          error: 'Hệ thống đang bận xử lý, thầy/cô vui lòng thử lại sau ít giây.',
        });
      }
    }
  );

  registerDbSaveListener((dbSnapshot) => {
    if (IS_VERCEL) {
      void flushAutoSyncNow(dbSnapshot);
    } else {
      scheduleAutoSyncToSupabase(dbSnapshot);
    }
  });

  return app;
}

function resolveServerPort(): number {
  const idx = process.argv.findIndex((arg) => arg === '--port' || arg === '-p');
  if (idx !== -1 && process.argv[idx + 1]) {
    const cliPort = Number(process.argv[idx + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0) return cliPort;
  }
  const eqArg = process.argv.find((arg) => arg.startsWith('--port='));
  if (eqArg) {
    const cliPort = Number(eqArg.split('=')[1]);
    if (Number.isInteger(cliPort) && cliPort > 0) return cliPort;
  }
  if (process.env.NODE_ENV !== 'production') {
    return 3000;
  }
  return Number(process.env.PORT) || 3000;
}

async function startServer() {
  const PORT = resolveServerPort();
  const app = createApiApp({ includeFrontend: true });
  const server = http.createServer(app);
  server.requestTimeout = 300000;
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 310000;

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
    void hydrateDbFromSupabaseOnBoot(getDb, saveDbLocalOnly);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
});

if (!IS_VERCEL) {
  void startServer();
}
