import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Library,
  Plus,
  Search,
  CheckCircle2,
  BookOpen,
  Trash2,
  X,
  Clock,
  Pencil,
  Upload,
  Sparkles,
  Loader2,
  Eye,
  Edit3,
  Video,
  Presentation,
  FileText,
  Image as ImageIcon,
  Lock,
  Archive,
  FolderOpen,
  ChevronRight,
  ArrowLeft,
  Download,
  FileCode2,
  Play,
  ClipboardCheck,
  GraduationCap,
} from 'lucide-react';
import { apiFetch, downloadBinaryFile } from '../lib/api.ts';
import { detectDocTypeFromMaterial, type DocSubTypeLabel } from '../lib/autoClassify.ts';
import { auth, isFirestoreQuotaCircuitOpen } from '../lib/firebase.ts';
import {
  deleteFirestoreMaterial,
  listFirestoreExams,
  listFirestoreMaterials,
  markFirestoreMaterialComplete,
  saveFirestoreMaterial,
  updateFirestoreMaterial,
} from '../lib/firestoreStore.ts';
import { prepareDeckImagesForPptx, prepareQuestionsWithDiagramPngs } from '../lib/mathDiagramSvg.ts';
import {
  classifyMaterialSubFolder,
  detectStudentGradeFromClass,
  extractSlideDeckFromMaterial,
  isSlideDeckMaterial,
  type MaterialSubFolder,
} from '../lib/materialSlides.ts';
import { MaterialSlidePlayerModal } from './MaterialSlidePlayerModal.tsx';
import { MathText } from './MathText.tsx';
import { StorageCleanupModal } from './StorageCleanupModal.tsx';
import { useToast } from './ToastProvider.tsx';
import type {
  DigitalMaterial,
  Exam,
  GradeLevel,
  MaterialCategory,
  Question,
  ReferenceDocumentInput,
  SlideItem,
  User,
} from '../types.ts';

interface MaterialsViewProps {
  user: User | null;
  onOpenAuth: (mode: 'login' | 'register', role?: 'teacher' | 'student') => void;
  onStartPracticeExam?: (examId: string) => void;
}

type ExamWithQuestions = Exam & { questions?: Question[] };

const GRADE_FOLDERS: Array<{
  grade: GradeLevel;
  title: string;
  subtitle: string;
  accentBg: string;
  accentIcon: string;
  accentBorder: string;
}> = [
  {
    grade: '10',
    title: 'Lớp 10',
    subtitle: 'Toán 10 · Chương trình GDPT 2018 (KNTT)',
    accentBg: 'bg-sky-50',
    accentIcon: 'text-sky-700',
    accentBorder: 'hover:border-sky-400',
  },
  {
    grade: '11',
    title: 'Lớp 11',
    subtitle: 'Toán 11 · Hàm số, Lượng giác & Hình không gian',
    accentBg: 'bg-indigo-50',
    accentIcon: 'text-indigo-700',
    accentBorder: 'hover:border-indigo-400',
  },
  {
    grade: '12',
    title: 'Lớp 12',
    subtitle: 'Toán 12 · Giải tích, Oxyz & Ôn thi Tốt nghiệp THPT',
    accentBg: 'bg-amber-50',
    accentIcon: 'text-amber-700',
    accentBorder: 'hover:border-amber-400',
  },
];

interface AttachedMaterialFile extends ReferenceDocumentInput {
  id: string;
  sizeBytes: number;
}

const MAX_FILES = 3;
const MAX_FILE_SIZE_BYTES = 12 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error(`Không thể đọc tệp ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function getYoutubeEmbedUrl(url?: string): string | null {
  if (!url) return null;
  const match = url.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/
  );
  return match ? `https://www.youtube.com/embed/${match[1]}` : null;
}

function getSafeHttpUrl(url?: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export const MaterialsView: React.FC<MaterialsViewProps> = ({
  user,
  onOpenAuth,
  onStartPracticeExam,
}) => {
  const [materials, setMaterials] = useState<DigitalMaterial[]>([]);
  const [practiceExams, setPracticeExams] = useState<ExamWithQuestions[]>([]);
  const [loading, setLoading] = useState(true);

  // 3-Grade Folder -> 2 Subfolder Navigation State
  const [selectedGrade, setSelectedGrade] = useState<GradeLevel | null>(null);
  const [activeSubFolder, setActiveSubFolder] = useState<MaterialSubFolder>('study');
  const [docTypeFilter, setDocTypeFilter] = useState<'all' | DocSubTypeLabel>('all');
  const [chapterFilter, setChapterFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Viewer Modal state (interactive slide player vs standard text reader)
  const [selected, setSelected] = useState<DigitalMaterial | null>(null);
  const [slideViewerInitialMode, setSlideViewerInitialMode] = useState<'slides' | 'html5' | 'text'>('slides');
  const [markingComplete, setMarkingComplete] = useState(false);
  const [quickDownloadingKey, setQuickDownloadingKey] = useState<string | null>(null);

  // Create / Update Modal state
  const [showEditor, setShowEditor] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState<DigitalMaterial | null>(null);
  const [title, setTitle] = useState('');
  const [grade, setGrade] = useState<GradeLevel>('12');
  const [chapter, setChapter] = useState('');
  const [category, setCategory] = useState<MaterialCategory>('Bài giảng số');
  const [description, setDescription] = useState('');
  const [contentMarkdown, setContentMarkdown] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [videoUrl, setVideoUrl] = useState('');
  const [slides, setSlides] = useState<SlideItem[]>([]);
  const [editorTab, setEditorTab] = useState<'write' | 'preview'>('write');

  // Upload file + AI extract state
  const [uploadFiles, setUploadFiles] = useState<AttachedMaterialFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [extractingAI, setExtractingAI] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { showToast } = useToast();

  // Storage Cleanup & Archival state
  const [allMaterialsPool, setAllMaterialsPool] = useState<DigitalMaterial[]>([]);
  const [cloudMaterialIds, setCloudMaterialIds] = useState<Set<string>>(new Set());
  const [showCleanupModal, setShowCleanupModal] = useState(false);

  const isTeacher = user?.role === 'teacher';
  const studentOwnGrade = user?.role === 'student' ? detectStudentGradeFromClass(user.className) : null;

  const loadMaterials = async () => {
    setLoading(true);
    try {
      const [allApiRes, apiExamsRes] = await Promise.all([
        apiFetch<{ materials: DigitalMaterial[] }>('/api/materials'),
        apiFetch<{ exams: ExamWithQuestions[] }>('/api/exams').catch(() => ({ exams: [] })),
      ]);

      let allPool = allApiRes.materials || [];
      let mergedExams: ExamWithQuestions[] = apiExamsRes.exams || [];
      const nextCloudIds = new Set<string>();

      const apiHasMaterials = allPool.length > 0;
      const apiHasExams = mergedExams.length > 0;

      if (auth.currentUser && !isFirestoreQuotaCircuitOpen() && (!apiHasMaterials || !apiHasExams)) {
        try {
          const [fsMats, fsExams] = await Promise.all([
            !apiHasMaterials
              ? listFirestoreMaterials(auth.currentUser.uid)
              : Promise.resolve([]),
            !apiHasExams
              ? listFirestoreExams().catch(() => [])
              : Promise.resolve([]),
          ]);
          fsMats.forEach((m) => nextCloudIds.add(m.id));
          const seenPool = new Set(fsMats.map((m) => m.id));
          allPool = [...fsMats, ...allPool.filter((m) => !seenPool.has(m.id))];

          const seenExamIds = new Set(fsExams.map((e) => e.id));
          mergedExams = [...fsExams, ...mergedExams.filter((e) => !seenExamIds.has(e.id))];
        } catch {
          // Keep server data if Firestore query unavailable
        }
      }

      allPool = [...allPool].sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      );
      mergedExams = [...mergedExams].sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      );

      setCloudMaterialIds(nextCloudIds);
      setAllMaterialsPool(allPool);
      setMaterials(allPool);
      setPracticeExams(mergedExams);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMaterials();
  }, [user?.id]);

  const enterGradeFolder = (g: GradeLevel, sub: MaterialSubFolder = 'study') => {
    setSelectedGrade(g);
    setActiveSubFolder(sub);
    setDocTypeFilter('all');
    setChapterFilter('all');
  };

  const openMaterialViewer = (mat: DigitalMaterial, mode: 'slides' | 'html5' | 'text' = 'slides') => {
    setSlideViewerInitialMode(mode);
    setSelected(mat);
  };

  const openCreateModal = () => {
    setEditingMaterial(null);
    setTitle('');
    setGrade(selectedGrade || '12');
    setChapter('');
    setCategory('Bài giảng số');
    setDescription('');
    setContentMarkdown('');
    setDurationMinutes(35);
    setVideoUrl('');
    setSlides([]);
    setUploadFiles([]);
    setEditorTab('write');
    setModalError('');
    setShowEditor(true);
  };

  const openEditModal = (mat: DigitalMaterial) => {
    setEditingMaterial(mat);
    setTitle(mat.title);
    setGrade(mat.grade);
    setChapter(mat.chapter);
    setCategory(mat.category);
    setDescription(mat.description);
    setContentMarkdown(mat.contentMarkdown);
    setDurationMinutes(mat.durationMinutes);
    setVideoUrl(mat.videoUrl || '');
    setSlides(mat.slides || []);
    setUploadFiles([]);
    setEditorTab('write');
    setModalError('');
    setSelected(null);
    setShowEditor(true);
  };

  const processFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setModalError('');
    const remainingSlots = MAX_FILES - uploadFiles.length;
    if (remainingSlots <= 0) {
      setModalError(`Chỉ tải tối đa ${MAX_FILES} tệp cho mỗi bài giảng.`);
      return;
    }

    const filesToAdd = Array.from(fileList).slice(0, remainingSlots);
    const added: AttachedMaterialFile[] = [];

    for (const file of filesToAdd) {
      const lower = file.name.toLowerCase();
      if ((lower.endsWith('.ppt') && !lower.endsWith('.pptx')) || (lower.endsWith('.doc') && !lower.endsWith('.docx'))) {
        setModalError(`Tệp "${file.name}" ở định dạng cũ (.ppt/.doc). Vui lòng lưu lại thành .pptx, .docx hoặc .pdf.`);
        continue;
      }

      const isSupported =
        lower.endsWith('.pptx') ||
        lower.endsWith('.pdf') ||
        lower.endsWith('.docx') ||
        lower.endsWith('.txt') ||
        lower.endsWith('.md') ||
        lower.endsWith('.csv') ||
        file.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
        file.type === 'application/pdf' ||
        file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
        file.type.startsWith('image/') ||
        file.type.startsWith('text/');

      if (!isSupported) {
        setModalError(`Định dạng "${file.name}" chưa hỗ trợ. Vui lòng dùng PPTX, PDF, Word (.docx), Ảnh (.png/.jpg) hoặc TXT.`);
        continue;
      }

      if (file.size > MAX_FILE_SIZE_BYTES) {
        setModalError(`Tệp "${file.name}" vượt quá 12 MB.`);
        continue;
      }

      try {
        const contentBase64 = await fileToBase64(file);
        added.push({
          id: `${file.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          fileName: file.name,
          mimeType:
            file.type ||
            (lower.endsWith('.pptx')
              ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
              : lower.endsWith('.pdf')
                ? 'application/pdf'
                : lower.endsWith('.docx')
                  ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                  : 'text/plain'),
          contentBase64,
          sizeBytes: file.size,
        });
      } catch (err) {
        setModalError(err instanceof Error ? err.message : `Lỗi đọc tệp ${file.name}`);
      }
    }

    if (added.length > 0) {
      setUploadFiles((prev) => [...prev, ...added]);
    }
  };

  const handleExtractWithAI = async () => {
    if (!isTeacher) {
      onOpenAuth('login', 'teacher');
      return;
    }
    if (uploadFiles.length === 0 && !contentMarkdown.trim()) {
      setModalError('Vui lòng tải lên tệp bài giảng (.pptx, .pdf, .docx, ảnh) trước khi bấm AI biên tập.');
      return;
    }
    setModalError('');
    setExtractingAI(true);
    try {
      const referenceDocs: ReferenceDocumentInput[] = uploadFiles.map((f) => ({
        fileName: f.fileName,
        mimeType: f.mimeType,
        contentBase64: f.contentBase64,
      }));
      const res = await apiFetch<{
        material: {
          title: string;
          grade: GradeLevel;
          chapter: string;
          category: MaterialCategory;
          description: string;
          durationMinutes: number;
          contentMarkdown: string;
          slides: SlideItem[];
        };
      }>('/api/ai/format-material', {
        method: 'POST',
        body: JSON.stringify({
          titleHint: title.trim() || undefined,
          grade,
          category,
          referenceDocs,
          rawText: uploadFiles.length === 0 ? contentMarkdown : undefined,
        }),
      });

      const m = res.material;
      setTitle(m.title);
      setGrade(m.grade);
      setChapter(m.chapter);
      setCategory(m.category);
      setDescription(m.description);
      setDurationMinutes(m.durationMinutes);
      setContentMarkdown(m.contentMarkdown);
      setSlides(m.slides || []);
      setEditorTab('preview');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Lỗi AI trích xuất nội dung bài giảng.');
    } finally {
      setExtractingAI(false);
    }
  };

  const isFirestoreOwnedUpdate = Boolean(
    editingMaterial &&
      auth.currentUser &&
      !editingMaterial.id.startsWith('mat_0') &&
      editingMaterial.authorId === auth.currentUser.uid
  );

  const isCloningOtherFirestore = Boolean(
    editingMaterial &&
      auth.currentUser &&
      !editingMaterial.id.startsWith('mat_0') &&
      editingMaterial.authorId !== auth.currentUser.uid
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isTeacher) {
      onOpenAuth('login', 'teacher');
      return;
    }
    setModalError('');
    setSaving(true);
    try {
      if (editingMaterial) {
        if (isFirestoreOwnedUpdate) {
          await updateFirestoreMaterial(editingMaterial.id, {
            title,
            grade,
            chapter: chapter || 'Chuyên đề Toán',
            category,
            description: description || 'Tài liệu học tập Toán THPT Bình Long.',
            contentMarkdown,
            durationMinutes,
            videoUrl,
            slides,
          });
          setBannerSuccess(`Đã cập nhật bài giảng "${title.trim()}".`);
        } else if (isCloningOtherFirestore && auth.currentUser && user) {
          await saveFirestoreMaterial({
            title,
            grade,
            chapter: chapter || 'Chuyên đề Toán',
            category,
            description: description || 'Tài liệu học tập Toán THPT Bình Long.',
            contentMarkdown,
            durationMinutes,
            videoUrl: videoUrl.trim() || undefined,
            slides: slides.length > 0 ? slides : undefined,
            authorId: auth.currentUser.uid,
            authorName: user.name,
          });
          setBannerSuccess(`Đã lưu bản cập nhật mới "${title.trim()}" vào kho học liệu của bạn.`);
        } else {
          await apiFetch(`/api/materials/${editingMaterial.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              title,
              grade,
              chapter,
              category,
              description,
              contentMarkdown,
              durationMinutes,
              videoUrl,
              slides,
            }),
          });
          setBannerSuccess(`Đã cập nhật bài giảng "${title.trim()}".`);
        }
      } else {
        if (auth.currentUser && user) {
          await saveFirestoreMaterial({
            title,
            grade,
            chapter: chapter || 'Chuyên đề Toán',
            category,
            description: description || 'Tài liệu học tập Toán THPT Bình Long.',
            contentMarkdown,
            durationMinutes,
            videoUrl: videoUrl.trim() || undefined,
            slides: slides.length > 0 ? slides : undefined,
            authorId: auth.currentUser.uid,
            authorName: user.name,
          });
        } else {
          await apiFetch('/api/materials', {
            method: 'POST',
            body: JSON.stringify({
              title,
              grade,
              chapter,
              category,
              description,
              contentMarkdown,
              durationMinutes,
              videoUrl,
              slides: slides.length > 0 ? slides : undefined,
            }),
          });
        }
        setBannerSuccess(`Đã đăng bài giảng mới "${title.trim()}" lên Kho học liệu.`);
      }

      const resolvedChapter = chapter || 'Chuyên đề Toán';
      const detectedType = detectDocTypeFromMaterial({
        title,
        description,
        category,
        slides,
      });
      showToast({
        variant: 'success',
        title: editingMaterial ? 'Đã cập nhật Kho học liệu' : 'Đã lưu vào Kho học liệu',
        description:
          'Tài liệu đã được lưu thành công vào Kho học liệu và phân loại theo cấu trúc hệ thống.',
        classification: {
          grade,
          chapter: resolvedChapter,
          category,
          docTypeLabel: detectedType,
        },
      });

      setShowEditor(false);
      setEditingMaterial(null);
      await loadMaterials();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Không thể lưu bài giảng.');
    } finally {
      setSaving(false);
    }
  };

  const handleComplete = async (mat: DigitalMaterial) => {
    if (!user) {
      onOpenAuth('register', 'student');
      return;
    }
    setMarkingComplete(true);
    try {
      if (auth.currentUser && !mat.id.startsWith('mat_0')) {
        await markFirestoreMaterialComplete(mat.id, user.name);
        const updated = {
          ...mat,
          completedByStudentIds: Array.from(new Set([...mat.completedByStudentIds, user.id])),
        };
        setMaterials((prev) => prev.map((m) => (m.id === mat.id ? updated : m)));
        setAllMaterialsPool((prev) => prev.map((m) => (m.id === mat.id ? updated : m)));
        setSelected(updated);
        return;
      }
      const res = await apiFetch<{ material: DigitalMaterial }>(`/api/materials/${mat.id}/complete`, {
        method: 'POST',
      });
      setMaterials((prev) => prev.map((m) => (m.id === mat.id ? res.material : m)));
      setAllMaterialsPool((prev) => prev.map((m) => (m.id === mat.id ? res.material : m)));
      setSelected(res.material);
    } finally {
      setMarkingComplete(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (auth.currentUser && !id.startsWith('mat_0')) {
      await deleteFirestoreMaterial(id);
    } else {
      await apiFetch(`/api/materials/${id}`, { method: 'DELETE' });
    }
    if (selected?.id === id) setSelected(null);
    await loadMaterials();
  };

  const handleQuickDownloadSlides = async (
    mat: DigitalMaterial,
    format: 'pptx' | 'html'
  ) => {
    const key = `${mat.id}-${format}`;
    if (quickDownloadingKey) return;
    const deck = extractSlideDeckFromMaterial(mat, 'royal_modern');
    if (!deck) return;
    setQuickDownloadingKey(key);
    try {
      const slug = deck.topic
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48);

      if (format === 'pptx') {
        const exportReadyDeck = await prepareDeckImagesForPptx(deck);
        const fileName = `BaiGiang-Toan${deck.grade}-${slug || 'slides'}.pptx`;
        await downloadBinaryFile('/api/export/slides-pptx', fileName, {
          method: 'POST',
          body: JSON.stringify({ deck: exportReadyDeck }),
        });
        showToast({
          variant: 'success',
          title: 'Đã tải file PowerPoint (.pptx)',
          description: `${fileName} (${exportReadyDeck.slides.length} slide) đã lưu về máy.`,
        });
      } else {
        const fileName = `BaiGiang-HTML5-Toan${deck.grade}-${slug || 'slides'}.html`;
        await downloadBinaryFile('/api/export/slides-html', fileName, {
          method: 'POST',
          body: JSON.stringify({ deck, mode: 'download' }),
        });
        showToast({
          variant: 'success',
          title: 'Đã tải bài giảng HTML5 (.html)',
          description: `Mở "${fileName}" bằng trình duyệt để trình chiếu tương tác ngay.`,
        });
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: format === 'pptx' ? 'Lỗi xuất file PowerPoint' : 'Lỗi xuất bài giảng HTML5',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại sau.',
      });
    } finally {
      setQuickDownloadingKey(null);
    }
  };

  const handleDownloadPracticeExamDocx = async (exam: ExamWithQuestions) => {
    if (!user) {
      onOpenAuth('login', 'student');
      return;
    }
    const key = `exam-${exam.id}`;
    if (quickDownloadingKey) return;
    setQuickDownloadingKey(key);
    try {
      const qs = exam.questions ?? [];
      if (qs.length > 0) {
        const preparedQs = await prepareQuestionsWithDiagramPngs(qs);
        await downloadBinaryFile('/api/export/exam-docx', `de-thi-${exam.id}.docx`, {
          method: 'POST',
          body: JSON.stringify({ exam, questions: preparedQs }),
        });
      } else {
        await downloadBinaryFile(`/api/exams/${exam.id}/export-docx`, `de-thi-${exam.id}.docx`);
      }
      showToast({
        variant: 'success',
        title: 'Đã tải đề thi Word (.docx)',
        description: `Đề "${exam.title}" đã sẵn sàng để in hoặc ôn tập.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Không thể tải file Word đề thi',
        description: err instanceof Error ? err.message : 'Vui lòng thử lại sau.',
      });
    } finally {
      setQuickDownloadingKey(null);
    }
  };

  const selectedYoutubeEmbed = getYoutubeEmbedUrl(selected?.videoUrl);
  const selectedIsSlideDeck = selected ? isSlideDeckMaterial(selected) : false;

  // Per-grade counts for the 3 top-level Grade Folders (Lớp 10, Lớp 11, Lớp 12)
  const gradeStats = useMemo(() => {
    const map: Record<GradeLevel, { studyCount: number; examCount: number; slideCount: number }> = {
      '10': { studyCount: 0, examCount: 0, slideCount: 0 },
      '11': { studyCount: 0, examCount: 0, slideCount: 0 },
      '12': { studyCount: 0, examCount: 0, slideCount: 0 },
    };
    for (const mat of materials) {
      const g = mat.grade;
      if (!map[g]) continue;
      if (classifyMaterialSubFolder(mat) === 'exams') {
        map[g].examCount += 1;
      } else {
        map[g].studyCount += 1;
        if (isSlideDeckMaterial(mat)) map[g].slideCount += 1;
      }
    }
    for (const ex of practiceExams) {
      const g = ex.grade;
      if (map[g]) map[g].examCount += 1;
    }
    return map;
  }, [materials, practiceExams]);

  const normalizedQuery = search.trim().toLowerCase();

  // Items inside currently selected grade
  const gradeStudyMaterials = useMemo(() => {
    if (!selectedGrade) return [];
    return materials.filter(
      (m) => m.grade === selectedGrade && classifyMaterialSubFolder(m) === 'study'
    );
  }, [materials, selectedGrade]);

  const gradeExamMaterials = useMemo(() => {
    if (!selectedGrade) return [];
    return materials.filter(
      (m) => m.grade === selectedGrade && classifyMaterialSubFolder(m) === 'exams'
    );
  }, [materials, selectedGrade]);

  const gradePracticeExams = useMemo(() => {
    if (!selectedGrade) return [];
    return practiceExams.filter((e) => e.grade === selectedGrade);
  }, [practiceExams, selectedGrade]);

  const availableChapters = useMemo(() => {
    const source = activeSubFolder === 'study' ? gradeStudyMaterials : gradeExamMaterials;
    return Array.from(
      new Set(source.map((m) => m.chapter).filter((c): c is string => Boolean(c && c.trim())))
    );
  }, [activeSubFolder, gradeStudyMaterials, gradeExamMaterials]);

  const filteredStudyMaterials = useMemo(() => {
    return gradeStudyMaterials.filter((mat) => {
      const docType = detectDocTypeFromMaterial(mat);
      if (docTypeFilter !== 'all' && docType !== docTypeFilter) return false;
      if (chapterFilter !== 'all' && mat.chapter !== chapterFilter) return false;
      if (normalizedQuery) {
        const hay = `${mat.title} ${mat.chapter} ${mat.description} ${mat.authorName}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [gradeStudyMaterials, docTypeFilter, chapterFilter, normalizedQuery]);

  const filteredPracticeExams = useMemo(() => {
    if (!normalizedQuery) return gradePracticeExams;
    return gradePracticeExams.filter((ex) => {
      const hay = `${ex.title} ${ex.createdByName || ''}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [gradePracticeExams, normalizedQuery]);

  const filteredExamMaterials = useMemo(() => {
    return gradeExamMaterials.filter((mat) => {
      if (chapterFilter !== 'all' && mat.chapter !== chapterFilter) return false;
      if (normalizedQuery) {
        const hay = `${mat.title} ${mat.chapter} ${mat.description} ${mat.authorName}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [gradeExamMaterials, chapterFilter, normalizedQuery]);

  // Global quick search results when browsing top-level 3 Grade Folders
  const globalSearchMaterials = useMemo(() => {
    if (selectedGrade || !normalizedQuery) return [];
    return materials.filter((m) => {
      const hay = `${m.title} ${m.chapter} ${m.description} lớp ${m.grade}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [selectedGrade, normalizedQuery, materials]);

  const globalSearchExams = useMemo(() => {
    if (selectedGrade || !normalizedQuery) return [];
    return practiceExams.filter((ex) => {
      const hay = `${ex.title} lớp ${ex.grade}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [selectedGrade, normalizedQuery, practiceExams]);

  const canEditMaterial = (mat: DigitalMaterial) =>
    isTeacher &&
    (user?.email?.toLowerCase() === 'minhvu101@gmail.com' || mat.authorId === user?.id);

  const renderMaterialCard = (mat: DigitalMaterial, showFolderPath = false) => {
    const completed = user ? mat.completedByStudentIds.includes(user.id) : false;
    const docType = detectDocTypeFromMaterial(mat);
    const isSlideMat = isSlideDeckMaterial(mat);
    const slideCount = mat.slides?.length || 0;
    const cleanDesc = mat.description.replace(/^\[[^\]]+\]\s*/, '');
    const subFolderLabel =
      classifyMaterialSubFolder(mat) === 'exams' ? 'Đề Thi Tự Luyện' : 'Tài Liệu Học Tập';
    const isDownloadingPptx = quickDownloadingKey === `${mat.id}-pptx`;
    const isDownloadingHtml = quickDownloadingKey === `${mat.id}-html`;

    return (
      <article
        key={mat.id}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between gap-4 hover:border-blue-400 hover:shadow-md transition-all"
      >
        <div>
          {/* Clean Zero-Pill Metadata Line */}
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-semibold text-blue-700 truncate">
              {showFolderPath
                ? `Lớp ${mat.grade} · ${subFolderLabel}`
                : `Toán ${mat.grade} · ${docType}`}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums shrink-0 text-slate-500">
              <Clock className="h-3.5 w-3.5" />
              {mat.durationMinutes} phút
            </span>
          </div>

          <h3 className="mt-2 font-bold text-slate-900 text-base leading-snug line-clamp-2">
            {mat.title}
          </h3>

          <div className="mt-1.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {mat.chapter && <span className="truncate max-w-full">{mat.chapter}</span>}
            {isSlideMat && (
              <>
                {mat.chapter && <span>·</span>}
                <span className="font-semibold text-amber-700 inline-flex items-center gap-1">
                  <Presentation className="h-3.5 w-3.5" />
                  {slideCount > 0 ? `${slideCount} slide tương tác` : 'Bài giảng PPTX / HTML5'}
                </span>
              </>
            )}
            {mat.videoUrl && (
              <>
                <span>·</span>
                <span className="font-semibold text-rose-700 inline-flex items-center gap-1">
                  <Video className="h-3.5 w-3.5" />
                  Có video
                </span>
              </>
            )}
          </div>

          <div className="mt-2.5 text-xs text-slate-600 line-clamp-3 leading-relaxed">
            <MathText text={cleanDesc} />
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 space-y-2.5">
          {/* Primary Action Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="text-xs font-medium text-slate-600 truncate"
              title={`Giáo viên đăng tải: ${mat.authorName}`}
            >
              GV: <span className="font-semibold text-slate-800">{mat.authorName}</span>
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {completed && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 mr-1">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Đã học
                </span>
              )}

              {isSlideMat ? (
                <button
                  type="button"
                  onClick={() => openMaterialViewer(mat, 'slides')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2D7A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <Presentation className="h-3.5 w-3.5 text-amber-300" />
                  Trình chiếu Slide
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => openMaterialViewer(mat, 'text')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Mở tài liệu
                </button>
              )}

              {canEditMaterial(mat) && (
                <>
                  <button
                    type="button"
                    onClick={() => openEditModal(mat)}
                    className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-blue-300 hover:text-blue-700 transition-colors"
                    title="Chỉnh sửa học liệu"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(mat.id)}
                    className="inline-flex items-center justify-center rounded-lg p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                    title="Xóa học liệu"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Direct PPTX & HTML5 Actions for Slide Lectures */}
          {isSlideMat && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => openMaterialViewer(mat, 'html5')}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-100 transition-colors whitespace-nowrap shrink-0"
              >
                <FileCode2 className="h-3 w-3" />
                Mở bản HTML5
              </button>
              <button
                type="button"
                disabled={Boolean(quickDownloadingKey)}
                onClick={() => handleQuickDownloadSlides(mat, 'pptx')}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isDownloadingPptx ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Download className="h-3 w-3" />
                )}
                Tải .PPTX
              </button>
              <button
                type="button"
                disabled={Boolean(quickDownloadingKey)}
                onClick={() => handleQuickDownloadSlides(mat, 'html')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isDownloadingHtml ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Download className="h-3 w-3" />
                )}
                Tải .HTML5
              </button>
            </div>
          )}
        </div>
      </article>
    );
  };

  const renderPracticeExamCard = (exam: ExamWithQuestions, showGradePrefix = false) => {
    const qCount = exam.questions?.length ?? exam.questionIds?.length ?? 0;
    const isDownloadingDocx = quickDownloadingKey === `exam-${exam.id}`;

    return (
      <article
        key={exam.id}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between gap-4 hover:border-emerald-400 hover:shadow-md transition-all"
      >
        <div>
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-semibold text-emerald-700">
              {showGradePrefix ? `Lớp ${exam.grade} · Đề Thi Tự Luyện` : `Đề Thi Tự Luyện · Toán ${exam.grade}`}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums shrink-0">
              <Clock className="h-3.5 w-3.5" />
              {exam.durationMinutes} phút
            </span>
          </div>

          <h3 className="mt-2 font-bold text-slate-900 text-base leading-snug line-clamp-2">
            {exam.title}
          </h3>

          <div className="mt-2 text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
            <span>{qCount} câu hỏi chuẩn 4 phần</span>
            <span>·</span>
            <span>Tự chấm điểm &amp; xem lời giải ngay</span>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-500 truncate">
            {exam.createdByName ? `GV: ${exam.createdByName}` : 'Tổ Toán THPT Bình Long'}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={Boolean(quickDownloadingKey)}
              onClick={() => handleDownloadPracticeExamDocx(exam)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              title="Tải file Word (.docx) kèm đáp án"
            >
              {isDownloadingDocx ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              .DOCX
            </button>
            <button
              type="button"
              onClick={() => onStartPracticeExam?.(exam.id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              Làm đề ngay
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Global Search */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
              <Library className="h-5 w-5 text-blue-600 shrink-0" />
              Kho Học Liệu Số Toán THPT Bình Long
            </h1>
            <p className="mt-1 text-xs text-slate-600">
              Phân chia rõ theo 3 khối Lớp 10, Lớp 11, Lớp 12 — mỗi khối gồm Tài Liệu Học Tập (bài giảng PPTX/HTML5, giáo án, ôn tập) và Đề Thi Tự Luyện.
            </p>
          </div>

          {user?.role !== 'student' && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowCleanupModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-rose-400 hover:text-rose-700 transition-colors whitespace-nowrap shrink-0"
                title="Lọc và xóa bài giảng, tài liệu cũ ít dùng để giải phóng dung lượng"
              >
                <Archive className="h-4 w-4 text-slate-500" />
                Dọn học liệu cũ
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 shadow-xs transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                Tải lên / Đăng học liệu
              </button>
            </div>
          )}
        </div>

        {!isTeacher && user?.role !== 'student' && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-amber-900">
              <Lock className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                Đăng nhập tài khoản <strong>Giáo viên</strong> để tải tệp bài giảng lên, nhờ AI chuẩn hóa hoặc cập nhật kho học liệu.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenAuth('login', 'teacher')}
              className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
            >
              Đăng nhập GV
            </button>
          </div>
        )}

        {/* Breadcrumb + Quick Grade Switcher + Search Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
          {/* Quick 1-click Grade Folder Switcher */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedGrade(null);
                setChapterFilter('all');
                setDocTypeFilter('all');
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                selectedGrade === null
                  ? 'bg-[#0F2D7A] text-white shadow-xs'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Tất cả 3 khối
            </button>

            {GRADE_FOLDERS.map((gf) => {
              const active = selectedGrade === gf.grade;
              const stats = gradeStats[gf.grade];
              const total = stats.studyCount + stats.examCount;
              return (
                <button
                  key={gf.grade}
                  type="button"
                  onClick={() => enterGradeFolder(gf.grade, activeSubFolder)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-700'
                  }`}
                >
                  <span>{gf.title}</span>
                  <span
                    className={`tabular-nums text-[11px] ${
                      active ? 'text-blue-100' : 'text-slate-400'
                    }`}
                  >
                    ({total})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                selectedGrade
                  ? `Tìm nhanh trong Lớp ${selectedGrade}...`
                  : 'Tìm bài giảng, tài liệu hoặc đề thi theo từ khóa...'
              }
              className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-8 py-2 text-xs sm:text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                title="Xóa tìm kiếm"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {bannerSuccess && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span className="font-medium">{bannerSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerSuccess('')}
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* LEVEL 1: 3 TOP-LEVEL GRADE FOLDERS (Lớp 10, Lớp 11, Lớp 12) */}
      {selectedGrade === null && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {GRADE_FOLDERS.map((gf) => {
              const stats = gradeStats[gf.grade];
              const isStudentGrade = studentOwnGrade === gf.grade;
              return (
                <div
                  key={gf.grade}
                  className={`rounded-2xl border bg-white p-5 shadow-xs transition-all flex flex-col justify-between gap-5 ${
                    isStudentGrade
                      ? 'border-blue-500 ring-2 ring-blue-100'
                      : `border-slate-200 ${gf.accentBorder} hover:shadow-md`
                  }`}
                >
                  {/* Folder Header — clickable to open Grade */}
                  <button
                    type="button"
                    onClick={() => enterGradeFolder(gf.grade, 'study')}
                    className="text-left group"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div
                        className={`flex h-12 w-12 items-center justify-center rounded-xl ${gf.accentBg} ${gf.accentIcon} shrink-0`}
                      >
                        <FolderOpen className="h-6 w-6" />
                      </div>
                      {isStudentGrade && (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-blue-700">
                          <GraduationCap className="h-4 w-4" />
                          Khối của em
                        </span>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2">
                      <h2 className="text-xl font-extrabold text-slate-900 group-hover:text-blue-700 transition-colors">
                        {gf.title}
                      </h2>
                      <ChevronRight className="h-5 w-5 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all" />
                    </div>
                    <p className="mt-1 text-xs text-slate-600">{gf.subtitle}</p>
                  </button>

                  {/* 2 Direct Sub-folder Buttons inside each Grade Folder Card */}
                  <div className="space-y-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => enterGradeFolder(gf.grade, 'study')}
                      className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left hover:border-blue-300 hover:bg-blue-50/60 transition-colors group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <BookOpen className="h-4 w-4 text-blue-600 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 group-hover:text-blue-800">
                            Tài Liệu Học Tập
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            Bài giảng PPTX/HTML5, giáo án, ôn tập
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-blue-700 tabular-nums shrink-0">
                        {stats.studyCount}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => enterGradeFolder(gf.grade, 'exams')}
                      className="w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left hover:border-emerald-300 hover:bg-emerald-50/60 transition-colors group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ClipboardCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 group-hover:text-emerald-800">
                            Đề Thi Tự Luyện
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            Đề kiểm tra 4 phần &amp; luyện thi trực tuyến
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-emerald-700 tabular-nums shrink-0">
                        {stats.examCount}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Instant Global Search Results when typing at top-level */}
          {normalizedQuery && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">
                  Kết quả tìm kiếm cho &ldquo;{search.trim()}&rdquo; (
                  <span className="tabular-nums">
                    {globalSearchMaterials.length + globalSearchExams.length}
                  </span>{' '}
                  mục)
                </h2>
              </div>

              {globalSearchMaterials.length === 0 && globalSearchExams.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                  Không tìm thấy học liệu hoặc đề thi nào khớp từ khóa &ldquo;{search.trim()}&rdquo;.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {globalSearchExams.map((ex) => renderPracticeExamCard(ex, true))}
                  {globalSearchMaterials.map((mat) => renderMaterialCard(mat, true))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* LEVEL 2: INSIDE SELECTED GRADE FOLDER -> 2 SUB-FOLDERS */}
      {selectedGrade !== null && (
        <div className="space-y-5">
          {/* Breadcrumb + Back button */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <button
                type="button"
                onClick={() => {
                  setSelectedGrade(null);
                  setChapterFilter('all');
                  setDocTypeFilter('all');
                }}
                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Kho học liệu
              </button>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-bold text-slate-900">Lớp {selectedGrade}</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-semibold text-blue-700">
                {activeSubFolder === 'study' ? 'Tài Liệu Học Tập' : 'Đề Thi Tự Luyện'}
              </span>
            </div>
          </div>

          {/* 2 Sub-folder Selector Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => {
                setActiveSubFolder('study');
                setChapterFilter('all');
              }}
              className={`rounded-2xl border p-4 text-left transition-all flex items-center justify-between gap-4 ${
                activeSubFolder === 'study'
                  ? 'border-blue-600 bg-blue-50/70 shadow-xs'
                  : 'border-slate-200 bg-white hover:border-blue-300'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className={`flex h-11 w-11 items-center justify-center rounded-xl shrink-0 ${
                    activeSubFolder === 'study'
                      ? 'bg-blue-600 text-white'
                      : 'bg-blue-50 text-blue-700'
                  }`}
                >
                  <BookOpen className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-base font-extrabold text-slate-900">Tài Liệu Học Tập</div>
                  <div className="text-xs text-slate-600 truncate">
                    Bài giảng PPTX/HTML5 tương tác, Kế hoạch bài dạy, Ôn tập lớp {selectedGrade}
                  </div>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-lg font-extrabold text-blue-700 tabular-nums">
                  {gradeStudyMaterials.length}
                </div>
                <div className="text-[11px] text-slate-500">tài liệu</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveSubFolder('exams');
                setChapterFilter('all');
              }}
              className={`rounded-2xl border p-4 text-left transition-all flex items-center justify-between gap-4 ${
                activeSubFolder === 'exams'
                  ? 'border-emerald-600 bg-emerald-50/70 shadow-xs'
                  : 'border-slate-200 bg-white hover:border-emerald-300'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className={`flex h-11 w-11 items-center justify-center rounded-xl shrink-0 ${
                    activeSubFolder === 'exams'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  <ClipboardCheck className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-base font-extrabold text-slate-900">Đề Thi Tự Luyện</div>
                  <div className="text-xs text-slate-600 truncate">
                    Đề kiểm tra giữa kỳ, cuối kỳ, ôn thi tự luyện lớp {selectedGrade}
                  </div>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-lg font-extrabold text-emerald-700 tabular-nums">
                  {gradePracticeExams.length + gradeExamMaterials.length}
                </div>
                <div className="text-[11px] text-slate-500">đề thi</div>
              </div>
            </button>
          </div>

          {/* SUB-FOLDER 1: TÀI LIỆU HỌC TẬP */}
          {activeSubFolder === 'study' && (
            <div className="space-y-4">
              {/* Compact Type & Chapter Filter Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      'all',
                      'Bài giảng PPTX',
                      'Kế hoạch bài dạy',
                      'Bài tập ôn tập',
                      'Bộ câu hỏi',
                      'Tài liệu khác',
                    ] as const
                  ).map((dt) => (
                    <button
                      key={dt}
                      type="button"
                      onClick={() => setDocTypeFilter(dt)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                        docTypeFilter === dt
                          ? 'border-blue-600 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300'
                      }`}
                    >
                      {dt === 'all' ? 'Tất cả tài liệu' : dt}
                    </button>
                  ))}
                </div>

                {availableChapters.length > 0 && (
                  <select
                    value={chapterFilter}
                    onChange={(e) => setChapterFilter(e.target.value)}
                    className="max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="all">
                      Tất cả chương / chuyên đề ({availableChapters.length})
                    </option>
                    {availableChapters.map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-48 rounded-2xl border border-slate-200 bg-white/80 animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredStudyMaterials.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center space-y-2">
                  <div className="text-sm font-semibold text-slate-700">
                    Chưa có Tài Liệu Học Tập phù hợp trong thư mục Lớp {selectedGrade}.
                  </div>
                  <p className="text-xs text-slate-500">
                    Giáo viên có thể bấm &ldquo;Tải lên / Đăng học liệu&rdquo; hoặc lưu bài giảng từ phòng tạo Slide AI vào đây.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredStudyMaterials.map((mat) => renderMaterialCard(mat, false))}
                </div>
              )}
            </div>
          )}

          {/* SUB-FOLDER 2: ĐỀ THI TỰ LUYỆN */}
          {activeSubFolder === 'exams' && (
            <div className="space-y-6">
              {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-44 rounded-2xl border border-slate-200 bg-white/80 animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredPracticeExams.length === 0 && filteredExamMaterials.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center space-y-2">
                  <div className="text-sm font-semibold text-slate-700">
                    Chưa có Đề Thi Tự Luyện nào cho Lớp {selectedGrade}.
                  </div>
                  <p className="text-xs text-slate-500">
                    Thầy/cô có thể tạo đề trong mục Ngân hàng &amp; Đề thi hoặc tải file đề kiểm tra lên Kho học liệu — hệ thống sẽ tự động gom vào đây.
                  </p>
                </div>
              ) : (
                <>
                  {filteredPracticeExams.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-900">
                          Đề thi trực tuyến tự chấm điểm — Lớp {selectedGrade} (
                          <span className="tabular-nums">{filteredPracticeExams.length}</span> đề)
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {filteredPracticeExams.map((ex) => renderPracticeExamCard(ex, false))}
                      </div>
                    </div>
                  )}

                  {filteredExamMaterials.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-900">
                          Tài liệu đề thi &amp; đáp án tham khảo — Lớp {selectedGrade} (
                          <span className="tabular-nums">{filteredExamMaterials.length}</span> tài liệu)
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {filteredExamMaterials.map((mat) => renderMaterialCard(mat, false))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Interactive PPTX / HTML5 Slide Player Modal for Slide-based Materials */}
      {selected && selectedIsSlideDeck && (
        <MaterialSlidePlayerModal
          material={selected}
          initialMode={slideViewerInitialMode}
          user={user}
          canEdit={canEditMaterial(selected)}
          isCompleted={Boolean(user && selected.completedByStudentIds.includes(user.id))}
          markingComplete={markingComplete}
          embedVideoUrl={selectedYoutubeEmbed}
          onClose={() => setSelected(null)}
          onEdit={() => openEditModal(selected)}
          onMarkComplete={() => handleComplete(selected)}
        />
      )}

      {/* Standard Document Reader Modal for Non-Slide Materials (Lesson Plans, Review Docs, Exam Docs) */}
      {selected && !selectedIsSlideDeck && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-2xl border border-blue-200 bg-white p-6 shadow-2xl space-y-5">
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="flex flex-wrap items-start justify-between gap-3 pr-8">
              <div>
                <div className="text-xs font-semibold text-blue-700">
                  Toán {selected.grade} · {detectDocTypeFromMaterial(selected)} · {selected.chapter}
                </div>
                <h2 className="mt-1 text-xl font-extrabold text-slate-900">{selected.title}</h2>
                <div className="mt-1 text-xs text-slate-600">
                  Giáo viên đăng tải:{' '}
                  <strong className="text-blue-800">{selected.authorName}</strong> · Thời lượng tự học:{' '}
                  <span className="tabular-nums">{selected.durationMinutes} phút</span>
                </div>
              </div>
              {canEditMaterial(selected) && (
                <button
                  type="button"
                  onClick={() => openEditModal(selected)}
                  className="flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 transition-colors shrink-0"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Cập nhật tài liệu
                </button>
              )}
            </div>

            {selectedYoutubeEmbed ? (
              <div className="overflow-hidden rounded-xl border border-blue-200 aspect-video bg-slate-900">
                <iframe
                  src={selectedYoutubeEmbed}
                  title={selected.title}
                  className="w-full h-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            ) : (
              getSafeHttpUrl(selected.videoUrl) && (
                <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-3 text-xs text-blue-800 flex items-center gap-2">
                  <Video className="h-4 w-4 text-blue-600 shrink-0" />
                  <span>Liên kết video bài giảng:</span>
                  <a
                    href={getSafeHttpUrl(selected.videoUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline font-semibold hover:text-blue-900 truncate"
                  >
                    {selected.videoUrl}
                  </a>
                </div>
              )
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 text-sm text-slate-800">
              <MathText text={selected.contentMarkdown} />
            </div>

            <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500 tabular-nums">
                {selected.completedByStudentIds.length} lượt học sinh đã hoàn thành tài liệu này
              </span>
              <button
                type="button"
                disabled={markingComplete}
                onClick={() => handleComplete(selected)}
                className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                  user && selected.completedByStudentIds.includes(user.id)
                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                    : 'bg-teal-600 text-white hover:bg-teal-700'
                }`}
              >
                <BookOpen className="h-4 w-4" />
                {user && selected.completedByStudentIds.includes(user.id)
                  ? 'Đã hoàn thành tự học'
                  : markingComplete
                    ? 'Đang lưu...'
                    : 'Đánh dấu đã tự học xong'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Teacher Create / Update & AI Upload Modal */}
      {showEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSave}
            className="relative w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl border border-blue-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <button
              type="button"
              onClick={() => setShowEditor(false)}
              className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                {editingMaterial ? 'Cập Nhật & Nâng Cấp Bài Giảng Số' : 'Tải Lên / Đăng Bài Giảng Số Mới'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Tải tệp bài giảng có sẵn để AI trích xuất chuẩn công thức LaTeX hoặc soạn/cập nhật trực tiếp và xem trước trước khi lưu.
              </p>
            </div>

            {!isTeacher && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-amber-900">
                  <Lock className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>Đăng nhập tài khoản Giáo viên để dùng AI biên tập và lưu bài giảng vào kho</span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login', 'teacher')}
                  className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
                >
                  Đăng nhập GV
                </button>
              </div>
            )}

            {/* Smart File Upload -> AI Auto-Format Box */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-blue-900">
                  <Sparkles className="h-4 w-4 text-blue-600" />
                  Tải tệp bài giảng lên để AI biên tập & chuẩn hóa tự động
                </div>
                <span className="text-[11px] font-medium text-blue-700">
                  Hỗ trợ PPTX, PDF, Word (.docx), Ảnh, TXT
                </span>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pptx,.pdf,.docx,.txt,.md,.csv,image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  processFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />

              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                <div
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    processFiles(e.dataTransfer.files);
                  }}
                  className={`flex-1 cursor-pointer rounded-xl border-2 border-dashed px-4 py-2.5 text-center transition-colors ${
                    isDragging
                      ? 'border-blue-500 bg-blue-100/70'
                      : 'border-blue-300 bg-white hover:border-blue-400'
                  }`}
                >
                  <div className="flex items-center justify-center gap-2 text-xs font-semibold text-blue-900">
                    <Upload className="h-4 w-4 text-blue-600" />
                    Chọn hoặc kéo thả file bài giảng (.pptx, .pdf, .docx, ảnh...)
                  </div>
                </div>

                <button
                  type="button"
                  disabled={extractingAI || (uploadFiles.length === 0 && !contentMarkdown.trim())}
                  onClick={handleExtractWithAI}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:brightness-110 transition-all disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {extractingAI ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  {extractingAI ? 'AI đang biên tập...' : 'AI trích xuất & làm đẹp'}
                </button>
              </div>

              {uploadFiles.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {uploadFiles.map((file) => {
                    const isImage = file.mimeType.startsWith('image/');
                    const isPptx = file.fileName.toLowerCase().endsWith('.pptx');
                    return (
                      <div
                        key={file.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-xs"
                      >
                        {isPptx ? (
                          <Presentation className="h-3.5 w-3.5 text-amber-600" />
                        ) : isImage ? (
                          <ImageIcon className="h-3.5 w-3.5 text-teal-600" />
                        ) : (
                          <FileText className="h-3.5 w-3.5 text-blue-600" />
                        )}
                        <span className="font-medium text-slate-800 max-w-[180px] truncate">
                          {file.fileName}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          ({formatFileSize(file.sizeBytes)})
                        </span>
                        <button
                          type="button"
                          onClick={() => setUploadFiles((prev) => prev.filter((f) => f.id !== file.id))}
                          className="text-slate-400 hover:text-rose-600 ml-0.5"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tiêu đề bài giảng</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="VD: Chuyên đề Tích phân từng phần Toán 12"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Khối lớp</label>
                <select
                  value={grade}
                  onChange={(e) => setGrade(e.target.value as GradeLevel)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="10">Toán 10</option>
                  <option value="11">Toán 11</option>
                  <option value="12">Toán 12</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Phân loại kho</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as MaterialCategory)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="Bài giảng số">Bài giảng số</option>
                  <option value="Học liệu số">Học liệu số</option>
                  <option value="Bài giảng tự học">Bài giảng tự học</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Chương / Chuyên đề</label>
                <input
                  type="text"
                  required
                  value={chapter}
                  onChange={(e) => setChapter(e.target.value)}
                  placeholder="VD: Nguyên hàm - Tích phân"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Thời lượng (phút)</label>
                <input
                  type="number"
                  min={5}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Mô tả ngắn</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Tóm tắt kiến thức trọng tâm trong bài..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Link video bài giảng YouTube hoặc liên kết ngoài (nếu có — sẽ tự động nhúng trình phát video)
                </label>
                <input
                  type="url"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Nội dung bài giảng (hỗ trợ công thức LaTeX $...$ và $$...$$)
                  </label>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
                    <button
                      type="button"
                      onClick={() => setEditorTab('write')}
                      className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        editorTab === 'write'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Edit3 className="h-3 w-3" />
                      Soạn thảo
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditorTab('preview')}
                      className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        editorTab === 'preview'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      Xem trước công thức
                    </button>
                  </div>
                </div>

                {editorTab === 'write' ? (
                  <textarea
                    rows={7}
                    required
                    value={contentMarkdown}
                    onChange={(e) => setContentMarkdown(e.target.value)}
                    placeholder="Ví dụ: Công thức nguyên hàm $\int x^n dx = \frac{x^{n+1}}{n+1} + C$"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none font-mono text-xs leading-relaxed"
                  />
                ) : (
                  <div className="min-h-[170px] max-h-[280px] overflow-y-auto rounded-xl border border-blue-200 bg-slate-50/70 p-4 text-sm text-slate-800">
                    {contentMarkdown.trim() ? (
                      <MathText text={contentMarkdown} />
                    ) : (
                      <div className="text-xs text-slate-400 italic">
                        Chưa có nội dung để xem trước.
                      </div>
                    )}
                  </div>
                )}
              </div>

              {slides.length > 0 && (
                <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50/60 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-amber-900 font-medium">
                    <Presentation className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>Đính kèm {slides.length} slide tóm tắt tương tác cho học sinh tự ôn.</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSlides([])}
                    className="text-[11px] font-semibold text-rose-700 hover:underline shrink-0"
                  >
                    Gỡ slide
                  </button>
                </div>
              )}
            </div>

            {modalError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                {modalError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving
                  ? 'Đang lưu...'
                  : editingMaterial
                    ? isCloningOtherFirestore
                      ? 'Lưu thành bản cập nhật mới của tôi'
                      : 'Lưu cập nhật bài giảng'
                    : 'Đăng lên Kho học liệu'}
              </button>
            </div>
          </form>
        </div>
      )}

      <StorageCleanupModal
        isOpen={showCleanupModal}
        defaultScope="materials"
        user={user}
        materials={allMaterialsPool}
        cloudMaterialIds={cloudMaterialIds}
        onClose={() => setShowCleanupModal(false)}
        onCleaned={loadMaterials}
        onOpenAuth={onOpenAuth}
      />
    </div>
  );
};
