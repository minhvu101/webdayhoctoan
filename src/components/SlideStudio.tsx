import React, { useEffect, useRef, useState } from 'react';
import {
  Presentation,
  Sparkles,
  Download,
  ChevronLeft,
  ChevronRight,
  BookmarkPlus,
  Loader2,
  CheckCircle2,
  Lock,
  Upload,
  FileText,
  Image as ImageIcon,
  X,
  Wand2,
  FolderCheck,
  ArrowRight,
  Maximize2,
  Minimize2,
  Palette,
  Gamepad2,
  BarChart3,
  ListOrdered,
  LayoutGrid,
  Code2,
  Eye,
  Lightbulb,
} from 'lucide-react';
import { apiFetch, downloadBinaryFile, uploadFileInChunksToGemini } from '../lib/api.ts';
import { publishAutoClassifiedMaterial, type AutoClassificationResult } from '../lib/autoClassify.ts';
import {
  extractDocxInBrowser,
  extractPptxInBrowser,
  fileToBase64,
  prepareImageForUpload,
  prepareLargePdfForGemini,
} from '../lib/clientDocExtractor.ts';
import { prepareDeckImagesForPptx } from '../lib/mathDiagramSvg.ts';
import {
  MATH_SIMULATION_PRESETS,
  SlidersHorizontal,
  recommendPresetsForSlide,
} from './InteractiveMathSimCanvas.tsx';
import { KtsbgChatPanel } from './KtsbgChatPanel.tsx';
import {
  SLIDE_THEMES,
  SlideCanvasStage,
  VISUAL_STYLE_LABELS,
} from './SlideCanvasStage.tsx';
import { formatMathPlainLabel } from '../lib/mathFormat.ts';
import { MathText } from './MathText.tsx';
import { useToast } from './ToastProvider.tsx';
import type {
  ExtractedDocImage,
  GradeLevel,
  ReferenceDocumentInput,
  SlideDeckData,
  SlideItem,
  SlideVisualSpec,
  SlideVisualStyle,
  SlideVisualTheme,
  User,
} from '../types.ts';

interface SlideStudioProps {
  user: User | null;
  onRequireTeacherLogin: () => void;
  onOpenMaterials?: () => void;
}

interface AttachedSlideSource extends ReferenceDocumentInput {
  id: string;
  sizeBytes: number;
  binaryPayloadBytes: number;
  kind: 'pptx' | 'docx' | 'text' | 'image' | 'pdf';
  rawFile?: File;
  metaNote?: string;
  extractedImages?: ExtractedDocImage[];
  cachedTopic?: string;
}

const MAX_FILES = 3;
const MAX_OFFICE_SIZE_BYTES = 250 * 1024 * 1024; // 250MB for PPTX/DOCX/TXT (extracted locally in browser)
const MAX_PDF_SIZE_BYTES = 250 * 1024 * 1024; // 250MB for PDF (streamed in 3MB chunks)
const MAX_IMAGE_SIZE_BYTES = 250 * 1024 * 1024; // 250MB for images (auto-compressed or chunked)
const MAX_TOTAL_BINARY_BYTES = 1.8 * 1024 * 1024; // Keep inline binary JSON safely under Vercel's 4.5MB limit
const INLINE_PDF_THRESHOLD_BYTES = 1.2 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type SlideEnrichGoal = 'auto' | 'more_visual' | 'gamify' | 'add_example' | 'simulation';
type PreferredVisualKind =
  | 'auto'
  | 'coordinate_graph'
  | 'geometry_2d'
  | 'geometry_3d'
  | 'roadmap_stages'
  | 'flow_diagram'
  | 'mind_map'
  | 'number_line';

const ENRICH_GOAL_LABELS: Record<SlideEnrichGoal, string> = {
  auto: 'Làm giàu toàn diện',
  more_visual: 'Sơ đồ / Đồ thị',
  gamify: 'Trò chơi / Hành trình',
  add_example: 'Ví dụ từng bước',
  simulation: 'Mô phỏng riêng',
};

const VISUAL_KIND_OPTIONS: Array<{ value: PreferredVisualKind; label: string }> = [
  { value: 'auto', label: 'Tự động chọn tốt nhất theo nội dung' },
  { value: 'coordinate_graph', label: 'Đồ thị động / Quỹ đạo chuyển động' },
  { value: 'flow_diagram', label: 'Sơ đồ bước giải trực quan' },
  { value: 'roadmap_stages', label: 'Hành trình / Các chặng khám phá' },
  { value: 'mind_map', label: 'Sơ đồ tư duy hệ thống hóa' },
  { value: 'geometry_2d', label: 'Hình học phẳng 2D tương tác' },
  { value: 'geometry_3d', label: 'Hình học không gian 3D xoay 360°' },
  { value: 'number_line', label: 'Trục số xét dấu tương tác' },
];

function inferDefaultVisualKind(slide: SlideItem, goal: SlideEnrichGoal): PreferredVisualKind {
  const txt = [
    slide.title,
    ...(slide.bulletPoints || []),
    ...(slide.highlightCards || []).flatMap((c) => [c.heading, c.body]),
    slide.callout || '',
    slide.speakerNotes || '',
    slide.mathFormula || '',
  ]
    .join(' ')
    .toLowerCase();

  if (goal === 'gamify') return 'roadmap_stages';
  if (goal === 'add_example') {
    if (/parabol|bậc hai|quỹ đạo|quả bóng|hàm số|đồ thị|doanh thu|lợi nhuận|cực trị/.test(txt)) {
      return 'coordinate_graph';
    }
    return 'flow_diagram';
  }
  if (/chóp|tứ diện|lăng trụ|lập phương|hình nón|hình trụ|không gian|3d|thiết diện/.test(txt)) {
    return 'geometry_3d';
  }
  if (/tam giác|đường tròn|tứ giác|phép quay|vị tự|vectơ|vector/.test(txt)) {
    return 'geometry_2d';
  }
  if (/xét dấu|bất phương trình|tam thức/.test(txt)) {
    return 'number_line';
  }
  if (/parabol|bậc hai|quỹ đạo|quả bóng|ném|doanh thu|lợi nhuận|tối ưu|đồ thị|hàm số|cực trị|tiệm cận|lượng giác|sin|cos|tan/.test(txt)) {
    return 'coordinate_graph';
  }
  if (/tổng kết|tóm tắt|hệ thống|ghi nhớ/.test(txt)) {
    return 'mind_map';
  }
  if (goal === 'simulation') return 'coordinate_graph';
  return 'auto';
}

function summarizeSlideContext(slide: SlideItem): string {
  const parts: string[] = ['Tiêu đề'];
  if (slide.highlightCards && slide.highlightCards.length > 0) {
    parts.push(`${slide.highlightCards.length} thẻ infographic`);
  } else if (slide.bulletPoints && slide.bulletPoints.length > 0) {
    parts.push(`${slide.bulletPoints.length} ý chính`);
  }
  if (slide.callout?.trim()) parts.push('hộp gợi mở thực tế');
  if (slide.mathFormula?.trim()) parts.push('công thức');
  if (slide.visualSpec) parts.push('mô hình hiện có');
  if (slide.speakerNotes?.trim()) parts.push('ghi chú GV');
  return parts.join(' + ');
}

function buildSlidePedagogicalSuggestions(slide: SlideItem, goal: SlideEnrichGoal): string[] {
  const txt = [
    slide.title,
    ...(slide.bulletPoints || []),
    ...(slide.highlightCards || []).flatMap((c) => [c.tag || '', c.heading, c.body]),
    slide.callout || '',
    slide.speakerNotes || '',
    slide.mathFormula || '',
  ]
    .join(' ')
    .toLowerCase();

  const suggestions: string[] = [];

  if (/quả bóng|quỹ đạo|ném|độ cao/.test(txt)) {
    suggestions.push(
      'Thiết kế mô hình động quỹ đạo quả bóng h(x) = -0.05*x^2 + x + 1.5, học sinh bấm chạy quan sát bóng bay và dừng đúng đỉnh cao nhất I(10; 6.5).'
    );
  }
  if (/doanh thu|lợi nhuận|giá bán|tối ưu|kinh tế/.test(txt)) {
    suggestions.push(
      'Bổ sung bài toán tối ưu giá bán - doanh thu R(x) = -2*x^2 + 40*x - 100 kèm đồ thị parabol đỉnh I(10; 100) và giải thích ý nghĩa thực tế.'
    );
  }
  if (/parabol|bậc hai|đỉnh/.test(txt)) {
    suggestions.push(
      'Hướng dẫn từng bước xác định trục đối xứng x = -b/(2a), tọa độ đỉnh I và cách đọc giá trị cực đại trực tiếp trên đồ thị động.'
    );
  }
  if (/chóp|tứ diện|lăng trụ|không gian|nón|trụ|thiết diện/.test(txt)) {
    suggestions.push(
      'Thêm hình không gian 3D xoay 360° kèm các bước xác định đường cao, giao tuyến và lưu ý nét đứt / nét liền.'
    );
  }
  if (/lượng giác|sin|cos|tan|đường tròn/.test(txt)) {
    suggestions.push(
      'Kết nối đường tròn lượng giác với đồ thị sóng, nhấn mạnh chu kỳ, biên độ và các điểm đặc biệt học sinh dễ nhầm.'
    );
  }
  if (/đạo hàm|cực đại|cực tiểu|khảo sát|bậc ba|bậc 3|tiệm cận/.test(txt)) {
    suggestions.push(
      'Thêm đồ thị động với tiếp tuyến trượt theo x0 để học sinh quan sát trực quan dấu f\'(x) đổi chiều tại điểm cực trị.'
    );
  }

  if (goal === 'gamify') {
    suggestions.push(
      'Tạo thử thách dự đoán theo cặp đôi/nhóm: yêu cầu học sinh chốt phương án trước rồi mới mở lời giải hoặc mô phỏng đối chiếu.'
    );
  }
  if (goal === 'add_example') {
    suggestions.push(
      'Đưa ví dụ thực tế có số liệu đẹp chia đúng 4 bước (Đặt ẩn -> Lập hàm số -> Tìm giá trị đặc biệt -> Kết luận) kèm 1 bẫy sai lầm phổ biến.'
    );
  }
  if (goal === 'more_visual' || goal === 'simulation') {
    suggestions.push(
      'Chuyển nội dung thẻ rời rạc thành sơ đồ mô hình hóa trực quan bên trái, còn bên phải là các bước quan sát ngắn gọn cho học sinh.'
    );
  }

  // Always ensure 4 crisp, helpful suggestions
  const fallbacks = [
    `Giữ đúng chủ đề "${slide.title}", bổ sung ví dụ thực tế có số liệu cụ thể để học sinh dễ hình dung từng bước.`,
    'Tách rõ 3–4 bước dẫn dắt sư phạm: Tình huống mở đầu -> Câu hỏi dự đoán -> Mô hình toán học -> Chốt công thức.',
    'Thêm 1 câu hỏi phản biện ngắn trong hộp gợi mở (callout) và hướng dẫn GV dẫn dắt học sinh trên lớp trong ghi chú.',
    'Tối giản chữ trên slide, làm nổi bật từ khóa trọng tâm và công thức LaTeX chuẩn để dễ quan sát từ cuối lớp.',
  ];
  for (const fb of fallbacks) {
    if (suggestions.length >= 4) break;
    if (!suggestions.includes(fb)) suggestions.push(fb);
  }
  return suggestions.slice(0, 4);
}

interface SlideOutlineItemClient {
  slideNumber: number;
  layout: SlideItem['layout'];
  title: string;
  keyFocus: string;
}

interface SlideOutlineResponse {
  outlineData?: {
    topic: string;
    grade: GradeLevel;
    subtitle: string;
    optimizationSummary?: string;
    referencedSources?: string[];
    outline: SlideOutlineItemClient[];
  };
  combinedReferenceText?: string;
}

function sliceReferenceForChunkClient(
  text: string | undefined,
  chunkIdx: number,
  totalChunks: number,
  maxChars = 4800
): string {
  const clean = (text || '').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const ratioStart = chunkIdx / Math.max(totalChunks, 1);
  const start = Math.min(Math.floor(clean.length * ratioStart), Math.max(0, clean.length - maxChars));
  return clean.slice(start, start + maxChars);
}

function hydrateSlidesWithExtractedImages(
  slides: SlideItem[],
  extractedImages: ExtractedDocImage[]
): SlideItem[] {
  if (extractedImages.length === 0) return slides;
  const imageLookup = new Map<string, ExtractedDocImage>(extractedImages.map((img) => [img.id, img]));
  const usedIds = new Set<string>();

  const hydrated = slides.map((s) => {
    if (s.sourceImageId && imageLookup.has(s.sourceImageId) && !usedIds.has(s.sourceImageId)) {
      usedIds.add(s.sourceImageId);
      const matched = imageLookup.get(s.sourceImageId)!;
      return {
        ...s,
        imageDataUrl: matched.dataUrl,
        imageCaption: s.imageCaption || matched.hint,
        visualSpec: undefined,
      };
    }
    return s;
  });

  const unplaced = extractedImages.filter((img) => !usedIds.has(img.id));
  if (unplaced.length === 0) return hydrated;

  const candidateIndexes = hydrated
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => !s.imageDataUrl && !s.interactiveQuestion && (s.layout === 'concept' || s.layout === 'example'))
    .map(({ idx }) => idx);

  if (candidateIndexes.length === 0) return hydrated;

  const result = [...hydrated];
  const step = Math.max(1, Math.floor(candidateIndexes.length / unplaced.length));
  let cursor = 0;
  for (const img of unplaced) {
    if (cursor >= candidateIndexes.length) break;
    const targetIdx = candidateIndexes[cursor];
    result[targetIdx] = {
      ...result[targetIdx],
      sourceImageId: img.id,
      imageDataUrl: img.dataUrl,
      imageCaption: img.hint,
      visualSpec: undefined,
    };
    cursor += step;
  }

  return result;
}

export const SlideStudio: React.FC<SlideStudioProps> = ({
  user,
  onRequireTeacherLogin,
  onOpenMaterials,
}) => {
  const [topic, setTopic] = useState('Nguyên hàm và bảng nguyên hàm cơ bản');
  const [grade, setGrade] = useState<GradeLevel>('12');
  const [slideCount, setSlideCount] = useState(12);
  const [selectedTheme, setSelectedTheme] = useState<SlideVisualTheme>('royal_modern');
  const [extraNotes, setExtraNotes] = useState('');

  // Upload PPTX or reference materials state
  const [attachedFiles, setAttachedFiles] = useState<AttachedSlideSource[]>([]);
  const [referenceText, setReferenceText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [optimizeMode, setOptimizeMode] = useState(true);
  const [autoPublish, setAutoPublish] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [readingFiles, setReadingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const slideImageInputRef = useRef<HTMLInputElement | null>(null);

  const [deck, setDeck] = useState<SlideDeckData | null>(null);
  const [activeSlide, setActiveSlide] = useState(0);
  const [selectedQuizAnswer, setSelectedQuizAnswer] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [enrichingGoal, setEnrichingGoal] = useState<SlideEnrichGoal | null>(null);
  const [showEnrichComposer, setShowEnrichComposer] = useState(false);
  const [composerGoal, setComposerGoal] = useState<SlideEnrichGoal>('auto');
  const [composerInstruction, setComposerInstruction] = useState('');
  const [composerVisualKind, setComposerVisualKind] = useState<PreferredVisualKind>('auto');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [genProgress, setGenProgress] = useState<{ stage: string; completed: number; total: number } | null>(
    null
  );
  const [exporting, setExporting] = useState(false);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [previewingHtml, setPreviewingHtml] = useState(false);
  const [htmlPreviewDoc, setHtmlPreviewDoc] = useState<string | null>(null);
  const [htmlPreviewTitle, setHtmlPreviewTitle] = useState<string | null>(null);
  const [showSimPicker, setShowSimPicker] = useState(false);
  const [customGraphExpr, setCustomGraphExpr] = useState('x^2 - 2*x - 1');
  const [customGraphCaption, setCustomGraphCaption] = useState('');
  const [savingToRepo, setSavingToRepo] = useState(false);
  const [autoPublishResult, setAutoPublishResult] = useState<AutoClassificationResult | null>(null);
  const [autoSavedCurrentDeck, setAutoSavedCurrentDeck] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [error, setError] = useState('');
  const { showToast } = useToast();

  const isTeacher = user?.role === 'teacher';

  useEffect(() => {
    if (!htmlPreviewDoc) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHtmlPreviewDoc(null);
        setHtmlPreviewTitle(null);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [htmlPreviewDoc]);

  useEffect(() => {
    setComposerInstruction('');
    setShowEnrichComposer(false);
    setShowSimPicker(false);
  }, [activeSlide]);

  useEffect(() => {
    if (!isFullscreen || !deck) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setActiveSlide((s) => Math.min(deck.slides.length - 1, s + 1));
        setSelectedQuizAnswer(null);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveSlide((s) => Math.max(0, s - 1));
        setSelectedQuizAnswer(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, deck]);

  const processFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError('');

    const remainingSlots = MAX_FILES - attachedFiles.length;
    if (remainingSlots <= 0) {
      setError(`Chỉ đính kèm tối đa ${MAX_FILES} tệp (PPTX cũ hoặc tài liệu) cho mỗi lần thiết kế.`);
      return;
    }

    const filesToAdd = Array.from(fileList).slice(0, remainingSlots);
    const newlyAttached: AttachedSlideSource[] = [];
    let runningBinaryBytes = attachedFiles.reduce((acc, item) => acc + item.binaryPayloadBytes, 0);

    setReadingFiles(true);
    try {
      for (const file of filesToAdd) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.ppt') && !lower.endsWith('.pptx')) {
          setError(`Tệp "${file.name}" ở định dạng .ppt cũ. Vui lòng lưu thành .pptx hoặc .pdf trước khi tải lên.`);
          continue;
        }
        if (lower.endsWith('.doc') && !lower.endsWith('.docx')) {
          setError(`Tệp "${file.name}" ở định dạng .doc cũ. Vui lòng lưu thành .docx hoặc .pdf trước khi tải lên.`);
          continue;
        }

        const isPptx =
          lower.endsWith('.pptx') ||
          file.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
        const isDocx =
          lower.endsWith('.docx') ||
          file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';
        const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lower);
        const isPlainText =
          lower.endsWith('.txt') ||
          lower.endsWith('.md') ||
          lower.endsWith('.csv') ||
          file.type.startsWith('text/');

        if (!isPptx && !isDocx && !isPdf && !isImage && !isPlainText) {
          setError(
            `Định dạng tệp "${file.name}" chưa hỗ trợ. Vui lòng dùng PPTX, Word (.docx), PDF, Ảnh (.png/.jpg) hoặc .txt/.md.`
          );
          continue;
        }

        const limitBytes = isPdf
          ? MAX_PDF_SIZE_BYTES
          : isImage
            ? MAX_IMAGE_SIZE_BYTES
            : MAX_OFFICE_SIZE_BYTES;
        if (file.size > limitBytes) {
          const limitMb = Math.round(limitBytes / (1024 * 1024));
          setError(
            isPdf
              ? `Tệp PDF "${file.name}" vượt quá ${limitMb} MB. Thầy/cô hãy tách bớt trang hoặc tải bản PowerPoint (.pptx — hỗ trợ tới 250 MB).`
              : `Tệp "${file.name}" vượt quá giới hạn ${limitMb} MB.`
          );
          continue;
        }

        try {
          if (isPptx) {
            const parsed = await extractPptxInBrowser(file, file.name);
            if (!parsed.summaryText.trim()) {
              setError(
                `Tệp "${file.name}" chưa trích xuất được chữ (có thể slide chỉ chứa ảnh chụp). Thầy/cô hãy lưu thành PDF (≤ 250MB) để AI đọc trực tiếp hình ảnh.`
              );
              continue;
            }
            const imgCountNote =
              parsed.images.length > 0 ? ` · ${parsed.images.length} hình` : '';
            newlyAttached.push({
              id: `${file.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              fileName: file.name,
              mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
              rawText: parsed.summaryText.slice(0, 65000),
              sizeBytes: file.size,
              binaryPayloadBytes: 0,
              kind: 'pptx',
              metaNote: `Đã đọc ${parsed.slideCount} slide${imgCountNote}`,
              extractedImages: parsed.images,
            });
          } else if (isDocx) {
            const parsed = await extractDocxInBrowser(file, file.name);
            if (!parsed.text.trim()) {
              setError(
                `Tệp Word "${file.name}" chưa có văn bản để đọc (có thể chỉ chứa ảnh chụp). Thầy/cô hãy lưu thành PDF (≤ 250MB).`
              );
              continue;
            }
            const imgCountNote =
              parsed.images.length > 0 ? ` · ${parsed.images.length} hình` : '';
            newlyAttached.push({
              id: `${file.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              fileName: file.name,
              mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              rawText: parsed.text.slice(0, 65000),
              sizeBytes: file.size,
              binaryPayloadBytes: 0,
              kind: 'docx',
              metaNote: `Đã đọc nội dung${imgCountNote}`,
              extractedImages: parsed.images,
            });
          } else if (isPlainText) {
            const text = await file.text();
            newlyAttached.push({
              id: `${file.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              fileName: file.name,
              mimeType: file.type || 'text/plain',
              rawText: text.slice(0, 65000),
              sizeBytes: file.size,
              binaryPayloadBytes: 0,
              kind: 'text',
              metaNote: 'Đã đọc văn bản',
            });
          } else if (isImage) {
            const prepared = await prepareImageForUpload(file, 1800, 1024 * 1024);
            const approxBytes = Math.round((prepared.base64.length * 3) / 4);
            if (runningBinaryBytes + approxBytes > MAX_TOTAL_BINARY_BYTES) {
              newlyAttached.push({
                id: `${file.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                fileName: file.name,
                mimeType: file.type || 'image/jpeg',
                rawFile: file,
                sizeBytes: file.size,
                binaryPayloadBytes: 0,
                kind: 'image',
                metaNote: 'Tải lên theo phần',
              });
            } else {
              runningBinaryBytes += approxBytes;
              newlyAttached.push({
                id: `${file.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                fileName: file.name,
                mimeType: prepared.mimeType,
                contentBase64: prepared.base64,
                sizeBytes: file.size,
                binaryPayloadBytes: approxBytes,
                kind: 'image',
                metaNote: prepared.compressed ? 'Đã tối ưu ảnh' : undefined,
              });
            }
          } else {
            newlyAttached.push({
              id: `${file.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              fileName: file.name,
              mimeType: 'application/pdf',
              rawFile: file,
              sizeBytes: file.size,
              binaryPayloadBytes: 0,
              kind: 'pdf',
            });
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : `Lỗi đọc tệp ${file.name}`);
        }
      }

      if (newlyAttached.length > 0) {
        setAttachedFiles((prev) => [...prev, ...newlyAttached]);
      }
    } finally {
      setReadingFiles(false);
    }
  };

  const handleRemoveFile = (id: string) => {
    setAttachedFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }
    setError('');
    setSavedNotice('');
    setAutoPublishResult(null);
    setAutoSavedCurrentDeck(false);
    setLoading(true);
    setGenProgress(null);
    try {
      const safeCount = Math.min(Math.max(Math.round(slideCount || 8), 4), 50);

      const preparedFiles = [...attachedFiles];
      let inlineBinaryBudgetBytes = 0;

      for (let i = 0; i < preparedFiles.length; i += 1) {
        const f = preparedFiles[i];
        if ((f.kind === 'pdf' || f.kind === 'image') && f.rawFile) {
          const isLargePdf = f.kind === 'pdf' && f.sizeBytes > 3 * 1024 * 1024;
          const topicKey = topic.trim().toLowerCase();
          if (f.fileUri && (!isLargePdf || f.cachedTopic === topicKey)) continue;

          const shouldUseChunkedUpload =
            f.sizeBytes > INLINE_PDF_THRESHOLD_BYTES ||
            inlineBinaryBudgetBytes + f.sizeBytes > MAX_TOTAL_BINARY_BYTES;

          if (shouldUseChunkedUpload) {
            let blobToUpload: Blob = f.rawFile;
            let uploadMime = f.mimeType || (f.kind === 'pdf' ? 'application/pdf' : 'image/jpeg');
            let pdfDigestText = f.rawText || '';

            if (isLargePdf) {
              const pdfPrep = await prepareLargePdfForGemini(f.rawFile, topic, (stageText) => {
                setGenProgress({
                  stage: stageText,
                  completed: 0,
                  total: safeCount,
                });
              });
              blobToUpload = pdfPrep.uploadBlob;
              uploadMime = pdfPrep.uploadMimeType;
              if (pdfPrep.extractedText) {
                pdfDigestText = pdfPrep.extractedText;
              }
            }

            setGenProgress({
              stage: `Đang tải tài liệu "${f.fileName}" lên AI (0%)...`,
              completed: 0,
              total: safeCount,
            });
            try {
              const uploaded = await uploadFileInChunksToGemini(
                blobToUpload,
                f.fileName,
                uploadMime,
                (pct, phase) => {
                  setGenProgress({
                    stage:
                      phase === 'processing' || pct >= 99
                        ? `AI đang lập chỉ mục tài liệu "${f.fileName}"...`
                        : `Đang tải tài liệu "${f.fileName}" lên AI (${pct}%)...`,
                    completed: 0,
                    total: safeCount,
                  });
                },
                topic
              );
              const finalText = pdfDigestText || uploaded.extractedText || f.rawText;
              preparedFiles[i] = {
                ...f,
                fileUri: uploaded.fileUri,
                mimeType: uploaded.mimeType,
                contentBase64: undefined,
                ...(finalText ? { rawText: finalText } : {}),
                cachedTopic: topicKey,
              };
              const cachedId = f.id;
              setAttachedFiles((prev) =>
                prev.map((item) =>
                  item.id === cachedId
                    ? {
                        ...item,
                        fileUri: uploaded.fileUri,
                        mimeType: uploaded.mimeType,
                        ...(finalText ? { rawText: finalText } : {}),
                        cachedTopic: topicKey,
                      }
                    : item
                )
              );
            } catch (uploadErr) {
              // If browser already extracted rich textbook text, continue cleanly via text-only mode!
              if (pdfDigestText.trim().length >= 1200) {
                preparedFiles[i] = {
                  ...f,
                  fileUri: undefined,
                  contentBase64: undefined,
                  rawText: pdfDigestText,
                  cachedTopic: topicKey,
                };
              } else {
                throw uploadErr;
              }
            }
          } else if (!f.contentBase64) {
            const base64 = await fileToBase64(f.rawFile);
            inlineBinaryBudgetBytes += f.sizeBytes;
            preparedFiles[i] = { ...f, contentBase64: base64 };
          } else {
            inlineBinaryBudgetBytes += f.sizeBytes;
          }
        } else if (f.kind === 'image' && f.contentBase64) {
          inlineBinaryBudgetBytes += Math.round((f.contentBase64.length * 3) / 4);
        }
      }

      const referenceDocs: ReferenceDocumentInput[] = preparedFiles.map((f) => ({
        fileName: f.fileName,
        mimeType: f.mimeType,
        ...(f.fileUri ? { fileUri: f.fileUri } : {}),
        ...(f.contentBase64 && !f.fileUri ? { contentBase64: f.contentBase64 } : {}),
        ...(f.rawText ? { rawText: f.rawText } : {}),
      }));

      const allExtractedImages: ExtractedDocImage[] = preparedFiles.flatMap(
        (f) => f.extractedImages || []
      );
      const availableImages = allExtractedImages.slice(0, 18).map((img) => ({
        id: img.id,
        hint: img.hint,
        ...(img.slideHint ? { slideHint: img.slideHint } : {}),
      }));

      const hasExtractedRefText = referenceDocs.some(
        (doc) => Boolean(doc.rawText && doc.rawText.trim().length >= 500)
      );

      const isOverloadErrorMessage = (msg: string): boolean => {
        const lower = msg.toLowerCase();
        return (
          lower.includes('quá tải') ||
          lower.includes('503') ||
          lower.includes('504') ||
          lower.includes('502') ||
          lower.includes('429') ||
          lower.includes('giới hạn lượt gọi') ||
          lower.includes('quá thời gian chờ') ||
          lower.includes('gián đoạn') ||
          lower.includes('unavailable') ||
          lower.includes('high demand') ||
          lower.includes('timeout')
        );
      };

      const runSlideStepWithAutoRetry = async <T,>(
        task: (preferTextOnly: boolean) => Promise<T>,
        baseStageLabel: string
      ): Promise<T> => {
        const retryWaitSeconds = [3, 6, 10, 14];
        let lastErr: unknown = null;
        for (let wave = 0; wave <= retryWaitSeconds.length; wave += 1) {
          const preferTextOnly = wave >= 1 && hasExtractedRefText;
          try {
            if (wave > 0) {
              setGenProgress({
                stage: `${baseStageLabel} (đang thử lại tự động lần ${wave + 1}/${retryWaitSeconds.length + 1}${preferTextOnly ? ' · tối ưu đọc văn bản' : ''})...`,
                completed: 0,
                total: safeCount,
              });
            }
            return await task(preferTextOnly);
          } catch (err) {
            lastErr = err;
            const msg = err instanceof Error ? err.message : String(err || '');
            // Clear stale cached fileUri if server reports invalid/expired file reference
            if (msg.toLowerCase().includes('đường dẫn tệp ai') || msg.toLowerCase().includes('định danh tệp')) {
              setAttachedFiles((prev) => prev.map((item) => ({ ...item, fileUri: undefined, cachedTopic: undefined })));
            }
            if (!isOverloadErrorMessage(msg) || wave === retryWaitSeconds.length) {
              throw err;
            }
            const waitSec = retryWaitSeconds[wave];
            for (let sec = waitSec; sec > 0; sec -= 1) {
              setGenProgress({
                stage: `Máy chủ AI đang đông, tự động thử lại sau ${sec} giây (lần ${wave + 2}/${retryWaitSeconds.length + 1})...`,
                completed: 0,
                total: safeCount,
              });
              await new Promise((r) => setTimeout(r, 1000));
            }
          }
        }
        throw lastErr;
      };

      let rawDeck: SlideDeckData;

      // Uniform 2-step modular pipeline (4..50 slides): tiny fast outline + small 4-slide chunks
      {
        const outlineStage = `Bước 1/2: Đang phân tích tài liệu & lập dàn ý ${safeCount} slide`;
        setGenProgress({
          stage: `${outlineStage}...`,
          completed: 0,
          total: safeCount,
        });

        const outlineRes = await runSlideStepWithAutoRetry(
          (preferTextOnly) =>
            apiFetch<SlideOutlineResponse>('/api/ai/slides/outline', {
              method: 'POST',
              body: JSON.stringify({
                topic,
                grade,
                slideCount: safeCount,
                extraNotes: extraNotes.trim() || undefined,
                referenceDocs: preferTextOnly
                  ? referenceDocs.map((d) =>
                      d.rawText && d.rawText.trim().length >= 500
                        ? { fileName: d.fileName, mimeType: d.mimeType, rawText: d.rawText }
                        : d
                    )
                  : referenceDocs,
                referenceText: referenceText.trim() || undefined,
                availableImages: availableImages.length > 0 ? availableImages : undefined,
                optimizeMode,
                preferTextOnly,
              }),
            }),
          outlineStage
        );

        const outlineData = outlineRes?.outlineData;
        if (!outlineData || !Array.isArray(outlineData.outline) || outlineData.outline.length === 0) {
          throw new Error('Không thể lập dàn ý bài giảng lúc này. Thầy/cô vui lòng thử lại nhé!');
        }

        const combinedRef = outlineRes.combinedReferenceText || '';
        const CHUNK_SIZE = 4;
        const chunks: SlideOutlineItemClient[][] = [];
        for (let i = 0; i < outlineData.outline.length; i += CHUNK_SIZE) {
          chunks.push(outlineData.outline.slice(i, i + CHUNK_SIZE));
        }

        const chunkResults: SlideItem[][] = new Array(chunks.length);
        let completedSlides = 0;
        let nextChunkIdx = 0;

        setGenProgress({
          stage: `Bước 2/2: Đang biên soạn chi tiết & vẽ hình minh họa (0 / ${safeCount} slide)...`,
          completed: 0,
          total: safeCount,
        });

        const requestChunkOnce = async (
          subChunk: SlideOutlineItemClient[],
          refSlice?: string
        ): Promise<SlideItem[] | null> => {
          for (let attempt = 1; attempt <= 2; attempt += 1) {
            try {
              const chunkRes = await apiFetch<{ slides?: SlideItem[] }>('/api/ai/slides/chunk', {
                method: 'POST',
                body: JSON.stringify({
                  topic: outlineData.topic || topic,
                  grade: outlineData.grade || grade,
                  totalSlides: safeCount,
                  chunk: subChunk,
                  extraNotes: extraNotes.trim() || undefined,
                  referenceSlice: refSlice,
                  availableImages: availableImages.length > 0 ? availableImages : undefined,
                }),
              });
              if (Array.isArray(chunkRes?.slides) && chunkRes.slides.length > 0) {
                return chunkRes.slides;
              }
              return null;
            } catch (err) {
              const errStatus = (err as { status?: number })?.status;
              const msg = (err instanceof Error ? err.message : '').toLowerCase();
              const isRateLimit =
                errStatus === 429 || msg.includes('429') || msg.includes('giới hạn lượt gọi');
              if (attempt === 1 && isRateLimit) {
                for (let sec = 15; sec >= 1; sec -= 1) {
                  setGenProgress({
                    stage: `AI chạm giới hạn lượt/phút — tự động đợi ${sec}s để sinh tiếp slide (${completedSlides} / ${safeCount})...`,
                    completed: completedSlides,
                    total: safeCount,
                  });
                  await new Promise((r) => setTimeout(r, 1000));
                }
                continue;
              }
              return null;
            }
          }
          return null;
        };

        const buildRichFallback = (subChunk: SlideOutlineItemClient[]): SlideItem[] =>
          subChunk.map((spec) => ({
            slideNumber: spec.slideNumber,
            layout: spec.layout,
            visualStyle:
              spec.layout === 'summary'
                ? 'summary_pillars'
                : spec.layout === 'example'
                  ? 'step_solution'
                  : 'bento_cards',
            title: spec.title,
            bulletPoints: [
              spec.keyFocus,
              `Vận dụng trực tiếp vào bài toán trọng tâm của chủ đề "${outlineData.topic || topic}".`,
              'Thảo luận nhóm nhanh 2 phút và đối chiếu kết quả cùng cả lớp.',
            ],
            highlightCards: [
              { tag: 'Trọng tâm', heading: 'Kiến thức cốt lõi', body: spec.keyFocus },
              {
                tag: 'Phương pháp',
                heading: 'Tư duy giải nhanh',
                body: `Xác định giả thiết quan trọng và áp dụng đúng công thức trong chuyên đề ${outlineData.topic || topic}.`,
              },
              {
                tag: 'Tương tác',
                heading: 'Hoạt động lớp học',
                body: 'Học sinh nêu ví dụ minh họa hoặc chỉ ra lỗi sai thường gặp để cả lớp cùng kiểm chứng.',
              },
            ],
            callout: `Câu hỏi gợi mở: Em hãy nhấn mạnh điều kiện quan trọng nhất trong nội dung "${spec.title}"?`,
            speakerNotes: 'Giáo viên dẫn dắt trực quan, gọi 2 học sinh tương tác và nhấn nút "Nâng cấp AI" nếu muốn bổ sung thêm ví dụ/đồ thị.',
          }));

        const fetchChunkWithRetry = async (chunk: SlideOutlineItemClient[], chunkIdx: number): Promise<SlideItem[]> => {
          const refSlice = sliceReferenceForChunkClient(combinedRef, chunkIdx, chunks.length, 4800);
          const firstTry = await requestChunkOnce(chunk, refSlice);
          if (firstTry) return firstTry;

          // If a 4-slide chunk timed out/failed, split into two 2-slide requests before ever falling back!
          await new Promise((r) => setTimeout(r, 1000));
          if (chunk.length > 2) {
            const mid = Math.ceil(chunk.length / 2);
            const left = (await requestChunkOnce(chunk.slice(0, mid))) || buildRichFallback(chunk.slice(0, mid));
            await new Promise((r) => setTimeout(r, 800));
            const right = (await requestChunkOnce(chunk.slice(mid))) || buildRichFallback(chunk.slice(mid));
            return [...left, ...right];
          }

          const secondTry = await requestChunkOnce(chunk);
          return secondTry || buildRichFallback(chunk);
        };

        const worker = async () => {
          while (nextChunkIdx < chunks.length) {
            const idx = nextChunkIdx++;
            const chunk = chunks[idx];
            const slides = await fetchChunkWithRetry(chunk, idx);
            chunkResults[idx] = slides;
            completedSlides = Math.min(safeCount, completedSlides + slides.length);
            setGenProgress({
              stage: `Bước 2/2: Đang biên soạn chi tiết & thiết kế infographic (${completedSlides} / ${safeCount} slide)...`,
              completed: completedSlides,
              total: safeCount,
            });
            if (nextChunkIdx < chunks.length) {
              await new Promise((r) => setTimeout(r, 900));
            }
          }
        };

        await worker();

        const mergedSlides: SlideItem[] = chunkResults.flat().map((s, idx) => ({
          ...s,
          slideNumber: idx + 1,
        }));

        rawDeck = {
          topic: outlineData.topic || topic,
          grade: outlineData.grade || grade,
          subtitle: outlineData.subtitle || `Bài giảng Toán ${grade} (${mergedSlides.length} slide) — THPT Bình Long`,
          theme: selectedTheme,
          optimizationSummary: outlineData.optimizationSummary,
          referencedSources: outlineData.referencedSources,
          slides: mergedSlides,
        };
      }

      // Hydrate real extracted images from uploaded PPTX/DOCX onto matching slides
      const hydratedDeck: SlideDeckData = {
        ...rawDeck,
        theme: selectedTheme,
        slides: hydrateSlidesWithExtractedImages(rawDeck.slides, allExtractedImages),
      };

      setDeck(hydratedDeck);
      setActiveSlide(0);
      setSelectedQuizAnswer(null);

      if (autoPublish) {
        try {
          const published = await publishAutoClassifiedMaterial({
            kind: 'slides',
            title: hydratedDeck.topic || topic,
            gradeHint: hydratedDeck.grade || grade,
            user,
            deck: hydratedDeck,
          });
          setAutoPublishResult(published.classification);
          setAutoSavedCurrentDeck(true);
          showToast({
            variant: 'success',
            title: 'Đã lưu vào Kho học liệu',
            description:
              'Bài giảng PPTX đã được lưu thành công vào Kho học liệu và tự động phân loại theo cấu trúc hệ thống.',
            classification: published.classification,
            actionLabel: onOpenMaterials ? 'Xem trong Kho học liệu' : undefined,
            onAction: onOpenMaterials,
          });
        } catch {
          // Non-fatal: manual save button remains available
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi tạo bài giảng tương tác.');
    } finally {
      setLoading(false);
      setGenProgress(null);
    }
  };

  const handleReplaceSlideImage = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !deck) return;
    const file = fileList[0];
    if (!file.type.startsWith('image/')) {
      setError('Vui lòng chọn tệp ảnh (.png, .jpg, .webp) để chèn vào slide.');
      return;
    }
    try {
      const prepared = await prepareImageForUpload(file, 1280, 1.2 * 1024 * 1024);
      const dataUrl = `data:${prepared.mimeType};base64,${prepared.base64}`;
      setDeck((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          slides: prev.slides.map((s, idx) =>
            idx === activeSlide
              ? {
                  ...s,
                  imageDataUrl: dataUrl,
                  imageCaption: s.imageCaption || file.name.replace(/\.[^.]+$/, ''),
                  visualSpec: undefined,
                }
              : s
          ),
        };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đọc ảnh đã chọn.');
    }
  };

  const handleClearSlideImage = () => {
    if (!deck) return;
    setDeck((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === activeSlide
            ? {
                ...s,
                sourceImageId: undefined,
                imageDataUrl: undefined,
                imageCaption: undefined,
                visualSpec: undefined,
              }
            : s
        ),
      };
    });
  };

  const handleChangeTheme = (themeId: SlideVisualTheme) => {
    setSelectedTheme(themeId);
    setDeck((prev) => (prev ? { ...prev, theme: themeId } : prev));
  };

  const handleChangeSlideStyle = (newStyle: SlideVisualStyle) => {
    if (!deck) return;
    setDeck((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === activeSlide ? { ...s, visualStyle: newStyle } : s
        ),
      };
    });
  };

  const handleEmbedSimulation = (spec: SlideVisualSpec) => {
    if (!deck || !deck.slides[activeSlide]) return;
    setDeck((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === activeSlide
            ? {
                ...s,
                sourceImageId: undefined,
                imageDataUrl: undefined,
                imageCaption: undefined,
                visualSpec: spec,
                visualStyle:
                  s.layout === 'title' || s.interactiveQuestion ? s.visualStyle : 'split_visual',
              }
            : s
        ),
      };
    });
    setShowSimPicker(false);
    setSavedNotice(
      `Đã nhúng mô phỏng tương tác trực tiếp vào Slide ${deck.slides[activeSlide].slideNumber}. Học sinh có thể kéo thanh trượt thay đổi tham số ngay trên slide!`
    );
    showToast({
      variant: 'success',
      title: 'Đã nhúng mô phỏng tương tác',
      description: 'Học sinh có thể thay đổi trực tiếp các biến số, xoay 3D và quan sát thời gian thực.',
    });
  };

  const handleEmbedCustomGraph = () => {
    const cleanExpr = customGraphExpr.trim();
    if (!cleanExpr) return;
    const labelExpr = cleanExpr.startsWith('y') || cleanExpr.startsWith('f(') ? cleanExpr : `y = ${cleanExpr}`;
    handleEmbedSimulation({
      kind: 'coordinate_graph',
      caption: customGraphCaption.trim() || `Mô phỏng tương tác đồ thị $${labelExpr}$ và tiếp tuyến động`,
      xRange: [-6, 6],
      yRange: [-5, 5],
      curves: [{ expr: cleanExpr, label: labelExpr, color: '#1D4ED8' }],
    });
  };

  const openEnrichComposer = (goal: SlideEnrichGoal) => {
    if (!deck || !deck.slides[activeSlide]) return;
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }
    if (showEnrichComposer && composerGoal === goal) {
      setShowEnrichComposer(false);
      return;
    }
    const targetSlide = deck.slides[activeSlide];
    setShowSimPicker(false);
    setComposerGoal(goal);
    setComposerVisualKind(inferDefaultVisualKind(targetSlide, goal));
    setShowEnrichComposer(true);
  };

  const handleEnrichCurrentSlide = async (
    goal: SlideEnrichGoal,
    options?: { teacherInstruction?: string; preferredVisualKind?: PreferredVisualKind }
  ) => {
    if (!deck || !deck.slides[activeSlide]) return;
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }
    setEnrichingGoal(goal);
    setError('');
    setSavedNotice('');
    try {
      const targetSlide = deck.slides[activeSlide];
      const prevSlideTitle = activeSlide > 0 ? deck.slides[activeSlide - 1]?.title : undefined;
      const nextSlideTitle =
        activeSlide < deck.slides.length - 1 ? deck.slides[activeSlide + 1]?.title : undefined;
      const cleanInstruction = (options?.teacherInstruction ?? composerInstruction).trim();
      const chosenKind = options?.preferredVisualKind ?? composerVisualKind;

      const res = await apiFetch<{ slide?: SlideItem }>('/api/ai/slides/enrich-slide', {
        method: 'POST',
        body: JSON.stringify({
          slide: targetSlide,
          topic: deck.topic || topic,
          grade: deck.grade || grade,
          extraNotes: extraNotes.trim() || undefined,
          goal,
          teacherInstruction: cleanInstruction || undefined,
          preferredVisualKind: chosenKind,
          prevSlideTitle,
          nextSlideTitle,
        }),
      });
      if (!res?.slide) {
        throw new Error('AI chưa trả về slide nâng cấp. Thầy/cô vui lòng thử lại.');
      }
      setDeck((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          slides: prev.slides.map((s, idx) => (idx === activeSlide ? res.slide! : s)),
        };
      });
      setSelectedQuizAnswer(null);
      setShowEnrichComposer(false);
      setComposerInstruction('');
      setSavedNotice(
        `Đã thiết kế lại Slide ${targetSlide.slideNumber} (${ENRICH_GOAL_LABELS[goal]}) bám sát đúng nội dung slide${
          cleanInstruction ? ' và chỉ đạo sư phạm của thầy/cô' : ''
        }!`
      );
      showToast({
        variant: 'success',
        title: `Đã nâng cấp Slide ${targetSlide.slideNumber}`,
        description: res.slide.visualSpec
          ? 'Mô hình trực quan tương tác đã sẵn sàng trình chiếu và thử nghiệm từng bước.'
          : 'Nội dung sư phạm và thẻ minh họa đã được cập nhật.',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể nâng cấp slide bằng AI lúc này.');
    } finally {
      setEnrichingGoal(null);
    }
  };

  const handleExportPptx = async () => {
    if (!deck) return;
    setExporting(true);
    setError('');
    try {
      const deckWithTheme: SlideDeckData = { ...deck, theme: selectedTheme };
      const exportReadyDeck = await prepareDeckImagesForPptx(deckWithTheme);
      const fileName = `BaiGiang-Toan-${exportReadyDeck.grade}-${exportReadyDeck.slides.length}slide-${Date.now()}.pptx`;
      await downloadBinaryFile('/api/export/slides-pptx', fileName, {
        method: 'POST',
        body: JSON.stringify({ deck: exportReadyDeck }),
      });
      const visualCount = exportReadyDeck.slides.filter((s) => Boolean(s.imageDataUrl)).length;
      setSavedNotice(
        `Đã tải xuống tệp PowerPoint "${fileName}" (${exportReadyDeck.slides.length} slide, giao diện "${SLIDE_THEMES[selectedTheme].name}"${visualCount > 0 ? `, gồm ${visualCount} hình vẽ/ảnh minh họa` : ''}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất file PowerPoint.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportHtml = async () => {
    if (!deck) return;
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }
    setExportingHtml(true);
    setError('');
    try {
      const deckWithTheme: SlideDeckData = { ...deck, theme: selectedTheme };
      const fileName = `BaiGiang-TuongTac-Toan-${deckWithTheme.grade}-${deckWithTheme.slides.length}slide-${Date.now()}.html`;
      await downloadBinaryFile('/api/export/slides-html', fileName, {
        method: 'POST',
        body: JSON.stringify({ deck: deckWithTheme, mode: 'download' }),
      });
      setSavedNotice(
        `Đã xuất bài giảng HTML5 tương tác "${fileName}" (${deckWithTheme.slides.length} slide, kèm mô phỏng đồ thị/hình 3D, Phòng thí nghiệm chuyển động, bảng vẽ phấn, đồng hồ & trắc nghiệm có âm thanh). Thầy/cô chỉ cần nhấp đúp mở bằng trình duyệt là trình chiếu ngay!`
      );
      showToast({
        variant: 'success',
        title: 'Đã xuất bài giảng HTML tương tác',
        description: `Tệp "${fileName}" sẵn sàng trình chiếu mượt mà trên mọi trình duyệt.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất bài giảng HTML tương tác.');
    } finally {
      setExportingHtml(false);
    }
  };

  const handlePreviewHtml = async () => {
    if (!deck) return;
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }
    setPreviewingHtml(true);
    setError('');
    try {
      const deckWithTheme: SlideDeckData = { ...deck, theme: selectedTheme };
      const res = await apiFetch<{ html?: string }>('/api/export/slides-html', {
        method: 'POST',
        body: JSON.stringify({ deck: deckWithTheme, mode: 'preview' }),
      });
      if (!res?.html) {
        throw new Error('Không nhận được nội dung bài giảng HTML xem thử.');
      }
      setHtmlPreviewDoc(res.html);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mở bản xem thử HTML tương tác.');
    } finally {
      setPreviewingHtml(false);
    }
  };

  const handleSaveToMaterials = async () => {
    if (!deck) return;
    setSavingToRepo(true);
    setSavedNotice('');
    setError('');
    try {
      const published = await publishAutoClassifiedMaterial({
        kind: 'slides',
        title: deck.topic || topic,
        gradeHint: deck.grade || grade,
        user,
        deck,
      });
      setAutoPublishResult(published.classification);
      setAutoSavedCurrentDeck(true);
      setSavedNotice(
        `Đã lưu bài giảng (${published.classification.summaryPath}) vào Kho Học Liệu để học sinh xem và tự học!`
      );
      showToast({
        variant: 'success',
        title: 'Đã lưu vào Kho học liệu',
        description:
          'Bài giảng PPTX đã được lưu thành công vào Kho học liệu và tự động phân loại theo cấu trúc hệ thống.',
        classification: published.classification,
        actionLabel: onOpenMaterials ? 'Xem trong Kho học liệu' : undefined,
        onAction: onOpenMaterials,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi lưu vào kho bài giảng.');
    } finally {
      setSavingToRepo(false);
    }
  };

  const currentSlide = deck?.slides[activeSlide];
  const hasAnyReference = attachedFiles.length > 0 || referenceText.trim().length > 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Config + KTSBG Architect Chat */}
      <div className="lg:col-span-4 space-y-4 h-fit">
      <form
        onSubmit={handleGenerate}
        className="rounded-2xl border border-blue-200/80 bg-white p-5 shadow-sm space-y-4"
      >
        <div>
          <h1 className="text-xl font-bold text-slate-900">Tạo Bài Giảng Tương Tác AI</h1>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            Thiết kế slide mới hoặc tải file <strong>PPTX cũ / tài liệu chuẩn</strong> để AI phân tích, làm đẹp bố cục lên đến <strong>50 slide</strong> và xuất PowerPoint (.pptx).
          </p>
        </div>

        {!isTeacher && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-amber-900">
              <Lock className="h-4 w-4 shrink-0 text-amber-600" />
              <span>Đăng nhập tài khoản Giáo viên để tạo slide & xuất PPTX</span>
            </div>
            <button
              type="button"
              onClick={onRequireTeacherLogin}
              className="rounded-lg bg-amber-400 px-2.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap shrink-0"
            >
              Đăng nhập GV
            </button>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Chủ đề bài giảng</label>
          <input
            type="text"
            required
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Khối lớp</label>
            <select
              value={grade}
              onChange={(e) => setGrade(e.target.value as GradeLevel)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            >
              <option value="10">Toán 10</option>
              <option value="11">Toán 11</option>
              <option value="12">Toán 12</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Số slide (4–50)
            </label>
            <input
              type="number"
              min={4}
              max={50}
              value={slideCount}
              onChange={(e) => setSlideCount(Math.min(50, Math.max(4, Number(e.target.value) || 4)))}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Visual Theme Picker (Applies to both Web Stage & Exported .pptx) */}
        <div>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
            <Palette className="h-3.5 w-3.5 text-blue-600" />
            Phong cách màu sắc & thẩm mỹ Slide
          </label>
          <div className="grid grid-cols-2 gap-2">
            {(Object.values(SLIDE_THEMES) as Array<(typeof SLIDE_THEMES)[SlideVisualTheme]>).map((t) => {
              const active = selectedTheme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleChangeTheme(t.id)}
                  className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-all ${
                    active
                      ? 'border-blue-600 bg-blue-50/90 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white hover:border-blue-300'
                  }`}
                >
                  <span className={`h-6 w-6 rounded-lg bg-gradient-to-br shrink-0 ${t.swatch}`} />
                  <span className="min-w-0">
                    <span className="block truncate text-[11px] font-bold text-slate-900">
                      {t.name}
                    </span>
                    <span className="block truncate text-[10px] text-slate-500">{t.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Upload old PPTX or reference document */}
        <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-bold text-blue-900">
              <Wand2 className="h-3.5 w-3.5 text-blue-600" />
              Tải PPTX cũ hoặc Tài liệu chuẩn
            </label>
            <span className="text-[11px] font-medium text-blue-700">
              {attachedFiles.length}/{MAX_FILES} tệp
            </span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            AI sẽ đọc toàn bộ slide PPTX cũ, giáo án Word, PDF hoặc ảnh chụp để tái thiết kế bố cục đẹp, chuẩn công thức và thêm câu hỏi tương tác.
          </p>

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
            className={`cursor-pointer rounded-xl border-2 border-dashed px-3 py-3 text-center transition-colors ${
              isDragging
                ? 'border-blue-500 bg-blue-100/70'
                : 'border-blue-300/80 bg-white hover:border-blue-400 hover:bg-blue-50/50'
            }`}
          >
            {readingFiles ? (
              <Loader2 className="h-5 w-5 text-blue-600 mx-auto mb-1 animate-spin" />
            ) : (
              <Upload className="h-5 w-5 text-blue-600 mx-auto mb-1" />
            )}
            <div className="text-xs font-semibold text-blue-900">
              {readingFiles
                ? 'Đang đọc & tối ưu tệp tải lên...'
                : 'Tải lên PowerPoint (.pptx) hoặc Tài liệu'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              PPTX / Word (.docx) / PDF / Ảnh SGK · Tối đa 250MB/tệp
            </div>
          </div>

          {attachedFiles.length > 0 && (
            <div className="space-y-1.5">
              {attachedFiles.map((file) => {
                const isImage = file.mimeType.startsWith('image/');
                const isPptx = file.fileName.toLowerCase().endsWith('.pptx');
                return (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isPptx ? (
                        <Presentation className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                      ) : isImage ? (
                        <ImageIcon className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                      )}
                      <span className="truncate text-xs font-medium text-slate-800">
                        {file.fileName}
                      </span>
                      <span className="text-[10px] text-slate-500 shrink-0">
                        ({formatFileSize(file.sizeBytes)}{file.metaNote ? ` · ${file.metaNote}` : ''})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveFile(file.id)}
                      className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors shrink-0"
                      title="Gỡ tệp"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setShowPasteBox((v) => !v)}
              className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 underline underline-offset-2"
            >
              {showPasteBox ? 'Ẩn khung dán nội dung' : '+ Hoặc dán dàn ý / nội dung slide cũ'}
            </button>
          </div>

          {showPasteBox && (
            <textarea
              rows={3}
              value={referenceText}
              onChange={(e) => setReferenceText(e.target.value)}
              placeholder="Dán nội dung bài giảng cũ, đề mục, định lý hoặc bài tập mẫu..."
              className="w-full rounded-xl border border-blue-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
            />
          )}

          {hasAnyReference && (
            <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={optimizeMode}
                onChange={(e) => setOptimizeMode(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-[11px] font-medium text-slate-700 leading-snug">
                Phân tích cấu trúc cũ, tái thiết kế gọn đẹp & bổ sung câu hỏi tương tác
              </span>
            </label>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Yêu cầu thiết kế thêm (tuỳ chọn)
          </label>
          <textarea
            rows={2}
            value={extraNotes}
            onChange={(e) => setExtraNotes(e.target.value)}
            placeholder="VD: Chia 3 phần: Lý thuyết - Ví dụ phân dạng - Trò chơi củng cố 10 câu..."
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <label className="flex items-start gap-2 rounded-xl border border-teal-200 bg-teal-50/60 p-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoPublish}
            onChange={(e) => setAutoPublish(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
          />
          <span className="text-xs font-medium text-teal-950 leading-snug">
            Tự động phân loại theo khối, chương & cập nhật lên Kho Học Liệu ngay sau khi tạo slide
          </span>
        </label>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 space-y-2">
            <p className="leading-relaxed">{error}</p>
            {attachedFiles.some((f) => f.mimeType === 'application/pdf') &&
              (error.includes('quá tải') || error.includes('thời gian chờ') || error.includes('gián đoạn')) && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-relaxed">
                  <strong>Mẹo tăng tốc giờ cao điểm:</strong> Nếu có sẵn bản Word (<code>.docx</code>) hoặc PowerPoint (<code>.pptx</code>) gốc của bài giảng, thầy/cô tải trực tiếp sẽ được đọc chữ ngay trên máy và xử lý nhanh gấp 3–4 lần file PDF.
                </p>
              )}
            <button
              type="submit"
              disabled={loading || readingFiles}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-rose-700 transition-colors disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Thử lại ngay
            </button>
          </div>
        )}

        <button
          type="submit"
          disabled={loading || readingFiles}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 py-2.5 text-sm font-bold text-slate-950 shadow-sm hover:brightness-105 transition-all disabled:opacity-50"
        >
          {loading || readingFiles ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {readingFiles
            ? 'Đang đọc tệp tải lên...'
            : loading
              ? 'AI đang thiết kế bài giảng...'
              : hasAnyReference
                ? 'Phân tích & Tối ưu Bài Giảng'
                : 'Tạo Bài Giảng'}
        </button>
      </form>

      <KtsbgChatPanel
        isTeacher={isTeacher}
        onRequireTeacherLogin={onRequireTeacherLogin}
        deck={deck}
        activeSlideIndex={activeSlide}
        topic={topic}
        grade={grade}
        extraNotes={extraNotes}
        onApplySlideUpdate={(targetSlideNumber, updatedSlide) => {
          const targetIdx = deck
            ? deck.slides.findIndex((s) => s.slideNumber === targetSlideNumber)
            : -1;
          setDeck((prev) => {
            if (!prev) {
              return {
                topic: topic.trim() || updatedSlide.title,
                grade,
                subtitle: `Bài giảng tương tác Toán ${grade}`,
                theme: selectedTheme,
                slides: [{ ...updatedSlide, slideNumber: 1 }],
              };
            }
            const idx =
              targetIdx !== -1
                ? targetIdx
                : Math.min(activeSlide, Math.max(0, prev.slides.length - 1));
            return {
              ...prev,
              slides: prev.slides.map((s, i) =>
                i === idx ? { ...updatedSlide, slideNumber: s.slideNumber } : s
              ),
            };
          });
          if (targetIdx !== -1) {
            setActiveSlide(targetIdx);
          } else if (!deck) {
            setActiveSlide(0);
          }
          setSelectedQuizAnswer(null);
          setSavedNotice(
            `KTSBG đã thiết kế lại Slide ${targetSlideNumber} theo đúng ý đồ sư phạm của thầy/cô!`
          );
          showToast({
            variant: 'success',
            title: `KTSBG đã cập nhật Slide ${targetSlideNumber}`,
            description: updatedSlide.visualSpec
              ? 'Mô hình tương tác động đã sẵn sàng trình chiếu ngay.'
              : 'Nội dung và cấu trúc sư phạm đã được cập nhật.',
          });
        }}
        onInsertSlideAfter={(afterSlideNumber, newSlide) => {
          const afterIdx = deck
            ? deck.slides.findIndex((s) => s.slideNumber === afterSlideNumber)
            : -1;
          const jumpIdx = !deck
            ? 0
            : afterIdx === -1
              ? deck.slides.length
              : afterIdx + 1;
          setDeck((prev) => {
            if (!prev) {
              return {
                topic: topic.trim() || newSlide.title,
                grade,
                subtitle: `Bài giảng tương tác Toán ${grade}`,
                theme: selectedTheme,
                slides: [{ ...newSlide, slideNumber: 1 }],
              };
            }
            const idx = prev.slides.findIndex((s) => s.slideNumber === afterSlideNumber);
            const insertAt = idx === -1 ? prev.slides.length : idx + 1;
            const nextSlides = [
              ...prev.slides.slice(0, insertAt),
              newSlide,
              ...prev.slides.slice(insertAt),
            ].map((s, i) => ({ ...s, slideNumber: i + 1 }));
            return { ...prev, slides: nextSlides };
          });
          setActiveSlide(jumpIdx);
          setSelectedQuizAnswer(null);
          setSavedNotice(
            `KTSBG đã chèn thêm Slide mới "${newSlide.title}" kèm mô hình trực quan!`
          );
          showToast({
            variant: 'success',
            title: 'KTSBG đã chèn slide mới',
            description: `Đã thêm "${newSlide.title}" vào bài giảng.`,
          });
        }}
        onUpdateConfig={(updates) => {
          if (updates.topic) setTopic(updates.topic);
          if (updates.grade) setGrade(updates.grade);
          if (updates.extraNotes) setExtraNotes(updates.extraNotes);
          showToast({
            variant: 'success',
            title: 'KTSBG đã cập nhật cấu hình bài giảng',
            description: 'Thầy/cô có thể bấm Tạo Bài Giảng / Phân tích & Tối ưu bất cứ lúc nào.',
          });
        }}
        onJumpToSlide={(slideNumber) => {
          if (!deck) return;
          const idx = deck.slides.findIndex((s) => s.slideNumber === slideNumber);
          if (idx !== -1) {
            setActiveSlide(idx);
            setSelectedQuizAnswer(null);
          }
        }}
        onPreviewMovieHtml={(html, title) => {
          setHtmlPreviewTitle(title || `Phim bài học Toán ${grade}`);
          setHtmlPreviewDoc(html);
        }}
      />
      </div>

      {/* Right Interactive Slide Player */}
      <section className="lg:col-span-8 rounded-2xl border border-blue-200/80 bg-white p-6 shadow-sm flex flex-col justify-between min-h-[540px]">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-blue-100">
          <div className="flex items-center gap-2.5">
            <Presentation className="h-5 w-5 text-amber-500" />
            <h2 className="font-bold text-slate-900">Trình chiếu & Tương tác Slide</h2>
          </div>

          {deck && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsFullscreen(true)}
                className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:border-blue-500 hover:text-blue-700 transition-colors whitespace-nowrap shrink-0"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Trình chiếu
              </button>
              <button
                type="button"
                disabled={savingToRepo}
                onClick={handleSaveToMaterials}
                className="flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
              >
                <BookmarkPlus className="h-4 w-4" />
                {autoSavedCurrentDeck ? 'Lưu thêm bản mới' : 'Lưu vào Kho'}
              </button>
              <button
                type="button"
                disabled={previewingHtml}
                onClick={handlePreviewHtml}
                title="Chạy thử phiên bản bài giảng HTML5 tương tác ngay trong ứng dụng"
                className="flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {previewingHtml ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                Xem thử HTML
              </button>
              <button
                type="button"
                disabled={exportingHtml}
                onClick={handleExportHtml}
                title="Xuất tệp HTML5 độc lập với mô phỏng chuyển động, đồ thị động, hình 3D xoay và bảng vẽ phấn"
                className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:brightness-110 transition-all whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {exportingHtml ? <Loader2 className="h-4 w-4 animate-spin" /> : <Code2 className="h-4 w-4" />}
                Xuất HTML tương tác
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={handleExportPptx}
                className="flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                Xuất PPTX ({deck.slides.length} slide)
              </button>
            </div>
          )}
        </div>

        {autoPublishResult && deck && (
          <div className="mt-3 rounded-xl border border-teal-200 bg-teal-50/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-teal-950">
            <div className="flex items-start gap-2">
              <FolderCheck className="h-4 w-4 text-teal-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Đã tự động phân loại & cập nhật lên Kho Học Liệu</div>
                <div className="text-[11px] font-medium text-teal-800">
                  {autoPublishResult.summaryPath}
                </div>
              </div>
            </div>
            {onOpenMaterials && (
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

        {savedNotice && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{savedNotice}</span>
          </div>
        )}

        {deck && (deck.referencedSources?.length || deck.optimizationSummary) && !loading && (
          <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50/60 p-3 space-y-1.5">
            {deck.referencedSources && deck.referencedSources.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-blue-900">Nguồn đã phân tích:</span>
                {deck.referencedSources.map((src, i) => (
                  <span
                    key={i}
                    className="rounded-full bg-white border border-blue-200 px-2.5 py-0.5 text-[11px] font-medium text-blue-800"
                  >
                    {src}
                  </span>
                ))}
              </div>
            )}
            {deck.optimizationSummary && (
              <p className="text-xs text-slate-700 leading-relaxed">
                <span className="font-semibold text-teal-700">Tối ưu hóa AI: </span>
                {deck.optimizationSummary}
              </p>
            )}
          </div>
        )}

        {!deck && !loading && (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-16 px-4">
            <Presentation className="h-12 w-12 text-blue-200 mb-3" />
            <div className="text-base font-semibold text-slate-800">
              Chưa có bộ slide bài giảng nào
            </div>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Nhập chủ đề bài học hoặc tải lên tệp <strong>PowerPoint (.pptx) cũ / tài liệu PDF, Word</strong>, chọn số lượng từ 4 đến 50 slide để AI thiết kế bài giảng tương tác hoàn chỉnh.
            </p>
          </div>
        )}

        {loading && (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-blue-700 py-16 text-center px-4">
            <Loader2 className="h-8 w-8 animate-spin" />
            <div className="text-sm font-semibold text-slate-800">
              {genProgress?.stage ||
                (slideCount > 6
                  ? `AI đang lập dàn ý & biên soạn ${slideCount} slide tương tác theo từng nhóm gọn nhẹ...`
                  : 'Đang xây dựng bộ slide tương tác và câu hỏi trắc nghiệm...')}
            </div>
            {genProgress && genProgress.total > 6 && (() => {
              const pct = Math.round((genProgress.completed / Math.max(genProgress.total, 1)) * 100);
              const widthClass =
                pct >= 95
                  ? 'w-full'
                  : pct >= 85
                    ? 'w-11/12'
                    : pct >= 75
                      ? 'w-9/12'
                      : pct >= 60
                        ? 'w-8/12'
                        : pct >= 50
                          ? 'w-6/12'
                          : pct >= 35
                            ? 'w-5/12'
                            : pct >= 25
                              ? 'w-3/12'
                              : pct >= 12
                                ? 'w-2/12'
                                : 'w-1/12';
              return (
                <div className="w-full max-w-md space-y-1.5">
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-blue-100">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r from-blue-600 to-teal-500 transition-all duration-300 ${widthClass}`}
                    />
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {genProgress.completed > 0
                      ? `Hoàn thành ${genProgress.completed}/${genProgress.total} slide (${pct}%) — Tự động chia nhóm nên tạo được tới 50 slide không bị gián đoạn`
                      : 'Đang đọc kỹ tài liệu đính kèm và phân bổ khung nội dung từng slide...'}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {deck && currentSlide && !loading && (
          <div className="mt-4 flex-1 flex flex-col justify-between gap-4">
            <input
              ref={slideImageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                handleReplaceSlideImage(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />

            {/* Per-Slide Quality Enhancement & Layout Control Bar */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-600 mr-1">
                  Nâng cấp Slide {currentSlide.slideNumber}:
                </span>
                <button
                  type="button"
                  disabled={enrichingGoal !== null}
                  onClick={() => openEnrichComposer('auto')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
                    showEnrichComposer && composerGoal === 'auto'
                      ? 'bg-blue-700 text-white ring-2 ring-blue-300'
                      : 'bg-blue-600 text-white hover:bg-blue-700'
                  }`}
                >
                  {enrichingGoal === 'auto' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Làm giàu toàn diện
                </button>
                <button
                  type="button"
                  disabled={enrichingGoal !== null}
                  onClick={() => openEnrichComposer('more_visual')}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
                    showEnrichComposer && composerGoal === 'more_visual'
                      ? 'border-teal-600 bg-teal-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-teal-500 hover:text-teal-700'
                  }`}
                >
                  {enrichingGoal === 'more_visual' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BarChart3
                      className={`h-3.5 w-3.5 ${
                        showEnrichComposer && composerGoal === 'more_visual' ? 'text-white' : 'text-teal-600'
                      }`}
                    />
                  )}
                  + Sơ đồ / Đồ thị
                </button>
                <button
                  type="button"
                  disabled={enrichingGoal !== null}
                  onClick={() => openEnrichComposer('gamify')}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
                    showEnrichComposer && composerGoal === 'gamify'
                      ? 'border-amber-600 bg-amber-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-amber-500 hover:text-amber-800'
                  }`}
                >
                  {enrichingGoal === 'gamify' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Gamepad2
                      className={`h-3.5 w-3.5 ${
                        showEnrichComposer && composerGoal === 'gamify' ? 'text-white' : 'text-amber-600'
                      }`}
                    />
                  )}
                  Trò chơi / Hành trình
                </button>
                <button
                  type="button"
                  disabled={enrichingGoal !== null}
                  onClick={() => openEnrichComposer('add_example')}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
                    showEnrichComposer && composerGoal === 'add_example'
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-indigo-500 hover:text-indigo-700'
                  }`}
                >
                  {enrichingGoal === 'add_example' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ListOrdered
                      className={`h-3.5 w-3.5 ${
                        showEnrichComposer && composerGoal === 'add_example' ? 'text-white' : 'text-indigo-600'
                      }`}
                    />
                  )}
                  Ví dụ từng bước
                </button>
                {currentSlide.layout !== 'title' && !currentSlide.interactiveQuestion && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowEnrichComposer(false);
                      setShowSimPicker((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 ${
                      showSimPicker
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    + Mô phỏng tương tác
                  </button>
                )}
              </div>

              {currentSlide.layout !== 'title' && !currentSlide.interactiveQuestion && (
                <div className="flex items-center gap-1.5">
                  <LayoutGrid className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                  <select
                    aria-label="Đổi bố cục slide"
                    value={currentSlide.visualStyle || 'bento_cards'}
                    onChange={(e) => handleChangeSlideStyle(e.target.value as SlideVisualStyle)}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="bento_cards">{VISUAL_STYLE_LABELS.bento_cards}</option>
                    <option value="story_journey">{VISUAL_STYLE_LABELS.story_journey}</option>
                    <option value="formula_spotlight">{VISUAL_STYLE_LABELS.formula_spotlight}</option>
                    <option value="step_solution">{VISUAL_STYLE_LABELS.step_solution}</option>
                    <option value="split_visual">{VISUAL_STYLE_LABELS.split_visual}</option>
                    <option value="summary_pillars">{VISUAL_STYLE_LABELS.summary_pillars}</option>
                  </select>
                </div>
              )}
            </div>

            {/* Teacher-Directed Pedagogical Composer for the Active Slide */}
            {showEnrichComposer && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-bold text-blue-950">
                      <Sparkles className="h-4 w-4 text-blue-600" />
                      Chỉ đạo sư phạm cho Slide {currentSlide.slideNumber} — {ENRICH_GOAL_LABELS[composerGoal]}
                    </div>
                    <p className="mt-0.5 text-[11px] text-blue-800/90">
                      AI đang đọc đầy đủ: <strong>{summarizeSlideContext(currentSlide)}</strong> (và mạch slide liền kề)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowEnrichComposer(false)}
                    className="rounded-lg p-1 text-slate-500 hover:text-slate-900 hover:bg-white/70"
                    title="Đóng bảng chỉ đạo sư phạm"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Mode switcher inside composer */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['auto', 'more_visual', 'gamify', 'add_example', 'simulation'] as SlideEnrichGoal[]).map(
                    (g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => {
                          setComposerGoal(g);
                          setComposerVisualKind(inferDefaultVisualKind(currentSlide, g));
                        }}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                          composerGoal === g
                            ? 'bg-blue-600 text-white'
                            : 'bg-white border border-blue-200 text-slate-700 hover:border-blue-400'
                        }`}
                      >
                        {ENRICH_GOAL_LABELS[g]}
                      </button>
                    )
                  )}
                </div>

                {/* Smart context-aware suggestion chips */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
                    <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                    Gợi ý nhanh theo đúng nội dung Slide {currentSlide.slideNumber} (bấm để chọn):
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                    {buildSlidePedagogicalSuggestions(currentSlide, composerGoal).map((chip, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setComposerInstruction(chip)}
                        className={`text-left rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug transition-all ${
                          composerInstruction === chip
                            ? 'border-blue-500 bg-blue-100/80 text-blue-950 font-semibold'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:bg-white'
                        }`}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Teacher's exact pedagogical directive */}
                <div className="space-y-2">
                  <textarea
                    rows={3}
                    value={composerInstruction}
                    onChange={(e) => setComposerInstruction(e.target.value)}
                    placeholder={`Nhập ý đồ sư phạm riêng của thầy cho Slide ${currentSlide.slideNumber} (VD: Muốn thêm mô hình quỹ đạo quả bóng có số liệu cụ thể, chia 4 bước dẫn dắt học sinh, câu hỏi gợi mở dự đoán...) — hoặc để trống để AI tự tối ưu sâu theo toàn bộ nội dung trên slide.`}
                    className="w-full rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none resize-y"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700">
                      <span>Mô hình trực quan:</span>
                      <select
                        value={composerVisualKind}
                        onChange={(e) => setComposerVisualKind(e.target.value as PreferredVisualKind)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        {VISUAL_KIND_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowEnrichComposer(false)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={enrichingGoal !== null}
                        onClick={() => handleEnrichCurrentSlide(composerGoal)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3.5 py-1.5 text-xs font-bold text-white transition-colors disabled:opacity-50"
                      >
                        {enrichingGoal !== null ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {enrichingGoal !== null
                          ? 'AI đang thiết kế slide...'
                          : `Áp dụng cho Slide ${currentSlide.slideNumber}`}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Interactive Math Simulation Embed Picker */}
            {showSimPicker && currentSlide.layout !== 'title' && !currentSlide.interactiveQuestion && (() => {
              const recommended = recommendPresetsForSlide(currentSlide);
              const recommendedIds = new Set(recommended.map((r) => r.preset.id));
              const remainingPresets = MATH_SIMULATION_PRESETS.filter((p) => !recommendedIds.has(p.id));
              return (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-950">
                      <SlidersHorizontal className="h-4 w-4 text-emerald-600" />
                      Nhúng mô phỏng Toán học tương tác vào Slide {currentSlide.slideNumber}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEnrichComposer('simulation')}
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 px-2.5 py-1 text-[11px] font-bold text-white transition-colors whitespace-nowrap shrink-0"
                      >
                        <Sparkles className="h-3 w-3" />
                        Nhờ AI thiết kế mô phỏng riêng
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSimPicker(false)}
                        className="rounded-lg p-1 text-slate-500 hover:text-slate-900 hover:bg-white/70"
                        title="Đóng bảng chọn mô phỏng"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Smart slide-matched recommendations */}
                  {recommended.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-900">
                        <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                        Gợi ý phù hợp nhất cho Slide {currentSlide.slideNumber}:
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {recommended.map(({ preset, reason }) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => handleEmbedSimulation(preset.spec)}
                            className="text-left rounded-lg border-2 border-emerald-400 bg-white px-3 py-2 hover:border-emerald-600 hover:bg-emerald-50/50 transition-all shadow-xs"
                          >
                            <div className="text-[10px] font-bold text-emerald-700 uppercase tracking-wide">
                              {reason}
                            </div>
                            <div className="mt-0.5 text-xs font-bold text-slate-900">{preset.label}</div>
                            <div className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                              <MathText text={preset.desc} />
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Custom function plotter bar */}
                  <div className="rounded-lg border border-emerald-200 bg-white p-2.5 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-700 whitespace-nowrap">
                      Tự nhập hàm số f(x):
                    </span>
                    <input
                      type="text"
                      value={customGraphExpr}
                      onChange={(e) => setCustomGraphExpr(e.target.value)}
                      placeholder="VD: -0.05*x^2 + x + 1.5, x^3 - 3*x, sin(x)"
                      className="flex-1 min-w-[170px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono text-slate-900 focus:border-emerald-500 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={customGraphCaption}
                      onChange={(e) => setCustomGraphCaption(e.target.value)}
                      placeholder="Chú thích hình (tuỳ chọn)"
                      className="flex-1 min-w-[160px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleEmbedCustomGraph}
                      className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white transition-colors whitespace-nowrap shrink-0"
                    >
                      Nhúng đồ thị động
                    </button>
                  </div>

                  {/* All other ready-to-teach presets */}
                  {remainingPresets.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-600">
                        Thư viện mô phỏng khác:
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {remainingPresets.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => handleEmbedSimulation(preset.spec)}
                            className="text-left rounded-lg border border-slate-200 bg-white px-3 py-2 hover:border-emerald-500 hover:bg-emerald-50/40 transition-all"
                          >
                            <div className="text-xs font-bold text-slate-900">{preset.label}</div>
                            <div className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                              <MathText text={preset.desc} />
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Rich Multi-Layout Slide Stage */}
            <SlideCanvasStage
              deck={deck}
              slide={currentSlide}
              themeId={selectedTheme}
              selectedQuizAnswer={selectedQuizAnswer}
              onSelectQuizAnswer={setSelectedQuizAnswer}
              onClickUploadImage={() => slideImageInputRef.current?.click()}
              onClearImage={handleClearSlideImage}
              onOpenSimPicker={() => setShowSimPicker((v) => !v)}
            />

            {/* Slide navigation (supports up to 50 slides cleanly) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={activeSlide === 0}
                  onClick={() => {
                    setActiveSlide((s) => Math.max(0, s - 1));
                    setSelectedQuizAnswer(null);
                  }}
                  className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-700 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Slide trước
                </button>

                <select
                  value={activeSlide}
                  onChange={(e) => {
                    setActiveSlide(Number(e.target.value));
                    setSelectedQuizAnswer(null);
                  }}
                  className="max-w-xs sm:max-w-sm rounded-xl border border-blue-200 bg-blue-50/50 px-3 py-2 text-xs font-semibold text-blue-900 focus:border-blue-500 focus:outline-none"
                >
                  {deck.slides.map((s, idx) => (
                    <option key={s.slideNumber} value={idx}>
                      Slide {s.slideNumber}: {formatMathPlainLabel(s.title, 44)}
                      {s.interactiveQuestion
                        ? ' [Trò chơi]'
                        : s.imageDataUrl || s.visualSpec
                          ? ' [Minh họa]'
                          : s.highlightCards && s.highlightCards.length >= 2
                            ? ' [Infographic]'
                            : ''}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={activeSlide >= deck.slides.length - 1}
                  onClick={() => {
                    setActiveSlide((s) => Math.min(deck.slides.length - 1, s + 1));
                    setSelectedQuizAnswer(null);
                  }}
                  className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-700 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  Slide tiếp
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 max-h-24 overflow-y-auto py-1">
                {deck.slides.map((s, idx) => (
                  <button
                    key={s.slideNumber}
                    type="button"
                    title={`Slide ${s.slideNumber}: ${formatMathPlainLabel(s.title)}`}
                    onClick={() => {
                      setActiveSlide(idx);
                      setSelectedQuizAnswer(null);
                    }}
                    className={`h-7 min-w-[28px] px-1.5 rounded-lg text-[11px] font-bold tabular-nums transition-colors ${
                      idx === activeSlide
                        ? 'bg-amber-400 text-slate-950 shadow-xs'
                        : s.interactiveQuestion
                          ? 'bg-teal-50 text-teal-800 border border-teal-300 hover:border-teal-500'
                          : s.imageDataUrl || s.visualSpec
                            ? 'bg-blue-50 text-blue-800 border border-blue-300 hover:border-blue-500'
                            : 'bg-white text-slate-700 border border-slate-300 hover:border-blue-400'
                    }`}
                  >
                    {s.slideNumber}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Fullscreen Classroom Presentation Overlay */}
      {isFullscreen && deck && currentSlide && (
        <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-sm flex flex-col justify-between p-4 sm:p-8 overflow-y-auto">
          <div className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300 pb-3">
            <div className="font-semibold text-white truncate">
              {deck.topic} · Toán {deck.grade}
            </div>
            <div className="flex items-center gap-2">
              {(Object.values(SLIDE_THEMES) as Array<(typeof SLIDE_THEMES)[SlideVisualTheme]>).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  title={t.name}
                  onClick={() => handleChangeTheme(t.id)}
                  className={`h-6 w-6 rounded-md bg-gradient-to-br ${t.swatch} ${
                    selectedTheme === t.id ? 'ring-2 ring-amber-400 ring-offset-2 ring-offset-slate-950' : 'opacity-70 hover:opacity-100'
                  }`}
                />
              ))}
              <button
                type="button"
                onClick={() => setIsFullscreen(false)}
                className="ml-2 inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Minimize2 className="h-3.5 w-3.5" />
                Thoát trình chiếu (Esc)
              </button>
            </div>
          </div>

          <div className="max-w-6xl w-full mx-auto my-auto">
            <SlideCanvasStage
              deck={deck}
              slide={currentSlide}
              themeId={selectedTheme}
              selectedQuizAnswer={selectedQuizAnswer}
              onSelectQuizAnswer={setSelectedQuizAnswer}
              isFullscreen
            />
          </div>

          <div className="max-w-6xl w-full mx-auto flex items-center justify-between gap-4 pt-4">
            <button
              type="button"
              disabled={activeSlide === 0}
              onClick={() => {
                setActiveSlide((s) => Math.max(0, s - 1));
                setSelectedQuizAnswer(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 hover:bg-white/20 px-4 py-2 text-xs font-semibold text-white disabled:opacity-35 whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="h-4 w-4" />
              Slide trước (←)
            </button>
            <div className="text-xs font-semibold text-slate-300 tabular-nums">
              Slide {currentSlide.slideNumber} / {deck.slides.length} · Dùng phím mũi tên ← → để chuyển trang
            </div>
            <button
              type="button"
              disabled={activeSlide >= deck.slides.length - 1}
              onClick={() => {
                setActiveSlide((s) => Math.min(deck.slides.length - 1, s + 1));
                setSelectedQuizAnswer(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-35 whitespace-nowrap shrink-0"
            >
              Slide tiếp (→)
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Fullscreen Interactive HTML5 Preview Modal (Sandboxed) */}
      {htmlPreviewDoc && (
        <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-sm flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-slate-900 border-b border-slate-800 text-xs text-slate-200">
            <div className="flex items-center gap-2 min-w-0">
              <Code2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span className="font-bold text-white truncate">
                {htmlPreviewTitle
                  ? `Xem thử Phim bài học 16:9 · ${htmlPreviewTitle}`
                  : `Xem thử bài giảng HTML5 tương tác · ${deck?.topic || topic}`}
              </span>
              <span className="hidden sm:inline text-[11px] text-slate-400">
                {htmlPreviewTitle
                  ? '(Nền tối điện ảnh · MathJax · Web Audio · Mô hình 3D/đồ thị động · 3 dạng câu hỏi · Thi đua đội)'
                  : '(Đồ thị động · Hình 3D xoay · Phòng thí nghiệm chuyển động · Bảng phấn · Trắc nghiệm)'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={exportingHtml}
                onClick={() => {
                  if (htmlPreviewTitle) {
                    const slug =
                      htmlPreviewTitle
                        .normalize('NFD')
                        .replace(/[\u0300-\u036f]/g, '')
                        .replace(/đ/g, 'd')
                        .replace(/Đ/g, 'D')
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/^-+|-+$/g, '')
                        .slice(0, 60) || 'phim-bai-hoc-toan';
                    const blob = new Blob([htmlPreviewDoc], { type: 'text/html;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${slug}.html`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                  } else {
                    void handleExportHtml();
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {exportingHtml ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                Tải tệp HTML ngay
              </button>
              <button
                type="button"
                onClick={() => {
                  setHtmlPreviewDoc(null);
                  setHtmlPreviewTitle(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
              >
                <X className="h-3.5 w-3.5" />
                Đóng (Esc)
              </button>
            </div>
          </div>
          <div className="flex-1 w-full bg-slate-950 overflow-hidden">
            <iframe
              title="Xem thử bài giảng HTML5 tương tác"
              srcDoc={htmlPreviewDoc}
              sandbox="allow-scripts"
              className="w-full h-full border-0 bg-slate-950"
            />
          </div>
        </div>
      )}
    </div>
  );
};
