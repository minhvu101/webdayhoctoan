import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase.ts';
import type {
  Assignment,
  DigitalMaterial,
  Exam,
  ExamAttempt,
  HomeroomClass,
  HomeroomStudent,
  Question,
  SlideVisualSpec,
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
  essayMaxScore: number;
  status: 'pending_grading' | 'graded';
}): Promise<Submission> {
  const path = `assignments/${params.assignmentId}/submissions/${params.studentId}`;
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
