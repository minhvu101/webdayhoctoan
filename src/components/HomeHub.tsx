import React, { Suspense, lazy, useState } from 'react';
import { motion, type Variants } from 'motion/react';
import {
  Bot,
  FileText,
  Presentation,
  Library,
  Database,
  ClipboardCheck,
  GraduationCap,
  BookOpenCheck,
  Target,
  TrendingUp,
  Share2,
  Check,
  ArrowRight,
  Trophy,
  NotebookPen,
  Cloud,
  ScanLine,
} from 'lucide-react';
import type { User } from '../types.ts';

const SupabaseSyncModal = lazy(() =>
  import('./SupabaseSyncModal.tsx').then((m) => ({ default: m.SupabaseSyncModal }))
);

export type AppSection =
  | 'home'
  | 'ai-chat'
  | 'lesson-plan'
  | 'slides'
  | 'materials'
  | 'question-bank'
  | 'assignments'
  | 'gradebook'
  | 'homeroom'
  | 'student-progress';

interface HomeHubProps {
  user: User | null;
  onNavigate: (section: AppSection, preferredRole?: 'teacher' | 'student') => void;
  onOpenAuth: (mode: 'login' | 'register', role?: 'teacher' | 'student') => void;
  onOpenOmrGrading?: () => void;
}

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.025,
      delayChildren: 0.01,
    },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.18,
      ease: [0.16, 1, 0.3, 1],
    },
  },
};

const cardHover = {
  y: -3,
  scale: 1.01,
  transition: { duration: 0.16, ease: [0.16, 1, 0.3, 1] as const },
};

const cardTap = {
  scale: 0.985,
  transition: { duration: 0.08 },
};

export const HomeHub: React.FC<HomeHubProps> = ({ user, onNavigate, onOpenAuth, onOpenOmrGrading }) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [supabaseModalOpen, setSupabaseModalOpen] = useState(false);

  const handleCopyInvite = () => {
    navigator.clipboard.writeText(window.location.origin);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2200);
  };

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="visible"
      className="space-y-4"
    >
      {/* PROMINENT SCHOOL SHOWCASE STRIP: Large THPT Bình Long Gate Banner + Bold School Identity */}
      <motion.section
        variants={itemVariants}
        aria-label="Trường THPT Bình Long — TP. Đồng Nai"
        className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch"
      >
        {/* Left 8/12: Full crisp 3.65:1 panoramic school gate & students banner (2.7x wider, >7x larger area) */}
        <div className="xl:col-span-8 relative w-full aspect-[3.65/1] overflow-hidden rounded-2xl border border-cyan-400/50 bg-[#06112E] shadow-[0_14px_38px_-10px_rgba(34,211,238,0.45)] ring-1 ring-amber-300/30">
          <img
            src="/assets/aistudio/Gemini_Generated_Image_ldfzqrldfzqrldfz_10d3ea97.png"
            alt="Trường THPT Bình Long TP. Đồng Nai — Đồng hành cùng thầy cô và các em học sinh trong hành trình chinh phục Toán học"
            className="h-full w-full object-cover object-[center_47%]"
            loading="eager"
            decoding="async"
          />
          <div
            className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/15"
            aria-hidden="true"
          />
        </div>

        {/* Right 4/12: Proud THPT Bình Long Identity Card */}
        <div className="xl:col-span-4 relative overflow-hidden rounded-2xl border border-amber-300/45 bg-gradient-to-br from-[#0D1E52]/92 via-[#1E1452]/90 to-[#39125A]/88 p-4 sm:p-5 backdrop-blur-md shadow-[0_14px_36px_-12px_rgba(251,191,36,0.32)] flex flex-col justify-between gap-3">
          {/* Subtle top-right gold/cyan radiance */}
          <div
            className="pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full bg-amber-300/20 blur-2xl"
            aria-hidden="true"
          />
          <div className="relative space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-cyan-300">
              Kết nối tri thức · Kiến tạo tương lai
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-amber-300 leading-tight drop-shadow-[0_2px_10px_rgba(251,191,36,0.28)]">
              TRƯỜNG THPT BÌNH LONG
            </h1>
            <div className="text-xs sm:text-sm font-bold tracking-[0.14em] text-white/95 uppercase">
              TP. ĐỒNG NAI · MATH THPT BÌNH LONG
            </div>
            <p className="pt-1 text-xs text-slate-200/90 leading-relaxed">
              Không gian dạy và học Toán THPT tích hợp AI dành riêng cho thầy cô và các em học sinh nhà trường.
            </p>
          </div>

          <div className="relative flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
            <span className="text-[11px] font-semibold text-cyan-200">
              Khối 10 · 11 · 12 · Chuẩn GDPT 2018
            </span>
            <button
              type="button"
              onClick={handleCopyInvite}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/40 bg-amber-300/10 px-2.5 py-1 text-[11px] font-bold text-amber-200 hover:bg-amber-300/20 hover:text-white transition-colors whitespace-nowrap shrink-0"
              title="Sao chép đường dẫn web gửi đồng nghiệp & học sinh"
            >
              {copiedLink ? (
                <Check className="h-3.5 w-3.5 text-cyan-300" />
              ) : (
                <Share2 className="h-3.5 w-3.5 text-amber-300" />
              )}
              {copiedLink ? 'Đã chép link trường' : 'Chia sẻ link trường'}
            </button>
          </div>
        </div>
      </motion.section>

      {/* DUAL-ZONE PORTAL: Teacher & Student Cards cleanly aligned below the school banner */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* LEFT COLUMN (7/12): KHU VỰC DÀNH CHO GIÁO VIÊN */}
        <motion.section
          variants={itemVariants}
          className="xl:col-span-7 flex flex-col justify-between space-y-3.5"
        >
          {/* Teacher Zone Header */}
          <div className="px-1 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-amber-300 leading-tight">
                KHU VỰC DÀNH CHO GIÁO VIÊN
              </h2>
              <p className="mt-0.5 text-xs text-slate-300">
                Trợ lý AI đắc lực GDPT 2018 · Bộ Kết nối tri thức
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onOpenOmrGrading && (
                <button
                  type="button"
                  onClick={onOpenOmrGrading}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300/50 bg-rose-500/20 px-3 py-1.5 text-xs font-bold text-rose-100 hover:bg-rose-500/35 hover:border-rose-200 hover:text-white transition-colors whitespace-nowrap shrink-0"
                  title="Chấm phiếu trắc nghiệm bằng ảnh chụp (Khối 10–11 trắng đen & Khối 12 bản màu)"
                >
                  <ScanLine className="h-3.5 w-3.5 text-rose-200" />
                  Chấm phiếu T.N
                </button>
              )}
              <button
                type="button"
                onClick={() => setSupabaseModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25 hover:border-emerald-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
                title="Quản lý kết nối & đồng bộ cơ sở dữ liệu Supabase"
              >
                <Cloud className="h-3.5 w-3.5 text-emerald-300" />
                Dữ liệu Supabase
              </button>
            </div>
          </div>

          {/* 2-Column Compact Grid of 6 Core Teacher Tools */}
          <motion.div
            variants={containerVariants}
            className="grid grid-cols-1 sm:grid-cols-2 gap-3.5"
          >
            {/* 1. AI Trợ Lý Toán Học 24/7 */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('ai-chat')}
              className="group relative text-left rounded-2xl border border-cyan-400/40 bg-gradient-to-br from-[#0F1F4E]/90 via-[#151848]/85 to-[#2A1452]/80 p-4 backdrop-blur-md shadow-[0_8px_28px_-10px_rgba(34,211,238,0.35)] hover:border-amber-300/75 hover:shadow-[0_14px_34px_-10px_rgba(217,70,239,0.45)] transition-[border-color,box-shadow] duration-200"
            >
              <div className="flex items-start gap-3.5">
                <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-cyan-400 via-blue-500 to-purple-600 text-white flex items-center justify-center shrink-0 shadow-[0_0_20px_rgba(34,211,238,0.4)] group-hover:scale-105 transition-transform duration-200">
                  <Bot className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-white text-[15px] group-hover:text-cyan-300 transition-colors">
                      AI Trợ Lý Toán Học 24/7
                    </h2>
                    <ArrowRight className="h-4 w-4 text-cyan-300/70 group-hover:text-amber-300 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    13 vai trò chuyên sâu · STEM, GeoGebra/Desmos, HTML5, Gamification &amp; kiểm định
                  </p>
                </div>
              </div>
            </motion.button>

            {/* 2. Tạo Kế Hoạch Bài Dạy Word */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('lesson-plan')}
              className="group relative text-left rounded-2xl border border-amber-300/35 bg-gradient-to-br from-[#0E1D49]/85 via-[#131943]/85 to-[#211547]/80 p-4 backdrop-blur-md shadow-[0_8px_24px_-12px_rgba(56,189,248,0.3)] hover:border-cyan-300/75 hover:shadow-[0_14px_32px_-10px_rgba(34,211,238,0.38)] transition-[border-color,box-shadow] duration-200"
            >
              <div className="flex items-start gap-3.5">
                <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-sky-400 via-blue-600 to-indigo-700 text-white flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(56,189,248,0.35)] group-hover:scale-105 transition-transform duration-200">
                  <FileText className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-white text-[15px] group-hover:text-amber-300 transition-colors">
                      Tạo Kế Hoạch Bài Dạy
                    </h2>
                    <ArrowRight className="h-4 w-4 text-amber-300/70 group-hover:text-cyan-300 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Xuất Word (.docx) 5512 Kết nối tri thức · Công thức MathType 100%
                  </p>
                </div>
              </div>
            </motion.button>

            {/* 3. Tạo Bài Giảng Tương Tác AI & PPTX */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('slides')}
              className="group relative text-left rounded-2xl border border-purple-400/35 bg-gradient-to-br from-[#121948]/85 via-[#1C144C]/85 to-[#2D1454]/80 p-4 backdrop-blur-md shadow-[0_8px_24px_-12px_rgba(168,85,247,0.35)] hover:border-amber-300/75 hover:shadow-[0_14px_32px_-10px_rgba(245,158,11,0.35)] transition-[border-color,box-shadow] duration-200"
            >
              <div className="flex items-start gap-3.5">
                <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-amber-400 via-orange-500 to-fuchsia-600 text-white flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(245,158,11,0.35)] group-hover:scale-105 transition-transform duration-200">
                  <Presentation className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-white text-[15px] group-hover:text-amber-300 transition-colors">
                      Tạo Bài Giảng Tương Tác AI
                    </h2>
                    <ArrowRight className="h-4 w-4 text-purple-300/70 group-hover:text-amber-300 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Thiết kế slide tương tác 2 chiều 4–50 slide · Xuất PowerPoint (.pptx)
                  </p>
                </div>
              </div>
            </motion.button>

            {/* 4. Kho Bài Giảng Số & Học Liệu */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('materials')}
              className="group relative text-left rounded-2xl border border-amber-400/35 bg-gradient-to-br from-[#0E1C47]/85 via-[#161947]/85 to-[#28164D]/80 p-4 backdrop-blur-md shadow-[0_8px_24px_-12px_rgba(251,191,36,0.28)] hover:border-cyan-300/75 hover:shadow-[0_14px_32px_-10px_rgba(251,191,36,0.35)] transition-[border-color,box-shadow] duration-200"
            >
              <div className="flex items-start gap-3.5">
                <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-amber-300 via-amber-500 to-orange-600 text-slate-950 flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(251,191,36,0.35)] group-hover:scale-105 transition-transform duration-200">
                  <Library className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-white text-[15px] group-hover:text-amber-300 transition-colors">
                      Kho Bài Giảng Số & Học Liệu
                    </h2>
                    <ArrowRight className="h-4 w-4 text-amber-300/70 group-hover:text-cyan-300 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Tự động phân loại học liệu · Sao lưu & dọn dẹp dữ liệu cũ nhanh gọn
                  </p>
                </div>
              </div>
            </motion.button>

            {/* 5. Ngân Hàng Câu Hỏi & Đề Thi */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('question-bank')}
              className="group relative text-left rounded-2xl border border-cyan-400/35 bg-gradient-to-br from-[#0D1E4D]/85 via-[#17174A]/85 to-[#2D1454]/80 p-4 backdrop-blur-md shadow-[0_8px_24px_-12px_rgba(34,211,238,0.3)] hover:border-fuchsia-400/75 hover:shadow-[0_14px_32px_-10px_rgba(217,70,239,0.4)] transition-[border-color,box-shadow] duration-200"
            >
              <div className="flex items-start gap-3.5">
                <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-purple-500 via-fuchsia-500 to-cyan-400 text-white flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(168,85,247,0.4)] group-hover:scale-105 transition-transform duration-200">
                  <Database className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-white text-[15px] group-hover:text-cyan-300 transition-colors">
                      Ngân Hàng Câu Hỏi & Đề Thi
                    </h2>
                    <ArrowRight className="h-4 w-4 text-cyan-300/70 group-hover:text-fuchsia-300 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Số hóa đề THPT · Sinh đề ma trận &amp; Trộn nhiều mã đề kèm đáp án
                  </p>
                </div>
              </div>
            </motion.button>

            {/* 6. Giao & Chấm Bài Tập */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('assignments')}
              className="group relative text-left rounded-2xl border border-fuchsia-400/30 bg-gradient-to-br from-[#101D4B]/85 via-[#18174A]/85 to-[#29144E]/80 p-4 backdrop-blur-md shadow-[0_8px_24px_-12px_rgba(217,70,239,0.28)] hover:border-cyan-300/75 hover:shadow-[0_14px_32px_-10px_rgba(34,211,238,0.36)] transition-[border-color,box-shadow] duration-200"
            >
              <div className="flex items-start gap-3.5">
                <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-cyan-400 via-teal-500 to-emerald-500 text-white flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(20,184,166,0.35)] group-hover:scale-105 transition-transform duration-200">
                  <ClipboardCheck className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-white text-[15px] group-hover:text-cyan-300 transition-colors">
                      Giao & Chấm Bài Tập
                    </h2>
                    <ArrowRight className="h-4 w-4 text-fuchsia-300/70 group-hover:text-cyan-300 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Tự động chấm trắc nghiệm · Chấm tự luận & theo dõi tiến độ lớp
                  </p>
                </div>
              </div>
            </motion.button>
          </motion.div>

          {/* Bottom Row (7 & 8): Sổ Điểm GVBM + Quản Lý Lớp Chủ Nhiệm — Symmetrical 2-Column Featured Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* 7. Sổ Điểm GVBM (AI tự viết nhận xét theo điểm) */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('gradebook', 'teacher')}
              className="group relative text-left rounded-2xl border border-emerald-400/45 bg-gradient-to-br from-[#0B234A]/92 via-[#132556]/90 to-[#1B1D57]/88 p-4 backdrop-blur-md shadow-[0_10px_28px_-12px_rgba(16,185,129,0.42)] hover:border-amber-300/80 hover:shadow-[0_14px_34px_-10px_rgba(34,211,238,0.45)] transition-[border-color,box-shadow] duration-200"
            >
              <div className="flex items-start gap-3.5">
                <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-emerald-400 via-cyan-500 to-blue-600 text-white flex items-center justify-center shrink-0 shadow-[0_0_20px_rgba(16,185,129,0.4)] group-hover:scale-105 transition-transform duration-200">
                  <NotebookPen className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-white text-[15px] group-hover:text-emerald-300 transition-colors">
                      Sổ Điểm GVBM
                    </h2>
                    <ArrowRight className="h-4 w-4 text-emerald-300/80 group-hover:text-amber-300 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Nhập đủ điểm thành phần → AI tự viết nhận xét từng học sinh · Xuất Excel
                  </p>
                </div>
              </div>
            </motion.button>

            {/* 8. Quản Lý Lớp Chủ Nhiệm */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('homeroom', 'teacher')}
              className="group relative text-left rounded-2xl border border-amber-300/45 bg-gradient-to-br from-[#0F1E4E]/90 via-[#251555]/90 to-[#3B1358]/85 p-4 backdrop-blur-md shadow-[0_10px_28px_-12px_rgba(217,70,239,0.42)] hover:border-cyan-300/80 hover:shadow-[0_14px_34px_-10px_rgba(217,70,239,0.48)] transition-[border-color,box-shadow] duration-200"
            >
              <div className="flex items-start gap-3.5">
                <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-amber-300 via-fuchsia-500 to-purple-600 text-white flex items-center justify-center shrink-0 shadow-[0_0_20px_rgba(251,191,36,0.35)] group-hover:scale-105 transition-transform duration-200">
                  <GraduationCap className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-white text-[15px] group-hover:text-amber-300 transition-colors">
                      Quản Lý Lớp Chủ Nhiệm
                    </h2>
                    <ArrowRight className="h-4 w-4 text-amber-300/80 group-hover:text-cyan-300 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Học lực · Hạnh kiểm Thông tư 22 · Đồng bộ 100% Excel vnEdu
                  </p>
                </div>
              </div>
            </motion.button>
          </div>
        </motion.section>

        {/* RIGHT COLUMN (5/12): KHU VỰC DÀNH CHO HỌC SINH */}
        <motion.section
          variants={itemVariants}
          className="xl:col-span-5 flex flex-col justify-between space-y-3.5"
        >
          {/* Student Zone Header */}
          <div className="px-1">
            <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-amber-300 leading-tight">
              KHU VỰC DÀNH CHO HỌC SINH
            </h2>
            <p className="mt-0.5 text-xs text-slate-300">
              Tự học thông minh &amp; Bứt phá điểm số Toán THPT
            </p>
          </div>

          {/* 2x2 Compact Luminous Student Cards (Inspired by Reference Mockup) */}
          <motion.div
            variants={containerVariants}
            className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 flex-1"
          >
            {/* Student 1: Kho Bài Giảng & Tự Học + 3D Geometry Cone Accent */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('materials', 'student')}
              className="group relative text-left rounded-2xl border border-purple-400/35 bg-gradient-to-br from-[#13184B]/85 via-[#1E1552]/85 to-[#311358]/80 p-3.5 backdrop-blur-md shadow-[0_8px_24px_-12px_rgba(124,58,237,0.4)] hover:border-cyan-300/75 transition-[border-color,box-shadow] duration-200 flex flex-col justify-between min-h-[146px]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-bold text-white text-[15px] leading-snug group-hover:text-cyan-300 transition-colors">
                    Kho Bài Giảng &amp; Tự Học
                  </h3>
                  <div className="h-9 w-9 rounded-lg bg-cyan-400/15 border border-cyan-400/30 text-cyan-300 flex items-center justify-center shrink-0">
                    <BookOpenCheck className="h-5 w-5" />
                  </div>
                </div>
                <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                  Bài giảng số, học liệu tự học chuẩn Kết nối tri thức Khối 10 · 11 · 12
                </p>
              </div>

              {/* Mini 3D geometric pyramid SVG visual like mockup */}
              <div className="mt-2.5 flex items-end justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-300 group-hover:text-amber-300 transition-colors">
                  Vào học ngay <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                </span>
                <svg className="h-10 w-12 shrink-0 opacity-90" viewBox="0 0 64 48" fill="none" aria-hidden="true">
                  <polygon points="32,4 8,38 56,38" stroke="#22D3EE" strokeWidth="1.4" fill="rgba(34,211,238,0.12)" />
                  <ellipse cx="32" cy="38" rx="24" ry="5" stroke="#FBBF24" strokeWidth="1.2" fill="rgba(251,191,36,0.08)" />
                  <line x1="32" y1="4" x2="32" y2="38" stroke="#F472B6" strokeWidth="1.1" strokeDasharray="2.5 2.5" />
                </svg>
              </div>
            </motion.button>

            {/* Student 2: Luyện Tập Trắc Nghiệm */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('question-bank', 'student')}
              className="group relative text-left rounded-2xl border border-fuchsia-400/35 bg-gradient-to-br from-[#19154D]/85 via-[#281458]/85 to-[#3D145E]/80 p-3.5 backdrop-blur-md shadow-[0_8px_24px_-12px_rgba(217,70,239,0.38)] hover:border-amber-300/75 transition-[border-color,box-shadow] duration-200 flex flex-col justify-between min-h-[146px]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-bold text-white text-[15px] leading-snug group-hover:text-amber-300 transition-colors">
                    Luyện Tập Trắc Nghiệm
                  </h3>
                  <div className="h-9 w-9 rounded-lg bg-fuchsia-500/20 border border-fuchsia-400/35 text-fuchsia-300 flex items-center justify-center shrink-0">
                    <Target className="h-5 w-5" />
                  </div>
                </div>
                <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                  Hàng loạt câu hỏi phân hóa 4 mức độ &amp; đề thi thử chấm điểm ngay
                </p>
              </div>

              <div className="mt-2.5">
                <span className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-amber-400 px-3.5 py-1.5 text-xs font-extrabold text-white shadow-sm group-hover:brightness-110 transition-all">
                  Luyện đề ngay <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </motion.button>

            {/* Student 3: Đấu Trường / Bài Tập & Đề Thi Thử */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('assignments', 'student')}
              className="group relative text-left rounded-2xl border border-cyan-400/35 bg-gradient-to-br from-[#101C4C]/85 via-[#1C164F]/85 to-[#2E1457]/80 p-3.5 backdrop-blur-md shadow-[0_8px_24px_-12px_rgba(34,211,238,0.32)] hover:border-amber-300/75 transition-[border-color,box-shadow] duration-200 flex flex-col justify-between min-h-[146px]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-bold text-white text-[15px] leading-snug group-hover:text-cyan-300 transition-colors">
                    Bài Tập &amp; Đấu Trường Đề
                  </h3>
                  <div className="h-9 w-9 rounded-lg bg-amber-400/15 border border-amber-300/35 text-amber-300 flex items-center justify-center shrink-0">
                    <Trophy className="h-5 w-5" />
                  </div>
                </div>
                <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                  Làm bài tập giáo viên giao, chấm trắc nghiệm tức thì &amp; nộp tự luận
                </p>
              </div>

              <div className="mt-2.5">
                <span className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-500 via-purple-500 to-amber-400 px-3.5 py-1.5 text-xs font-extrabold text-white shadow-sm group-hover:brightness-110 transition-all">
                  Vào làm bài <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </motion.button>

            {/* Student 4: Xem Điểm & Kết Quả Rèn Luyện + 5-Color Bar Chart */}
            <motion.button
              variants={itemVariants}
              whileHover={cardHover}
              whileTap={cardTap}
              type="button"
              onClick={() => onNavigate('student-progress', 'student')}
              className="group relative text-left rounded-2xl border border-amber-300/35 bg-gradient-to-br from-[#16154D]/85 via-[#251355]/85 to-[#3A135B]/80 p-3.5 backdrop-blur-md shadow-[0_8px_24px_-12px_rgba(251,191,36,0.3)] hover:border-cyan-300/75 transition-[border-color,box-shadow] duration-200 flex flex-col justify-between min-h-[146px]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-bold text-white text-[15px] leading-snug group-hover:text-amber-300 transition-colors">
                    Xem Điểm &amp; Kết Quả Rèn Luyện
                  </h3>
                  <div className="h-9 w-9 rounded-lg bg-purple-400/20 border border-purple-300/35 text-amber-300 flex items-center justify-center shrink-0">
                    <TrendingUp className="h-5 w-5" />
                  </div>
                </div>
                <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                  Biểu đồ tiến bộ cá nhân, lịch sử thi thử &amp; lời phê của giáo viên
                </p>
              </div>

              {/* Luminous 5-color progress bar graphic like mockup */}
              <div className="mt-2.5 flex items-end justify-between gap-2">
                <div className="flex items-end gap-1.5 h-7" aria-hidden="true">
                  <div className="w-2.5 h-3 rounded-t bg-cyan-400 origin-bottom transition-transform duration-200 group-hover:scale-y-125" />
                  <div className="w-2.5 h-4.5 rounded-t bg-blue-400 origin-bottom transition-transform duration-200 delay-75 group-hover:scale-y-115" />
                  <div className="w-2.5 h-5.5 rounded-t bg-purple-400 origin-bottom transition-transform duration-200 delay-100 group-hover:scale-y-125" />
                  <div className="w-2.5 h-4.5 rounded-t bg-fuchsia-400 origin-bottom transition-transform duration-200 delay-150 group-hover:scale-y-130" />
                  <div className="w-2.5 h-6 rounded-t bg-amber-300 origin-bottom transition-transform duration-200 delay-150 group-hover:scale-y-115" />
                  <div className="w-2.5 h-7 rounded-t bg-gradient-to-t from-amber-400 to-cyan-300 origin-bottom transition-transform duration-200 delay-200 group-hover:scale-y-120" />
                </div>
                <span className="text-xs font-semibold text-amber-300 group-hover:text-cyan-300 transition-colors whitespace-nowrap">
                  {user ? 'Xem điểm →' : 'Đăng ký →'}
                </span>
              </div>
            </motion.button>
          </motion.div>

          {/* Compact Student AI Quick Action + Invite Share Bar */}
          <motion.div
            variants={itemVariants}
            className="rounded-2xl border border-cyan-400/30 bg-gradient-to-r from-[#0E1B47]/90 via-[#1D154E]/90 to-[#2E1356]/85 p-4 backdrop-blur-md flex flex-wrap items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="text-sm font-bold text-white">Cần hỏi bài Toán hoặc mời lớp?</div>
              <div className="text-xs text-slate-300 mt-0.5">
                Hỏi Gia sư AI 24/7 bằng chữ/ảnh chụp hoặc gửi link cho đồng nghiệp &amp; học sinh
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyInvite}
                className="inline-flex items-center gap-1.5 rounded-xl border border-purple-400/40 bg-white/10 px-3 py-2 text-xs font-semibold text-slate-100 hover:border-cyan-300 hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0"
                title="Sao chép đường dẫn web gửi đồng nghiệp & học sinh"
              >
                {copiedLink ? (
                  <Check className="h-3.5 w-3.5 text-cyan-300" />
                ) : (
                  <Share2 className="h-3.5 w-3.5 text-amber-300" />
                )}
                {copiedLink ? 'Đã chép link' : 'Chép link'}
              </button>
              <motion.button
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={() => onNavigate('ai-chat')}
                className="rounded-xl bg-gradient-to-r from-cyan-400 to-purple-500 px-3.5 py-2 text-xs font-extrabold text-white shadow-[0_0_16px_rgba(34,211,238,0.35)] hover:brightness-110 transition-all whitespace-nowrap shrink-0"
              >
                Hỏi AI 24/7
              </motion.button>
            </div>
          </motion.div>
        </motion.section>
      </div>
      {supabaseModalOpen && (
        <Suspense fallback={null}>
          <SupabaseSyncModal
            isOpen={supabaseModalOpen}
            user={user}
            onClose={() => setSupabaseModalOpen(false)}
            onOpenAuth={onOpenAuth}
          />
        </Suspense>
      )}
    </motion.div>
  );
};
