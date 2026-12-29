import React, { useEffect, useRef, useState } from 'react';
import {
  GraduationCap,
  Plus,
  Download,
  Edit3,
  Trash2,
  X,
  Lock,
  RefreshCw,
  Upload,
  CheckCircle2,
  Sparkles,
  Copy,
  FileSpreadsheet,
  Save,
  Info,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { apiFetch, downloadBinaryFile } from '../lib/api.ts';
import { auth, isFirestoreQuotaCircuitOpen } from '../lib/firebase.ts';
import {
  createFirestoreHomeroomClass,
  deleteFirestoreHomeroomStudent,
  listFirestoreHomeroomClasses,
  listFirestoreHomeroomStudents,
  saveFirestoreHomeroomStudent,
} from '../lib/firestoreStore.ts';
import type {
  HomeroomClass,
  HomeroomCommentType,
  HomeroomStudent,
  MoetRating,
  User,
} from '../types.ts';

interface HomeroomViewProps {
  user: User | null;
  onRequireTeacherLogin: () => void;
}

interface VnEduDraftStudent {
  studentCode: string;
  fullName: string;
  gender: 'Nam' | 'Nữ';
  parentPhone: string;
  academicLevel: MoetRating;
  conductLevel: MoetRating;
  mathAvgScore: number;
  attendanceExcused: number;
  attendanceUnexcused: number;
  merits: string;
  violations: string;
  notes: string;
}

type SyncTabKey = 'export' | 'import' | 'guide';

type HomeroomCommentFieldKey =
  | 'contactBookComment'
  | 'comprehensiveConductComment'
  | 'transcriptComment'
  | 'gradebookTt22Comment';

interface CommentDocMeta {
  type: HomeroomCommentType;
  field: HomeroomCommentFieldKey;
  shortLabel: string;
  fullLabel: string;
  hint: string;
}

const HOMEROOM_COMMENT_DOCS: CommentDocMeta[] = [
  {
    type: 'contact_book',
    field: 'contactBookComment',
    shortLabel: 'Sổ liên lạc',
    fullLabel: 'Nhận xét Sổ liên lạc (gửi phụ huynh)',
    hint: '1–2 câu, ≤ 25 tiếng · Ấm áp, khen ngợi & động viên gửi phụ huynh (GDPT 2018).',
  },
  {
    type: 'comprehensive_conduct',
    field: 'comprehensiveConductComment',
    shortLabel: 'Rèn luyện toàn diện',
    fullLabel: 'Nhận xét Kết quả rèn luyện toàn diện',
    hint: '1–2 câu, ≤ 25 tiếng · Súc tích, khích lệ phẩm chất, nề nếp, trách nhiệm (GDPT 2018).',
  },
  {
    type: 'transcript',
    field: 'transcriptComment',
    shortLabel: 'Học bạ',
    fullLabel: 'Nhận xét Học bạ (TT 22)',
    hint: '1–2 câu, ≤ 25 tiếng · Trang trọng, động viên năng lực & phẩm chất lưu Học bạ (GDPT 2018).',
  },
  {
    type: 'gradebook_tt22',
    field: 'gradebookTt22Comment',
    shortLabel: 'Sổ điểm TT 22',
    fullLabel: 'Nhận xét Sổ điểm theo Thông tư 22',
    hint: '1–2 câu, ≤ 25 tiếng · Cô đọng, khen ngợi & khích lệ chuẩn vnEdu (GDPT 2018).',
  },
];

function getCommentDocMeta(type: HomeroomCommentType): CommentDocMeta {
  return HOMEROOM_COMMENT_DOCS.find((d) => d.type === type) || HOMEROOM_COMMENT_DOCS[0];
}

function getStudentCommentByType(s: HomeroomStudent, type: HomeroomCommentType): string {
  const field = getCommentDocMeta(type).field;
  const val = s[field];
  if (typeof val === 'string' && val.trim()) return val;
  if (type === 'transcript' && s.notes?.trim()) return s.notes;
  return '';
}

function normalizeCommentForUniq(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeCommentUniqueness(
  list: HomeroomStudent[],
  type: HomeroomCommentType
): { filled: number; unique: number; duplicates: number } {
  const filledComments = list
    .map((s) => getStudentCommentByType(s, type).trim())
    .filter((c) => c.length > 0);
  const uniqSet = new Set(filledComments.map(normalizeCommentForUniq));
  return {
    filled: filledComments.length,
    unique: uniqSet.size,
    duplicates: Math.max(0, filledComments.length - uniqSet.size),
  };
}

function downloadBase64File(fileName: string, base64: string, mimeType: string): void {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    byteNumbers[i] = byteChars.charCodeAt(i);
  }
  const blob = new Blob([new Uint8Array(byteNumbers)], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 30000);
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(((reader.result as string) || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error(`Không đọc được tệp ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export const HomeroomView: React.FC<HomeroomViewProps> = ({ user, onRequireTeacherLogin }) => {
  const [classes, setClasses] = useState<HomeroomClass[]>([]);
  const [activeClassId, setActiveClassId] = useState('');
  const [students, setStudents] = useState<HomeroomStudent[]>([]);
  const [editing, setEditing] = useState<HomeroomStudent | null>(null);
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [newClassName, setNewClassName] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Quick Inline Edit Mode
  const [inlineEditMode, setInlineEditMode] = useState(false);
  const [draftRows, setDraftRows] = useState<Record<string, HomeroomStudent>>({});
  const [savingInline, setSavingInline] = useState(false);

  // 4-Document Pedagogical TT 22 Comments
  const [activeCommentType, setActiveCommentType] = useState<HomeroomCommentType>('contact_book');
  const [templateCommentType, setTemplateCommentType] = useState<HomeroomCommentType>('transcript');
  const [generatingTarget, setGeneratingTarget] = useState<HomeroomCommentType | 'all' | null>(null);
  const [generatingProgress, setGeneratingProgress] = useState<{
    docIndex: number;
    docTotal: number;
    docLabel: string;
    done: number;
    total: number;
  } | null>(null);
  const [regeneratingSingleId, setRegeneratingSingleId] = useState<string | null>(null);

  // Sync vnEdu Modal
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [syncTab, setSyncTab] = useState<SyncTabKey>('export');
  const [syncTerm, setSyncTerm] = useState<'Học kỳ I' | 'Học kỳ II' | 'Cả năm'>('Cả năm');
  const [syncLoading, setSyncLoading] = useState(false);
  const [importedDrafts, setImportedDrafts] = useState<VnEduDraftStudent[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [templateReport, setTemplateReport] = useState<{
    fileName: string;
    matchedCount: number;
    totalTemplateRows: number;
    updatedColumns: string[];
    unmatchedNames: string[];
  } | null>(null);
  const [copyFeedback, setCopyFeedback] = useState('');

  const rosterUploadRef = useRef<HTMLInputElement>(null);
  const templateUploadRef = useRef<HTMLInputElement>(null);

  // New student form
  const [fullName, setFullName] = useState('');
  const [studentCode, setStudentCode] = useState('');
  const [gender, setGender] = useState<'Nam' | 'Nữ'>('Nam');
  const [parentPhone, setParentPhone] = useState('');

  const isTeacher = user?.role === 'teacher';
  const useCloud = Boolean(auth.currentUser);

  const activeClass = classes.find((c) => c.id === activeClassId);

  const loadClasses = async () => {
    if (!isTeacher) return;
    if (auth.currentUser && !isFirestoreQuotaCircuitOpen()) {
      try {
        let fsClasses = await listFirestoreHomeroomClasses(auth.currentUser.uid);
        if (fsClasses.length === 0 && user) {
          const created = await createFirestoreHomeroomClass({
            name: '12A1',
            schoolYear: '2026 - 2027',
            teacherId: auth.currentUser.uid,
            teacherName: user.name,
          });
          fsClasses = [created];
        }
        setClasses(fsClasses);
        if (fsClasses.length > 0 && !activeClassId) {
          setActiveClassId(fsClasses[0].id);
        }
        return;
      } catch {
        // Fall back to Express/Supabase API when Firestore is unavailable or quota is full
      }
    }
    const res = await apiFetch<{ classes: HomeroomClass[] }>('/api/homeroom/classes').catch(() => ({
      classes: [] as HomeroomClass[],
    }));
    setClasses(res.classes);
    if (res.classes.length > 0 && !activeClassId) {
      setActiveClassId(res.classes[0].id);
    }
  };

  const loadStudents = async (classId: string) => {
    if (!isTeacher || !classId) return;
    if (auth.currentUser && !isFirestoreQuotaCircuitOpen()) {
      try {
        const fsStudents = await listFirestoreHomeroomStudents(classId, auth.currentUser.uid);
        setStudents(fsStudents);
        return;
      } catch {
        // Fall back to Express/Supabase API when Firestore is unavailable or quota is full
      }
    }
    const res = await apiFetch<{ students: HomeroomStudent[] }>(
      `/api/homeroom/classes/${classId}/students`
    ).catch(() => ({ students: [] as HomeroomStudent[] }));
    setStudents(res.students);
  };

  useEffect(() => {
    loadClasses();
  }, [isTeacher, user?.id]);

  useEffect(() => {
    if (activeClassId) {
      loadStudents(activeClassId);
      setInlineEditMode(false);
      setDraftRows({});
    }
  }, [activeClassId]);

  if (!isTeacher) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-white p-10 text-center shadow-sm space-y-5">
        <Lock className="h-10 w-10 text-amber-500 mx-auto" />
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-slate-900">
            Sổ Quản Lý Lớp Chủ Nhiệm & Đồng Bộ vnEdu.vn (Thông tư 22)
          </h1>
          <p className="text-sm text-slate-600 max-w-xl mx-auto">
            Quản lý Học lực, Rèn luyện, Chuyên cần, Khen thưởng và hỗ trợ đồng bộ 2 chiều với{' '}
            <strong className="text-blue-700">vnEdu.vn</strong> (Nhập DS từ Excel vnEdu · Tự tạo nhận xét TT22 · Điền thẳng vào file mẫu vnEdu.vn).
          </p>
        </div>
        <button
          type="button"
          onClick={onRequireTeacherLogin}
          className="rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-300 shadow-xs"
        >
          Đăng nhập tài khoản Giáo viên
        </button>
      </div>
    );
  }

  const handleAddClass = async () => {
    if (!newClassName.trim()) return;
    setError('');
    if (useCloud && auth.currentUser && user) {
      const created = await createFirestoreHomeroomClass({
        name: newClassName.trim(),
        schoolYear: '2026 - 2027',
        teacherId: auth.currentUser.uid,
        teacherName: user.name,
      });
      setNewClassName('');
      await loadClasses();
      setActiveClassId(created.id);
      return;
    }
    const res = await apiFetch<{ homeroomClass: HomeroomClass }>('/api/homeroom/classes', {
      method: 'POST',
      body: JSON.stringify({ name: newClassName.trim() }),
    });
    setNewClassName('');
    await loadClasses();
    setActiveClassId(res.homeroomClass.id);
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClassId) return;
    setError('');
    setNotice('');
    if (useCloud && auth.currentUser) {
      await saveFirestoreHomeroomStudent(activeClassId, auth.currentUser.uid, {
        studentCode: studentCode.trim() || `BL${Math.floor(1000 + Math.random() * 9000)}`,
        fullName: fullName.trim(),
        gender,
        attendanceExcused: 0,
        attendanceUnexcused: 0,
        academicLevel: 'Khá',
        conductLevel: 'Tốt',
        mathAvgScore: 7.5,
        parentPhone: parentPhone.trim(),
        merits: 'Không',
        violations: 'Không',
        notes: '',
      });
    } else {
      await apiFetch(`/api/homeroom/classes/${activeClassId}/students`, {
        method: 'POST',
        body: JSON.stringify({ fullName, studentCode, gender, parentPhone }),
      });
    }
    setShowAddStudent(false);
    setFullName('');
    setStudentCode('');
    setParentPhone('');
    setNotice('Đã thêm học sinh vào lớp chủ nhiệm.');
    await loadStudents(activeClassId);
  };

  const handleUpdateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (useCloud && auth.currentUser) {
      await saveFirestoreHomeroomStudent(
        activeClassId,
        auth.currentUser.uid,
        editing,
        editing.id
      );
    } else {
      await apiFetch(`/api/homeroom/students/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editing),
      });
    }
    setEditing(null);
    setNotice(`Đã lưu hồ sơ của học sinh ${editing.fullName}.`);
    await loadStudents(activeClassId);
  };

  const toggleInlineEdit = () => {
    if (inlineEditMode) {
      setInlineEditMode(false);
      setDraftRows({});
      return;
    }
    const map: Record<string, HomeroomStudent> = {};
    for (const s of students) {
      map[s.id] = { ...s };
    }
    setDraftRows(map);
    setInlineEditMode(true);
  };

  const updateDraftField = <K extends keyof HomeroomStudent>(
    id: string,
    field: K,
    value: HomeroomStudent[K]
  ) => {
    setDraftRows((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || students.find((s) => s.id === id)!), [field]: value },
    }));
  };

  const handleSaveInlineChanges = async () => {
    setSavingInline(true);
    setError('');
    setNotice('');
    try {
      const changed = students.filter((orig) => {
        const d = draftRows[orig.id];
        if (!d) return false;
        return (
          d.academicLevel !== orig.academicLevel ||
          d.conductLevel !== orig.conductLevel ||
          d.mathAvgScore !== orig.mathAvgScore ||
          d.attendanceExcused !== orig.attendanceExcused ||
          d.attendanceUnexcused !== orig.attendanceUnexcused ||
          d.merits !== orig.merits ||
          d.violations !== orig.violations ||
          d.notes !== orig.notes ||
          (d.contactBookComment || '') !== (orig.contactBookComment || '') ||
          (d.comprehensiveConductComment || '') !== (orig.comprehensiveConductComment || '') ||
          (d.transcriptComment || '') !== (orig.transcriptComment || '') ||
          (d.gradebookTt22Comment || '') !== (orig.gradebookTt22Comment || '')
        );
      });

      if (changed.length === 0) {
        setInlineEditMode(false);
        setNotice('Chưa có thay đổi mới nào.');
        return;
      }

      if (useCloud && auth.currentUser) {
        const CHUNK = 10;
        for (let i = 0; i < changed.length; i += CHUNK) {
          const slice = changed.slice(i, i + CHUNK);
          await Promise.all(
            slice.map((orig) =>
              saveFirestoreHomeroomStudent(
                activeClassId,
                auth.currentUser!.uid,
                draftRows[orig.id],
                orig.id
              )
            )
          );
        }
      } else {
        await Promise.all(
          changed.map((orig) =>
            apiFetch(`/api/homeroom/students/${orig.id}`, {
              method: 'PATCH',
              body: JSON.stringify(draftRows[orig.id]),
            })
          )
        );
      }

      setInlineEditMode(false);
      setDraftRows({});
      setNotice(`Đã lưu nhanh dữ liệu của ${changed.length} học sinh!`);
      await loadStudents(activeClassId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi lưu bảng chấm nhanh.');
    } finally {
      setSavingInline(false);
    }
  };

  const persistUpdatedStudents = async (updatedList: HomeroomStudent[]) => {
    if (useCloud && auth.currentUser) {
      const CHUNK = 10;
      for (let i = 0; i < updatedList.length; i += CHUNK) {
        const slice = updatedList.slice(i, i + CHUNK);
        await Promise.all(
          slice.map((st) =>
            saveFirestoreHomeroomStudent(activeClassId, auth.currentUser!.uid, st, st.id)
          )
        );
      }
    } else {
      await Promise.all(
        updatedList.map((st) =>
          apiFetch(`/api/homeroom/students/${st.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              notes: st.notes,
              contactBookComment: st.contactBookComment,
              comprehensiveConductComment: st.comprehensiveConductComment,
              transcriptComment: st.transcriptComment,
              gradebookTt22Comment: st.gradebookTt22Comment,
            }),
          })
        )
      );
    }
  };

  const handleAiGenerateHomeroomComments = async (target: HomeroomCommentType | 'all') => {
    if (students.length === 0) return;
    setGeneratingTarget(target);
    setGeneratingProgress(null);
    setSavingInline(true);
    setError('');
    setNotice('');

    const docTypes: HomeroomCommentType[] =
      target === 'all'
        ? ['contact_book', 'comprehensive_conduct', 'transcript', 'gradebook_tt22']
        : [target];
    const CHUNK_SIZE = 10;
    const isTransientError = (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      return /504|503|502|429|timeout|quá thời gian|quá tải|network|fetch|failed to fetch|bận/i.test(
        msg
      );
    };

    const workingList: HomeroomStudent[] = students.map((s) => ({ ...s }));
    const workingIndexById = new Map<string, number>();
    workingList.forEach((s, idx) => workingIndexById.set(s.id, idx));

    let failedChunks = 0;
    let savedUpdates = 0;
    let lastErrorMessage = '';

    try {
      for (let dIdx = 0; dIdx < docTypes.length; dIdx++) {
        const docType = docTypes[dIdx];
        const docMeta = getCommentDocMeta(docType);
        const usedSamples: string[] = [];

        setGeneratingProgress({
          docIndex: dIdx + 1,
          docTotal: docTypes.length,
          docLabel: docMeta.shortLabel,
          done: 0,
          total: workingList.length,
        });

        let doneForDoc = 0;
        for (let i = 0; i < workingList.length; i += CHUNK_SIZE) {
          const chunk = workingList.slice(i, i + CHUNK_SIZE);
          const requestChunk = () =>
            apiFetch<{
              commentsByStudentId: Record<
                string,
                {
                  contactBookComment?: string;
                  comprehensiveConductComment?: string;
                  transcriptComment?: string;
                  gradebookTt22Comment?: string;
                }
              >;
              generatedCount: number;
            }>('/api/homeroom/generate-comments', {
              method: 'POST',
              body: JSON.stringify({
                className: activeClass?.name || 'Lớp chủ nhiệm',
                term: syncTerm,
                target: docType,
                students: chunk,
                existingCommentsSample: usedSamples.slice(-14),
              }),
            });

          let res: {
            commentsByStudentId: Record<
              string,
              {
                contactBookComment?: string;
                comprehensiveConductComment?: string;
                transcriptComment?: string;
                gradebookTt22Comment?: string;
              }
            >;
            generatedCount: number;
          } | null = null;

          try {
            res = await requestChunk();
          } catch (firstErr) {
            if (isTransientError(firstErr)) {
              await new Promise((resolve) => setTimeout(resolve, 1200));
              try {
                res = await requestChunk();
              } catch (retryErr) {
                lastErrorMessage =
                  retryErr instanceof Error ? retryErr.message : 'Vui lòng thử lại sau ít giây.';
                failedChunks += 1;
              }
            } else {
              lastErrorMessage =
                firstErr instanceof Error
                  ? firstErr.message
                  : 'Lỗi AI tạo nhận xét chuẩn Thông tư 22.';
              failedChunks += 1;
            }
          }

          if (res?.commentsByStudentId) {
            const changedChunk: HomeroomStudent[] = [];
            for (const orig of chunk) {
              const gen = res.commentsByStudentId[orig.id];
              if (!gen) continue;
              const idx = workingIndexById.get(orig.id);
              if (idx === undefined) continue;
              const current = workingList[idx];
              const nextContact = gen.contactBookComment ?? current.contactBookComment ?? '';
              const nextConduct =
                gen.comprehensiveConductComment ?? current.comprehensiveConductComment ?? '';
              const nextTranscript = gen.transcriptComment ?? current.transcriptComment ?? '';
              const nextGradebook = gen.gradebookTt22Comment ?? current.gradebookTt22Comment ?? '';
              const syncedNotes =
                getStudentCommentByType(
                  {
                    ...current,
                    contactBookComment: nextContact,
                    comprehensiveConductComment: nextConduct,
                    transcriptComment: nextTranscript,
                    gradebookTt22Comment: nextGradebook,
                  },
                  docType
                ) || current.notes;

              const updatedStudent: HomeroomStudent = {
                ...current,
                contactBookComment: nextContact,
                comprehensiveConductComment: nextConduct,
                transcriptComment: nextTranscript,
                gradebookTt22Comment: nextGradebook,
                notes: syncedNotes,
              };
              workingList[idx] = updatedStudent;
              changedChunk.push(updatedStudent);

              const generatedText = getStudentCommentByType(updatedStudent, docType).trim();
              if (generatedText) usedSamples.push(generatedText);
            }

            if (changedChunk.length > 0) {
              await persistUpdatedStudents(changedChunk);
              setStudents([...workingList]);
              savedUpdates += changedChunk.length;
            }
          }

          doneForDoc += chunk.length;
          setGeneratingProgress({
            docIndex: dIdx + 1,
            docTotal: docTypes.length,
            docLabel: docMeta.shortLabel,
            done: doneForDoc,
            total: workingList.length,
          });
        }
      }

      const labelText =
        target === 'all'
          ? 'cả 4 loại hồ sơ (Sổ liên lạc, Rèn luyện toàn diện, Học bạ, Sổ điểm TT 22)'
          : getCommentDocMeta(target).fullLabel;

      if (failedChunks === 0) {
        setNotice(
          `AI đã viết & lưu ${labelText} (ngắn gọn 1–2 câu, ≤ 25 tiếng, chuẩn GDPT 2018) cho toàn bộ ${workingList.length} học sinh lớp ${activeClass?.name || ''} (${syncTerm}).`
        );
      } else if (savedUpdates > 0) {
        setError(
          `Đã lưu ${savedUpdates} nhận xét nhưng có ${failedChunks} nhóm nhỏ gặp gián đoạn (${lastErrorMessage}). Thầy/cô bấm lại để hoàn tất phần còn lại nhé!`
        );
      } else {
        setError(lastErrorMessage || 'Lỗi AI tạo nhận xét chuẩn Thông tư 22.');
      }
    } catch (err) {
      setError(
        savedUpdates > 0
          ? `Đã lưu ${savedUpdates} nhận xét trước khi gặp lỗi: ${err instanceof Error ? err.message : 'Vui lòng thử lại.'}`
          : err instanceof Error
          ? err.message
          : 'Lỗi AI tạo nhận xét chuẩn Thông tư 22.'
      );
    } finally {
      setGeneratingProgress(null);
      setGeneratingTarget(null);
      setSavingInline(false);
    }
  };

  const handleAiRegenerateSingleStudent = async (targetStudent: HomeroomStudent) => {
    setRegeneratingSingleId(targetStudent.id);
    setError('');
    try {
      const res = await apiFetch<{
        commentsByStudentId: Record<
          string,
          {
            contactBookComment?: string;
            comprehensiveConductComment?: string;
            transcriptComment?: string;
            gradebookTt22Comment?: string;
          }
        >;
      }>('/api/homeroom/generate-comments', {
        method: 'POST',
        body: JSON.stringify({
          className: activeClass?.name || 'Lớp chủ nhiệm',
          term: syncTerm,
          target: 'all',
          students: [targetStudent],
        }),
      });
      const gen = res.commentsByStudentId?.[targetStudent.id];
      if (gen) {
        setEditing((prev) =>
          prev && prev.id === targetStudent.id
            ? {
                ...prev,
                contactBookComment: gen.contactBookComment || prev.contactBookComment || '',
                comprehensiveConductComment:
                  gen.comprehensiveConductComment || prev.comprehensiveConductComment || '',
                transcriptComment: gen.transcriptComment || prev.transcriptComment || '',
                gradebookTt22Comment: gen.gradebookTt22Comment || prev.gradebookTt22Comment || '',
                notes: gen.transcriptComment || gen.contactBookComment || prev.notes,
              }
            : prev
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo gợi ý nhận xét mới cho học sinh này.');
    } finally {
      setRegeneratingSingleId(null);
    }
  };

  const handleParseVnEduRoster = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSyncLoading(true);
    setError('');
    try {
      const base64 = await readFileAsBase64(file);
      const res = await apiFetch<{ students: VnEduDraftStudent[] }>(
        '/api/homeroom/vnedu/parse-roster',
        {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, contentBase64: base64 }),
        }
      );
      setImportedDrafts(res.students);
      setImportFileName(file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được file danh sách vnEdu.');
    } finally {
      setSyncLoading(false);
      e.target.value = '';
    }
  };

  const handleCommitImportedRoster = async () => {
    if (!activeClassId || importedDrafts.length === 0) return;
    setSyncLoading(true);
    setError('');
    setNotice('');
    try {
      if (useCloud && auth.currentUser) {
        const existingByCode = new Map(
          students.map((s) => [s.studentCode.trim().toUpperCase(), s])
        );
        const existingByName = new Map(
          students.map((s) => [s.fullName.trim().toLowerCase(), s])
        );

        const CHUNK = 10;
        for (let i = 0; i < importedDrafts.length; i += CHUNK) {
          const slice = importedDrafts.slice(i, i + CHUNK);
          await Promise.all(
            slice.map((item) => {
              const matched =
                existingByCode.get(item.studentCode.trim().toUpperCase()) ||
                existingByName.get(item.fullName.trim().toLowerCase());
              return saveFirestoreHomeroomStudent(
                activeClassId,
                auth.currentUser!.uid,
                {
                  ...item,
                  // Preserve existing teacher notes if incoming sheet has blank notes
                  notes: item.notes || matched?.notes || '',
                },
                matched?.id
              );
            })
          );
        }
      } else {
        await apiFetch(`/api/homeroom/classes/${activeClassId}/students/batch`, {
          method: 'POST',
          body: JSON.stringify({ students: importedDrafts }),
        });
      }

      const count = importedDrafts.length;
      setImportedDrafts([]);
      setImportFileName('');
      setNotice(`Đã nhập & đồng bộ ${count} học sinh từ "${importFileName || 'vnEdu'}" vào lớp ${activeClass?.name || ''}!`);
      await loadStudents(activeClassId);
      setSyncTab('export');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi nhập danh sách học sinh.');
    } finally {
      setSyncLoading(false);
    }
  };

  const handleExportVnEduStandard = async () => {
    if (students.length === 0) {
      setError('Lớp hiện chưa có học sinh để xuất đồng bộ.');
      return;
    }
    setSyncLoading(true);
    setError('');
    try {
      await downloadBinaryFile(
        '/api/homeroom/vnedu/export-standard',
        `vnEdu-DongBo-${activeClass?.name || 'Lop'}-${syncTerm.replace(/\s+/g, '')}.xlsx`,
        {
          method: 'POST',
          body: JSON.stringify({
            className: activeClass?.name || '12A1',
            schoolYear: activeClass?.schoolYear || '2026 - 2027',
            term: syncTerm,
            students,
          }),
        }
      );
      setNotice(`Đã xuất file Excel chuẩn vnEdu.vn (${syncTerm}) cho lớp ${activeClass?.name || ''}!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi xuất file Excel.');
    } finally {
      setSyncLoading(false);
    }
  };

  const handleFillVnEduTemplate = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (students.length === 0) {
      setError('Lớp chưa có danh sách học sinh để điền vào mẫu.');
      e.target.value = '';
      return;
    }
    setSyncLoading(true);
    setError('');
    setTemplateReport(null);
    try {
      const base64 = await readFileAsBase64(file);
      const res = await apiFetch<{
        fileName: string;
        contentBase64: string;
        matchedCount: number;
        totalTemplateRows: number;
        updatedColumns: string[];
        unmatchedNames: string[];
      }>('/api/homeroom/vnedu/fill-template', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          contentBase64: base64,
          term: syncTerm,
          commentType: templateCommentType,
          students,
        }),
      });

      downloadBase64File(
        res.fileName,
        res.contentBase64,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );

      setTemplateReport({
        fileName: res.fileName,
        matchedCount: res.matchedCount,
        totalTemplateRows: res.totalTemplateRows,
        updatedColumns: res.updatedColumns,
        unmatchedNames: res.unmatchedNames,
      });
      setNotice(
        `Đã tự động điền ${res.matchedCount}/${res.totalTemplateRows} học sinh vào file mẫu vnEdu và tải về máy!`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi điền file mẫu vnEdu.');
    } finally {
      setSyncLoading(false);
      e.target.value = '';
    }
  };

  const copyColumnToClipboard = async (
    label: string,
    getter: (s: HomeroomStudent) => string
  ) => {
    const text = students.map(getter).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback(`Đã sao chép cột "${label}" (${students.length} dòng) — thầy chỉ việc Ctrl+V sang Excel/vnEdu!`);
      setTimeout(() => setCopyFeedback(''), 4000);
    } catch {
      setError('Trình duyệt chưa cấp quyền clipboard. Thầy có thể dùng nút Tải Excel ở trên.');
    }
  };

  const exportCsvReport = () => {
    const cls = classes.find((c) => c.id === activeClassId);
    const esc = (v: string) => (v || '').replace(/"/g, '""');
    const header =
      'Mã HS,Họ tên,Giới tính,Học lực,Rèn luyện,TB Toán,Nghỉ CP,Nghỉ KP,Khen thưởng,Vi phạm,SĐT PH,Nhận xét Sổ liên lạc,Nhận xét Rèn luyện toàn diện,Nhận xét Học bạ,Nhận xét Sổ điểm TT22\n';
    const rows = students
      .map(
        (s) =>
          `"${esc(s.studentCode)}","${esc(s.fullName)}","${esc(s.gender)}","${esc(s.academicLevel)}","${esc(s.conductLevel)}",${s.mathAvgScore},${s.attendanceExcused},${s.attendanceUnexcused},"${esc(s.merits)}","${esc(s.violations)}","${esc(s.parentPhone)}","${esc(s.contactBookComment || '')}","${esc(s.comprehensiveConductComment || '')}","${esc(s.transcriptComment || s.notes || '')}","${esc(s.gradebookTt22Comment || '')}"`
      )
      .join('\n');
    const blob = new Blob(['\ufeff' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BaoCao-ChuNhiem-${cls?.name || 'Lop'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeDocMeta = getCommentDocMeta(activeCommentType);
  const activeUniqStats = computeCommentUniqueness(students, activeCommentType);

  const goodAcademicCount = students.filter((s) => s.academicLevel === 'Tốt').length;
  const goodConductCount = students.filter((s) => s.conductLevel === 'Tốt').length;
  const avgMath =
    students.length > 0
      ? (students.reduce((acc, s) => acc + s.mathAvgScore, 0) / students.length).toFixed(2)
      : '0.00';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-blue-200/80 bg-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <GraduationCap className="h-5 w-5 text-blue-600" />
            Quản Lý Lớp Chủ Nhiệm & Đồng Bộ vnEdu.vn (Thông tư 22)
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Theo dõi Học lực, Rèn luyện, Chuyên cần, tự tạo nhận xét TT 22 và đồng bộ 2 chiều qua Excel chuẩn vnEdu.vn.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeClassId}
            onChange={(e) => setActiveClassId(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 focus:border-blue-500 focus:outline-none"
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                Lớp {c.name} ({c.schoolYear})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1">
            <input
              type="text"
              value={newClassName}
              onChange={(e) => setNewClassName(e.target.value)}
              placeholder="Thêm lớp..."
              className="w-24 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleAddClass}
              className="rounded-xl border border-slate-300 bg-slate-100 px-2.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-200"
            >
              + Lớp
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAddStudent(true)}
            className="flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 shadow-xs"
          >
            <Plus className="h-4 w-4" />
            Thêm HS
          </button>

          <button
            type="button"
            onClick={() => {
              setSyncTab('export');
              setShowSyncModal(true);
            }}
            className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-teal-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:brightness-105"
          >
            <RefreshCw className="h-4 w-4" />
            Đồng bộ vnEdu.vn
          </button>

          <button
            type="button"
            onClick={exportCsvReport}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            title="Xuất nhanh CSV"
          >
            <Download className="h-4 w-4" />
            CSV
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* 4-Document Pedagogical Comment Center (Thông tư 22 · 100% Unique per Student) */}
      <div className="rounded-2xl border border-blue-200/90 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-500 shrink-0" />
              Nhận Xét Sư Phạm Chuẩn Thông Tư 22 — 4 Loại Hồ Sơ (100% Khác Nhau Từng Học Sinh)
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              AI viết nhận xét súc tích, đủ ý, không trùng lặp giữa các bạn trong lớp cho từng loại hồ sơ: <strong>Sổ liên lạc</strong>, <strong>Kết quả rèn luyện toàn diện</strong>, <strong>Học bạ</strong> và <strong>Sổ điểm TT 22</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={syncTerm}
              onChange={(e) => setSyncTerm(e.target.value as 'Học kỳ I' | 'Học kỳ II' | 'Cả năm')}
              aria-label="Kỳ đánh giá"
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:border-blue-500 focus:outline-none"
            >
              <option value="Học kỳ I">Học kỳ I</option>
              <option value="Học kỳ II">Học kỳ II</option>
              <option value="Cả năm">Cả năm</option>
            </select>
            <button
              type="button"
              onClick={() => {
                setSyncTab('import');
                setShowSyncModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              Nhập DS vnEdu
            </button>
            <button
              type="button"
              onClick={toggleInlineEdit}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                inlineEditMode
                  ? 'bg-slate-800 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700'
              }`}
            >
              <Edit3 className="h-3.5 w-3.5" />
              {inlineEditMode ? 'Tắt chấm nhanh' : 'Chấm nhanh trên bảng'}
            </button>
          </div>
        </div>

        {/* 4 Document Type Tabs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {HOMEROOM_COMMENT_DOCS.map((doc) => {
            const isSelected = activeCommentType === doc.type;
            const st = computeCommentUniqueness(students, doc.type);
            return (
              <button
                key={doc.type}
                type="button"
                onClick={() => setActiveCommentType(doc.type)}
                className={`rounded-xl border px-3 py-2.5 text-left transition-all ${
                  isSelected
                    ? 'border-blue-500 bg-blue-50/80 ring-1 ring-blue-500/30'
                    : 'border-slate-200 bg-slate-50/50 hover:border-blue-300 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`text-xs font-bold ${
                      isSelected ? 'text-blue-900' : 'text-slate-800'
                    }`}
                  >
                    {doc.shortLabel}
                  </span>
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      st.filled > 0 && st.duplicates === 0
                        ? 'text-emerald-700'
                        : st.duplicates > 0
                        ? 'text-amber-700'
                        : 'text-slate-400'
                    }`}
                  >
                    {st.filled}/{students.length}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 line-clamp-1">
                  {doc.hint}
                </div>
              </button>
            );
          })}
        </div>

        {/* Active Comment Type Action Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3.5 py-2.5">
          <div className="text-xs text-slate-700 space-y-0.5">
            <div className="font-bold text-slate-900">
              Đang xem cột: {activeDocMeta.fullLabel}
              {activeUniqStats.filled > 0 && (
                <span
                  className={`ml-2 font-semibold tabular-nums ${
                    activeUniqStats.duplicates === 0 ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  · {activeUniqStats.unique}/{activeUniqStats.filled} câu khác nhau
                  {activeUniqStats.duplicates === 0 ? ' (100% không trùng)' : ` (${activeUniqStats.duplicates} câu trùng)`}
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-600">{activeDocMeta.hint}</div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={generatingTarget !== null || students.length === 0}
              onClick={() => handleAiGenerateHomeroomComments(activeCommentType)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {generatingTarget === activeCommentType ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-700" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              )}
              {generatingTarget === activeCommentType && generatingProgress
                ? `Đang viết ${generatingProgress.docLabel} ${generatingProgress.done}/${generatingProgress.total}...`
                : `AI viết ${activeDocMeta.shortLabel} (${students.length} HS)`}
            </button>
            <button
              type="button"
              disabled={generatingTarget !== null || students.length === 0}
              onClick={() => handleAiGenerateHomeroomComments('all')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-blue-700 shadow-xs disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {generatingTarget === 'all' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              )}
              {generatingTarget === 'all' && generatingProgress
                ? `Đang viết ${generatingProgress.docLabel} (${generatingProgress.docIndex}/${generatingProgress.docTotal}) · ${generatingProgress.done}/${generatingProgress.total}...`
                : 'AI viết trọn bộ cả 4 loại cho cả lớp'}
            </button>
            <button
              type="button"
              disabled={students.length === 0}
              onClick={() =>
                copyColumnToClipboard(activeDocMeta.shortLabel, (s) =>
                  getStudentCommentByType(s, activeCommentType)
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy cột {activeDocMeta.shortLabel}
            </button>
          </div>
        </div>
        {copyFeedback && (
          <div className="text-xs font-medium text-emerald-700 flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{copyFeedback}</span>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">Sĩ số lớp</div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums">{students.length}</div>
        </div>
        <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">Học lực mức Tốt</div>
          <div className="mt-1 text-2xl font-extrabold text-emerald-600 tabular-nums">
            {goodAcademicCount}/{students.length}
          </div>
        </div>
        <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">Rèn luyện mức Tốt</div>
          <div className="mt-1 text-2xl font-extrabold text-blue-700 tabular-nums">
            {goodConductCount}/{students.length}
          </div>
        </div>
        <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">Điểm TB môn Toán lớp</div>
          <div className="mt-1 text-2xl font-extrabold text-amber-600 tabular-nums">{avgMath}</div>
        </div>
      </div>

      {/* Inline Save Banner */}
      {inlineEditMode && (
        <div className="rounded-xl border border-teal-300 bg-teal-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-teal-900">
            <strong>Chế độ chấm nhanh đang bật:</strong> Thầy sửa trực tiếp Học lực, Rèn luyện, Điểm TB, Nghỉ CP/KP và Nhận xét ngay trên bảng rồi nhấn Lưu.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleInlineEdit}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={savingInline}
              onClick={handleSaveInlineChanges}
              className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {savingInline ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Lưu tất cả thay đổi
            </button>
          </div>
        </div>
      )}

      {/* Roster Table */}
      <div className="rounded-2xl border border-blue-200/80 bg-white shadow-sm overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-blue-100 text-slate-600 bg-blue-50/70">
              <th className="px-3 py-3">Mã HS</th>
              <th className="px-3 py-3">Họ và tên</th>
              <th className="px-3 py-3">Học lực</th>
              <th className="px-3 py-3">Rèn luyện</th>
              <th className="px-3 py-3 text-right">TB Toán</th>
              <th className="px-3 py-3 text-right">Nghỉ (CP/KP)</th>
              <th className="px-3 py-3 min-w-[280px]">Nhận xét: {activeDocMeta.shortLabel}</th>
              <th className="px-3 py-3">SĐT Phụ huynh</th>
              <th className="px-3 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {students.map((s) => {
              const row = inlineEditMode && draftRows[s.id] ? draftRows[s.id] : s;
              return (
                <tr key={s.id} className="hover:bg-blue-50/40">
                  <td className="px-3 py-2.5 font-mono text-slate-500">{s.studentCode}</td>
                  <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">{s.fullName}</td>
                  <td className="px-3 py-2.5">
                    {inlineEditMode ? (
                      <select
                        value={row.academicLevel}
                        onChange={(e) =>
                          updateDraftField(s.id, 'academicLevel', e.target.value as MoetRating)
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="Tốt">Tốt</option>
                        <option value="Khá">Khá</option>
                        <option value="Đạt">Đạt</option>
                        <option value="Chưa đạt">Chưa đạt</option>
                      </select>
                    ) : (
                      <span
                        className={
                          s.academicLevel === 'Tốt'
                            ? 'text-emerald-700 font-semibold'
                            : s.academicLevel === 'Khá'
                            ? 'text-blue-700 font-semibold'
                            : 'text-amber-700 font-semibold'
                        }
                      >
                        {s.academicLevel}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {inlineEditMode ? (
                      <select
                        value={row.conductLevel}
                        onChange={(e) =>
                          updateDraftField(s.id, 'conductLevel', e.target.value as MoetRating)
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="Tốt">Tốt</option>
                        <option value="Khá">Khá</option>
                        <option value="Đạt">Đạt</option>
                        <option value="Chưa đạt">Chưa đạt</option>
                      </select>
                    ) : (
                      <span className="text-slate-700 font-medium">{s.conductLevel}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-blue-700 font-bold">
                    {inlineEditMode ? (
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={10}
                        value={row.mathAvgScore}
                        onChange={(e) =>
                          updateDraftField(s.id, 'mathAvgScore', Number(e.target.value))
                        }
                        className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right text-xs"
                      />
                    ) : (
                      s.mathAvgScore.toFixed(1)
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {inlineEditMode ? (
                      <div className="inline-flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          value={row.attendanceExcused}
                          onChange={(e) =>
                            updateDraftField(s.id, 'attendanceExcused', Number(e.target.value))
                          }
                          className="w-12 rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-center text-xs"
                          title="Nghỉ có phép"
                        />
                        <span>/</span>
                        <input
                          type="number"
                          min={0}
                          value={row.attendanceUnexcused}
                          onChange={(e) =>
                            updateDraftField(s.id, 'attendanceUnexcused', Number(e.target.value))
                          }
                          className="w-12 rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-center text-xs"
                          title="Nghỉ không phép"
                        />
                      </div>
                    ) : (
                      `${s.attendanceExcused} / ${s.attendanceUnexcused}`
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-slate-700 max-w-[340px]">
                    {inlineEditMode ? (
                      <textarea
                        rows={2}
                        value={getStudentCommentByType(row, activeCommentType)}
                        onChange={(e) => {
                          const val = e.target.value;
                          const field = activeDocMeta.field;
                          updateDraftField(s.id, field, val);
                          if (activeCommentType === 'transcript') {
                            updateDraftField(s.id, 'notes', val);
                          }
                        }}
                        placeholder={`Nhập nhận xét ${activeDocMeta.shortLabel.toLowerCase()}...`}
                        className="w-full min-w-[240px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs leading-snug focus:border-blue-500 focus:outline-none"
                      />
                    ) : (
                      <div
                        className="line-clamp-2 leading-relaxed"
                        title={getStudentCommentByType(s, activeCommentType) || 'Chưa có nhận xét'}
                      >
                        {getStudentCommentByType(s, activeCommentType) ? (
                          getStudentCommentByType(s, activeCommentType)
                        ) : (
                          <span className="text-slate-400 italic">
                            Chưa có nhận xét {activeDocMeta.shortLabel.toLowerCase()}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500">{s.parentPhone}</td>
                  <td className="px-3 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditing(s)}
                        className="rounded-lg p-1.5 text-blue-700 hover:bg-blue-50"
                        title="Chỉnh sửa hồ sơ"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (useCloud) {
                            await deleteFirestoreHomeroomStudent(activeClassId, s.id);
                          } else {
                            await apiFetch(`/api/homeroom/students/${s.id}`, { method: 'DELETE' });
                          }
                          await loadStudents(activeClassId);
                        }}
                        className="rounded-lg p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        title="Xóa học sinh"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* VNEDU SYNC HUB MODAL */}
      {showSyncModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-blue-200 bg-white shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-gradient-to-r from-blue-600 to-teal-600 text-white flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-amber-300" />
                  Trung Tâm Đồng Bộ vnEdu.vn — Lớp {activeClass?.name || ''}
                </h2>
                <p className="text-xs text-blue-100 mt-0.5">
                  Đồng bộ 100% Học lực, Rèn luyện, Chuyên cần & Nhận xét TT 22 sang hệ thống vnEdu.vn nhẹ nhàng nhất.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSyncModal(false)}
                className="rounded-lg p-1 text-blue-100 hover:bg-white/15 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Tabs */}
            <div className="px-6 pt-3 pb-0 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSyncTab('export')}
                  className={`rounded-t-xl px-4 py-2 text-xs font-bold border-b-2 transition-colors ${
                    syncTab === 'export'
                      ? 'border-blue-600 bg-white text-blue-700'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Xuất / Điền sang vnEdu.vn
                </button>
                <button
                  type="button"
                  onClick={() => setSyncTab('import')}
                  className={`rounded-t-xl px-4 py-2 text-xs font-bold border-b-2 transition-colors ${
                    syncTab === 'import'
                      ? 'border-blue-600 bg-white text-blue-700'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Nhập DS lớp từ vnEdu vào
                </button>
                <button
                  type="button"
                  onClick={() => setSyncTab('guide')}
                  className={`rounded-t-xl px-4 py-2 text-xs font-bold border-b-2 transition-colors ${
                    syncTab === 'guide'
                      ? 'border-blue-600 bg-white text-blue-700'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Cần thiết lập gì?
                </button>
              </div>

              <div className="pb-2 flex items-center gap-2 text-xs">
                <span className="font-medium text-slate-600">Kỳ đồng bộ:</span>
                <select
                  value={syncTerm}
                  onChange={(e) => setSyncTerm(e.target.value as 'Học kỳ I' | 'Học kỳ II' | 'Cả năm')}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800"
                >
                  <option value="Học kỳ I">Học kỳ I</option>
                  <option value="Học kỳ II">Học kỳ II</option>
                  <option value="Cả năm">Cả năm</option>
                </select>
              </div>
            </div>

            {/* Modal Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {syncTab === 'export' && (
                <div className="space-y-5">
                  {/* Method 1: Smart Fill Original vnEdu Template */}
                  <div className="rounded-2xl border-2 border-blue-200 bg-blue-50/50 p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="inline-block rounded-md bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white uppercase">
                          Cách khuyên dùng · Khớp 100%
                        </span>
                        <h3 className="mt-1.5 font-bold text-slate-900 text-sm">
                          Điền tự động vào File Mẫu Excel tải từ vnEdu.vn (.xlsx)
                        </h3>
                        <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                          Thầy tải file mẫu Excel từ vnEdu (VD: mẫu nhập nhận xét GVCN, tổng kết học kỳ, chuyên cần) rồi đưa vào đây. Hệ thống tự đối chiếu theo <strong>Mã học sinh</strong> và <strong>Họ tên</strong>, điền đầy đủ kết quả vào đúng cột mà giữ nguyên 100% định dạng gốc của vnEdu.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <label className="font-semibold text-slate-700">
                        Loại nhận xét điền vào cột "Nhận xét" của mẫu vnEdu:
                      </label>
                      <select
                        value={templateCommentType}
                        onChange={(e) =>
                          setTemplateCommentType(e.target.value as HomeroomCommentType)
                        }
                        className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-bold text-blue-900 focus:border-blue-500 focus:outline-none"
                      >
                        {HOMEROOM_COMMENT_DOCS.map((d) => (
                          <option key={d.type} value={d.type}>
                            {d.shortLabel}
                          </option>
                        ))}
                      </select>
                    </div>

                    <input
                      ref={templateUploadRef}
                      type="file"
                      accept=".xlsx"
                      onChange={handleFillVnEduTemplate}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={syncLoading || students.length === 0}
                      onClick={() => templateUploadRef.current?.click()}
                      className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-xs font-bold text-white hover:bg-blue-700 shadow-xs disabled:opacity-50"
                    >
                      {syncLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4" />
                      )}
                      Chọn File Mẫu vnEdu (.xlsx) → Tự Động Điền &amp; Tải Về
                    </button>

                    {templateReport && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 space-y-1">
                        <div className="font-bold flex items-center gap-1.5">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          Đã xuất file: {templateReport.fileName}
                        </div>
                        <div>
                          Khớp thành công: <strong>{templateReport.matchedCount}</strong> /{' '}
                          {templateReport.totalTemplateRows} học sinh trong file mẫu.
                        </div>
                        {templateReport.updatedColumns.length > 0 && (
                          <div>
                            Các cột đã điền: {templateReport.updatedColumns.join(', ')}.
                          </div>
                        )}
                        {templateReport.unmatchedNames.length > 0 && (
                          <div className="text-amber-800">
                            Chưa khớp tên/mã: {templateReport.unmatchedNames.join(', ')}.
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Method 2: Standard vnEdu / TT22 Multi-Sheet Export */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
                    <h3 className="font-bold text-slate-900 text-sm">
                      Cách 2: Xuất Gói Excel Tổng Hợp Chuẩn vnEdu & Thông Tư 22 (.xlsx)
                    </h3>
                    <p className="text-xs text-slate-600">
                      Tải file Excel gồm 4 sheet: <strong>Bảng tổng hợp đánh giá TT22</strong>, <strong>Bảng chuyên cần</strong>, <strong>Thống kê tỷ lệ (%)</strong> và <strong>Trọn bộ 4 loại nhận xét TT22</strong> (Sổ liên lạc, Rèn luyện toàn diện, Học bạ, Sổ điểm).
                    </p>
                    <button
                      type="button"
                      disabled={syncLoading || students.length === 0}
                      onClick={handleExportVnEduStandard}
                      className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <Download className="h-4 w-4" />
                      Tải Gói Excel Chuẩn vnEdu ({students.length} HS)
                    </button>
                  </div>

                  {/* Method 3: 1-Click Column Copy */}
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-3">
                    <h3 className="font-bold text-slate-900 text-sm">
                      Cách 3: Sao chép nhanh từng cột (Dán 1 lần sang Excel / vnEdu)
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {HOMEROOM_COMMENT_DOCS.map((doc) => (
                        <button
                          key={doc.type}
                          type="button"
                          onClick={() =>
                            copyColumnToClipboard(doc.shortLabel, (s) =>
                              getStudentCommentByType(s, doc.type)
                            )
                          }
                          className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy {doc.shortLabel}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => copyColumnToClipboard('Học lực', (s) => s.academicLevel)}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy cột Học lực
                      </button>
                      <button
                        type="button"
                        onClick={() => copyColumnToClipboard('Rèn luyện', (s) => s.conductLevel)}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy cột Rèn luyện
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          copyColumnToClipboard(
                            'Nghỉ CP / KP',
                            (s) => `${s.attendanceExcused}\t${s.attendanceUnexcused}`
                          )
                        }
                        className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-700"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy Nghỉ CP & KP
                      </button>
                    </div>
                    {copyFeedback && (
                      <div className="text-xs font-medium text-emerald-700">{copyFeedback}</div>
                    )}
                  </div>
                </div>
              )}

              {syncTab === 'import' && (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-blue-200 bg-blue-50/50 p-5 space-y-3">
                    <h3 className="font-bold text-slate-900 text-sm">
                      Nhập danh sách lớp từ file Excel / CSV xuất từ vnEdu.vn
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Thầy tải danh sách lớp từ vnEdu (<code>.xlsx</code> hoặc <code>.csv</code>) lên đây. Hệ thống tự động lấy đúng <strong>Mã học sinh vnEdu</strong>, Họ tên, Giới tính, SĐT phụ huynh... để khi cuối kỳ xuất ngược lại vnEdu sẽ khớp chính xác 100%.
                    </p>

                    <input
                      ref={rosterUploadRef}
                      type="file"
                      accept=".xlsx,.csv,.txt"
                      onChange={handleParseVnEduRoster}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={syncLoading}
                      onClick={() => rosterUploadRef.current?.click()}
                      className="w-full flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-blue-400 bg-white py-3 text-xs font-bold text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                    >
                      {syncLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4" />
                      )}
                      Chọn file danh sách lớp vnEdu (.xlsx, .csv)
                    </button>
                  </div>

                  {importedDrafts.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="text-xs font-bold text-slate-900">
                          Xem trước {importedDrafts.length} học sinh từ "{importFileName}"
                        </div>
                        <button
                          type="button"
                          disabled={syncLoading}
                          onClick={handleCommitImportedRoster}
                          className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-50"
                        >
                          {syncLoading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          Nhập {importedDrafts.length} học sinh vào lớp {activeClass?.name}
                        </button>
                      </div>

                      <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-100 text-slate-600 sticky top-0">
                            <tr>
                              <th className="px-3 py-2">Mã HS</th>
                              <th className="px-3 py-2">Họ và tên</th>
                              <th className="px-3 py-2">Giới tính</th>
                              <th className="px-3 py-2">SĐT PH</th>
                              <th className="px-3 py-2">Học lực</th>
                              <th className="px-3 py-2">Rèn luyện</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {importedDrafts.map((d, i) => (
                              <tr key={`${d.studentCode}-${i}`}>
                                <td className="px-3 py-1.5 font-mono text-slate-500">{d.studentCode}</td>
                                <td className="px-3 py-1.5 font-medium text-slate-900">{d.fullName}</td>
                                <td className="px-3 py-1.5">{d.gender}</td>
                                <td className="px-3 py-1.5 font-mono text-slate-500">{d.parentPhone}</td>
                                <td className="px-3 py-1.5">{d.academicLevel}</td>
                                <td className="px-3 py-1.5">{d.conductLevel}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {syncTab === 'guide' && (
                <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
                  <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-1.5">
                    <div className="font-bold text-blue-900 flex items-center gap-1.5">
                      <Info className="h-4 w-4 text-blue-600" />
                      1. Thực tế kết nối giữa web cá nhân & hệ thống vnEdu.vn
                    </div>
                    <p>
                      Hệ thống <strong>vnEdu.vn</strong> (VNPT) và CSDL Ngành của Bộ GD&ĐT bảo mật tập trung, <strong>không mở API công khai</strong> cho tài khoản giáo viên lẻ đẩy thẳng từ ứng dụng ngoài (chỉ mở API nội bộ khi nhà trường ký hợp đồng tích hợp với VNPT).
                    </p>
                  </div>

                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-1.5">
                    <div className="font-bold text-emerald-900">
                      2. Cách đơn giản & nhẹ nhàng nhất để đồng bộ 100% (chỉ 2 thao tác)
                    </div>
                    <ul className="list-disc pl-4 space-y-1">
                      <li>
                        <strong>Đầu năm học:</strong> Trên vnEdu.vn, thầy xuất file Excel danh sách lớp → bấm tab <em>"Nhập DS lớp từ vnEdu vào"</em> để đưa toàn bộ sĩ số & <strong>Mã HS vnEdu</strong> vào đây trong 2 giây.
                      </li>
                      <li>
                        <strong>Cuối HK1 / HK2 / Cả năm:</strong> Bấm <em>"Tạo nhận xét TT 22 tự động"</em> + rà soát nhanh trên bảng → Trên vnEdu tải về file Excel mẫu (nhập nhận xét / tổng kết / chuyên cần) → đưa vào mục <em>"Điền tự động vào File Mẫu Excel vnEdu"</em> → hệ thống tự điền 100% đúng từng em rồi thầy bấm <strong>Nhập từ Excel</strong> trên vnEdu.vn là hoàn tất.
                      </li>
                    </ul>
                  </div>

                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-1">
                    <div className="font-bold text-amber-900">
                      3. Nếu nhà trường sau này được VNPT cấp cổng API riêng:
                    </div>
                    <p>
                      Chỉ cần bổ sung khóa tích hợp cấp trường (Mã đơn vị + Token VNPT) vào máy chủ là nút đồng bộ có thể đẩy thẳng qua API theo đúng cấu trúc dữ liệu chuẩn Thông tư 22 đã thiết lập sẵn ở đây.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setShowSyncModal(false)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Student Modal */}
      {showAddStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleAddStudent}
            className="relative w-full max-w-md rounded-2xl border border-blue-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <button
              type="button"
              onClick={() => setShowAddStudent(false)}
              className="absolute right-4 top-4 text-slate-400 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
            <h2 className="text-lg font-bold text-slate-900">Thêm Học Sinh Vào Lớp Chủ Nhiệm</h2>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Họ và tên học sinh"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={studentCode}
                onChange={(e) => setStudentCode(e.target.value)}
                placeholder="Mã HS vnEdu (VD: BL1205)"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value as 'Nam' | 'Nữ')}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                <option value="Nam">Nam</option>
                <option value="Nữ">Nữ</option>
              </select>
            </div>
            <input
              type="text"
              value={parentPhone}
              onChange={(e) => setParentPhone(e.target.value)}
              placeholder="Số điện thoại phụ huynh"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddStudent(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="rounded-xl bg-amber-400 px-5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300"
              >
                Thêm học sinh
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Student Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleUpdateStudent}
            className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-blue-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="absolute right-4 top-4 text-slate-400 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
            <h2 className="text-lg font-bold text-slate-900">Cập nhật hồ sơ: {editing.fullName}</h2>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Học lực (TT 22)</label>
                <select
                  value={editing.academicLevel}
                  onChange={(e) => setEditing({ ...editing, academicLevel: e.target.value as MoetRating })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="Tốt">Tốt</option>
                  <option value="Khá">Khá</option>
                  <option value="Đạt">Đạt</option>
                  <option value="Chưa đạt">Chưa đạt</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Rèn luyện / Hạnh kiểm</label>
                <select
                  value={editing.conductLevel}
                  onChange={(e) => setEditing({ ...editing, conductLevel: e.target.value as MoetRating })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="Tốt">Tốt</option>
                  <option value="Khá">Khá</option>
                  <option value="Đạt">Đạt</option>
                  <option value="Chưa đạt">Chưa đạt</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Điểm TB Toán</label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={10}
                  value={editing.mathAvgScore}
                  onChange={(e) => setEditing({ ...editing, mathAvgScore: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">SĐT Phụ huynh</label>
                <input
                  type="text"
                  value={editing.parentPhone}
                  onChange={(e) => setEditing({ ...editing, parentPhone: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nghỉ có phép</label>
                <input
                  type="number"
                  min={0}
                  value={editing.attendanceExcused}
                  onChange={(e) => setEditing({ ...editing, attendanceExcused: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nghỉ không phép</label>
                <input
                  type="number"
                  min={0}
                  value={editing.attendanceUnexcused}
                  onChange={(e) => setEditing({ ...editing, attendanceUnexcused: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Khen thưởng / Thành tích</label>
                <input
                  type="text"
                  value={editing.merits}
                  onChange={(e) => setEditing({ ...editing, merits: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Vi phạm cần nhắc nhở</label>
                <input
                  type="text"
                  value={editing.violations}
                  onChange={(e) => setEditing({ ...editing, violations: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="col-span-2 pt-2 border-t border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-900 text-xs">
                    4 Loại Nhận Xét Sư Phạm Thông Tư 22 ({syncTerm})
                  </div>
                  <button
                    type="button"
                    disabled={regeneratingSingleId === editing.id}
                    onClick={() => handleAiRegenerateSingleStudent(editing)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                  >
                    {regeneratingSingleId === editing.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                    )}
                    AI viết lại cả 4 nhận xét cho em này
                  </button>
                </div>

                {HOMEROOM_COMMENT_DOCS.map((doc) => (
                  <div key={doc.type}>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {doc.fullLabel}
                    </label>
                    <textarea
                      rows={2}
                      value={getStudentCommentByType(editing, doc.type)}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditing({
                          ...editing,
                          [doc.field]: val,
                          ...(doc.type === 'transcript' ? { notes: val } : {}),
                        });
                      }}
                      placeholder={doc.hint}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                Lưu hồ sơ
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
