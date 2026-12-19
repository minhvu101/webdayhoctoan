import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { ArrowLeft, LogOut, Menu, X } from 'lucide-react';
import { MotionConfig, motion } from 'motion/react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { apiFetch, registerAuthRefreshHandler, setAuthToken } from './lib/api.ts';
import { auth, isAuthFlowInProgress } from './lib/firebase.ts';
import {
  createFirestoreUserProfile,
  getFirestoreUserProfile,
  updateFirestoreUserProfile,
} from './lib/firestoreStore.ts';
import {
  getRegisteredProfileHint,
  saveRegisteredProfileHint,
} from './lib/registeredProfileCache.ts';
import { MathBackdrop } from './components/MathBackdrop.tsx';
import { ToastProvider } from './components/ToastProvider.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { HomeHub, type AppSection } from './components/HomeHub.tsx';
import type { PendingGoogleProfile } from './components/AuthModal.tsx';
import type { User } from './types.ts';

function isDynamicImportError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('Unable to preload CSS')
  );
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
  moduleKey: string
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    const delays = [350, 900];
    let lastError: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        const mod = await loader();
        try {
          sessionStorage.removeItem(`chunk_reload_${moduleKey}`);
        } catch {
          // ignore storage access issues
        }
        return mod;
      } catch (err) {
        lastError = err;
        if (!isDynamicImportError(err) || attempt === delays.length) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      }
    }

    if (isDynamicImportError(lastError)) {
      try {
        const reloadFlag = `chunk_reload_${moduleKey}`;
        const lastReload = Number(sessionStorage.getItem(reloadFlag) || '0');
        if (!lastReload || Date.now() - lastReload > 15000) {
          sessionStorage.setItem(reloadFlag, String(Date.now()));
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
      } catch {
        // ignore storage access issues
      }
    }
    throw lastError;
  });
}

const AuthModal = lazyWithRetry(
  () => import('./components/AuthModal.tsx').then((m) => ({ default: m.AuthModal })),
  'AuthModal'
);
const AIAssistantView = lazyWithRetry(
  () => import('./components/AIAssistantView.tsx').then((m) => ({ default: m.AIAssistantView })),
  'AIAssistantView'
);
const LessonPlanStudio = lazyWithRetry(
  () => import('./components/LessonPlanStudio.tsx').then((m) => ({ default: m.LessonPlanStudio })),
  'LessonPlanStudio'
);
const SlideStudio = lazyWithRetry(
  () => import('./components/SlideStudio.tsx').then((m) => ({ default: m.SlideStudio })),
  'SlideStudio'
);
const MaterialsView = lazyWithRetry(
  () => import('./components/MaterialsView.tsx').then((m) => ({ default: m.MaterialsView })),
  'MaterialsView'
);
const QuestionBankExamsView = lazyWithRetry(
  () =>
    import('./components/QuestionBankExamsView.tsx').then((m) => ({
      default: m.QuestionBankExamsView,
    })),
  'QuestionBankExamsView'
);
const AssignmentsView = lazyWithRetry(
  () => import('./components/AssignmentsView.tsx').then((m) => ({ default: m.AssignmentsView })),
  'AssignmentsView'
);
const HomeroomView = lazyWithRetry(
  () => import('./components/HomeroomView.tsx').then((m) => ({ default: m.HomeroomView })),
  'HomeroomView'
);
const SubjectGradebookView = lazyWithRetry(
  () =>
    import('./components/SubjectGradebookView.tsx').then((m) => ({
      default: m.SubjectGradebookView,
    })),
  'SubjectGradebookView'
);
const StudentProgressView = lazyWithRetry(
  () =>
    import('./components/StudentProgressView.tsx').then((m) => ({
      default: m.StudentProgressView,
    })),
  'StudentProgressView'
);

const SectionLoader: React.FC = () => (
  <div className="rounded-2xl border border-purple-400/25 bg-[#0C1538]/80 backdrop-blur-md p-6 shadow-xl space-y-4 animate-pulse">
    <div className="h-6 w-1/3 rounded-lg bg-purple-400/20" />
    <div className="h-4 w-2/3 rounded-lg bg-cyan-400/15" />
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
      <div className="h-32 rounded-xl bg-white/5 border border-white/10" />
      <div className="h-32 rounded-xl bg-white/5 border border-white/10" />
      <div className="h-32 rounded-xl bg-white/5 border border-white/10" />
    </div>
  </div>
);

const SECTION_LABELS: Record<AppSection, string> = {
  home: 'Trang chủ',
  'ai-chat': 'AI Trợ Lý Toán Học 24/7',
  'lesson-plan': 'Tạo Kế Hoạch Bài Dạy Word',
  slides: 'Tạo Bài Giảng Tương Tác AI & PPTX',
  materials: 'Kho Bài Giảng Số & Học Liệu',
  'question-bank': 'Ngân Hàng Câu Hỏi & Đề Thi',
  assignments: 'Giao & Chấm Bài Tập',
  gradebook: 'Sổ Điểm GVBM & Nhận Xét AI',
  homeroom: 'Quản Lý Lớp Chủ Nhiệm',
  'student-progress': 'Điểm Số & Kết Quả Rèn Luyện',
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [section, setSection] = useState<AppSection>('home');
  const [authModal, setAuthModal] = useState<{
    open: boolean;
    mode: 'login' | 'register';
    role: 'teacher' | 'student';
    notice?: string;
  }>({ open: false, mode: 'register', role: 'teacher' });
  const [pendingGoogle, setPendingGoogle] = useState<PendingGoogleProfile | null>(null);
  const [pendingSection, setPendingSection] = useState<AppSection | null>(null);
  const [pendingPracticeExamId, setPendingPracticeExamId] = useState<string | null>(null);
  const [pendingClassroomSubTab, setPendingClassroomSubTab] = useState<'assignments' | 'exam-rooms' | 'omr-grading' | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const userRef = useRef<User | null>(null);
  userRef.current = user;

  useEffect(() => {
    registerAuthRefreshHandler(async () => {
      const fbUser = auth.currentUser;
      if (fbUser) {
        try {
          const [idToken, profile] = await Promise.all([
            fbUser.getIdToken(true),
            getFirestoreUserProfile(fbUser.uid).catch(() => null),
          ]);
          const fallbackUser = profile || userRef.current;
          const resolvedName = fallbackUser?.name?.trim() || fbUser.displayName?.trim() || '';
          const resolvedRole = fallbackUser?.role === 'teacher' ? 'teacher' : 'student';
          if (resolvedName.length >= 2) {
            const syncRes = await apiFetch<{ user: User; token: string }>(
              '/api/auth/firebase-sync',
              {
                method: 'POST',
                body: JSON.stringify({
                  idToken,
                  name: resolvedName,
                  role: resolvedRole,
                  className: fallbackUser?.className,
                }),
              },
              false
            );
            setAuthToken(syncRes.token);
            setUser((prev) => ({
              ...(prev || fallbackUser || syncRes.user),
              id: syncRes.user.id,
              name: syncRes.user.name,
              role: syncRes.user.role,
              className: syncRes.user.className,
              email: fbUser.email || syncRes.user.email,
            }));
            return syncRes.token;
          }
        } catch {
          return null;
        }
      }
      try {
        const meRes = await apiFetch<{ user: User | null; token?: string | null }>(
          '/api/auth/me',
          {},
          false
        );
        if (meRes.user && meRes.token) {
          setAuthToken(meRes.token);
          setUser(meRes.user);
          return meRes.token;
        }
      } catch {
        return null;
      }
      return null;
    });

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        if (isAuthFlowInProgress()) {
          return;
        }
        try {
          const [idToken, profile] = await Promise.all([
            fbUser.getIdToken(),
            getFirestoreUserProfile(fbUser.uid).catch(() => null),
          ]);
          let resolvedProfile = profile;
          const missingProfile =
            !resolvedProfile || !resolvedProfile.name || resolvedProfile.name.trim().length < 2;
          const missingStudentClass =
            resolvedProfile?.role === 'student' &&
            (!resolvedProfile.className || resolvedProfile.className.trim().length < 2);

          if (missingProfile || missingStudentClass) {
            const lookupRes = await apiFetch<{
              registered?: boolean;
              user?: User | null;
              token?: string | null;
            }>('/api/auth/firebase-sync', {
              method: 'POST',
              body: JSON.stringify({ idToken, lookupOnly: true }),
            }).catch(() => null);

            const matchedServerUser =
              lookupRes?.registered &&
              lookupRes.user &&
              lookupRes.user.name.trim().length >= 2 &&
              (lookupRes.user.role !== 'student' ||
                (lookupRes.user.className && lookupRes.user.className.trim().length >= 2))
                ? lookupRes.user
                : null;

            const hint = !matchedServerUser ? getRegisteredProfileHint(fbUser.email) : null;
            const isAdminEmail = fbUser.email?.toLowerCase() === 'minhvu101@gmail.com';
            const resolvedSeed = matchedServerUser
              ? {
                  name: matchedServerUser.name.trim(),
                  role: matchedServerUser.role,
                  className: matchedServerUser.className,
                }
              : hint
                ? hint
                : isAdminEmail
                  ? {
                      name: fbUser.displayName?.trim() || 'Thầy Nguyễn Minh Vũ',
                      role: 'teacher' as const,
                      className: undefined,
                    }
                  : null;

            if (resolvedSeed) {
              const fallbackProfile: User = {
                id: fbUser.uid,
                name: resolvedSeed.name,
                email: fbUser.email || '',
                role: resolvedSeed.role,
                school: 'THPT Bình Long',
                className: resolvedSeed.role === 'student' ? resolvedSeed.className : undefined,
                createdAt: new Date().toISOString(),
              };
              try {
                if (!resolvedProfile) {
                  resolvedProfile = await createFirestoreUserProfile({
                    uid: fbUser.uid,
                    name: resolvedSeed.name,
                    email: fbUser.email || '',
                    role: resolvedSeed.role,
                    className: resolvedSeed.className,
                  });
                } else {
                  const finalClass =
                    resolvedProfile.role === 'student'
                      ? resolvedSeed.className || resolvedProfile.className
                      : undefined;
                  await updateFirestoreUserProfile({
                    uid: fbUser.uid,
                    name: resolvedSeed.name,
                    className: finalClass,
                  });
                  resolvedProfile = {
                    ...resolvedProfile,
                    name: resolvedSeed.name,
                    className: finalClass,
                  };
                }
              } catch {
                resolvedProfile = fallbackProfile;
              }
            } else {
              setAuthToken(null);
              setUser(null);
              setPendingGoogle({ fbUser, existingProfile: profile });
              setAuthModal({
                open: true,
                mode: 'register',
                role: profile?.role ?? 'student',
                notice: missingStudentClass
                  ? 'Tài khoản Học sinh cần ghi rõ tên Lớp (VD: 10A1, 11A3, 12A2) trước khi vào web.'
                  : 'Vui lòng hoàn tất đăng ký Họ tên (và Lớp nếu là Học sinh) để vào web.',
              });
              return;
            }
          }

          const syncRes = await apiFetch<{ user: User; token: string }>('/api/auth/firebase-sync', {
            method: 'POST',
            body: JSON.stringify({
              idToken,
              name: resolvedProfile!.name,
              role: resolvedProfile!.role,
              className: resolvedProfile!.className,
            }),
          });
          saveRegisteredProfileHint({
            email: fbUser.email || syncRes.user.email,
            name: syncRes.user.name,
            role: syncRes.user.role,
            className: syncRes.user.className,
          });
          setPendingGoogle(null);
          setAuthToken(syncRes.token);
          setUser({
            ...resolvedProfile!,
            name: syncRes.user.name,
            role: syncRes.user.role,
            className: syncRes.user.className,
            email: fbUser.email || resolvedProfile!.email,
          });
          return;
        } catch {
          setAuthToken(null);
          setUser(null);
          return;
        }
      }
      if (isAuthFlowInProgress()) {
        return;
      }
      setPendingGoogle(null);
      try {
        const meRes = await apiFetch<{ user: User | null; token?: string | null }>('/api/auth/me');
        if (meRes.user) {
          if (meRes.token) {
            setAuthToken(meRes.token);
          }
          setUser(meRes.user);
          return;
        }
      } catch {
        // Ignore session check failures and treat as signed out
      }
      setAuthToken(null);
      setUser(null);
    });
    return () => {
      registerAuthRefreshHandler(null);
      unsub();
    };
  }, []);

  const openAuth = (
    mode: 'login' | 'register',
    role: 'teacher' | 'student' = 'teacher',
    notice?: string
  ) => {
    setPendingGoogle(null);
    setAuthModal({ open: true, mode, role, notice });
  };

  const handleLogout = async () => {
    await signOut(auth).catch(() => {});
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setPendingGoogle(null);
    setPendingSection(null);
    setAuthToken(null);
    setUser(null);
    setSection('home');
  };

  const navItems: { id: AppSection; label: string }[] = [
    { id: 'home', label: 'Trang chủ' },
    { id: 'materials', label: 'Kho học liệu' },
    { id: 'question-bank', label: 'Ngân hàng đề' },
    { id: 'assignments', label: 'Lớp học số' },
    { id: 'ai-chat', label: 'Trợ lý AI' },
  ];

  const handleNav = (id: AppSection, preferredRole?: 'teacher' | 'student') => {
    setMobileMenuOpen(false);
    if (id !== 'home' && !user) {
      setPendingSection(id);
      const targetRole: 'teacher' | 'student' =
        preferredRole ?? (id === 'student-progress' ? 'student' : 'teacher');
      openAuth(
        'register',
        targetRole,
        targetRole === 'student'
          ? 'Học sinh vui lòng đăng ký bằng Gmail (ghi rõ Họ tên và Lớp) hoặc đăng nhập để vào học.'
          : 'Giáo viên vui lòng đăng ký bằng Gmail (ghi rõ Họ tên để hiện khi tải tài liệu) hoặc đăng nhập để sử dụng.'
      );
      return;
    }
    setSection(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <MotionConfig reducedMotion="user">
    <ToastProvider>
    <div className="relative min-h-screen flex flex-col text-slate-100">
      <MathBackdrop />

      {/* Top Navigation Bar — 3-Zone Contract in Deep Navy + Purple + Cyan + Magenta + Gold */}
      <header className="sticky top-0 z-40 border-b border-purple-400/20 bg-[#060C24]/85 backdrop-blur-xl shadow-[0_8px_32px_rgba(3,6,22,0.55)]">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => handleNav('home')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-none group"
          >
            <svg className="h-9 w-9 shrink-0 transition-transform duration-200 group-hover:scale-105" viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <defs>
                <linearGradient id="logoGrad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#22D3EE" />
                  <stop offset="40%" stopColor="#A855F7" />
                  <stop offset="72%" stopColor="#EC4899" />
                  <stop offset="100%" stopColor="#FBBF24" />
                </linearGradient>
              </defs>
              <rect x="2" y="2" width="32" height="32" rx="9" stroke="url(#logoGrad)" strokeWidth="2" fill="#0B1333" />
              <path
                d="M10.5 21C10.5 17.5 13.8 15.3 16.5 18C19.2 20.7 22.3 20.7 24.8 18C26.4 16.3 26.2 13.4 23.6 13.4C21.1 13.4 19.6 15.8 18 18C16.4 20.2 14.8 22.6 12.2 22.6C11.1 22.6 10.5 21.8 10.5 21Z"
                stroke="url(#logoGrad)"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </svg>
            <span className="text-base sm:text-lg font-extrabold tracking-tight text-cyan-300">
              Math <span className="text-amber-300">THPT Bình Long</span>
            </span>
          </button>

          {/* Zone 2: 5 concise single-line text nav links */}
          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-slate-200/90">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors ${
                    active ? 'text-amber-300 font-bold' : 'hover:text-cyan-300'
                  }`}
                >
                  {item.label}
                  {active && (
                    <motion.span
                      layoutId="activeNavUnderline"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-x-0 -bottom-1 h-0.5 bg-gradient-to-r from-cyan-400 via-fuchsia-400 to-amber-300 rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleNav(user.role === 'teacher' ? 'homeroom' : 'student-progress')
                  }
                  className="hidden sm:inline-flex items-center gap-2 rounded-xl border border-cyan-400/35 bg-[#0F1B44]/85 px-3.5 py-2 text-xs font-semibold text-white hover:border-amber-300/60 whitespace-nowrap shrink-0 transition-colors"
                >
                  <span>{user.name}</span>
                  <span className="text-slate-400">·</span>
                  <span className={user.role === 'teacher' ? 'text-amber-300 font-bold' : 'text-cyan-300 font-bold'}>
                    {user.role === 'teacher'
                      ? 'Giáo viên'
                      : `Học sinh${user.className ? ` · Lớp ${user.className}` : ''}`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Đăng xuất"
                  className="rounded-xl border border-purple-400/30 bg-[#0F1B44]/80 p-2 text-slate-300 hover:border-fuchsia-400 hover:text-fuchsia-300 transition-colors"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuth('register', 'teacher')}
                className="rounded-xl bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-amber-400 px-4 py-2 text-xs font-extrabold text-white shadow-[0_0_24px_rgba(217,70,239,0.35)] hover:brightness-110 transition-all whitespace-nowrap shrink-0"
              >
                Đăng ký / Đăng nhập (Miễn phí)
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden rounded-lg p-2 text-slate-200 hover:bg-purple-500/20 hover:text-cyan-300"
              aria-label="Mở menu"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Signed-in Identity Strip */}
        {user && (
          <div className="sm:hidden border-t border-purple-400/15 bg-[#08102C]/90 px-4 py-1.5 flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() =>
                handleNav(user.role === 'teacher' ? 'homeroom' : 'student-progress')
              }
              className="truncate font-semibold text-white text-left"
            >
              <span>{user.name}</span>
              <span className="text-slate-400 mx-1">·</span>
              <span className={user.role === 'teacher' ? 'text-amber-300 font-bold' : 'text-cyan-300 font-bold'}>
                {user.role === 'teacher'
                  ? 'Giáo viên'
                  : `Học sinh${user.className ? ` · Lớp ${user.className}` : ''}`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => openAuth('login', user.role)}
              className="text-[11px] font-semibold text-amber-300 hover:underline shrink-0"
            >
              Đổi tài khoản
            </button>
          </div>
        )}

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-purple-400/20 bg-[#080F2C]/95 px-4 py-3 flex flex-wrap gap-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                  section === item.id
                    ? 'bg-gradient-to-r from-cyan-500 to-fuchsia-500 text-white'
                    : 'bg-white/10 text-slate-200 hover:bg-white/15'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 mx-auto w-full max-w-[1400px] px-4 sm:px-6 py-4 sm:py-5">
        <ErrorBoundary resetKey={section} onGoHome={() => handleNav('home')}>
          <motion.div
            key={section}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
          >
            {section !== 'home' && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => handleNav('home')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-300 hover:text-amber-300 transition-colors"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Quay lại Bảng điều khiển chính
                </button>
                <div className="text-xs text-slate-300">
                  Math THPT Bình Long /{' '}
                  <span className="text-amber-300 font-semibold">{SECTION_LABELS[section]}</span>
                </div>
              </div>
            )}

            <Suspense fallback={<SectionLoader />}>
              {section === 'home' && (
                <HomeHub
                  user={user}
                  onNavigate={handleNav}
                  onOpenAuth={openAuth}
                  onOpenOmrGrading={() => {
                    setPendingClassroomSubTab('omr-grading');
                    handleNav('assignments', 'teacher');
                  }}
                />
              )}
              {section === 'ai-chat' && (
                <div className="text-slate-900">
                  <AIAssistantView user={user} />
                </div>
              )}
              {section === 'lesson-plan' && (
                <div className="text-slate-900">
                  <LessonPlanStudio
                    user={user}
                    onRequireTeacherLogin={() => openAuth('login', 'teacher')}
                    onOpenMaterials={() => handleNav('materials')}
                  />
                </div>
              )}
              {section === 'slides' && (
                <div className="text-slate-900">
                  <SlideStudio
                    user={user}
                    onRequireTeacherLogin={() => openAuth('login', 'teacher')}
                    onOpenMaterials={() => handleNav('materials')}
                  />
                </div>
              )}
              {section === 'materials' && (
                <div className="text-slate-900">
                  <MaterialsView
                    user={user}
                    onOpenAuth={openAuth}
                    onStartPracticeExam={(examId) => {
                      setPendingPracticeExamId(examId);
                      handleNav('question-bank');
                    }}
                  />
                </div>
              )}
              {section === 'question-bank' && (
                <div className="text-slate-900">
                  <QuestionBankExamsView
                    user={user}
                    onOpenAuth={openAuth}
                    onOpenMaterials={() => handleNav('materials')}
                    initialExamId={pendingPracticeExamId}
                    onConsumedInitialExam={() => setPendingPracticeExamId(null)}
                  />
                </div>
              )}
              {section === 'assignments' && (
                <div className="text-slate-900">
                  <AssignmentsView
                    user={user}
                    onOpenAuth={openAuth}
                    onOpenMaterials={() => handleNav('materials')}
                    initialSubTab={pendingClassroomSubTab}
                    onConsumedInitialSubTab={() => setPendingClassroomSubTab(null)}
                  />
                </div>
              )}
              {section === 'gradebook' && (
                <div className="text-slate-900">
                  <SubjectGradebookView
                    user={user}
                    onRequireTeacherLogin={() => openAuth('register', 'teacher')}
                  />
                </div>
              )}
              {section === 'homeroom' && (
                <div className="text-slate-900">
                  <HomeroomView
                    user={user}
                    onRequireTeacherLogin={() => openAuth('register', 'teacher')}
                  />
                </div>
              )}
              {section === 'student-progress' && (
                <div className="text-slate-900">
                  <StudentProgressView user={user} onOpenAuth={openAuth} />
                </div>
              )}
            </Suspense>
          </motion.div>
        </ErrorBoundary>
      </main>

      {/* Deep Navy & Purple Signature Footer */}
      <footer className="relative z-10 border-t border-purple-400/20 bg-[#05091D]/90 backdrop-blur-md py-4 px-4 sm:px-6 text-slate-300">
        <div className="mx-auto max-w-[1400px] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-white">
            <span className="text-cyan-300">MATH</span>{' '}
            <span className="text-amber-300">THPT BÌNH LONG</span> — Trường THPT Bình Long · Kết nối tri thức, Kiến tạo tương lai
          </span>
          <span className="text-slate-400">
            Miễn phí đăng ký & lưu trữ Cloud cho Giáo viên đồng nghiệp và Học sinh
          </span>
        </div>
      </footer>

      {authModal.open && (
        <Suspense fallback={null}>
          <AuthModal
            open={authModal.open}
            initialMode={authModal.mode}
            defaultRole={authModal.role}
            notice={authModal.notice}
            pendingGoogle={pendingGoogle}
            onClose={() => {
              setAuthModal((prev) => ({ ...prev, open: false }));
              setPendingSection(null);
            }}
            onSuccess={(u) => {
              setUser(u);
              setPendingGoogle(null);
              if (pendingSection) {
                const target = pendingSection;
                setPendingSection(null);
                setSection(target);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
          />
        </Suspense>
      )}
    </div>
    </ToastProvider>
    </MotionConfig>
  );
}
