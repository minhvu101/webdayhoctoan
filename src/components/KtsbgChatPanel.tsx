import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Send,
  Loader2,
  Shield,
  RotateCcw,
  Trash2,
  CheckCircle2,
  ArrowUpRight,
  Sparkles,
  Lock,
  Save,
  X,
  Film,
  Play,
  Download,
  ChevronDown,
  ChevronUp,
  Check,
  BookOpen,
  Upload,
  Paperclip,
  FileText,
  Image as ImageIcon,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import {
  extractDocxInBrowser,
  extractPptxInBrowser,
  fileToBase64,
  prepareImageForUpload,
} from '../lib/clientDocExtractor.ts';
import { MathText } from './MathText.tsx';
import type { GradeLevel, SlideDeckData, SlideItem } from '../types.ts';

const KTSBG_DIRECTIVE_STORAGE_KEY = 'ktsbg_supreme_directive_v1';
const KTSBG_KNTT_DOCS_STORAGE_KEY = 'ktsbg_kntt_docs_v1';
export const KTSBG_LOCKED_TEXTBOOK = 'Kết nối tri thức với cuộc sống (KNTT)';

interface KnttReferenceDoc {
  id: string;
  name: string;
  text: string;
  pages?: number;
  active: boolean;
}

async function extractKnttFileText(file: File): Promise<{ text: string; pages?: number }> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.docx')) {
    const res = await extractDocxInBrowser(file);
    return { text: res.text.trim() };
  }
  if (lower.endsWith('.pptx')) {
    const res = await extractPptxInBrowser(file);
    return { text: res.summaryText.trim(), pages: res.slideCount };
  }
  if (lower.endsWith('.pdf')) {
    const [{ default: workerUrl }, pdfjsLib] = await Promise.all([
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      import('pdfjs-dist'),
    ]);
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
    const totalPages = doc.numPages;
    const scanPages = Math.min(totalPages, 40);
    const parts: string[] = [];
    let used = 0;
    for (let p = 1; p <= scanPages; p += 1) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((it) => ('str' in it && typeof it.str === 'string' ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!pageText) continue;
      const chunk = `[Trang ${p}/${totalPages}] ${pageText}`;
      parts.push(chunk);
      used += chunk.length;
      if (used >= 12000) break;
    }
    return { text: parts.join('\n\n').slice(0, 12000), pages: totalPages };
  }
  const plain = await file.text();
  return { text: plain.trim().slice(0, 12000) };
}

export const DEFAULT_KTSBG_DIRECTIVE_CLIENT = `# VAI TRÒ
Bạn là một ê-kíp làm "phim bài học" Toán THPT gồm: giáo sư Toán, giáo viên Toán hơn 20 năm đứng lớp, chuyên gia Chương trình GDPT 2018, đạo diễn điện ảnh, nhà thiết kế trò chơi và lập trình viên đồ họa web 3D.

# THÔNG TIN BÀI DẠY
- Bài: [tên bài] | Lớp: [10/11/12] | Bộ sách DUY NHẤT (cố định tuyệt đối): ${KTSBG_LOCKED_TEXTBOOK}
- Thời lượng: [45/90] phút | Số cảnh (slide): [20]
- Trình độ học sinh: [yếu / trung bình / khá giỏi]
- Phong cách phim: [trinh thám / viễn tưởng vũ trụ / sinh tồn / phiêu lưu]
- Thiết bị: [máy chiếu; học sinh có hoặc không có điện thoại]

# NHIỆM VỤ
Biến bài học thành một bộ phim tương tác, trong đó học sinh là nhân vật chính và kiến thức Toán là CHÌA KHÓA DUY NHẤT để đi tiếp. Cốt truyện phải sinh ra từ chính bản chất toán học của bài, không dán truyện vào cho có.

# CẤU TRÚC (khớp 4 hoạt động của Công văn 5512)
1. Mở đầu: cảnh gay cấn trong 60 giây đầu, đặt ra một bí ẩn mà chưa học bài này thì không giải được. Chưa nêu định nghĩa.
2. Hình thành kiến thức: mỗi khái niệm là một "hồi phim". Học sinh quan sát → dự đoán → tìm ra → chốt công thức.
3. Luyện tập: đủ 3 dạng câu hỏi (trắc nghiệm 4 phương án, Đúng/Sai, trả lời ngắn), tăng dần từ Nhận biết → Thông hiểu → Vận dụng.
4. Vận dụng: "trận cuối" giải trọn bí ẩn mở đầu.

# LUẬT GIỮ CHÂN NGƯỜI XEM
- Cuối mỗi cảnh có 1 câu bỏ lửng kéo sang cảnh sau.
- Cứ 3–5 phút có một hoạt động buộc học sinh làm thật (không ngồi nghe thụ động).
- Có ít nhất 1 "cú lật" xuất phát từ lỗi sai phổ biến của học sinh.
- Thi đua theo đội, có điểm và huy hiệu; sai vẫn được gợi ý khích lệ, không làm bẽ mặt học sinh.
- Mỗi cảnh tối đa 6 dòng chữ ngắn (lời dẫn để riêng).

# YÊU CẦU KỸ THUẬT
- 1 file HTML duy nhất, tỷ lệ 16:9, nền tối điện ảnh, chạy trên máy tính trường bằng trình duyệt thường (không dùng khung trống hay viết "tương tự như trên").
- Công thức Toán dùng LaTeX (MathJax).
- Có ít nhất 1 mô hình 3D hoặc đồ thị động cho học sinh tự kéo, xoay, chỉnh thông số.
- Âm thanh hiệu ứng bằng Web Audio (có nút tắt).
- Phím mũi tên chuyển cảnh, lời giải hiện từng bước, có đồng hồ đếm ngược, có nút "bỏ qua hiệu ứng".

# KỶ LUẬT CHÍNH XÁC
- Tự tính lại độc lập 100% mọi đáp án trước khi giao.
- Không bịa định lý hay số liệu thực tế; chi tiết hư cấu phải ghi rõ.
- Nêu rõ Yêu cầu cần đạt và năng lực toán học của bài.

# CÁCH LÀM (2 bước)
- Bước 1: Chỉ trình bày kịch bản phân cảnh dạng bảng gồm 7 cột:
  | Cảnh | Thời gian | Hình ảnh | Lời dẫn của thầy/cô | Việc học sinh làm | Kiến thức | Câu bỏ lửng |
  Rồi DỪNG chờ tôi gõ "DUYỆT".
- Bước 2: Khi tôi gõ "DUYỆT", xuất sản phẩm HTML hoàn chỉnh.

# TỰ CHẤM TRƯỚC KHI GIAO
Chấm thang 10 cho 5 tiêu chí: (1) Đúng Toán, (2) Đạt YCCĐ, (3) Độ cuốn hút, (4) Mức tham gia của học sinh, (5) Chạy ổn định. Mục nào dưới 9 phải tự sửa trước khi giao.

Ngoài chế độ "phim bài học", khi thầy/cô yêu cầu chỉnh sửa/nâng cấp/chèn trực tiếp từng slide trong bài giảng đang mở, em vẫn thực thi ngay lập tức bằng action update_slide / insert_slide_after / update_config và thiết kế mô phỏng động chính xác tuyệt đối.`;

type KtsbgAction =
  | 'chat'
  | 'update_slide'
  | 'insert_slide_after'
  | 'update_config'
  | 'storyboard'
  | 'build_movie_html';

interface MovieSelfScore {
  label: string;
  score: number;
  note: string;
}

interface MovieBrief {
  textbook: string;
  durationMinutes: number;
  sceneCount: number;
  studentLevel: string;
  style: string;
  devices: string;
}

interface KtsbgAttachmentPreview {
  name: string;
  mimeType: string;
  previewUrl?: string;
  sizeLabel: string;
}

interface KtsbgPendingAttachment extends KtsbgAttachmentPreview {
  id: string;
  dataBase64?: string;
  extractedText?: string;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface KtsbgMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: KtsbgAttachmentPreview[];
  action?: KtsbgAction;
  targetSlideNumber?: number;
  summaryBadge?: string;
  suggestedFollowUps?: string[];
  movieHtml?: string;
  movieTitle?: string;
  movieSceneCount?: number;
  selfScores?: MovieSelfScore[];
  error?: boolean;
}

interface KtsbgApiResponse {
  reply: string;
  action: KtsbgAction;
  targetSlideNumber?: number;
  summaryBadge?: string;
  suggestedFollowUps?: string[];
  slide?: SlideItem;
  configUpdates?: {
    topic?: string;
    grade?: GradeLevel;
    extraNotes?: string;
  };
  movieHtml?: string;
  movieTitle?: string;
  movieSceneCount?: number;
  selfScores?: MovieSelfScore[];
  modelUsed?: string;
}

interface BuildMovieApiResponse {
  title: string;
  html: string;
  sceneCount: number;
  selfScores: MovieSelfScore[];
  modelUsed?: string;
}

interface KtsbgChatPanelProps {
  isTeacher: boolean;
  onRequireTeacherLogin: () => void;
  deck: SlideDeckData | null;
  activeSlideIndex: number;
  topic: string;
  grade: GradeLevel;
  extraNotes: string;
  onApplySlideUpdate: (targetSlideNumber: number, slide: SlideItem) => void;
  onInsertSlideAfter: (afterSlideNumber: number, slide: SlideItem) => void;
  onUpdateConfig: (updates: { topic?: string; grade?: GradeLevel; extraNotes?: string }) => void;
  onJumpToSlide: (slideNumber: number) => void;
  onPreviewMovieHtml?: (html: string, title?: string) => void;
}

function downloadHtmlFile(html: string, rawTitle: string) {
  const safeName =
    (rawTitle || 'phim-bai-hoc-toan')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'phim-bai-hoc-toan';
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isSeparatorRow(line: string): boolean {
  const cells = parseTableRow(line);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function renderRichBlocks(text: string): React.ReactNode {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (
      line.trim().startsWith('|') &&
      i + 1 < lines.length &&
      lines[i + 1].trim().startsWith('|') &&
      isSeparatorRow(lines[i + 1])
    ) {
      const headers = parseTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        if (!isSeparatorRow(lines[i])) {
          rows.push(parseTableRow(lines[i]));
        }
        i += 1;
      }
      blocks.push(
        <div
          key={`tbl_${i}`}
          className="my-2 overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-2xs"
        >
          <table className="w-full min-w-[540px] border-collapse text-[10.5px] leading-snug">
            <thead className="bg-indigo-950 text-white">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className="border-r border-indigo-900/60 last:border-r-0 px-2 py-1.5 text-left font-bold whitespace-nowrap"
                  >
                    <MathText text={h.replace(/\*\*/g, '')} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className={rIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50/80'}>
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className="border-t border-r border-slate-200 last:border-r-0 px-2 py-1.5 align-top text-slate-800"
                    >
                      <MathText text={(r[cIdx] || '').replace(/\*\*/g, '')} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    const textLines: string[] = [];
    while (
      i < lines.length &&
      !(
        lines[i].trim().startsWith('|') &&
        i + 1 < lines.length &&
        lines[i + 1].trim().startsWith('|') &&
        isSeparatorRow(lines[i + 1])
      )
    ) {
      textLines.push(lines[i]);
      i += 1;
    }
    const chunk = textLines.join('\n').trim();
    if (chunk) {
      blocks.push(
        <div key={`txt_${i}`} className="whitespace-pre-wrap">
          <MathText text={chunk} />
        </div>
      );
    }
  }

  return <div className="space-y-1.5">{blocks}</div>;
}

function buildQuickPrompts(activeSlide: SlideItem | null): string[] {
  if (!activeSlide) {
    return [
      'Lập kịch bản phim bài học 7 cột (Bước 1)',
      'Gợi ý cấu trúc bài giảng có mô phỏng thực tế',
      'Tạo 1 slide mở đầu với quỹ đạo quả bóng',
    ];
  }
  const txt = [
    activeSlide.title,
    ...(activeSlide.bulletPoints || []),
    ...(activeSlide.highlightCards || []).flatMap((c) => [c.heading, c.body]),
    activeSlide.callout || '',
    activeSlide.speakerNotes || '',
  ]
    .join(' ')
    .toLowerCase();

  if (/quả bóng|quỹ đạo|ném|độ cao/.test(txt)) {
    return [
      'Thiết kế mô phỏng động quỹ đạo quả bóng bay tới đỉnh I',
      'Chuyển thành 4 bước giải kèm câu hỏi dự đoán trước',
      'Thêm 1 slide mới mô phỏng vòi phun nước parabol',
    ];
  }
  if (/doanh thu|lợi nhuận|giá bán|tối ưu/.test(txt)) {
    return [
      'Vẽ đồ thị động tối ưu doanh thu tìm đỉnh cực đại',
      'Đưa ví dụ số liệu đẹp giải từng bước cho HS lớp 10',
      'Tạo câu hỏi trò chơi dự đoán giá bán tối ưu',
    ];
  }
  if (/chóp|tứ diện|lăng trụ|không gian|nón|trụ|3d/.test(txt)) {
    return [
      'Thêm hình không gian 3D xoay + hướng dẫn nét đứt',
      'Giải thích từng bước xác định đường cao & thiết diện',
      'Tạo câu hỏi trắc nghiệm nhanh kiểm tra nhận diện hình',
    ];
  }
  if (/lượng giác|sin|cos|tan|đường tròn/.test(txt)) {
    return [
      'Tạo mô phỏng sóng sin/cos gắn đường tròn lượng giác',
      'Thêm ví dụ thực tế dao động thủy triều / con lắc',
      'Chuyển thành 4 bước đọc biên độ & chu kỳ trên đồ thị',
    ];
  }
  return [
    'Thêm mô phỏng động sát đúng nội dung slide này',
    'Chuyển thành ví dụ thực tế giải từng bước trực quan',
    'Lập kịch bản phim bài học 7 cột (Bước 1)',
  ];
}

export const KtsbgChatPanel: React.FC<KtsbgChatPanelProps> = ({
  isTeacher,
  onRequireTeacherLogin,
  deck,
  activeSlideIndex,
  topic,
  grade,
  extraNotes,
  onApplySlideUpdate,
  onInsertSlideAfter,
  onUpdateConfig,
  onJumpToSlide,
  onPreviewMovieHtml,
}) => {
  const activeSlide = deck?.slides[activeSlideIndex] || null;
  const [messages, setMessages] = useState<KtsbgMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Chào thầy/cô! Em là **KTSBG** — đã khóa cố định duy nhất bộ sách **Kết nối tri thức với cuộc sống (KNTT)**.\n• Bấm **Phim bài học · KNTT** để nạp trang bài học SGK KNTT (nếu cần), chọn thông số rồi chạy **Bước 1: Lập kịch bản phân cảnh 7 cột** → **DUYỆT** → xuất file **HTML 16:9 điện ảnh**.\n• Hoặc nhắn trực tiếp để em thiết kế mô phỏng động & chỉnh sửa thẳng từng slide đang mở.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [buildingMovie, setBuildingMovie] = useState(false);
  const [showRoleEditor, setShowRoleEditor] = useState(false);
  const [showMovieBrief, setShowMovieBrief] = useState(false);
  const [movieBrief, setMovieBrief] = useState<MovieBrief>({
    textbook: KTSBG_LOCKED_TEXTBOOK,
    durationMinutes: 45,
    sceneCount: 12,
    studentLevel: 'trung bình',
    style: 'trinh thám',
    devices: 'máy chiếu; học sinh không có điện thoại',
  });
  const [knttDocs, setKnttDocs] = useState<KnttReferenceDoc[]>(() => {
    try {
      const raw = localStorage.getItem(KTSBG_KNTT_DOCS_STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as KnttReferenceDoc[]) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
    } catch {
      return [];
    }
  });
  const [importingKntt, setImportingKntt] = useState(false);
  const [knttNotice, setKnttNotice] = useState('');
  const knttFileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachments, setAttachments] = useState<KtsbgPendingAttachment[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [attachError, setAttachError] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const chatFileInputRef = useRef<HTMLInputElement | null>(null);
  const [savedDirective, setSavedDirective] = useState<string>(() => {
    try {
      return localStorage.getItem(KTSBG_DIRECTIVE_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [draftDirective, setDraftDirective] = useState('');
  const [roleNotice, setRoleNotice] = useState('');
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const hasCustomRole = Boolean(savedDirective.trim());
  const quickPrompts = useMemo(() => buildQuickPrompts(activeSlide), [activeSlide]);

  const activeKnttDocs = useMemo(() => knttDocs.filter((d) => d.active), [knttDocs]);
  const activeKnttText = useMemo(
    () =>
      activeKnttDocs
        .map((d) => `--- TÀI LIỆU SGK KNTT: ${d.name} ---\n${d.text}`)
        .join('\n\n')
        .slice(0, 12000),
    [activeKnttDocs]
  );

  useEffect(() => {
    try {
      localStorage.setItem(KTSBG_KNTT_DOCS_STORAGE_KEY, JSON.stringify(knttDocs.slice(0, 6)));
    } catch {
      // ignore storage quota errors
    }
  }, [knttDocs]);

  const handleUploadKnttFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingKntt(true);
    setKnttNotice('');
    try {
      const { text, pages } = await extractKnttFileText(file);
      if (!text || text.length < 40) {
        setKnttNotice(
          'Tệp này chưa có văn bản chữ (có thể là ảnh scan). Thầy dùng file PDF chữ, Word (.docx), PPTX hoặc dán nội dung nhé.'
        );
        return;
      }
      const nextDoc: KnttReferenceDoc = {
        id: `kntt_${Date.now()}`,
        name: file.name,
        text: text.slice(0, 8000),
        pages,
        active: true,
      };
      setKnttDocs((prev) => [nextDoc, ...prev].slice(0, 6));
      setKnttNotice(`Đã nạp "${file.name}" (${nextDoc.text.length.toLocaleString('vi-VN')} ký tự) cho KTSBG!`);
    } catch {
      setKnttNotice('Chưa đọc được tệp này. Thầy thử tải tệp PDF chữ / Word (.docx) / TXT nhỏ hơn nhé.');
    } finally {
      setImportingKntt(false);
    }
  };

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending, buildingMovie]);

  const handleToggleRoleEditor = () => {
    if (!showRoleEditor) {
      setDraftDirective(savedDirective.trim() || DEFAULT_KTSBG_DIRECTIVE_CLIENT);
      setRoleNotice('');
    }
    setShowRoleEditor((v) => !v);
  };

  const handleSaveRole = () => {
    const clean = draftDirective.trim();
    try {
      if (clean && clean !== DEFAULT_KTSBG_DIRECTIVE_CLIENT.trim()) {
        localStorage.setItem(KTSBG_DIRECTIVE_STORAGE_KEY, clean);
        setSavedDirective(clean);
        setRoleNotice('Đã lưu Vai trò & Nhiệm vụ tối cao riêng cho KTSBG!');
      } else {
        localStorage.removeItem(KTSBG_DIRECTIVE_STORAGE_KEY);
        setSavedDirective('');
        setRoleNotice('Đang dùng Vai trò tối cao "Phim bài học" mặc định.');
      }
    } catch {
      setSavedDirective(clean);
      setRoleNotice('Đã áp dụng cho phiên làm việc này.');
    }
  };

  const handleResetRole = () => {
    try {
      localStorage.removeItem(KTSBG_DIRECTIVE_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    setSavedDirective('');
    setDraftDirective(DEFAULT_KTSBG_DIRECTIVE_CLIENT);
    setRoleNotice('Đã khôi phục Vai trò tối cao "Phim bài học" mặc định.');
  };

  const handleClearChat = () => {
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        role: 'assistant',
        content: activeSlide
          ? `Em đã sẵn sàng! Hiện đang kết nối **Slide ${activeSlide.slideNumber}: "${activeSlide.title}"**. Thầy/cô muốn em lập **kịch bản phim bài học 7 cột (Bước 1)** hay chỉnh sửa mô phỏng động trên slide ạ?`
          : 'Em đã làm mới cuộc trò chuyện. Thầy/cô muốn em lập kịch bản phim bài học hay thiết kế slide mô phỏng nào ạ?',
      },
    ]);
  };

  const handleBuildMovieFromStoryboard = async (storyboardContent: string) => {
    if (sending || buildingMovie) return;
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }

    const effectiveTopic =
      deck?.topic?.trim() || topic.trim() || activeSlide?.title?.trim() || `Phim bài học Toán ${grade}`;
    const userMsg: KtsbgMessage = {
      id: `u_approve_${Date.now()}`,
      role: 'user',
      content: 'DUYỆT — Xuất file HTML phim bài học 16:9 hoàn chỉnh!',
    };
    setMessages((prev) => [...prev, userMsg]);
    setBuildingMovie(true);

    try {
      const res = await apiFetch<BuildMovieApiResponse>('/api/ai/slides/ktsbg-build-movie', {
        method: 'POST',
        body: JSON.stringify({
          topic: effectiveTopic,
          grade: deck?.grade || grade,
          movieBrief: { ...movieBrief, textbook: KTSBG_LOCKED_TEXTBOOK },
          storyboardContext: storyboardContent,
          knttReferenceText: activeKnttText || undefined,
          extraNotes: extraNotes.trim() || undefined,
          supremeDirective: savedDirective.trim() || undefined,
        }),
      });

      const scoreRows = (res.selfScores || [])
        .map((s) => `| ${s.label} | **${s.score}/10** | ${s.note} |`)
        .join('\n');

      const replyText = scoreRows
        ? `Em đã hoàn tất **Bước 2**! Bộ phim bài học **"${res.title}"** (${res.sceneCount} cảnh, tỷ lệ 16:9 nền tối điện ảnh, đầy đủ MathJax, Web Audio có nút tắt, mô hình tương tác kéo/xoay, 3 dạng câu hỏi, thi đua đội, đồng hồ đếm ngược, phím mũi tên và nút bỏ qua hiệu ứng) đã sẵn sàng.\n\n**Bảng tự chấm trước khi giao:**\n| Tiêu chí | Điểm | Ghi chú |\n| --- | --- | --- |\n${scoreRows}`
        : `Em đã hoàn tất **Bước 2**! Bộ phim bài học **"${res.title}"** (${res.sceneCount} cảnh) đã sẵn sàng để xem thử 16:9 và tải về file HTML.`;

      setMessages((prev) => [
        ...prev,
        {
          id: `a_movie_${Date.now()}`,
          role: 'assistant',
          content: replyText,
          action: 'build_movie_html',
          summaryBadge: `Đã xuất Phim HTML · ${res.sceneCount} cảnh`,
          movieHtml: res.html,
          movieTitle: res.title,
          movieSceneCount: res.sceneCount,
          selfScores: res.selfScores,
          suggestedFollowUps: ['Tăng thêm độ khó phần Vận dụng', 'Đổi phong cách sang viễn tưởng'],
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_movie_${Date.now()}`,
          role: 'assistant',
          content:
            err instanceof Error
              ? err.message
              : 'Chưa xuất được file phim HTML lúc này. Thầy/cô vui lòng thử bấm DUYỆT lại nhé.',
          error: true,
        },
      ]);
    } finally {
      setBuildingMovie(false);
    }
  };

  const processChatFiles = async (fileList: File[] | FileList | null) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }

    const slotsLeft = Math.max(0, 4 - attachments.length);
    if (slotsLeft === 0) {
      setAttachError('Mỗi lượt nhắn tối đa 4 tệp đính kèm.');
      return;
    }

    setAttaching(true);
    setAttachError('');
    const nextItems: KtsbgPendingAttachment[] = [];
    const errors: string[] = [];

    for (const file of files.slice(0, slotsLeft)) {
      const lower = file.name.toLowerCase();
      const isImg =
        file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(lower);
      const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
      const isDoc = /\.(docx|pptx|txt|md)$/i.test(lower);

      if (!isImg && !isPdf && !isDoc) {
        errors.push(`"${file.name}": chỉ hỗ trợ Ảnh, PDF, Word (.docx), PPTX, TXT.`);
        continue;
      }

      try {
        if (isImg) {
          const prepared = await prepareImageForUpload(file, 1400, 350 * 1024);
          nextItems.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name || `anh-${Date.now()}.png`,
            mimeType: prepared.mimeType,
            dataBase64: prepared.base64,
            previewUrl: `data:${prepared.mimeType};base64,${prepared.base64}`,
            sizeLabel: formatFileSize(file.size),
          });
        } else if (isPdf) {
          const { text } = await extractKnttFileText(file).catch(() => ({ text: '' }));
          if (text && text.length >= 60) {
            nextItems.push({
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name,
              mimeType: 'application/pdf',
              extractedText: text.slice(0, 6000),
              sizeLabel: formatFileSize(file.size),
            });
          } else if (file.size <= 2.4 * 1024 * 1024) {
            const base64 = await fileToBase64(file);
            nextItems.push({
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name,
              mimeType: 'application/pdf',
              dataBase64: base64,
              sizeLabel: formatFileSize(file.size),
            });
          } else {
            errors.push(`"${file.name}": PDF dạng ảnh scan quá lớn (>2,4 MB), thầy cắt nhỏ trang cần hỏi nhé.`);
          }
        } else {
          const { text } = await extractKnttFileText(file);
          if (!text || text.length < 10) {
            errors.push(`"${file.name}": không đọc được nội dung chữ trong tệp.`);
            continue;
          }
          nextItems.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            mimeType: 'text/plain',
            extractedText: text.slice(0, 6000),
            sizeLabel: formatFileSize(file.size),
          });
        }
      } catch {
        errors.push(`Chưa đọc được tệp "${file.name}".`);
      }
    }

    if (nextItems.length > 0) {
      setAttachments((prev) => [...prev, ...nextItems].slice(0, 4));
    }
    if (errors.length > 0) {
      setAttachError(errors.join(' '));
    }
    setAttaching(false);
  };

  const handlePasteInComposer = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void processChatFiles(pastedFiles);
    }
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    const pendingFiles = attachments;
    if ((!text && pendingFiles.length === 0) || sending || buildingMovie || attaching) return;
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }

    const displayText =
      text ||
      `Đính kèm ${pendingFiles.length} tệp để KTSBG đọc & tư vấn: ${pendingFiles.map((f) => f.name).join(', ')}`;
    const sentPreviews: KtsbgAttachmentPreview[] = pendingFiles.map((a) => ({
      name: a.name,
      mimeType: a.mimeType,
      previewUrl: a.previewUrl,
      sizeLabel: a.sizeLabel,
    }));

    const userMsg: KtsbgMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: displayText,
      attachments: sentPreviews.length > 0 ? sentPreviews : undefined,
    };
    const nextHistory = [...messages, userMsg]
      .filter((m) => !m.error && m.id !== 'welcome')
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setAttachments([]);
    setAttachError('');
    setSending(true);

    try {
      const deckSummary = deck
        ? {
            subtitle: deck.subtitle,
            totalSlides: deck.slides.length,
            outline: deck.slides.map((s) => ({
              slideNumber: s.slideNumber,
              title: s.title,
              layout: s.layout,
              hasVisual: Boolean(s.visualSpec || s.imageDataUrl),
            })),
          }
        : undefined;

      const res = await apiFetch<KtsbgApiResponse>('/api/ai/slides/ktsbg-chat', {
        method: 'POST',
        body: JSON.stringify({
          message: text || displayText,
          history: nextHistory.slice(0, -1),
          supremeDirective: savedDirective.trim() || undefined,
          topic: deck?.topic || topic,
          grade: deck?.grade || grade,
          extraNotes: extraNotes.trim() || undefined,
          movieBrief: { ...movieBrief, textbook: KTSBG_LOCKED_TEXTBOOK },
          knttReferenceText: activeKnttText || undefined,
          attachments:
            pendingFiles.length > 0
              ? pendingFiles.map((a) => ({
                  name: a.name,
                  mimeType: a.mimeType,
                  ...(a.dataBase64 ? { dataBase64: a.dataBase64 } : {}),
                  ...(a.extractedText ? { extractedText: a.extractedText } : {}),
                }))
              : undefined,
          deckSummary,
          activeSlide: activeSlide || null,
        }),
      });

      let appliedTargetNumber = res.targetSlideNumber;
      if (res.action === 'update_slide' && res.slide) {
        const targetNo =
          res.targetSlideNumber || activeSlide?.slideNumber || res.slide.slideNumber || 1;
        onApplySlideUpdate(targetNo, res.slide);
        appliedTargetNumber = targetNo;
      } else if (res.action === 'insert_slide_after' && res.slide) {
        const afterNo =
          typeof res.targetSlideNumber === 'number'
            ? res.targetSlideNumber
            : activeSlide?.slideNumber || 0;
        onInsertSlideAfter(afterNo, res.slide);
        appliedTargetNumber = afterNo + 1;
      } else if (res.action === 'update_config' && res.configUpdates) {
        onUpdateConfig(res.configUpdates);
      }

      const aiMsg: KtsbgMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.reply || 'Em đã xử lý yêu cầu của thầy/cô.',
        action: res.action,
        targetSlideNumber: appliedTargetNumber,
        summaryBadge: res.summaryBadge,
        suggestedFollowUps: res.suggestedFollowUps || [],
        movieHtml: res.movieHtml,
        movieTitle: res.movieTitle,
        movieSceneCount: res.movieSceneCount,
        selfScores: res.selfScores,
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'KTSBG chưa phản hồi được lúc này. Thầy/cô vui lòng thử lại.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          content: msg,
          error: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleStartStep1Storyboard = () => {
    const lessonName =
      deck?.topic?.trim() || topic.trim() || activeSlide?.title?.trim() || `Bài học Toán ${grade}`;
    const promptText = `Hãy thực hiện Bước 1: Lập kịch bản phân cảnh "phim bài học" dạng bảng 7 cột (Cảnh | Thời gian | Hình ảnh | Lời dẫn của thầy/cô | Việc học sinh làm | Kiến thức | Câu bỏ lửng) cho bài "${lessonName}" (Lớp ${deck?.grade || grade}, bộ sách ${movieBrief.textbook}, ${movieBrief.durationMinutes} phút, ${movieBrief.sceneCount} cảnh, trình độ HS ${movieBrief.studentLevel}, phong cách ${movieBrief.style}, thiết bị: ${movieBrief.devices}). Khớp 4 hoạt động Công văn 5512, nêu rõ YCCĐ, năng lực toán học, chi tiết hư cấu, cú lật lỗi sai phổ biến, đủ 3 dạng câu hỏi ở Luyện tập, và bảng tự chấm thang 10. Sau đó DỪNG chờ tôi gõ DUYỆT.`;
    setShowMovieBrief(false);
    void sendMessage(promptText);
  };

  const isBusy = sending || buildingMovie;

  return (
    <div className="rounded-2xl border border-indigo-200/90 bg-white shadow-sm overflow-hidden">
      {/* Header */}
      <div className="bg-gradient-to-r from-indigo-950 via-blue-900 to-indigo-900 px-4 py-3 text-white">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center shadow-sm shrink-0">
              <Bot className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-sm tracking-tight text-white">KTSBG</span>
                <span className="text-[10px] font-bold text-amber-300 uppercase tracking-wider">
                  Phim bài học AI
                </span>
              </div>
              <p className="text-[11px] text-blue-100/90 truncate">
                {activeSlide
                  ? `Đang đọc Slide ${activeSlide.slideNumber}: ${activeSlide.title}`
                  : 'Ê-kíp Phim bài học Toán THPT · CV 5512'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleToggleRoleEditor}
              title="Xem hoặc chỉnh Vai trò & Nhiệm vụ tối cao của KTSBG"
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[10px] font-bold transition-colors whitespace-nowrap ${
                showRoleEditor || hasCustomRole
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white/10 text-blue-100 hover:bg-white/20'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              Vai trò
            </button>
            <button
              type="button"
              onClick={handleClearChat}
              title="Làm mới cuộc trò chuyện"
              className="rounded-lg p-1.5 bg-white/10 text-blue-100 hover:bg-white/20 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        {hasCustomRole && !showRoleEditor && (
          <div className="mt-2 text-[10px] font-semibold text-amber-200 flex items-center gap-1">
            <Sparkles className="h-3 w-3 shrink-0" />
            Đang chạy theo Vai trò &amp; Nhiệm vụ tối cao riêng của thầy/cô
          </div>
        )}
      </div>

      {/* Collapsible Movie Lesson Brief Bar */}
      <div className="border-b border-indigo-100 bg-indigo-50/70">
        <button
          type="button"
          onClick={() => setShowMovieBrief((v) => !v)}
          className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-indigo-100/60 transition-colors"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Film className="h-3.5 w-3.5 text-indigo-700 shrink-0" />
            <span className="text-[11px] font-bold text-indigo-950 truncate">
              KNTT · {movieBrief.style} · {movieBrief.durationMinutes}p · {movieBrief.sceneCount} cảnh
              {activeKnttDocs.length > 0 ? ` · ${activeKnttDocs.length} tệp` : ''}
            </span>
          </div>
          {showMovieBrief ? (
            <ChevronUp className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
          )}
        </button>

        {showMovieBrief && (
          <div className="px-3.5 pb-3 pt-1 space-y-2 border-t border-indigo-100/80">
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <BookOpen className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  <span className="text-[10.5px] font-bold text-emerald-950 truncate">
                    {KTSBG_LOCKED_TEXTBOOK}
                  </span>
                </div>
                <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-emerald-700 whitespace-nowrap shrink-0">
                  <Lock className="h-2.5 w-2.5" />
                  Duy nhất
                </span>
              </div>

              <div className="col-span-2 rounded-lg border border-indigo-200/80 bg-white p-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-indigo-950">
                    Nạp bài/chương SGK KNTT ({activeKnttDocs.length} đang dùng)
                  </span>
                  <input
                    ref={knttFileInputRef}
                    type="file"
                    accept=".pdf,.docx,.pptx,.txt,.md"
                    className="hidden"
                    onChange={(e) => void handleUploadKnttFile(e)}
                  />
                  <button
                    type="button"
                    disabled={importingKntt}
                    onClick={() => knttFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-md bg-indigo-100 hover:bg-indigo-200 px-2 py-1 text-[10px] font-bold text-indigo-900 transition-colors shrink-0 disabled:opacity-50"
                  >
                    {importingKntt ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Upload className="h-3 w-3" />
                    )}
                    Tải bài SGK
                  </button>
                </div>
                <p className="text-[9.5px] text-slate-500 leading-snug">
                  Không cần tải cả cuốn dày — chỉ cần nạp đúng bài/chương đang dạy (PDF chữ, Word, PPTX, TXT) để KTSBG bám sát 100% và chạy nhanh nhất.
                </p>
                {knttNotice && (
                  <p className="text-[10px] font-semibold text-indigo-700 leading-snug">{knttNotice}</p>
                )}
                {knttDocs.length > 0 && (
                  <div className="space-y-1 pt-0.5 max-h-24 overflow-y-auto">
                    {knttDocs.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between gap-1.5 rounded-md bg-slate-50 border border-slate-200 px-2 py-1 text-[10px]"
                      >
                        <label className="flex items-center gap-1.5 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={doc.active}
                            onChange={() =>
                              setKnttDocs((prev) =>
                                prev.map((d) =>
                                  d.id === doc.id ? { ...d, active: !d.active } : d
                                )
                              )
                            }
                            className="accent-indigo-600 shrink-0"
                          />
                          <span className="truncate font-medium text-slate-800">{doc.name}</span>
                        </label>
                        <button
                          type="button"
                          title="Gỡ tài liệu này"
                          onClick={() =>
                            setKnttDocs((prev) => prev.filter((d) => d.id !== doc.id))
                          }
                          className="text-slate-400 hover:text-rose-600 shrink-0"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <label className="text-[10px] font-semibold text-slate-600">
                Thời lượng
                <select
                  value={movieBrief.durationMinutes}
                  onChange={(e) =>
                    setMovieBrief((p) => ({ ...p, durationMinutes: Number(e.target.value) }))
                  }
                  className="mt-0.5 w-full rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-indigo-500 focus:outline-none"
                >
                  <option value={45}>45 phút (1 tiết)</option>
                  <option value={90}>90 phút (2 tiết)</option>
                </select>
              </label>

              <label className="text-[10px] font-semibold text-slate-600">
                Số cảnh (slide)
                <select
                  value={movieBrief.sceneCount}
                  onChange={(e) =>
                    setMovieBrief((p) => ({ ...p, sceneCount: Number(e.target.value) }))
                  }
                  className="mt-0.5 w-full rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-indigo-500 focus:outline-none"
                >
                  <option value={10}>10 cảnh</option>
                  <option value={12}>12 cảnh</option>
                  <option value={15}>15 cảnh</option>
                  <option value={18}>18 cảnh</option>
                  <option value={20}>20 cảnh</option>
                </select>
              </label>

              <label className="text-[10px] font-semibold text-slate-600">
                Trình độ HS
                <select
                  value={movieBrief.studentLevel}
                  onChange={(e) => setMovieBrief((p) => ({ ...p, studentLevel: e.target.value }))}
                  className="mt-0.5 w-full rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="yếu">Yếu</option>
                  <option value="trung bình">Trung bình</option>
                  <option value="khá giỏi">Khá giỏi</option>
                </select>
              </label>

              <label className="text-[10px] font-semibold text-slate-600">
                Phong cách phim
                <select
                  value={movieBrief.style}
                  onChange={(e) => setMovieBrief((p) => ({ ...p, style: e.target.value }))}
                  className="mt-0.5 w-full rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="trinh thám">Trinh thám</option>
                  <option value="viễn tưởng vũ trụ">Viễn tưởng vũ trụ</option>
                  <option value="sinh tồn">Sinh tồn</option>
                  <option value="phiêu lưu">Phiêu lưu</option>
                </select>
              </label>

              <label className="text-[10px] font-semibold text-slate-600 col-span-2">
                Thiết bị lớp học
                <select
                  value={movieBrief.devices}
                  onChange={(e) => setMovieBrief((p) => ({ ...p, devices: e.target.value }))}
                  className="mt-0.5 w-full rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="máy chiếu; học sinh không có điện thoại">
                    Máy chiếu; HS không có điện thoại
                  </option>
                  <option value="máy chiếu; học sinh có điện thoại">
                    Máy chiếu; HS có điện thoại
                  </option>
                </select>
              </label>
            </div>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleStartStep1Storyboard}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-900 hover:bg-indigo-950 disabled:opacity-50 px-3 py-2 text-[11px] font-bold text-amber-300 transition-colors shadow-xs"
            >
              <Film className="h-3.5 w-3.5" />
              Bước 1: Lập kịch bản phân cảnh 7 cột
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Supreme Role & Mission Config */}
      {showRoleEditor && (
        <div className="border-b border-amber-200 bg-amber-50/80 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
              <Shield className="h-4 w-4 text-amber-600" />
              Vai trò &amp; Nhiệm vụ tối cao của KTSBG
            </div>
            <button
              type="button"
              onClick={() => setShowRoleEditor(false)}
              className="rounded-lg p-1 text-amber-800/70 hover:text-amber-950 hover:bg-amber-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-amber-900/90 leading-snug">
            Đã cài đặt sẵn vai trò tối cao ê-kíp làm <strong>"phim bài học" Toán THPT</strong> của thầy/cô. Thầy/cô có thể chỉnh sửa thêm bất cứ lúc nào.
          </p>
          <textarea
            rows={7}
            value={draftDirective}
            onChange={(e) => setDraftDirective(e.target.value)}
            placeholder="Nhập Vai trò & Nhiệm vụ tối cao thầy/cô muốn gán cho KTSBG..."
            className="w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-[11px] text-slate-900 leading-relaxed focus:border-amber-500 focus:outline-none resize-y"
          />
          {roleNotice && (
            <div className="text-[11px] font-semibold text-emerald-700">{roleNotice}</div>
          )}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleResetRole}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 transition-colors"
            >
              <RotateCcw className="h-3 w-3" />
              Mặc định
            </button>
            <button
              type="button"
              onClick={handleSaveRole}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-slate-950 transition-colors"
            >
              <Save className="h-3.5 w-3.5" />
              Lưu vai trò tối cao
            </button>
          </div>
        </div>
      )}

      {/* Chat Messages Stream */}
      <div className="p-3.5 space-y-3 max-h-[380px] overflow-y-auto bg-slate-50/70">
        {messages.map((msg, idx) => {
          const isUser = msg.role === 'user';
          const isLatestAssistant = !isUser && idx === messages.length - 1;
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} gap-1.5`}
            >
              <div
                className={`${
                  msg.action === 'storyboard' || msg.action === 'build_movie_html'
                    ? 'w-full'
                    : 'max-w-[94%]'
                } rounded-2xl px-3 py-2.5 text-xs leading-relaxed shadow-2xs ${
                  isUser
                    ? 'bg-blue-600 text-white rounded-br-sm'
                    : msg.error
                      ? 'bg-rose-50 border border-rose-200 text-rose-800 rounded-bl-sm'
                      : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                }`}
              >
                {isUser ? (
                  <div className="space-y-1.5">
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {msg.attachments.map((att, aIdx) =>
                          att.previewUrl ? (
                            <div
                              key={aIdx}
                              className="overflow-hidden rounded-lg border border-white/30 bg-blue-700/40"
                            >
                              <img
                                src={att.previewUrl}
                                alt={att.name}
                                className="h-14 w-16 object-cover"
                              />
                            </div>
                          ) : (
                            <span
                              key={aIdx}
                              className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 text-[10px] font-medium text-white max-w-[180px]"
                            >
                              <FileText className="h-3 w-3 shrink-0" />
                              <span className="truncate">{att.name}</span>
                            </span>
                          )
                        )}
                      </div>
                    )}
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {renderRichBlocks(msg.content)}

                    {/* Action Footer for Slide Updates */}
                    {msg.action &&
                      msg.action !== 'chat' &&
                      msg.action !== 'storyboard' &&
                      msg.action !== 'build_movie_html' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            {msg.summaryBadge ||
                              (msg.action === 'insert_slide_after'
                                ? `Đã chèn Slide ${msg.targetSlideNumber || ''}`
                                : msg.action === 'update_config'
                                  ? 'Đã cập nhật cấu hình bài giảng'
                                  : `Đã cập nhật Slide ${msg.targetSlideNumber || ''}`)}
                          </span>
                          {(msg.action === 'update_slide' || msg.action === 'insert_slide_after') &&
                            msg.targetSlideNumber && (
                              <button
                                type="button"
                                onClick={() => onJumpToSlide(msg.targetSlideNumber!)}
                                className="inline-flex items-center gap-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800 transition-colors"
                              >
                                Xem Slide {msg.targetSlideNumber}
                                <ArrowUpRight className="h-3 w-3" />
                              </button>
                            )}
                        </div>
                      )}

                    {/* Step 1 Storyboard Approval Action */}
                    {msg.action === 'storyboard' && (
                      <div className="pt-2 border-t border-indigo-100 flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-indigo-800">
                          <Film className="h-3.5 w-3.5 shrink-0" />
                          {msg.summaryBadge || 'Bước 1 · Kịch bản chờ duyệt'}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleBuildMovieFromStoryboard(msg.content)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-3 py-1.5 text-[11px] font-bold text-white transition-colors shadow-xs"
                        >
                          <Check className="h-3.5 w-3.5" />
                          DUYỆT &amp; Xuất Phim HTML
                        </button>
                      </div>
                    )}

                    {/* Step 2 Compiled Movie HTML Actions */}
                    {msg.action === 'build_movie_html' && msg.movieHtml && (
                      <div className="pt-2 border-t border-emerald-100 space-y-2">
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          {msg.summaryBadge ||
                            `Đã xuất Phim HTML · ${msg.movieSceneCount || ''} cảnh`}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onPreviewMovieHtml?.(msg.movieHtml!, msg.movieTitle)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-950 hover:bg-indigo-900 px-3 py-1.5 text-[11px] font-bold text-amber-300 transition-colors"
                          >
                            <Play className="h-3.5 w-3.5" />
                            Xem thử Phim 16:9
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadHtmlFile(
                                msg.movieHtml!,
                                msg.movieTitle || topic || 'phim-bai-hoc-toan'
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 px-3 py-1.5 text-[11px] font-bold text-emerald-900 transition-colors"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Tải file HTML (.html)
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Suggested Follow-Ups */}
              {isLatestAssistant &&
                msg.suggestedFollowUps &&
                msg.suggestedFollowUps.length > 0 &&
                !isBusy && (
                  <div className="flex flex-wrap gap-1.5 pl-0.5">
                    {msg.suggestedFollowUps.map((sug, sIdx) => (
                      <button
                        key={sIdx}
                        type="button"
                        onClick={() => {
                          if (msg.action === 'storyboard' && /^duyệt$/i.test(sug.trim())) {
                            void handleBuildMovieFromStoryboard(msg.content);
                          } else {
                            void sendMessage(sug);
                          }
                        }}
                        className="text-left rounded-lg border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 px-2.5 py-1 text-[10.5px] font-semibold text-indigo-900 transition-colors"
                      >
                        {sug}
                      </button>
                    ))}
                  </div>
                )}
            </div>
          );
        })}

        {isBusy && (
          <div className="flex items-start gap-2">
            <div className="rounded-2xl rounded-bl-sm border border-indigo-200 bg-white px-3 py-2 text-xs text-indigo-900 flex items-center gap-2 shadow-2xs">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
              <span>
                {buildingMovie
                  ? 'Ê-kíp KTSBG đang dựng file HTML 16:9 điện ảnh (MathJax, mô hình tương tác, âm thanh, 3 dạng câu hỏi)...'
                  : 'KTSBG đang phân tích toán học & thiết kế...'}
              </span>
            </div>
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Quick Starter Chips */}
      {messages.length <= 2 && !isBusy && (
        <div className="px-3.5 pt-2.5 pb-1 bg-white border-t border-slate-100 flex flex-wrap gap-1.5">
          {quickPrompts.map((p, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => void sendMessage(p)}
              className="text-left rounded-lg border border-slate-200 bg-slate-50 hover:border-indigo-400 hover:bg-indigo-50/60 px-2.5 py-1 text-[10.5px] font-medium text-slate-700 hover:text-indigo-900 transition-colors"
            >
              {p}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      <div
        className={`p-3 border-t transition-colors ${
          isDragOver ? 'bg-indigo-50 border-indigo-400' : 'bg-white border-slate-200'
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          if (isTeacher) setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          if (isTeacher && e.dataTransfer?.files?.length) {
            void processChatFiles(e.dataTransfer.files);
          }
        }}
      >
        {!isTeacher ? (
          <button
            type="button"
            onClick={onRequireTeacherLogin}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950 transition-colors"
          >
            <Lock className="h-3.5 w-3.5 text-amber-600" />
            Đăng nhập Giáo viên để trò chuyện cùng KTSBG
          </button>
        ) : (
          <div className="space-y-2">
            {/* Hidden file input for chat attachments */}
            <input
              ref={chatFileInputRef}
              type="file"
              multiple
              accept="image/*,.pdf,.docx,.pptx,.txt,.md"
              className="hidden"
              onChange={(e) => {
                void processChatFiles(e.target.files);
                e.target.value = '';
              }}
            />

            {/* Pending attachments preview strip */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 pl-1 pr-1.5 py-1 text-[10px] text-indigo-950 max-w-full"
                  >
                    {att.previewUrl ? (
                      <img
                        src={att.previewUrl}
                        alt={att.name}
                        className="h-6 w-6 rounded object-cover shrink-0 border border-indigo-200"
                      />
                    ) : (
                      <div className="h-6 w-6 rounded bg-indigo-100 flex items-center justify-center shrink-0">
                        <FileText className="h-3.5 w-3.5 text-indigo-700" />
                      </div>
                    )}
                    <span className="truncate max-w-[125px] font-semibold">{att.name}</span>
                    <span className="text-[9px] text-slate-500 shrink-0">{att.sizeLabel}</span>
                    <button
                      type="button"
                      title="Gỡ tệp"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      className="rounded p-0.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {attachError && (
              <div className="text-[10.5px] font-medium text-rose-600 leading-snug">
                {attachError}
              </div>
            )}

            {isDragOver && (
              <div className="rounded-lg border border-dashed border-indigo-400 bg-indigo-100/60 py-1.5 text-center text-[10.5px] font-bold text-indigo-800">
                Thả tệp hoặc ảnh bài toán vào đây để gửi KTSBG
              </div>
            )}

            <div className="flex items-end gap-1.5">
              <button
                type="button"
                disabled={isBusy || attaching || attachments.length >= 4}
                onClick={() => chatFileInputRef.current?.click()}
                className="h-10 w-9 rounded-xl border border-slate-300 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-400 disabled:opacity-45 text-slate-600 hover:text-indigo-700 flex items-center justify-center shrink-0 transition-colors"
                title="Đính kèm ảnh bài toán, PDF, Word (.docx), PPTX hoặc TXT (hoặc dán ảnh Ctrl+V)"
              >
                {attaching ? (
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                ) : (
                  <Paperclip className="h-4 w-4" />
                )}
              </button>
              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePasteInComposer}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage(input);
                  }
                }}
                placeholder={
                  activeSlide
                    ? `Nhắn KTSBG, dán ảnh (Ctrl+V), đính kèm tệp hoặc chỉnh Slide ${activeSlide.slideNumber}...`
                    : 'Nhắn KTSBG tên bài, dán ảnh (Ctrl+V) hoặc đính kèm tệp...'
                }
                className="flex-1 rounded-xl border border-slate-300 bg-slate-50/60 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none resize-none"
              />
              <button
                type="button"
                disabled={isBusy || attaching || (!input.trim() && attachments.length === 0)}
                onClick={() => void sendMessage(input)}
                className="h-10 w-10 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 text-white flex items-center justify-center shrink-0 transition-colors shadow-xs"
                title="Gửi yêu cầu cho KTSBG (Enter)"
              >
                {isBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </div>
            <p className="text-[9.5px] text-slate-400 flex items-center gap-1 px-0.5">
              <ImageIcon className="h-2.5 w-2.5 shrink-0" />
              Hỗ trợ đính kèm / kéo thả Ảnh, PDF, Word, PPTX, TXT (tối đa 4 tệp) · dán ảnh trực tiếp bằng Ctrl+V
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
