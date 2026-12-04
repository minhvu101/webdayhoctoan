import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  ImagePlus,
  Trash2,
  Bot,
  User as UserIcon,
  Loader2,
  Award,
  SlidersHorizontal,
  Plus,
  RotateCcw,
  X,
  Check,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { MathText } from './MathText.tsx';
import { useToast } from './ToastProvider.tsx';
import type { AIPersonaConfig, User } from '../types.ts';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  imagePreview?: string;
}

interface AIAssistantViewProps {
  user: User | null;
}

const PRESETS_TEACHER = [
  'Thiết kế hoạt động dạy học STEM & khám phá thực tiễn Toán 12 (Kết nối tri thức) kèm ý tưởng mô phỏng GeoGebra/Desmos đồ thị động.',
  'Thiết kế 1 chuyên đề kiểm tra Toán 12 theo cấu trúc đề thi Tốt nghiệp THPT mới gồm: 2 câu Trắc nghiệm nhiều lựa chọn, 1 câu Đúng/Sai (4 ý a,b,c,d) và 1 câu Trả lời ngắn.',
  'Viết đoạn mã HTML5 + CSS3 + JavaScript gọn nhẹ mô phỏng tương tác trực quan đồ thị hàm bậc ba $y = ax^3 + bx^2 + cx + d$ có thanh trượt thay đổi tham số.',
  'Thiết kế trò chơi hóa (Gamification) 15 phút ôn tập Nguyên hàm – Tích phân và kiểm định chéo tính chính xác của bộ 4 câu hỏi mẫu.',
];

const PRESETS_STUDENT = [
  'Giải chi tiết và chỉ ra mẹo làm nhanh bài toán: Tính $I = \\int_0^1 x e^{x^2}\\,dx$.',
  'Cho em 1 câu Đúng/Sai (4 ý a,b,c,d) chuẩn đề Tốt nghiệp THPT mới về Tính đơn điệu hàm số lớp 12 để em tự luyện rồi chấm giúp em.',
  'Hướng dẫn em giải 1 bài toán thực tế STEM ứng dụng Tích phân tính diện tích / thể tích theo sách Kết nối tri thức.',
];

export const AIAssistantView: React.FC<AIAssistantViewProps> = ({ user }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'model',
      text:
        user?.role === 'teacher'
          ? 'Xin chào Quý thầy/cô Trường THPT Bình Long! Tôi đang vận hành theo **Hồ sơ 13 Vai trò Chuyên sâu** (Chuyên gia GDPT 2018 · Sư phạm Toán THPT · Giáo sư Toán học · E-learning & PPTX tương tác · KHBD 5512 Kết nối tri thức chuẩn MathType · Bài toán thực tế & STEM · Cấu trúc đề Tốt nghiệp THPT mới · GeoGebra/Desmos động · Lập trình bài giảng HTML5/CSS3/JS · Gamification & Cá nhân hóa · Kiểm định chính xác Toán học). Thầy/cô muốn tôi hỗ trợ nội dung nào hôm nay?'
          : 'Chào bạn! Mình là Trợ lý AI Toán học THPT Bình Long 24/7 theo chương trình GDPT 2018 (Kết nối tri thức). Bạn có thể gõ đề bài, luyện dạng đề Tốt nghiệp THPT mới (Nhiều lựa chọn, Đúng/Sai, Trả lời ngắn) hoặc tải ảnh bài tập lên để mình hướng dẫn từng bước nhé!',
    },
  ]);
  const [input, setInput] = useState('');
  const [imageBase64, setImageBase64] = useState<string | undefined>();
  const [imageMime, setImageMime] = useState<string | undefined>();
  const [imagePreview, setImagePreview] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  // Master AI Persona state
  const [persona, setPersona] = useState<AIPersonaConfig | null>(null);
  const [showPersonaModal, setShowPersonaModal] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftTextbook, setDraftTextbook] = useState('');
  const [draftRoles, setDraftRoles] = useState<string[]>([]);
  const [newRoleInput, setNewRoleInput] = useState('');
  const [draftStandards, setDraftStandards] = useState('');
  const [savingPersona, setSavingPersona] = useState(false);
  const [personaError, setPersonaError] = useState('');

  const { showToast } = useToast();
  const isTeacher = user?.role === 'teacher';
  const presets = isTeacher ? PRESETS_TEACHER : PRESETS_STUDENT;

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ persona: AIPersonaConfig }>('/api/ai/persona')
      .then((res) => {
        if (!cancelled) setPersona(res.persona);
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openPersonaModal = () => {
    if (!persona) return;
    setDraftTitle(persona.title);
    setDraftTextbook(persona.defaultTextbook);
    setDraftRoles([...persona.roles]);
    setDraftStandards(persona.customStandards);
    setNewRoleInput('');
    setPersonaError('');
    setShowPersonaModal(true);
  };

  const handleSavePersona = async () => {
    const cleaned = draftRoles.map((r) => r.trim()).filter(Boolean);
    if (cleaned.length === 0) {
      setPersonaError('Vui lòng giữ ít nhất 1 vai trò chuyên sâu cho AI.');
      return;
    }
    setSavingPersona(true);
    setPersonaError('');
    try {
      const res = await apiFetch<{ persona: AIPersonaConfig }>('/api/ai/persona', {
        method: 'PUT',
        body: JSON.stringify({
          title: draftTitle.trim(),
          defaultTextbook: draftTextbook.trim(),
          roles: cleaned,
          customStandards: draftStandards.trim(),
        }),
      });
      setPersona(res.persona);
      setShowPersonaModal(false);
      showToast({
        variant: 'success',
        title: 'Đã cập nhật Vai trò chuyên sâu AI',
        description: `Áp dụng ngay ${res.persona.roles.length} vai trò chuyên môn cho toàn bộ công cụ AI (Hỏi đáp, KHBD Word, Slide PPTX, Ngân hàng đề & Học liệu số).`,
      });
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : 'Không thể lưu hồ sơ vai trò AI.');
    } finally {
      setSavingPersona(false);
    }
  };

  const handleResetPersona = async () => {
    setSavingPersona(true);
    setPersonaError('');
    try {
      const res = await apiFetch<{ persona: AIPersonaConfig }>('/api/ai/persona/reset', {
        method: 'POST',
      });
      setPersona(res.persona);
      setDraftTitle(res.persona.title);
      setDraftTextbook(res.persona.defaultTextbook);
      setDraftRoles([...res.persona.roles]);
      setDraftStandards(res.persona.customStandards);
      showToast({
        variant: 'info',
        title: 'Đã khôi phục 13 vai trò chuẩn',
        description: 'AI đã quay về đầy đủ bộ 13 vai trò chuyên gia Toán học, STEM, GeoGebra/Desmos, HTML5, Gamification & Kiểm định mặc định của thầy.',
      });
    } catch (err) {
      setPersonaError(err instanceof Error ? err.message : 'Không thể khôi phục mặc định.');
    } finally {
      setSavingPersona(false);
    }
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const [meta, b64] = result.split(',');
      const mimeMatch = meta.match(/data:(.*);base64/);
      setImagePreview(result);
      setImageBase64(b64);
      setImageMime(mimeMatch?.[1] || 'image/png');
    };
    reader.readAsDataURL(file);
  };

  const sendMessage = async (customPrompt?: string) => {
    const text = (customPrompt ?? input).trim();
    if (!text && !imageBase64) return;
    setError('');

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: text || 'Hãy đọc và giải bài toán trong ảnh này.',
      imagePreview,
    };

    const currentHistory = messages.map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, userMsg]);
    if (!customPrompt) setInput('');
    const sentB64 = imageBase64;
    const sentMime = imageMime;
    setImageBase64(undefined);
    setImageMime(undefined);
    setImagePreview(undefined);

    setLoading(true);
    try {
      const res = await apiFetch<{ reply: string }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          history: currentHistory,
          message: userMsg.text,
          imageBase64: sentB64,
          imageMimeType: sentMime,
        }),
      });
      setMessages((prev) => [
        ...prev,
        { id: `m_${Date.now()}`, role: 'model', text: res.reply },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi kết nối AI.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left sidebar: Master AI Persona + quick presets */}
      <aside className="lg:col-span-4 space-y-4 h-fit">
        <div className="rounded-2xl border border-blue-200/80 bg-white p-5 shadow-sm space-y-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">AI Trợ Lý Toán Học 24/7</h1>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Vận hành theo hệ thống 13 vai trò chuyên gia Toán THPT (GDPT 2018 · Kết nối tri thức · STEM · GeoGebra/Desmos · HTML5/JS · Gamification · Kiểm định chính xác).
            </p>
          </div>

          {persona && (
            <div className="pt-3 border-t border-blue-100 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Award className="h-4 w-4 text-blue-600 shrink-0" />
                  <span>Vai trò chuyên sâu ({persona.roles.length})</span>
                </div>
                {user?.role !== 'student' && (
                  <button
                    type="button"
                    onClick={openPersonaModal}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    {isTeacher ? 'Xem & Tùy chỉnh' : 'Xem hồ sơ'}
                  </button>
                )}
              </div>

              <div className="text-[11px] text-slate-500">
                Áp dụng đồng bộ · SGK: <strong className="text-slate-700">{persona.defaultTextbook}</strong>
              </div>

              <ul className="space-y-1.5 text-xs text-slate-700">
                {persona.roles.slice(0, 4).map((role, idx) => (
                  <li key={idx} className="leading-snug line-clamp-2">
                    <span className="font-semibold text-blue-700 mr-1.5 tabular-nums">
                      0{idx + 1}.
                    </span>
                    {role}
                  </li>
                ))}
              </ul>

              {persona.roles.length > 4 && (
                <button
                  type="button"
                  onClick={openPersonaModal}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  Xem đầy đủ tất cả {persona.roles.length} vai trò chuyên gia →
                </button>
              )}
            </div>
          )}

          <div className="pt-3 border-t border-blue-100 space-y-2.5">
            <div className="text-xs font-bold text-blue-700">Gợi ý câu hỏi nhanh</div>
            {presets.map((p, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => sendMessage(p)}
                disabled={loading}
                className="w-full text-left rounded-xl border border-blue-100 bg-blue-50/60 p-3 text-xs text-slate-700 hover:border-blue-300 hover:bg-blue-50 transition-colors"
              >
                <MathText text={p} />
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* Main chat thread */}
      <section className="lg:col-span-8 rounded-2xl border border-blue-200/80 bg-white shadow-sm flex flex-col h-[74vh] min-h-[540px] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-blue-100 bg-gradient-to-r from-[#0B3B9E] via-[#1D4ED8] to-[#2563EB] text-white">
          <div className="flex items-center gap-2.5">
            <Bot className="h-5 w-5 text-amber-300" />
            <span className="font-bold text-sm">Phòng Hỏi Đáp Toán Học AI</span>
          </div>
          <button
            type="button"
            onClick={() => setMessages(messages.slice(0, 1))}
            className="flex items-center gap-1 text-xs text-blue-100 hover:text-white transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Làm mới hội thoại
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50/40">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.role === 'model' && (
                <div className="h-8 w-8 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0 text-blue-700 mt-0.5">
                  <Bot className="h-4 w-4" />
                </div>
              )}
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm shadow-xs ${
                  msg.role === 'user'
                    ? 'bg-blue-600 text-white'
                    : 'bg-white border border-slate-200 text-slate-800'
                }`}
              >
                {msg.imagePreview && (
                  <img
                    src={msg.imagePreview}
                    alt="Ảnh bài toán tải lên"
                    referrerPolicy="no-referrer"
                    className="mb-2.5 max-h-56 rounded-xl border border-slate-200 object-contain"
                  />
                )}
                <MathText text={msg.text} />
              </div>
              {msg.role === 'user' && (
                <div className="h-8 w-8 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center shrink-0 text-amber-800 mt-0.5">
                  <UserIcon className="h-4 w-4" />
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-2.5 text-sm text-blue-700 font-medium">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>AI đang phân tích bài toán và soạn lời giải...</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
              {error}
            </div>
          )}
        </div>

        {/* Input dock */}
        <div className="p-4 border-t border-blue-100 bg-white space-y-2.5">
          {imagePreview && (
            <div className="flex items-center gap-3 rounded-xl border border-blue-100 bg-blue-50/50 p-2">
              <img
                src={imagePreview}
                alt="Xem trước ảnh"
                referrerPolicy="no-referrer"
                className="h-12 w-12 rounded-lg object-cover border border-blue-200"
              />
              <span className="text-xs text-slate-700 flex-1 truncate">Đã đính kèm ảnh đề toán</span>
              <button
                type="button"
                onClick={() => {
                  setImagePreview(undefined);
                  setImageBase64(undefined);
                }}
                className="text-xs text-rose-600 hover:text-rose-700 font-semibold px-2 py-1"
              >
                Xóa ảnh
              </button>
            </div>
          )}

          <div className="flex items-end gap-2.5">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              onChange={handleImagePick}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              title="Tải ảnh đề toán"
              className="h-11 w-11 rounded-xl border border-slate-300 bg-white flex items-center justify-center text-slate-600 hover:border-blue-500 hover:text-blue-700 transition-colors shrink-0"
            >
              <ImagePlus className="h-5 w-5" />
            </button>

            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              placeholder="Nhập đề toán, yêu cầu bài toán thực tế hoặc đề Tốt nghiệp THPT mới (hỗ trợ LaTeX như $y = x^3 - 3x$)..."
              className="flex-1 resize-none rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
            />

            <button
              type="button"
              disabled={loading || (!input.trim() && !imageBase64)}
              onClick={() => sendMessage()}
              className="h-11 px-4 rounded-xl bg-blue-600 font-bold text-sm text-white hover:bg-blue-700 transition-colors disabled:opacity-40 flex items-center gap-1.5 shrink-0"
            >
              <Send className="h-4 w-4" />
              Gửi
            </button>
          </div>
        </div>
      </section>

      {/* Master AI Persona Modal */}
      {showPersonaModal && persona && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-blue-200 bg-white shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Award className="h-5 w-5 text-blue-600 shrink-0" />
                  Hồ Sơ Vai Trò Chuyên Sâu Của AI
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Mọi tính năng AI trên hệ thống (Hỏi đáp 24/7, Soạn KHBD Word 5512, Tạo Slide PPTX, Sinh câu hỏi & Ma trận đề, Biên tập học liệu số) đều tự động tuân thủ bộ vai trò này.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPersonaModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              {personaError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
                  {personaError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Danh xưng hệ thống AI
                  </label>
                  <input
                    type="text"
                    disabled={!isTeacher}
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Bộ sách giáo khoa ưu tiên
                  </label>
                  <input
                    type="text"
                    disabled={!isTeacher}
                    value={draftTextbook}
                    onChange={(e) => setDraftTextbook(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    Danh sách vai trò chuyên sâu ({draftRoles.length})
                  </label>
                  <span className="text-[11px] text-slate-500">
                    Tối đa 25 vai trò chuyên môn
                  </span>
                </div>

                <div className="space-y-2">
                  {draftRoles.map((roleText, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <span className="mt-2 w-6 text-xs font-bold text-blue-700 tabular-nums shrink-0">
                        {String(idx + 1).padStart(2, '0')}.
                      </span>
                      <textarea
                        rows={2}
                        disabled={!isTeacher}
                        value={roleText}
                        onChange={(e) => {
                          const next = [...draftRoles];
                          next[idx] = e.target.value;
                          setDraftRoles(next);
                        }}
                        className="flex-1 resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 leading-relaxed focus:border-blue-500 focus:outline-none disabled:bg-slate-50"
                      />
                      {isTeacher && (
                        <button
                          type="button"
                          onClick={() => setDraftRoles(draftRoles.filter((_, i) => i !== idx))}
                          className="mt-1.5 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 shrink-0"
                          title="Xóa vai trò này"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {isTeacher && draftRoles.length < 25 && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={newRoleInput}
                      onChange={(e) => setNewRoleInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newRoleInput.trim()) {
                          e.preventDefault();
                          setDraftRoles([...draftRoles, newRoleInput.trim()]);
                          setNewRoleInput('');
                        }
                      }}
                      placeholder="Thêm vai trò chuyên sâu mới cho AI..."
                      className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={!newRoleInput.trim()}
                      onClick={() => {
                        if (!newRoleInput.trim()) return;
                        setDraftRoles([...draftRoles, newRoleInput.trim()]);
                        setNewRoleInput('');
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Thêm vai trò
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Quy chuẩn bắt buộc về công thức Toán, trình bày & sư phạm
                </label>
                <textarea
                  rows={3}
                  disabled={!isTeacher}
                  value={draftStandards}
                  onChange={(e) => setDraftStandards(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 leading-relaxed focus:border-blue-500 focus:outline-none disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
              {isTeacher ? (
                <button
                  type="button"
                  disabled={savingPersona}
                  onClick={handleResetPersona}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-700 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Khôi phục 13 vai trò gốc
                </button>
              ) : (
                <span className="text-xs text-slate-500">
                  Đăng nhập tài khoản Giáo viên để tùy chỉnh hồ sơ vai trò AI.
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowPersonaModal(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Đóng
                </button>
                {isTeacher && (
                  <button
                    type="button"
                    disabled={savingPersona}
                    onClick={handleSavePersona}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {savingPersona ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    Lưu vai trò AI
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

