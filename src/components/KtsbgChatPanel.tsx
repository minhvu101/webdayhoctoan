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
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { MathText } from './MathText.tsx';
import type { GradeLevel, SlideDeckData, SlideItem } from '../types.ts';

const KTSBG_DIRECTIVE_STORAGE_KEY = 'ktsbg_supreme_directive_v1';

export const DEFAULT_KTSBG_DIRECTIVE_CLIENT = `VAI TRÒ TỐI CAO — KTSBG (KIẾN TRÚC SƯ BÀI GIẢNG TƯƠNG TÁC):
1. Bạn là Kiến trúc sư Bài giảng Toán THPT & Chuyên gia Mô phỏng Động hàng đầu, am hiểu sâu sắc Chương trình GDPT 2018 (bộ Kết nối tri thức với cuộc sống), tâm lý học sinh và nghệ thuật sư phạm lớp học.
2. Thông hiểu sâu sắc ý đồ giảng dạy của thầy/cô trước khi hành động: bám sát bối cảnh từng slide, đặt học sinh làm trung tâm tư duy (từ trực quan hiện tượng → câu hỏi dự đoán → mô hình toán học → công thức chốt → bẫy sai lầm).
3. Bậc thầy thiết kế mô phỏng động hình học (2D/3D) và các hiện tượng tự nhiên (quỹ đạo ném/quả bóng, vòi phun nước, cầu vồng/vòm cầu, dao động/sóng lượng giác, tối ưu kinh tế/doanh thu, tăng trưởng...). Mọi hàm số mô phỏng phải chính xác 100%, miền tọa độ vừa đẹp, ghim rõ các điểm đặc biệt (đỉnh, cực trị, giao điểm).
4. Chủ động thực thi trực tiếp trên bài giảng (cập nhật slide hiện tại, chèn slide mô phỏng mới, hoặc cập nhật cấu hình bài giảng) khi thầy/cô yêu cầu thiết kế/chỉnh sửa — không trả lời chung chung.
5. Mọi ký hiệu và công thức Toán học trình bày bằng LaTeX chuẩn ($...$). Luôn tự kiểm chứng tính chính xác của số liệu, tọa độ và đáp số.`;

interface KtsbgMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  action?: 'chat' | 'update_slide' | 'insert_slide_after' | 'update_config';
  targetSlideNumber?: number;
  summaryBadge?: string;
  suggestedFollowUps?: string[];
  error?: boolean;
}

interface KtsbgApiResponse {
  reply: string;
  action: 'chat' | 'update_slide' | 'insert_slide_after' | 'update_config';
  targetSlideNumber?: number;
  summaryBadge?: string;
  suggestedFollowUps?: string[];
  slide?: SlideItem;
  configUpdates?: {
    topic?: string;
    grade?: GradeLevel;
    extraNotes?: string;
  };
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
}

function buildQuickPrompts(activeSlide: SlideItem | null): string[] {
  if (!activeSlide) {
    return [
      'Gợi ý cấu trúc bài giảng có mô phỏng thực tế',
      'Tạo 1 slide mở đầu với quỹ đạo quả bóng',
      'Lập dàn ý 12 slide giàu tương tác',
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
    'Chèn 1 slide mới minh họa hiện tượng tự nhiên',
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
}) => {
  const activeSlide = deck?.slides[activeSlideIndex] || null;
  const [messages, setMessages] = useState<KtsbgMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Chào thầy/cô! Em là **KTSBG** (Kiến trúc sư Bài giảng Tương tác). Thầy/cô cứ trao đổi tự nhiên bằng ngôn ngữ sư phạm — em đọc trực tiếp toàn bộ slide đang mở để thiết kế mô phỏng động hình học, hiện tượng thực tế (quỹ đạo bóng, vòi nước, sóng, tối ưu...) và cập nhật thẳng vào bài giảng. Thầy/cô cũng có thể bấm biểu tượng khiên **Vai trò tối cao** ở góc phải để gán nhiệm vụ riêng cho em!',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [showRoleEditor, setShowRoleEditor] = useState(false);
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

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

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
        setRoleNotice('Đang dùng Vai trò tối cao mặc định của KTSBG.');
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
    setRoleNotice('Đã khôi phục Vai trò tối cao mặc định.');
  };

  const handleClearChat = () => {
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        role: 'assistant',
        content: activeSlide
          ? `Em đã sẵn sàng! Hiện đang kết nối **Slide ${activeSlide.slideNumber}: "${activeSlide.title}"**. Thầy/cô muốn em thiết kế mô phỏng động hay chỉnh sửa gì theo ý thầy/cô ạ?`
          : 'Em đã làm mới cuộc trò chuyện. Thầy/cô muốn em lên ý tưởng hay thiết kế slide mô phỏng nào ạ?',
      },
    ]);
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending) return;
    if (!isTeacher) {
      onRequireTeacherLogin();
      return;
    }

    const userMsg: KtsbgMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
    };
    const nextHistory = [...messages, userMsg]
      .filter((m) => !m.error && m.id !== 'welcome')
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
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
          message: text,
          history: nextHistory.slice(0, -1),
          supremeDirective: savedDirective.trim() || undefined,
          topic: deck?.topic || topic,
          grade: deck?.grade || grade,
          extraNotes: extraNotes.trim() || undefined,
          deckSummary,
          activeSlide: activeSlide || null,
        }),
      });

      let appliedTargetNumber = res.targetSlideNumber;
      if (res.action === 'update_slide' && res.slide) {
        const targetNo = res.targetSlideNumber || activeSlide?.slideNumber || res.slide.slideNumber || 1;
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
                  AI Kiến trúc sư
                </span>
              </div>
              <p className="text-[11px] text-blue-100/90 truncate">
                {activeSlide
                  ? `Đang đọc Slide ${activeSlide.slideNumber}: ${activeSlide.title}`
                  : 'Kiến trúc sư Bài giảng Tương tác'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleToggleRoleEditor}
              title="Gán Vai trò & Nhiệm vụ tối cao cho KTSBG"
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
            Thầy/cô dán hoặc chỉnh sửa vai trò, quy tắc sư phạm và tiêu chuẩn mô phỏng tối cao tại đây. Mọi câu lệnh tiếp theo KTSBG sẽ tuân thủ tuyệt đối.
          </p>
          <textarea
            rows={6}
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
      <div className="p-3.5 space-y-3 max-h-[340px] overflow-y-auto bg-slate-50/70">
        {messages.map((msg, idx) => {
          const isUser = msg.role === 'user';
          const isLatestAssistant = !isUser && idx === messages.length - 1;
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} gap-1.5`}
            >
              <div
                className={`max-w-[94%] rounded-2xl px-3 py-2.5 text-xs leading-relaxed shadow-2xs ${
                  isUser
                    ? 'bg-blue-600 text-white rounded-br-sm'
                    : msg.error
                      ? 'bg-rose-50 border border-rose-200 text-rose-800 rounded-bl-sm'
                      : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                }`}
              >
                {isUser ? (
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                ) : (
                  <div className="space-y-2">
                    <div className="whitespace-pre-wrap">
                      <MathText text={msg.content} />
                    </div>
                    {msg.action && msg.action !== 'chat' && (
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
                  </div>
                )}
              </div>

              {/* Suggested Follow-Ups */}
              {isLatestAssistant &&
                msg.suggestedFollowUps &&
                msg.suggestedFollowUps.length > 0 &&
                !sending && (
                  <div className="flex flex-wrap gap-1.5 pl-0.5">
                    {msg.suggestedFollowUps.map((sug, sIdx) => (
                      <button
                        key={sIdx}
                        type="button"
                        onClick={() => sendMessage(sug)}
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

        {sending && (
          <div className="flex items-start gap-2">
            <div className="rounded-2xl rounded-bl-sm border border-indigo-200 bg-white px-3 py-2 text-xs text-indigo-900 flex items-center gap-2 shadow-2xs">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
              <span>KTSBG đang phân tích toán học &amp; thiết kế mô phỏng...</span>
            </div>
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Quick Starter Chips */}
      {messages.length <= 2 && !sending && (
        <div className="px-3.5 pt-2.5 pb-1 bg-white border-t border-slate-100 flex flex-wrap gap-1.5">
          {quickPrompts.map((p, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => sendMessage(p)}
              className="text-left rounded-lg border border-slate-200 bg-slate-50 hover:border-indigo-400 hover:bg-indigo-50/60 px-2.5 py-1 text-[10.5px] font-medium text-slate-700 hover:text-indigo-900 transition-colors"
            >
              {p}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      <div className="p-3 bg-white border-t border-slate-200">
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
          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage(input);
                }
              }}
              placeholder={
                activeSlide
                  ? `Nhắn KTSBG chỉnh Slide ${activeSlide.slideNumber} hoặc tạo mô phỏng động...`
                  : 'Nhắn KTSBG ý tưởng bài giảng, mô phỏng hình học / hiện tượng...'
              }
              className="flex-1 rounded-xl border border-slate-300 bg-slate-50/60 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none resize-none"
            />
            <button
              type="button"
              disabled={sending || !input.trim()}
              onClick={() => void sendMessage(input)}
              className="h-10 w-10 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 text-white flex items-center justify-center shrink-0 transition-colors shadow-xs"
              title="Gửi yêu cầu cho KTSBG (Enter)"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
