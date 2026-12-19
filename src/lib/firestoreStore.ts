import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isFirestoreQuotaCircuitOpen,
  OperationType,
} from './firebase.ts';
import type {
  Assignment,
  DigitalMaterial,
  Exam,
  ExamAttempt,
  GradebookTerm,
  HomeroomClass,
  HomeroomStudent,
  MoetRating,
  OnlineExamAttempt,
  OnlineExamCategory,
  OnlineExamMode,
  OnlineExamRoom,
  OnlineExamRoomStatus,
  Question,
  SlideVisualSpec,
  SubjectGradebookClass,
  SubjectGradebookStudent,
  Submission,
  User,
  UserRole,
} from '../types.ts';

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const FS_PERSIST_PREFIX = 'fs_cache_v1:';
const readCache = new Map<string, CacheEntry<unknown>>();
const inflightReads = new Map<string, Promise<unknown>>();

function readPersistedCache<T>(key: string): CacheEntry<T> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(FS_PERSIST_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (!parsed || typeof parsed.expiresAt !== 'number' || !('value' in parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writePersistedCache<T>(key: string, entry: CacheEntry<T>): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(entry);
    // Skip oversized entries (e.g. heavy base64 payloads) so we never blow localStorage 5MB quota
    if (serialized.length > 900_000) return;
    window.localStorage.setItem(FS_PERSIST_PREFIX + key, serialized);
  } catch {
    // Ignore quota/private-mode storage restrictions
  }
}

function cachedRead<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  persist = true
): Promise<T> {
  const now = Date.now();
  let hit = readCache.get(key) as CacheEntry<T> | undefined;
  if (!hit && persist) {
    const disk = readPersistedCache<T>(key);
    if (disk) {
      readCache.set(key, disk);
      hit = disk;
    }
  }
  if (hit && hit.expiresAt > now) {
    return Promise.resolve(hit.value);
  }
  if (isFirestoreQuotaCircuitOpen()) {
    if (hit) {
      return Promise.resolve(hit.value);
    }
    return Promise.reject(
      new Error('Quota limit exceeded (circuit breaker active — skipping redundant Firestore read)')
    );
  }
  const pending = inflightReads.get(key);
  if (pending) {
    return pending as Promise<T>;
  }
  const promise = fetcher()
    .then((result) => {
      const entry: CacheEntry<T> = { value: result, expiresAt: Date.now() + ttlMs };
      readCache.set(key, entry);
      if (persist) {
        writePersistedCache(key, entry);
      }
      return result;
    })
    .finally(() => {
      inflightReads.delete(key);
    });
  inflightReads.set(key, promise);
  return promise;
}

function invalidateReadCache(prefix: string): void {
  for (const key of Array.from(readCache.keys())) {
    if (key.startsWith(prefix)) {
      readCache.delete(key);
    }
  }
  if (typeof window !== 'undefined') {
    try {
      const fullPrefix = FS_PERSIST_PREFIX + prefix;
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(fullPrefix)) {
          window.localStorage.removeItem(k);
        }
      }
    } catch {
      // ignore storage errors
    }
  }
}

export function clearFirestoreExamRoomCache(): void {
  invalidateReadCache('examRooms:');
  invalidateReadCache('examRoomAttempts:');
}

// ================================
// USER PROFILES (PII-isolated)
// ================================
export async function getFirestoreUserProfile(uid: string): Promise<User | null> {
  const path = `users/${uid}`;
  return cachedRead(`user:${uid}`, 1_800_000, async () => {
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (!snap.exists()) return null;
      const d = snap.data();
      return {
        id: String(d.id || uid),
        name: String(d.name || 'Người dùng'),
        email: auth.currentUser?.email || '',
        role: (d.role === 'teacher' ? 'teacher' : 'student') as UserRole,
        school: String(d.school || 'THPT Bình Long'),
        className: d.className ? String(d.className) : undefined,
        createdAt: tsToIso(d.createdAt),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  });
}

export async function createFirestoreUserProfile(params: {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  className?: string;
}): Promise<User> {
  const userPath = `users/${params.uid}`;
  const privatePath = `users/${params.uid}/private/info`;
  const payload: Record<string, unknown> = {
    id: params.uid,
    name: params.name.slice(0, 120),
    role: params.role,
    school: 'THPT Bình Long',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.role === 'student' && params.className) {
    payload.className = params.className.slice(0, 32);
  }

  try {
    await setDoc(doc(db, 'users', params.uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, userPath);
  }

  try {
    await setDoc(doc(db, 'users', params.uid, 'private', 'info'), {
      id: params.uid,
      email: params.email.slice(0, 160),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, privatePath);
  }

  const created: User = {
    id: params.uid,
    name: params.name,
    email: params.email,
    role: params.role,
    school: 'THPT Bình Long',
    className: params.role === 'student' ? params.className : undefined,
    createdAt: new Date().toISOString(),
  };
  readCache.set(`user:${params.uid}`, { value: created, expiresAt: Date.now() + 300_000 });
  return created;
}

export async function updateFirestoreUserProfile(params: {
  uid: string;
  name: string;
  className?: string;
}): Promise<void> {
  const userPath = `users/${params.uid}`;
  const updates: Record<string, unknown> = {
    name: params.name.slice(0, 120),
    updatedAt: serverTimestamp(),
  };
  if (params.className !== undefined) {
    updates.className = params.className.slice(0, 32);
  }
  try {
    await updateDoc(doc(db, 'users', params.uid), updates);
    invalidateReadCache(`user:${params.uid}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

// ================================
// QUESTIONS
// ================================
export async function listFirestoreQuestions(): Promise<Question[]> {
  const path = 'questions';
  return cachedRead('questions:all', 1_800_000, async () => {
    try {
      const q = query(collection(db, path), where('grade', 'in', ['10', '11', '12']), limit(80));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          ...(data as Omit<Question, 'createdAt'>),
          id: d.id,
          createdAt: tsToIso(data.createdAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

export async function getFirestoreQuestionsByIds(ids: string[]): Promise<Question[]> {
  const uniqueIds = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.trim().length > 0))).slice(0, 120);
  if (uniqueIds.length === 0 || isFirestoreQuotaCircuitOpen()) return [];

  const results = new Map<string, Question>();
  const CONCURRENCY = 6;
  let index = 0;

  const worker = async () => {
    while (index < uniqueIds.length && !isFirestoreQuotaCircuitOpen()) {
      const currentIdx = index++;
      const qId = uniqueIds[currentIdx];
      try {
        const fetched = await cachedRead<Question | null>(`question:${qId}`, 3_600_000, async () => {
          const snap = await getDoc(doc(db, 'questions', qId));
          if (!snap.exists()) return null;
          const data = snap.data();
          return {
            ...(data as Omit<Question, 'createdAt'>),
            id: snap.id,
            createdAt: tsToIso(data.createdAt),
          };
        });
        if (fetched) results.set(qId, fetched);
      } catch {
        // Stop early if quota circuit trips; otherwise skip missing doc
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, uniqueIds.length) }, () => worker()));
  return uniqueIds.map((id) => results.get(id)).filter((q): q is Question => Boolean(q));
}

export async function saveFirestoreQuestion(
  q: Omit<Question, 'id' | 'createdAt'>
): Promise<Question> {
  const id = makeId('q');
  const path = `questions/${id}`;
  const uid = auth.currentUser?.uid || q.createdBy;
  const qType = q.questionType || 'mcq';
  const safeOptions: [string, string, string, string] = [
    String(q.options?.[0] ?? ''),
    String(q.options?.[1] ?? ''),
    String(q.options?.[2] ?? ''),
    String(q.options?.[3] ?? ''),
  ];
  const safeCorrectIndex = Math.min(Math.max(Math.round(Number(q.correctIndex ?? 0)), 0), 3);

  const payload: Record<string, unknown> = {
    id,
    grade: q.grade,
    chapter: (q.chapter || 'Chuyên đề Toán THPT').slice(0, 200),
    topic: (q.topic || 'Tổng hợp').slice(0, 200),
    difficulty: q.difficulty,
    questionType: qType,
    content: q.content.slice(0, 4000),
    options: safeOptions,
    correctIndex: safeCorrectIndex,
    explanation: (q.explanation || '').slice(0, 4000),
    createdBy: uid,
    createdByName: (q.createdByName || 'Giáo viên').slice(0, 120),
    createdAt: serverTimestamp(),
  };
  if (q.source) payload.source = q.source.slice(0, 160);
  if (qType === 'true_false' && Array.isArray(q.trueFalseItems) && q.trueFalseItems.length === 4) {
    payload.trueFalseItems = q.trueFalseItems.slice(0, 4).map((item) => ({
      text: String(item.text || '').slice(0, 800),
      isTrue: Boolean(item.isTrue),
    }));
  }
  if (qType === 'short_answer' && typeof q.shortAnswer === 'string') {
    payload.shortAnswer = q.shortAnswer.trim().slice(0, 120);
  }
  if (typeof q.points === 'number' && Number.isFinite(q.points) && q.points >= 0 && q.points <= 10) {
    payload.points = Number(q.points.toFixed(2));
  }
  if (q.visualSpec && q.visualSpec.kind && q.visualSpec.caption) {
    payload.visualSpec = JSON.parse(JSON.stringify(q.visualSpec));
  }
  if (typeof q.imageDataUrl === 'string' && q.imageDataUrl.startsWith('data:image/') && q.imageDataUrl.length <= 260000) {
    payload.imageDataUrl = q.imageDataUrl;
  }
  if (q.solutionVisualSpec && q.solutionVisualSpec.kind && q.solutionVisualSpec.caption) {
    payload.solutionVisualSpec = JSON.parse(JSON.stringify(q.solutionVisualSpec));
  }
  if (typeof q.solutionImageDataUrl === 'string' && q.solutionImageDataUrl.startsWith('data:image/') && q.solutionImageDataUrl.length <= 260000) {
    payload.solutionImageDataUrl = q.solutionImageDataUrl;
  }

  try {
    await setDoc(doc(db, 'questions', id), payload);
    invalidateReadCache('questions:');
    return {
      ...q,
      id,
      questionType: qType,
      options: safeOptions,
      correctIndex: safeCorrectIndex,
      createdBy: uid,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFirestoreQuestionVisuals(
  id: string,
  patch: {
    visualSpec?: SlideVisualSpec | null;
    imageDataUrl?: string | null;
    solutionVisualSpec?: SlideVisualSpec | null;
    solutionImageDataUrl?: string | null;
  }
): Promise<void> {
  const path = `questions/${id}`;
  const updates: Record<string, unknown> = {};
  if (patch.visualSpec !== undefined) {
    updates.visualSpec =
      patch.visualSpec && patch.visualSpec.kind && patch.visualSpec.caption
        ? JSON.parse(JSON.stringify(patch.visualSpec))
        : deleteField();
  }
  if (patch.imageDataUrl !== undefined) {
    updates.imageDataUrl =
      typeof patch.imageDataUrl === 'string' &&
      patch.imageDataUrl.startsWith('data:image/') &&
      patch.imageDataUrl.length <= 260000
        ? patch.imageDataUrl
        : deleteField();
  }
  if (patch.solutionVisualSpec !== undefined) {
    updates.solutionVisualSpec =
      patch.solutionVisualSpec && patch.solutionVisualSpec.kind && patch.solutionVisualSpec.caption
        ? JSON.parse(JSON.stringify(patch.solutionVisualSpec))
        : deleteField();
  }
  if (patch.solutionImageDataUrl !== undefined) {
    updates.solutionImageDataUrl =
      typeof patch.solutionImageDataUrl === 'string' &&
      patch.solutionImageDataUrl.startsWith('data:image/') &&
      patch.solutionImageDataUrl.length <= 260000
        ? patch.solutionImageDataUrl
        : deleteField();
  }
  if (Object.keys(updates).length === 0) return;
  try {
    await updateDoc(doc(db, 'questions', id), updates);
    invalidateReadCache('questions:');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateFirestoreQuestionVisualSpec(
  id: string,
  solutionVisualSpec: SlideVisualSpec | null
): Promise<void> {
  await updateFirestoreQuestionVisuals(id, {
    solutionVisualSpec,
    solutionImageDataUrl: null,
  });
}

export async function deleteFirestoreQuestion(id: string): Promise<void> {
  const path = `questions/${id}`;
  try {
    await deleteDoc(doc(db, 'questions', id));
    invalidateReadCache('questions:');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ================================
// DIGITAL MATERIALS & COMPLETIONS
// ================================
export async function listFirestoreMaterials(uid?: string): Promise<DigitalMaterial[]> {
  const path = 'materials';
  return cachedRead(`materials:${uid || 'anon'}`, 1_200_000, async () => {
    try {
      const q = query(collection(db, path), where('grade', 'in', ['10', '11', '12']), limit(50));
      const snap = await getDocs(q);
      const completedSet = new Set<string>();
      if (uid && !isFirestoreQuotaCircuitOpen()) {
        // Bound per-user completion lookups tightly to avoid N+1 read spikes
        const toCheck = snap.docs.slice(0, 5);
        await Promise.all(
          toCheck.map(async (d) => {
            try {
              const compSnap = await getDoc(doc(db, 'materials', d.id, 'completions', uid));
              if (compSnap.exists()) completedSet.add(d.id);
            } catch {
              // ignore if not completed or quota reached
            }
          })
        );
      }
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          title: String(data.title),
          grade: data.grade,
          chapter: String(data.chapter),
          category: data.category,
          description: String(data.description),
          contentMarkdown: String(data.contentMarkdown),
          durationMinutes: Number(data.durationMinutes || 30),
          videoUrl: data.videoUrl ? String(data.videoUrl) : undefined,
          slides: Array.isArray(data.slides) ? data.slides : undefined,
          authorId: String(data.authorId),
          authorName: String(data.authorName),
          createdAt: tsToIso(data.createdAt),
          completedByStudentIds: uid && completedSet.has(d.id) ? [uid] : [],
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

export async function saveFirestoreMaterial(
  mat: Omit<DigitalMaterial, 'id' | 'createdAt' | 'completedByStudentIds'>
): Promise<DigitalMaterial> {
  const id = makeId('mat');
  const path = `materials/${id}`;
  const uid = auth.currentUser?.uid || mat.authorId;
  const payload: Record<string, unknown> = {
    id,
    title: mat.title.slice(0, 240),
    grade: mat.grade,
    chapter: mat.chapter.slice(0, 200),
    category: mat.category,
    description: mat.description.slice(0, 1000),
    contentMarkdown: mat.contentMarkdown.slice(0, 20000),
    durationMinutes: Math.max(1, Math.min(600, Math.round(mat.durationMinutes || 30))),
    authorId: uid,
    authorName: mat.authorName.slice(0, 120),
    createdAt: serverTimestamp(),
  };
  if (mat.videoUrl) payload.videoUrl = mat.videoUrl.slice(0, 500);
  if (mat.slides && mat.slides.length > 0) payload.slides = mat.slides.slice(0, 30);

  try {
    await setDoc(doc(db, 'materials', id), payload);
    invalidateReadCache('materials:');
    return {
      ...mat,
      id,
      authorId: uid,
      createdAt: new Date().toISOString(),
      completedByStudentIds: [],
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markFirestoreMaterialComplete(
  materialId: string,
  studentName: string
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const path = `materials/${materialId}/completions/${uid}`;
  try {
    await setDoc(doc(db, 'materials', materialId, 'completions', uid), {
      studentId: uid,
      studentName: studentName.slice(0, 120),
      completedAt: serverTimestamp(),
    });
    invalidateReadCache(`materials:${uid}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFirestoreMaterial(
  id: string,
  updates: Partial<Omit<DigitalMaterial, 'id' | 'authorId' | 'authorName' | 'createdAt' | 'completedByStudentIds'>>
): Promise<void> {
  const path = `materials/${id}`;
  const payload: Record<string, unknown> = {};
  if (updates.title !== undefined) payload.title = updates.title.trim().slice(0, 240);
  if (updates.grade !== undefined) payload.grade = updates.grade;
  if (updates.chapter !== undefined) payload.chapter = updates.chapter.trim().slice(0, 200);
  if (updates.category !== undefined) payload.category = updates.category;
  if (updates.description !== undefined) payload.description = updates.description.trim().slice(0, 1000);
  if (updates.contentMarkdown !== undefined) {
    payload.contentMarkdown = updates.contentMarkdown.slice(0, 20000);
  }
  if (updates.durationMinutes !== undefined) {
    payload.durationMinutes = Math.max(1, Math.min(600, Math.round(updates.durationMinutes || 30)));
  }
  if (updates.videoUrl !== undefined) {
    const cleanUrl = updates.videoUrl.trim();
    payload.videoUrl = cleanUrl ? cleanUrl.slice(0, 500) : deleteField();
  }
  if (updates.slides !== undefined) {
    payload.slides = updates.slides.length > 0 ? updates.slides.slice(0, 30) : deleteField();
  }

  try {
    await updateDoc(doc(db, 'materials', id), payload);
    invalidateReadCache('materials:');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreMaterial(id: string): Promise<void> {
  const path = `materials/${id}`;
  try {
    await deleteDoc(doc(db, 'materials', id));
    invalidateReadCache('materials:');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ================================
// EXAMS & ATTEMPTS
// ================================
export async function listFirestoreExams(): Promise<Exam[]> {
  const path = 'exams';
  return cachedRead('exams:all', 1_800_000, async () => {
    try {
      const q = query(collection(db, path), where('isPracticePublic', '==', true), limit(60));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          ...(data as Omit<Exam, 'createdAt'>),
          id: d.id,
          createdAt: tsToIso(data.createdAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

export async function getFirestoreExamById(examId: string): Promise<Exam | null> {
  if (!examId || isFirestoreQuotaCircuitOpen()) return null;
  try {
    return await cachedRead<Exam | null>(`exam:${examId}`, 3_600_000, async () => {
      const snap = await getDoc(doc(db, 'exams', examId));
      if (!snap.exists()) return null;
      const data = snap.data();
      return {
        ...(data as Omit<Exam, 'createdAt'>),
        id: snap.id,
        createdAt: tsToIso(data.createdAt),
      };
    });
  } catch {
    return null;
  }
}

export async function saveFirestoreExam(
  exam: Omit<Exam, 'id' | 'createdAt'>
): Promise<Exam> {
  const id = makeId('exam');
  const path = `exams/${id}`;
  const uid = auth.currentUser?.uid || exam.createdBy;
  const sanitizedMatrix = exam.matrixSummary.slice(0, 50).map((row) => {
    const clean: Record<string, unknown> = {
      topic: String(row.topic || 'Tổng hợp').slice(0, 200),
      grade: row.grade,
      difficulty: row.difficulty,
      count: Math.max(1, Math.round(Number(row.count) || 1)),
      questionType: row.questionType || 'mcq',
    };
    if (row.chapter && row.chapter.trim()) {
      clean.chapter = row.chapter.trim().slice(0, 200);
    }
    if (row.specification && row.specification.trim()) {
      clean.specification = row.specification.trim().slice(0, 400);
    }
    if (typeof row.pointsPerQuestion === 'number' && Number.isFinite(row.pointsPerQuestion)) {
      clean.pointsPerQuestion = Number(row.pointsPerQuestion.toFixed(2));
    }
    if (Array.isArray(row.subItems) && row.subItems.length > 0) {
      clean.subItems = row.subItems.slice(0, 12).map((si) => {
        const cleanSi: Record<string, unknown> = {
          label: String(si.label || '').slice(0, 40),
          content: String(si.content || '').slice(0, 260),
          difficulty: si.difficulty,
        };
        if (typeof si.points === 'number' && Number.isFinite(si.points) && si.points > 0) {
          cleanSi.points = Number(si.points.toFixed(2));
        }
        return cleanSi;
      });
    }
    return clean;
  });
  try {
    await setDoc(doc(db, 'exams', id), {
      id,
      title: exam.title.slice(0, 240),
      grade: exam.grade,
      durationMinutes: exam.durationMinutes,
      matrixSummary: sanitizedMatrix,
      questionIds: exam.questionIds.slice(0, 100),
      createdBy: uid,
      createdByName: exam.createdByName.slice(0, 120),
      isPracticePublic: true,
      createdAt: serverTimestamp(),
    });
    invalidateReadCache('exams:');
    return { ...exam, id, createdBy: uid, createdAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteFirestoreExam(id: string): Promise<void> {
  const path = `exams/${id}`;
  try {
    await deleteDoc(doc(db, 'exams', id));
    invalidateReadCache('exams:');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveFirestoreExamAttempt(
  attempt: Omit<ExamAttempt, 'id' | 'completedAt'>
): Promise<ExamAttempt> {
  const id = makeId('att');
  const path = `examAttempts/${id}`;
  const uid = auth.currentUser?.uid || attempt.studentId;
  try {
    await setDoc(doc(db, 'examAttempts', id), {
      id,
      examId: attempt.examId,
      examTitle: attempt.examTitle.slice(0, 240),
      studentId: uid,
      studentName: attempt.studentName.slice(0, 120),
      answers: attempt.answers,
      score: attempt.score,
      maxScore: attempt.maxScore,
      correctCount: attempt.correctCount,
      totalQuestions: attempt.totalQuestions,
      completedAt: serverTimestamp(),
    });
    invalidateReadCache(`examAttempts:${uid}`);
    return { ...attempt, id, studentId: uid, completedAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listStudentFirestoreExamAttempts(uid: string): Promise<ExamAttempt[]> {
  const path = 'examAttempts';
  return cachedRead(`examAttempts:${uid}`, 60_000, async () => {
    try {
      const q = query(collection(db, path), where('studentId', '==', uid), limit(100));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          ...(data as Omit<ExamAttempt, 'completedAt'>),
          id: d.id,
          completedAt: tsToIso(data.completedAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

// ================================
// ASSIGNMENTS & SUBMISSIONS
// ================================
export async function listFirestoreAssignments(): Promise<Assignment[]> {
  const path = 'assignments';
  return cachedRead('assignments:all', 300_000, async () => {
    try {
      const q = query(collection(db, path), where('grade', 'in', ['10', '11', '12']), limit(40));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          ...(data as Omit<Assignment, 'createdAt'>),
          id: d.id,
          createdAt: tsToIso(data.createdAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

export async function saveFirestoreAssignment(
  a: Omit<Assignment, 'id' | 'createdAt'>
): Promise<Assignment> {
  const id = makeId('assign');
  const path = `assignments/${id}`;
  const uid = auth.currentUser?.uid || a.createdBy;
  // Sanitize essayPrompts and enforce a safe total raster image budget (< 650 KB) for Firestore 1MB doc limit
  let imgBudget = 650_000;
  const safeEssayPrompts = a.essayPrompts.slice(0, 10).map((ep) => {
    const clean: Record<string, unknown> = {
      id: ep.id,
      prompt: String(ep.prompt || '').slice(0, 4000),
      maxPoints: Number(ep.maxPoints) || 2,
    };
    if (ep.visualSpec && ep.visualSpec.kind && ep.visualSpec.caption) {
      clean.visualSpec = JSON.parse(JSON.stringify(ep.visualSpec));
    }
    if (
      typeof ep.imageDataUrl === 'string' &&
      ep.imageDataUrl.startsWith('data:image/') &&
      ep.imageDataUrl.length <= 220_000 &&
      ep.imageDataUrl.length <= imgBudget
    ) {
      clean.imageDataUrl = ep.imageDataUrl;
      imgBudget -= ep.imageDataUrl.length;
    }
    if (typeof ep.solutionGuide === 'string' && ep.solutionGuide.trim()) {
      clean.solutionGuide = ep.solutionGuide.trim().slice(0, 4000);
    }
    if (ep.solutionVisualSpec && ep.solutionVisualSpec.kind && ep.solutionVisualSpec.caption) {
      clean.solutionVisualSpec = JSON.parse(JSON.stringify(ep.solutionVisualSpec));
    }
    if (
      typeof ep.solutionImageDataUrl === 'string' &&
      ep.solutionImageDataUrl.startsWith('data:image/') &&
      ep.solutionImageDataUrl.length <= 220_000 &&
      ep.solutionImageDataUrl.length <= imgBudget
    ) {
      clean.solutionImageDataUrl = ep.solutionImageDataUrl;
      imgBudget -= ep.solutionImageDataUrl.length;
    }
    return clean;
  });

  try {
    await setDoc(doc(db, 'assignments', id), {
      id,
      title: a.title.slice(0, 240),
      description: a.description.slice(0, 1000),
      grade: a.grade,
      className: a.className.slice(0, 32),
      dueDate: a.dueDate.slice(0, 32),
      mcqQuestionIds: a.mcqQuestionIds.slice(0, 60),
      essayPrompts: safeEssayPrompts,
      createdBy: uid,
      createdByName: a.createdByName.slice(0, 120),
      createdAt: serverTimestamp(),
    });
    invalidateReadCache('assignments:');
    return { ...a, id, createdBy: uid, createdAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteFirestoreAssignment(id: string): Promise<void> {
  const path = `assignments/${id}`;
  try {
    await deleteDoc(doc(db, 'assignments', id));
    invalidateReadCache('assignments:');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listSubmissionsForTeacher(
  assignmentId: string,
  ownerId: string
): Promise<Submission[]> {
  const path = `assignments/${assignmentId}/submissions`;
  return cachedRead(`submissions:${assignmentId}:${ownerId}`, 120_000, async () => {
    try {
      const q = query(collection(db, path), where('assignmentOwnerId', '==', ownerId), limit(120));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          ...(data as Omit<Submission, 'submittedAt' | 'gradedAt'>),
          id: d.id,
          submittedAt: tsToIso(data.submittedAt),
          gradedAt: data.gradedAt ? tsToIso(data.gradedAt) : undefined,
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }, false);
}

export async function getStudentSubmission(
  assignmentId: string,
  studentId: string
): Promise<Submission | null> {
  const path = `assignments/${assignmentId}/submissions/${studentId}`;
  try {
    return await cachedRead<Submission | null>(`sub:${assignmentId}:${studentId}`, 120_000, async () => {
      const snap = await getDoc(doc(db, 'assignments', assignmentId, 'submissions', studentId));
      if (!snap.exists()) return null;
      const data = snap.data();
      return {
        ...(data as Omit<Submission, 'submittedAt' | 'gradedAt'>),
        id: snap.id,
        submittedAt: tsToIso(data.submittedAt),
        gradedAt: data.gradedAt ? tsToIso(data.gradedAt) : undefined,
      };
    }, false);
  } catch {
    return null;
  }
}

export async function saveFirestoreSubmission(params: {
  assignmentId: string;
  assignmentTitle: string;
  assignmentOwnerId: string;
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
  essayAttachments?: Record<string, import('../types.ts').EssayAttachment[]>;
  essayMaxScore: number;
  status: 'pending_grading' | 'graded';
}): Promise<Submission> {
  const path = `assignments/${params.assignmentId}/submissions/${params.studentId}`;
  const cleanAttachments = params.essayAttachments ?? {};
  const hasAttachments = Object.values(cleanAttachments).some((list) => list && list.length > 0);
  const clampScore = (v: number | undefined) =>
    Math.max(0, Math.min(100, Number((Number(v) || 0).toFixed(2))));

  const payload = {
    id: params.studentId,
    assignmentId: params.assignmentId,
    assignmentTitle: params.assignmentTitle.slice(0, 240),
    assignmentOwnerId: params.assignmentOwnerId,
    studentId: params.studentId,
    studentName: params.studentName.slice(0, 120),
    studentClass: params.studentClass.slice(0, 32),
    mcqAnswers: params.mcqAnswers,
    mcqScore: clampScore(params.mcqScore),
    mcqMaxScore: clampScore(params.mcqMaxScore),
    ...(typeof params.part1Score === 'number' ? { part1Score: clampScore(params.part1Score) } : {}),
    ...(typeof params.part1Max === 'number' ? { part1Max: clampScore(params.part1Max) } : {}),
    ...(typeof params.part2Score === 'number' ? { part2Score: clampScore(params.part2Score) } : {}),
    ...(typeof params.part2Max === 'number' ? { part2Max: clampScore(params.part2Max) } : {}),
    ...(typeof params.part3Score === 'number' ? { part3Score: clampScore(params.part3Score) } : {}),
    ...(typeof params.part3Max === 'number' ? { part3Max: clampScore(params.part3Max) } : {}),
    essayAnswers: params.essayAnswers,
    ...(hasAttachments ? { essayAttachments: cleanAttachments } : {}),
    essayScores: {},
    essayMaxScore: clampScore(params.essayMaxScore),
    essayFeedback: '',
    totalScore: clampScore(params.mcqScore),
    maxTotalScore: clampScore(params.mcqMaxScore + params.essayMaxScore),
    status: params.status,
    submittedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'assignments', params.assignmentId, 'submissions', params.studentId), payload);
    invalidateReadCache(`submissions:${params.assignmentId}`);
    return {
      ...payload,
      ...(hasAttachments ? { essayAttachments: cleanAttachments } : {}),
      submittedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function gradeFirestoreSubmission(params: {
  assignmentId: string;
  studentId: string;
  mcqScore: number;
  essayScores: Record<string, number>;
  essayFeedback: string;
}): Promise<void> {
  const path = `assignments/${params.assignmentId}/submissions/${params.studentId}`;
  const essaySum = Object.values(params.essayScores).reduce((s, v) => s + Number(v || 0), 0);
  try {
    await updateDoc(doc(db, 'assignments', params.assignmentId, 'submissions', params.studentId), {
      essayScores: params.essayScores,
      essayFeedback: params.essayFeedback.slice(0, 2000),
      totalScore: Number((params.mcqScore + essaySum).toFixed(2)),
      status: 'graded',
      gradedAt: serverTimestamp(),
    });
    invalidateReadCache(`submissions:${params.assignmentId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ================================
// HOMEROOM CLASSES & STUDENTS
// ================================
export async function listFirestoreHomeroomClasses(teacherId: string): Promise<HomeroomClass[]> {
  const path = 'homeroomClasses';
  return cachedRead(`homeroomClasses:${teacherId}`, 120_000, async () => {
    try {
      const q = query(collection(db, path), where('teacherId', '==', teacherId), limit(50));
      const snap = await getDocs(q);
      return snap.docs.map((d) => ({
        id: d.id,
        name: String(d.data().name),
        schoolYear: String(d.data().schoolYear),
        teacherId: String(d.data().teacherId),
        teacherName: String(d.data().teacherName),
      }));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

export async function createFirestoreHomeroomClass(params: {
  name: string;
  schoolYear: string;
  teacherId: string;
  teacherName: string;
}): Promise<HomeroomClass> {
  const id = makeId('cls');
  const path = `homeroomClasses/${id}`;
  try {
    await setDoc(doc(db, 'homeroomClasses', id), {
      id,
      name: params.name.slice(0, 40),
      schoolYear: params.schoolYear.slice(0, 32),
      teacherId: params.teacherId,
      teacherName: params.teacherName.slice(0, 120),
      createdAt: serverTimestamp(),
    });
    invalidateReadCache(`homeroomClasses:${params.teacherId}`);
    return {
      id,
      name: params.name,
      schoolYear: params.schoolYear,
      teacherId: params.teacherId,
      teacherName: params.teacherName,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listFirestoreHomeroomStudents(
  classId: string,
  teacherId: string
): Promise<HomeroomStudent[]> {
  const path = `homeroomClasses/${classId}/students`;
  return cachedRead(`homeroomStudents:${classId}:${teacherId}`, 60_000, async () => {
    try {
      const q = query(collection(db, path), where('teacherId', '==', teacherId), limit(120));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          ...(data as Omit<HomeroomStudent, 'updatedAt'>),
          id: d.id,
          updatedAt: tsToIso(data.updatedAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

export async function saveFirestoreHomeroomStudent(
  classId: string,
  teacherId: string,
  student: Omit<HomeroomStudent, 'id' | 'classId' | 'updatedAt'>,
  existingId?: string
): Promise<HomeroomStudent> {
  const id = existingId || makeId('hr');
  const path = `homeroomClasses/${classId}/students/${id}`;
  const payload: Record<string, unknown> = {
    id,
    classId,
    teacherId,
    studentCode: student.studentCode.slice(0, 32),
    fullName: student.fullName.slice(0, 120),
    gender: student.gender,
    attendanceExcused: Math.max(0, Math.round(student.attendanceExcused || 0)),
    attendanceUnexcused: Math.max(0, Math.round(student.attendanceUnexcused || 0)),
    academicLevel: student.academicLevel,
    conductLevel: student.conductLevel,
    mathAvgScore: Math.max(0, Math.min(10, Number(student.mathAvgScore || 0))),
    parentPhone: student.parentPhone.slice(0, 32),
    merits: student.merits.slice(0, 500),
    violations: student.violations.slice(0, 500),
    notes: (student.notes || '').slice(0, 1000),
    updatedAt: serverTimestamp(),
  };
  if (typeof student.contactBookComment === 'string') {
    payload.contactBookComment = student.contactBookComment.slice(0, 1000);
  }
  if (typeof student.comprehensiveConductComment === 'string') {
    payload.comprehensiveConductComment = student.comprehensiveConductComment.slice(0, 1000);
  }
  if (typeof student.transcriptComment === 'string') {
    payload.transcriptComment = student.transcriptComment.slice(0, 1000);
  }
  if (typeof student.gradebookTt22Comment === 'string') {
    payload.gradebookTt22Comment = student.gradebookTt22Comment.slice(0, 1000);
  }

  try {
    await setDoc(doc(db, 'homeroomClasses', classId, 'students', id), payload);
    invalidateReadCache(`homeroomStudents:${classId}`);
    return {
      ...student,
      id,
      classId,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteFirestoreHomeroomStudent(
  classId: string,
  studentId: string
): Promise<void> {
  const path = `homeroomClasses/${classId}/students/${studentId}`;
  try {
    await deleteDoc(doc(db, 'homeroomClasses', classId, 'students', studentId));
    invalidateReadCache(`homeroomStudents:${classId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ================================
// SUBJECT GRADEBOOK (GVBM)
// ================================
function sanitizeGbScore(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = typeof val === 'number' ? val : Number(String(val).trim().replace(',', '.'));
  if (!Number.isFinite(num) || num < 0 || num > 10) return null;
  return Math.round(num * 100) / 100;
}

export function computeSubjectGradebookMetrics(
  st: Pick<SubjectGradebookStudent, 'tx1' | 'tx2' | 'tx3' | 'tx4' | 'tx5' | 'gk' | 'ck' | 'hk1Avg'>,
  term: GradebookTerm
): {
  termAvg: number | null;
  yearAvg: number | null;
  rating: MoetRating | null;
} {
  const txs = [st.tx1, st.tx2, st.tx3, st.tx4, st.tx5].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  let termAvg: number | null = null;
  if (txs.length >= 1 && st.gk !== null && st.ck !== null) {
    const sum = txs.reduce((a, b) => a + b, 0);
    termAvg = Math.round(((sum + 2 * st.gk + 3 * st.ck) / (txs.length + 5)) * 10) / 10;
  }
  let yearAvg: number | null = null;
  if (st.hk1Avg !== null && termAvg !== null) {
    yearAvg = Math.round(((st.hk1Avg + 2 * termAvg) / 3) * 10) / 10;
  }
  const displayScore = term === 'CN' ? yearAvg ?? termAvg : termAvg;
  let rating: MoetRating | null = null;
  if (displayScore !== null) {
    if (displayScore >= 8.0) rating = 'Tốt';
    else if (displayScore >= 6.5) rating = 'Khá';
    else if (displayScore >= 5.0) rating = 'Đạt';
    else rating = 'Chưa đạt';
  }
  return { termAvg, yearAvg, rating };
}

function mapFirestoreGradebookStudent(
  id: string,
  classId: string,
  data: Record<string, unknown>
): SubjectGradebookStudent {
  const r = data.rating;
  const rating: MoetRating | null =
    r === 'Tốt' || r === 'Khá' || r === 'Đạt' || r === 'Chưa đạt' ? r : null;
  return {
    id,
    gradebookClassId: String(data.gradebookClassId || classId),
    studentCode: String(data.studentCode || ''),
    fullName: String(data.fullName || ''),
    tx1: sanitizeGbScore(data.tx1),
    tx2: sanitizeGbScore(data.tx2),
    tx3: sanitizeGbScore(data.tx3),
    tx4: sanitizeGbScore(data.tx4),
    tx5: sanitizeGbScore(data.tx5),
    gk: sanitizeGbScore(data.gk),
    ck: sanitizeGbScore(data.ck),
    hk1Avg: sanitizeGbScore(data.hk1Avg),
    termAvg: sanitizeGbScore(data.termAvg),
    yearAvg: sanitizeGbScore(data.yearAvg),
    rating,
    aiComment: String(data.aiComment || ''),
    updatedAt: tsToIso(data.updatedAt),
  };
}

export async function listFirestoreGradebookClasses(
  teacherId: string
): Promise<SubjectGradebookClass[]> {
  const path = 'gradebookClasses';
  return cachedRead(`gradebookClasses:${teacherId}`, 120_000, async () => {
    try {
      const q = query(collection(db, path), where('teacherId', '==', teacherId), limit(100));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => {
          const data = d.data();
          const term: GradebookTerm =
            data.term === 'HK1' || data.term === 'HK2' || data.term === 'CN' ? data.term : 'HK2';
          return {
            id: d.id,
            className: String(data.className || ''),
            subjectName: String(data.subjectName || 'Toán'),
            schoolYear: String(data.schoolYear || '2025-2026'),
            term,
            teacherId: String(data.teacherId || teacherId),
            teacherName: String(data.teacherName || 'Giáo viên'),
            createdAt: tsToIso(data.createdAt),
          };
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

export async function createFirestoreGradebookClass(params: {
  className: string;
  subjectName: string;
  schoolYear: string;
  term: GradebookTerm;
  teacherId: string;
  teacherName: string;
}): Promise<SubjectGradebookClass> {
  const id = makeId('gb_cls');
  const path = `gradebookClasses/${id}`;
  const cleanClassName = params.className.trim().slice(0, 40) || '12A1';
  const cleanSubject = params.subjectName.trim().slice(0, 60) || 'Toán';
  const cleanYear = params.schoolYear.trim().slice(0, 32) || '2025-2026';
  const safeTerm: GradebookTerm =
    params.term === 'HK1' || params.term === 'HK2' || params.term === 'CN' ? params.term : 'HK2';
  const cleanTeacherName = params.teacherName.trim().slice(0, 120) || 'Giáo viên';
  try {
    await setDoc(doc(db, 'gradebookClasses', id), {
      id,
      className: cleanClassName,
      subjectName: cleanSubject,
      schoolYear: cleanYear,
      term: safeTerm,
      teacherId: params.teacherId,
      teacherName: cleanTeacherName,
      createdAt: serverTimestamp(),
    });
    invalidateReadCache(`gradebookClasses:${params.teacherId}`);
    return {
      id,
      className: cleanClassName,
      subjectName: cleanSubject,
      schoolYear: cleanYear,
      term: safeTerm,
      teacherId: params.teacherId,
      teacherName: cleanTeacherName,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFirestoreGradebookClassTerm(
  classId: string,
  teacherId: string,
  term: GradebookTerm,
  students: SubjectGradebookStudent[]
): Promise<SubjectGradebookStudent[]> {
  const path = `gradebookClasses/${classId}`;
  try {
    await updateDoc(doc(db, 'gradebookClasses', classId), { term });
    const recomputed = students.map((st) => {
      const m = computeSubjectGradebookMetrics(st, term);
      return { ...st, ...m, updatedAt: new Date().toISOString() };
    });
    const chunkSize = 350;
    for (let i = 0; i < recomputed.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const st of recomputed.slice(i, i + chunkSize)) {
        batch.update(doc(db, 'gradebookClasses', classId, 'students', st.id), {
          teacherId,
          gradebookClassId: classId,
          termAvg: st.termAvg,
          yearAvg: st.yearAvg,
          rating: st.rating,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    invalidateReadCache(`gradebookClasses:${teacherId}`);
    invalidateReadCache(`gradebookStudents:${classId}`);
    return recomputed;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreGradebookClass(
  classId: string,
  teacherId: string
): Promise<void> {
  const path = `gradebookClasses/${classId}`;
  try {
    const q = query(
      collection(db, 'gradebookClasses', classId, 'students'),
      where('teacherId', '==', teacherId),
      limit(300)
    );
    const snap = await getDocs(q);
    const docs = snap.docs;
    const chunkSize = 350;
    for (let i = 0; i < docs.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const d of docs.slice(i, i + chunkSize)) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
    await deleteDoc(doc(db, 'gradebookClasses', classId));
    invalidateReadCache(`gradebookClasses:${teacherId}`);
    invalidateReadCache(`gradebookStudents:${classId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listFirestoreGradebookStudents(
  classId: string,
  teacherId: string
): Promise<SubjectGradebookStudent[]> {
  const path = `gradebookClasses/${classId}/students`;
  return cachedRead(`gradebookStudents:${classId}:${teacherId}`, 60_000, async () => {
    try {
      const q = query(collection(db, path), where('teacherId', '==', teacherId), limit(500));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => mapFirestoreGradebookStudent(d.id, classId, d.data() as Record<string, unknown>))
        .sort((a, b) => a.id.localeCompare(b.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

export async function batchCreateFirestoreGradebookStudents(
  classId: string,
  teacherId: string,
  term: GradebookTerm,
  rows: Array<Partial<SubjectGradebookStudent>>
): Promise<SubjectGradebookStudent[]> {
  const path = `gradebookClasses/${classId}/students`;
  const nowIso = new Date().toISOString();
  const baseStamp = Date.now().toString(36);
  const created: SubjectGradebookStudent[] = [];

  try {
    const validRows = rows.slice(0, 150).filter((r) => (r.fullName ?? '').trim().length > 0);
    const chunkSize = 350;
    for (let start = 0; start < validRows.length; start += chunkSize) {
      const batch = writeBatch(db);
      const slice = validRows.slice(start, start + chunkSize);
      slice.forEach((item, idx) => {
        const globalIdx = start + idx;
        const paddedIdx = String(globalIdx).padStart(3, '0');
        const id = `gb_st_${baseStamp}_${paddedIdx}_${Math.random().toString(36).slice(2, 6)}`;
        const scores = {
          tx1: sanitizeGbScore(item.tx1),
          tx2: sanitizeGbScore(item.tx2),
          tx3: sanitizeGbScore(item.tx3),
          tx4: sanitizeGbScore(item.tx4),
          tx5: sanitizeGbScore(item.tx5),
          gk: sanitizeGbScore(item.gk),
          ck: sanitizeGbScore(item.ck),
          hk1Avg: sanitizeGbScore(item.hk1Avg),
        };
        const metrics = computeSubjectGradebookMetrics(scores, term);
        const fullName = (item.fullName ?? '').trim().slice(0, 120);
        const studentCode = (item.studentCode ?? '').trim().slice(0, 32);
        const aiComment = (item.aiComment ?? '').trim().slice(0, 800);

        batch.set(doc(db, 'gradebookClasses', classId, 'students', id), {
          id,
          gradebookClassId: classId,
          teacherId,
          studentCode,
          fullName,
          ...scores,
          ...metrics,
          aiComment,
          updatedAt: serverTimestamp(),
        });

        created.push({
          id,
          gradebookClassId: classId,
          studentCode,
          fullName,
          ...scores,
          ...metrics,
          aiComment,
          updatedAt: nowIso,
        });
      });
      await batch.commit();
    }
    invalidateReadCache(`gradebookStudents:${classId}`);
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function batchReplaceFirestoreGradebookStudents(
  classId: string,
  teacherId: string,
  term: GradebookTerm,
  rows: Array<Partial<SubjectGradebookStudent>>
): Promise<SubjectGradebookStudent[]> {
  const path = `gradebookClasses/${classId}/students`;
  try {
    const q = query(
      collection(db, 'gradebookClasses', classId, 'students'),
      where('teacherId', '==', teacherId),
      limit(500)
    );
    const snap = await getDocs(q);
    const docs = snap.docs;
    const chunkSize = 350;
    for (let i = 0; i < docs.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const d of docs.slice(i, i + chunkSize)) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
    invalidateReadCache(`gradebookStudents:${classId}`);
    return await batchCreateFirestoreGradebookStudents(classId, teacherId, term, rows);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function batchDeleteFirestoreGradebookStudents(
  classId: string,
  studentIds: string[]
): Promise<void> {
  const path = `gradebookClasses/${classId}/students`;
  try {
    const chunkSize = 350;
    for (let i = 0; i < studentIds.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const sid of studentIds.slice(i, i + chunkSize)) {
        batch.delete(doc(db, 'gradebookClasses', classId, 'students', sid));
      }
      await batch.commit();
    }
    invalidateReadCache(`gradebookStudents:${classId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateFirestoreGradebookStudent(
  classId: string,
  student: SubjectGradebookStudent,
  term: GradebookTerm
): Promise<SubjectGradebookStudent> {
  const path = `gradebookClasses/${classId}/students/${student.id}`;
  const scores = {
    tx1: sanitizeGbScore(student.tx1),
    tx2: sanitizeGbScore(student.tx2),
    tx3: sanitizeGbScore(student.tx3),
    tx4: sanitizeGbScore(student.tx4),
    tx5: sanitizeGbScore(student.tx5),
    gk: sanitizeGbScore(student.gk),
    ck: sanitizeGbScore(student.ck),
    hk1Avg: sanitizeGbScore(student.hk1Avg),
  };
  const metrics = computeSubjectGradebookMetrics(scores, term);
  const aiComment = (student.aiComment ?? '').trim().slice(0, 800);
  try {
    await updateDoc(doc(db, 'gradebookClasses', classId, 'students', student.id), {
      studentCode: (student.studentCode ?? '').trim().slice(0, 32),
      fullName: (student.fullName ?? '').trim().slice(0, 120) || 'Học sinh',
      ...scores,
      ...metrics,
      aiComment,
      updatedAt: serverTimestamp(),
    });
    invalidateReadCache(`gradebookStudents:${classId}`);
    return {
      ...student,
      ...scores,
      ...metrics,
      aiComment,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function batchUpdateFirestoreGradebookComments(
  classId: string,
  students: SubjectGradebookStudent[]
): Promise<void> {
  const path = `gradebookClasses/${classId}/students`;
  try {
    const chunkSize = 350;
    for (let i = 0; i < students.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const st of students.slice(i, i + chunkSize)) {
        batch.update(doc(db, 'gradebookClasses', classId, 'students', st.id), {
          termAvg: sanitizeGbScore(st.termAvg),
          yearAvg: sanitizeGbScore(st.yearAvg),
          rating: st.rating ?? null,
          aiComment: (st.aiComment ?? '').trim().slice(0, 800),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    invalidateReadCache(`gradebookStudents:${classId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreGradebookStudent(
  classId: string,
  studentId: string
): Promise<void> {
  const path = `gradebookClasses/${classId}/students/${studentId}`;
  try {
    await deleteDoc(doc(db, 'gradebookClasses', classId, 'students', studentId));
    invalidateReadCache(`gradebookStudents:${classId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ================================
// ONLINE EXAM ROOMS (PHÒNG THI TRỰC TUYẾN)
// ================================
function mapFirestoreExamRoom(id: string, d: Record<string, unknown>): OnlineExamRoom {
  const category: OnlineExamCategory =
    d.category === 'quick_test' || d.category === 'midterm_final' || d.category === 'thpt_qg'
      ? d.category
      : 'midterm_final';
  const mode: OnlineExamMode = d.mode === 'exam' ? 'exam' : 'practice';
  const status: OnlineExamRoomStatus =
    d.status === 'waiting' || d.status === 'closed' ? d.status : 'open';

  return {
    id,
    title: String(d.title || ''),
    category,
    mode,
    grade: (d.grade === '10' || d.grade === '11' ? d.grade : '12') as OnlineExamRoom['grade'],
    targetClass: String(d.targetClass || 'Tất cả'),
    termLabel: String(d.termLabel || 'Ôn thi'),
    examId: String(d.examId || ''),
    examTitle: String(d.examTitle || ''),
    questionIds: Array.isArray(d.questionIds) ? d.questionIds.map(String) : [],
    durationMinutes: Number(d.durationMinutes ?? 45),
    accessCode: String(d.accessCode || ''),
    shuffleQuestions: Boolean(d.shuffleQuestions),
    shuffleOptions: Boolean(d.shuffleOptions),
    allowRetake: Boolean(d.allowRetake),
    showSolutionsAfterSubmit: d.showSolutionsAfterSubmit !== false,
    detectTabSwitch: Boolean(d.detectTabSwitch),
    status,
    scheduledStartAt: d.scheduledStartAt ? String(d.scheduledStartAt) : undefined,
    scheduledEndAt: d.scheduledEndAt ? String(d.scheduledEndAt) : undefined,
    startedAt: d.startedAt ? String(d.startedAt) : undefined,
    instructions: String(d.instructions || ''),
    createdBy: String(d.createdBy || ''),
    createdByName: String(d.createdByName || 'Giáo viên'),
    createdAt: tsToIso(d.createdAt),
  };
}

function mapFirestoreExamRoomAttempt(id: string, roomId: string, d: Record<string, unknown>): OnlineExamAttempt {
  return {
    id,
    roomId: String(d.roomId || roomId),
    roomOwnerId: String(d.roomOwnerId || ''),
    roomTitle: String(d.roomTitle || ''),
    examId: String(d.examId || ''),
    studentId: String(d.studentId || ''),
    studentName: String(d.studentName || 'Học sinh'),
    studentClass: String(d.studentClass || ''),
    attemptNumber: Number(d.attemptNumber ?? 1),
    answers: (d.answers as OnlineExamAttempt['answers']) || {},
    essayAttachments: (d.essayAttachments as OnlineExamAttempt['essayAttachments']) || undefined,
    part1Score: Number(d.part1Score ?? 0),
    part1Max: Number(d.part1Max ?? 0),
    part2Score: Number(d.part2Score ?? 0),
    part2Max: Number(d.part2Max ?? 0),
    part3Score: Number(d.part3Score ?? 0),
    part3Max: Number(d.part3Max ?? 0),
    part4Score: Number(d.part4Score ?? 0),
    part4Max: Number(d.part4Max ?? 0),
    essayScores: (d.essayScores as Record<string, number>) || {},
    essayFeedback: String(d.essayFeedback || ''),
    totalScore: Number(d.totalScore ?? 0),
    maxTotalScore: Number(d.maxTotalScore ?? 10),
    correctCount: Number(d.correctCount ?? 0),
    totalQuestions: Number(d.totalQuestions ?? 1),
    durationUsedSec: Number(d.durationUsedSec ?? 0),
    tabSwitchCount: Number(d.tabSwitchCount ?? 0),
    autoSubmitted: Boolean(d.autoSubmitted),
    status: d.status === 'pending_grading' ? 'pending_grading' : 'graded',
    submittedAt: tsToIso(d.submittedAt),
    gradedAt: d.gradedAt ? tsToIso(d.gradedAt) : undefined,
  };
}

export async function listFirestoreExamRooms(): Promise<OnlineExamRoom[]> {
  const path = 'examRooms';
  return cachedRead('examRooms:all', 180_000, async () => {
    try {
      const q = query(collection(db, path), where('grade', 'in', ['10', '11', '12']), limit(30));
      const snap = await getDocs(q);
      return snap.docs
        .map((docSnap) => mapFirestoreExamRoom(docSnap.id, docSnap.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  });
}

export async function saveFirestoreExamRoom(
  room: Omit<OnlineExamRoom, 'id' | 'createdAt'>
): Promise<OnlineExamRoom> {
  const id = makeId('room');
  const path = `examRooms/${id}`;
  const cleanTitle = room.title.trim().slice(0, 240) || 'Phòng thi trực tuyến';
  const cleanTargetClass = room.targetClass.trim().slice(0, 40) || 'Tất cả';
  const cleanTermLabel = room.termLabel.trim().slice(0, 80) || 'Ôn thi';
  const cleanExamTitle = room.examTitle.trim().slice(0, 240) || cleanTitle;
  const cleanCode = room.accessCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
  const cleanDuration = Math.min(240, Math.max(5, Math.round(Number(room.durationMinutes) || 20)));
  const cleanInstructions = (room.instructions || '').trim().slice(0, 1000);
  const cleanCreatorName = (room.createdByName || 'Giáo viên').trim().slice(0, 120);
  const cleanQuestionIds = room.questionIds.filter(Boolean).slice(0, 100);

  const payload: Record<string, unknown> = {
    id,
    title: cleanTitle,
    category: room.category,
    mode: room.mode,
    grade: room.grade,
    targetClass: cleanTargetClass,
    termLabel: cleanTermLabel,
    examId: room.examId,
    examTitle: cleanExamTitle,
    questionIds: cleanQuestionIds,
    durationMinutes: cleanDuration,
    accessCode: cleanCode,
    shuffleQuestions: Boolean(room.shuffleQuestions),
    shuffleOptions: Boolean(room.shuffleOptions),
    allowRetake: Boolean(room.allowRetake),
    showSolutionsAfterSubmit: Boolean(room.showSolutionsAfterSubmit),
    detectTabSwitch: Boolean(room.detectTabSwitch),
    status: room.status,
    instructions: cleanInstructions,
    createdBy: room.createdBy,
    createdByName: cleanCreatorName,
    createdAt: serverTimestamp(),
  };
  if (room.scheduledStartAt) payload.scheduledStartAt = room.scheduledStartAt.slice(0, 40);
  if (room.scheduledEndAt) payload.scheduledEndAt = room.scheduledEndAt.slice(0, 40);
  if (room.startedAt) payload.startedAt = room.startedAt.slice(0, 40);

  try {
    await setDoc(doc(db, 'examRooms', id), payload);
    invalidateReadCache('examRooms:');
    return {
      ...room,
      id,
      title: cleanTitle,
      targetClass: cleanTargetClass,
      termLabel: cleanTermLabel,
      examTitle: cleanExamTitle,
      questionIds: cleanQuestionIds,
      durationMinutes: cleanDuration,
      accessCode: cleanCode,
      instructions: cleanInstructions,
      createdByName: cleanCreatorName,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFirestoreExamRoom(
  roomId: string,
  patch: Partial<
    Pick<
      OnlineExamRoom,
      | 'title'
      | 'category'
      | 'mode'
      | 'targetClass'
      | 'termLabel'
      | 'durationMinutes'
      | 'accessCode'
      | 'shuffleQuestions'
      | 'shuffleOptions'
      | 'allowRetake'
      | 'showSolutionsAfterSubmit'
      | 'detectTabSwitch'
      | 'status'
      | 'scheduledStartAt'
      | 'scheduledEndAt'
      | 'startedAt'
      | 'instructions'
    >
  >
): Promise<void> {
  const path = `examRooms/${roomId}`;
  const cleanPatch: Record<string, unknown> = {};
  if (patch.title !== undefined) cleanPatch.title = patch.title.trim().slice(0, 240);
  if (patch.category !== undefined) cleanPatch.category = patch.category;
  if (patch.mode !== undefined) cleanPatch.mode = patch.mode;
  if (patch.targetClass !== undefined) cleanPatch.targetClass = patch.targetClass.trim().slice(0, 40);
  if (patch.termLabel !== undefined) cleanPatch.termLabel = patch.termLabel.trim().slice(0, 80);
  if (patch.durationMinutes !== undefined) {
    cleanPatch.durationMinutes = Math.min(240, Math.max(5, Math.round(Number(patch.durationMinutes) || 20)));
  }
  if (patch.accessCode !== undefined) {
    cleanPatch.accessCode = patch.accessCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
  }
  if (patch.shuffleQuestions !== undefined) cleanPatch.shuffleQuestions = Boolean(patch.shuffleQuestions);
  if (patch.shuffleOptions !== undefined) cleanPatch.shuffleOptions = Boolean(patch.shuffleOptions);
  if (patch.allowRetake !== undefined) cleanPatch.allowRetake = Boolean(patch.allowRetake);
  if (patch.showSolutionsAfterSubmit !== undefined) {
    cleanPatch.showSolutionsAfterSubmit = Boolean(patch.showSolutionsAfterSubmit);
  }
  if (patch.detectTabSwitch !== undefined) cleanPatch.detectTabSwitch = Boolean(patch.detectTabSwitch);
  if (patch.status !== undefined) cleanPatch.status = patch.status;
  if (patch.scheduledStartAt !== undefined) cleanPatch.scheduledStartAt = patch.scheduledStartAt.slice(0, 40);
  if (patch.scheduledEndAt !== undefined) cleanPatch.scheduledEndAt = patch.scheduledEndAt.slice(0, 40);
  if (patch.startedAt !== undefined) cleanPatch.startedAt = patch.startedAt.slice(0, 40);
  if (patch.instructions !== undefined) cleanPatch.instructions = patch.instructions.trim().slice(0, 1000);

  try {
    await updateDoc(doc(db, 'examRooms', roomId), cleanPatch);
    invalidateReadCache('examRooms:');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreExamRoom(roomId: string, ownerId: string): Promise<void> {
  const path = `examRooms/${roomId}`;
  try {
    const q = query(
      collection(db, 'examRooms', roomId, 'attempts'),
      where('roomOwnerId', '==', ownerId),
      limit(300)
    );
    const snap = await getDocs(q).catch(() => null);
    if (snap && snap.docs.length > 0) {
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    await deleteDoc(doc(db, 'examRooms', roomId));
    invalidateReadCache('examRooms:');
    invalidateReadCache(`examRoomAttempts:${roomId}:`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listFirestoreExamRoomAttemptsForTeacher(
  roomId: string,
  ownerId: string,
  isAdminUser = false
): Promise<OnlineExamAttempt[]> {
  const path = `examRooms/${roomId}/attempts`;
  return cachedRead(`examRoomAttempts:${roomId}:t:${ownerId}:${isAdminUser ? '1' : '0'}`, 120_000, async () => {
    try {
      const q = isAdminUser
        ? query(collection(db, path), limit(120))
        : query(collection(db, path), where('roomOwnerId', '==', ownerId), limit(120));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => mapFirestoreExamRoomAttempt(d.id, roomId, d.data() as Record<string, unknown>))
        .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }, false);
}

export async function listFirestoreExamRoomAttemptsForStudent(
  roomId: string,
  studentId: string
): Promise<OnlineExamAttempt[]> {
  const path = `examRooms/${roomId}/attempts`;
  return cachedRead(`examRoomAttempts:${roomId}:s:${studentId}`, 120_000, async () => {
    try {
      const q = query(collection(db, path), where('studentId', '==', studentId), limit(30));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => mapFirestoreExamRoomAttempt(d.id, roomId, d.data() as Record<string, unknown>))
        .sort((a, b) => a.attemptNumber - b.attemptNumber);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }, false);
}

function sanitizeAttemptAnswers(
  raw: OnlineExamAttempt['answers'] | undefined
): OnlineExamAttempt['answers'] {
  const out: OnlineExamAttempt['answers'] = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    if (typeof v === 'number') {
      if (Number.isFinite(v)) out[k] = v;
    } else if (typeof v === 'string') {
      out[k] = v;
    } else if (Array.isArray(v)) {
      out[k] = v.map((item) => (typeof item === 'boolean' ? item : null));
    }
  }
  return out;
}

export async function saveFirestoreExamRoomAttempt(
  attempt: Omit<OnlineExamAttempt, 'id' | 'submittedAt'>,
  singleAttemptMode: boolean
): Promise<OnlineExamAttempt> {
  const attemptId = singleAttemptMode
    ? attempt.studentId
    : `${attempt.studentId}_lan_${attempt.attemptNumber}_${Date.now().toString(36).slice(-4)}`;
  const path = `examRooms/${attempt.roomId}/attempts/${attemptId}`;
  const docRef = doc(db, 'examRooms', attempt.roomId, 'attempts', attemptId);

  const safeAnswers = sanitizeAttemptAnswers(attempt.answers);
  const safeNum = (val: unknown, fallback = 0) => {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };

  const payload: Record<string, unknown> = {
    id: attemptId,
    roomId: attempt.roomId,
    roomOwnerId: attempt.roomOwnerId,
    roomTitle: attempt.roomTitle.trim().slice(0, 240) || 'Phòng thi',
    examId: attempt.examId,
    studentId: attempt.studentId,
    studentName: attempt.studentName.trim().slice(0, 120) || 'Học sinh',
    studentClass: (attempt.studentClass || '').trim().slice(0, 32),
    attemptNumber: Math.max(1, Math.min(200, Math.round(safeNum(attempt.attemptNumber, 1)))),
    answers: safeAnswers,
    part1Score: Math.max(0, Math.min(100, safeNum(attempt.part1Score, 0))),
    part1Max: Math.max(0, Math.min(100, safeNum(attempt.part1Max, 0))),
    part2Score: Math.max(0, Math.min(100, safeNum(attempt.part2Score, 0))),
    part2Max: Math.max(0, Math.min(100, safeNum(attempt.part2Max, 0))),
    part3Score: Math.max(0, Math.min(100, safeNum(attempt.part3Score, 0))),
    part3Max: Math.max(0, Math.min(100, safeNum(attempt.part3Max, 0))),
    part4Score: Math.max(0, Math.min(100, safeNum(attempt.part4Score, 0))),
    part4Max: Math.max(0, Math.min(100, safeNum(attempt.part4Max, 0))),
    essayScores: attempt.essayScores || {},
    essayFeedback: (attempt.essayFeedback || '').slice(0, 2000),
    totalScore: Math.max(0, Math.min(100, safeNum(attempt.totalScore, 0))),
    maxTotalScore: Math.max(1, Math.min(100, safeNum(attempt.maxTotalScore, 10))),
    correctCount: Math.max(0, Math.round(safeNum(attempt.correctCount, 0))),
    totalQuestions: Math.max(1, Math.round(safeNum(attempt.totalQuestions, 1))),
    durationUsedSec: Math.max(0, Math.min(86400, Math.round(safeNum(attempt.durationUsedSec, 0)))),
    tabSwitchCount: Math.max(0, Math.min(500, Math.round(safeNum(attempt.tabSwitchCount, 0)))),
    autoSubmitted: Boolean(attempt.autoSubmitted),
    status: attempt.status === 'pending_grading' ? 'pending_grading' : 'graded',
    submittedAt: serverTimestamp(),
  };

  if (attempt.essayAttachments && Object.keys(attempt.essayAttachments).length > 0) {
    const cleanAttach: Record<string, unknown> = {};
    for (const [qId, list] of Object.entries(attempt.essayAttachments)) {
      if (Array.isArray(list) && list.length > 0) {
        cleanAttach[qId] = list.map((f) => ({
          id: String(f.id || ''),
          name: String(f.name || 'file'),
          mimeType: String(f.mimeType || 'application/octet-stream'),
          size: Math.max(0, Number(f.size || 0)),
          dataUrl: String(f.dataUrl || ''),
        }));
      }
    }
    if (Object.keys(cleanAttach).length > 0) {
      payload.essayAttachments = cleanAttach;
    }
  }

  try {
    await setDoc(docRef, payload);
    invalidateReadCache(`examRoomAttempts:${attempt.roomId}:`);
    return {
      ...attempt,
      id: attemptId,
      answers: safeAnswers,
      submittedAt: new Date().toISOString(),
    };
  } catch (error) {
    // If singleAttemptMode already succeeded on an earlier try (e.g. client timed out and retried), return the saved attempt instead of failing
    if (singleAttemptMode) {
      try {
        const existingSnap = await getDoc(docRef);
        if (existingSnap.exists()) {
          return mapFirestoreExamRoomAttempt(
            existingSnap.id,
            attempt.roomId,
            existingSnap.data() as Record<string, unknown>
          );
        }
      } catch {
        // Fall through to standard error handler
      }
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function gradeFirestoreExamRoomAttempt(
  roomId: string,
  attemptId: string,
  essayScores: Record<string, number>,
  part4Score: number,
  essayFeedback: string,
  totalScore: number
): Promise<void> {
  const path = `examRooms/${roomId}/attempts/${attemptId}`;
  try {
    await updateDoc(doc(db, 'examRooms', roomId, 'attempts', attemptId), {
      essayScores,
      part4Score: Math.max(0, Math.min(100, Number(part4Score || 0))),
      essayFeedback: essayFeedback.slice(0, 2000),
      totalScore: Math.max(0, Math.min(100, Number(totalScore || 0))),
      status: 'graded',
      gradedAt: serverTimestamp(),
    });
    invalidateReadCache(`examRoomAttempts:${roomId}:`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}


