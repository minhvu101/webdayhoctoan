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
import { auth, db, handleFirestoreError, OperationType } from './firebase.ts';
import type {
  Assignment,
  DigitalMaterial,
  Exam,
  ExamAttempt,
  GradebookTerm,
  HomeroomClass,
  HomeroomStudent,
  MoetRating,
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

// ================================
// USER PROFILES (PII-isolated)
// ================================
export async function getFirestoreUserProfile(uid: string): Promise<User | null> {
  const path = `users/${uid}`;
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

  return {
    id: params.uid,
    name: params.name,
    email: params.email,
    role: params.role,
    school: 'THPT Bình Long',
    className: params.role === 'student' ? params.className : undefined,
    createdAt: new Date().toISOString(),
  };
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
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

// ================================
// QUESTIONS
// ================================
export async function listFirestoreQuestions(): Promise<Question[]> {
  const path = 'questions';
  try {
    const q = query(collection(db, path), where('grade', 'in', ['10', '11', '12']));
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
  if (q.solutionVisualSpec && q.solutionVisualSpec.kind && q.solutionVisualSpec.caption) {
    payload.solutionVisualSpec = JSON.parse(JSON.stringify(q.solutionVisualSpec));
  }

  try {
    await setDoc(doc(db, 'questions', id), payload);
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

export async function updateFirestoreQuestionVisualSpec(
  id: string,
  solutionVisualSpec: SlideVisualSpec | null
): Promise<void> {
  const path = `questions/${id}`;
  try {
    await updateDoc(doc(db, 'questions', id), {
      solutionVisualSpec:
        solutionVisualSpec && solutionVisualSpec.kind && solutionVisualSpec.caption
          ? JSON.parse(JSON.stringify(solutionVisualSpec))
          : deleteField(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreQuestion(id: string): Promise<void> {
  const path = `questions/${id}`;
  try {
    await deleteDoc(doc(db, 'questions', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ================================
// DIGITAL MATERIALS & COMPLETIONS
// ================================
export async function listFirestoreMaterials(uid?: string): Promise<DigitalMaterial[]> {
  const path = 'materials';
  try {
    const q = query(collection(db, path), where('grade', 'in', ['10', '11', '12']));
    const snap = await getDocs(q);
    const list: DigitalMaterial[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      let completedByStudentIds: string[] = [];
      if (uid) {
        try {
          const compSnap = await getDoc(doc(db, 'materials', d.id, 'completions', uid));
          if (compSnap.exists()) completedByStudentIds = [uid];
        } catch {
          // ignore if not completed
        }
      }
      list.push({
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
        completedByStudentIds,
      });
    }
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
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
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreMaterial(id: string): Promise<void> {
  const path = `materials/${id}`;
  try {
    await deleteDoc(doc(db, 'materials', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ================================
// EXAMS & ATTEMPTS
// ================================
export async function listFirestoreExams(): Promise<Exam[]> {
  const path = 'exams';
  try {
    const q = query(collection(db, path), where('isPracticePublic', '==', true));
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
    return { ...exam, id, createdBy: uid, createdAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteFirestoreExam(id: string): Promise<void> {
  const path = `exams/${id}`;
  try {
    await deleteDoc(doc(db, 'exams', id));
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
    return { ...attempt, id, studentId: uid, completedAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listStudentFirestoreExamAttempts(uid: string): Promise<ExamAttempt[]> {
  const path = 'examAttempts';
  try {
    const q = query(collection(db, path), where('studentId', '==', uid));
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
}

// ================================
// ASSIGNMENTS & SUBMISSIONS
// ================================
export async function listFirestoreAssignments(): Promise<Assignment[]> {
  const path = 'assignments';
  try {
    const q = query(collection(db, path), where('grade', 'in', ['10', '11', '12']));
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
}

export async function saveFirestoreAssignment(
  a: Omit<Assignment, 'id' | 'createdAt'>
): Promise<Assignment> {
  const id = makeId('assign');
  const path = `assignments/${id}`;
  const uid = auth.currentUser?.uid || a.createdBy;
  try {
    await setDoc(doc(db, 'assignments', id), {
      id,
      title: a.title.slice(0, 240),
      description: a.description.slice(0, 1000),
      grade: a.grade,
      className: a.className.slice(0, 32),
      dueDate: a.dueDate.slice(0, 32),
      mcqQuestionIds: a.mcqQuestionIds.slice(0, 60),
      essayPrompts: a.essayPrompts.slice(0, 10),
      createdBy: uid,
      createdByName: a.createdByName.slice(0, 120),
      createdAt: serverTimestamp(),
    });
    return { ...a, id, createdBy: uid, createdAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteFirestoreAssignment(id: string): Promise<void> {
  const path = `assignments/${id}`;
  try {
    await deleteDoc(doc(db, 'assignments', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listSubmissionsForTeacher(
  assignmentId: string,
  ownerId: string
): Promise<Submission[]> {
  const path = `assignments/${assignmentId}/submissions`;
  try {
    const q = query(collection(db, path), where('assignmentOwnerId', '==', ownerId));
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
}

export async function getStudentSubmission(
  assignmentId: string,
  studentId: string
): Promise<Submission | null> {
  const path = `assignments/${assignmentId}/submissions/${studentId}`;
  try {
    const snap = await getDoc(doc(db, 'assignments', assignmentId, 'submissions', studentId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      ...(data as Omit<Submission, 'submittedAt' | 'gradedAt'>),
      id: snap.id,
      submittedAt: tsToIso(data.submittedAt),
      gradedAt: data.gradedAt ? tsToIso(data.gradedAt) : undefined,
    };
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
  mcqAnswers: Record<string, number>;
  mcqScore: number;
  mcqMaxScore: number;
  essayAnswers: Record<string, string>;
  essayAttachments?: Record<string, import('../types.ts').EssayAttachment[]>;
  essayMaxScore: number;
  status: 'pending_grading' | 'graded';
}): Promise<Submission> {
  const path = `assignments/${params.assignmentId}/submissions/${params.studentId}`;
  const cleanAttachments = params.essayAttachments ?? {};
  const hasAttachments = Object.values(cleanAttachments).some((list) => list && list.length > 0);
  const payload = {
    id: params.studentId,
    assignmentId: params.assignmentId,
    assignmentTitle: params.assignmentTitle.slice(0, 240),
    assignmentOwnerId: params.assignmentOwnerId,
    studentId: params.studentId,
    studentName: params.studentName.slice(0, 120),
    studentClass: params.studentClass.slice(0, 32),
    mcqAnswers: params.mcqAnswers,
    mcqScore: params.mcqScore,
    mcqMaxScore: params.mcqMaxScore,
    essayAnswers: params.essayAnswers,
    ...(hasAttachments ? { essayAttachments: cleanAttachments } : {}),
    essayScores: {},
    essayMaxScore: params.essayMaxScore,
    essayFeedback: '',
    totalScore: params.mcqScore,
    maxTotalScore: params.mcqMaxScore + params.essayMaxScore,
    status: params.status,
    submittedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'assignments', params.assignmentId, 'submissions', params.studentId), payload);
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
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ================================
// HOMEROOM CLASSES & STUDENTS
// ================================
export async function listFirestoreHomeroomClasses(teacherId: string): Promise<HomeroomClass[]> {
  const path = 'homeroomClasses';
  try {
    const q = query(collection(db, path), where('teacherId', '==', teacherId));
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
  try {
    const q = query(collection(db, path), where('teacherId', '==', teacherId));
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
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listFirestoreGradebookStudents(
  classId: string,
  teacherId: string
): Promise<SubjectGradebookStudent[]> {
  const path = `gradebookClasses/${classId}/students`;
  try {
    const q = query(collection(db, path), where('teacherId', '==', teacherId), limit(500));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapFirestoreGradebookStudent(d.id, classId, d.data() as Record<string, unknown>))
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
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
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

