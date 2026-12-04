import React, { useEffect, useState } from 'react';
import {
  X,
  GraduationCap,
  BookOpen,
  Copy,
  Check,
  ShieldCheck,
  UserPlus,
  LogIn,
  AlertCircle,
} from 'lucide-react';
import { signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import { apiFetch, setAuthToken } from '../lib/api.ts';
import { auth, googleProvider } from '../lib/firebase.ts';
import {
  createFirestoreUserProfile,
  getFirestoreUserProfile,
  updateFirestoreUserProfile,
} from '../lib/firestoreStore.ts';
import type { User, UserRole } from '../types.ts';

export interface PendingGoogleProfile {
  fbUser: FirebaseUser;
  existingProfile?: User | null;
}

interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'register';
  defaultRole?: UserRole;
  notice?: string;
  pendingGoogle?: PendingGoogleProfile | null;
  onClose: () => void;
  onSuccess: (user: User) => void;
}

const GRADE_PREFIXES = ['10A', '11A', '12A'];

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  initialMode = 'register',
  defaultRole = 'teacher',
  notice,
  pendingGoogle = null,
  onClose,
  onSuccess,
}) => {
  const [tab, setTab] = useState<'register' | 'login'>(initialMode);
  const [role, setRole] = useState<UserRole>(defaultRole);
  const [fullName, setFullName] = useState('');
  const [className, setClassName] = useState('');
  const [pendingStep, setPendingStep] = useState<PendingGoogleProfile | null>(pendingGoogle);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialMode);
      setRole(pendingGoogle?.existingProfile?.role ?? defaultRole);
      setFullName(
        pendingGoogle?.existingProfile?.name ||
          pendingGoogle?.fbUser.displayName ||
          ''
      );
      setClassName(pendingGoogle?.existingProfile?.className || '');
      setPendingStep(pendingGoogle);
      setError('');
    }
  }, [open, initialMode, defaultRole, pendingGoogle]);

  if (!open) return null;

  const validateProfileFields = (targetRole: UserRole, nameVal: string, classVal: string): string | null => {
    const cleanName = nameVal.trim();
    if (cleanName.length < 2) {
      return targetRole === 'teacher'
        ? 'Vui lòng nhập đầy đủ Họ và tên Giáo viên (VD: Thầy Nguyễn Văn A hoặc Cô Trần Thị B) để hiển thị rõ tên người đăng tài liệu.'
        : 'Vui lòng nhập đầy đủ Họ và tên Học sinh (tối thiểu 2 ký tự).';
    }
    if (targetRole === 'student') {
      const cleanClass = classVal.trim().toUpperCase();
      if (cleanClass.length < 2) {
        return 'Học sinh bắt buộc phải ghi rõ tên Lớp (VD: 10A1, 11A3, 12A2) trước khi vào web.';
      }
      if (!/^(10|11|12)[A-Z0-9\s._-]{1,10}$/i.test(cleanClass)) {
        return 'Tên lớp chưa đúng định dạng THPT (VD: 10A1, 11A5, 12A2, 12C1).';
      }
    }
    return null;
  };

  const syncWithBackend = async (
    fbUser: FirebaseUser,
    profile: User
  ): Promise<User> => {
    const idToken = await fbUser.getIdToken();
    const syncRes = await apiFetch<{ user: User; token: string }>('/api/auth/firebase-sync', {
      method: 'POST',
      body: JSON.stringify({
        idToken,
        name: profile.name,
        role: profile.role,
        className: profile.className,
      }),
    });
    setAuthToken(syncRes.token);
    return {
      ...profile,
      name: syncRes.user.name,
      role: syncRes.user.role,
      className: syncRes.user.className,
      email: fbUser.email || profile.email,
    };
  };

  // TAB 1: Register new account with Google Gmail (mandatory Name + Student Class BEFORE Google popup)
  const handleGoogleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateProfileFields(role, fullName, className);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setError('');
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const fbUser = cred.user;
      const cleanName = fullName.trim();
      const cleanClass = role === 'student' ? className.trim().toUpperCase() : undefined;

      let profile = await getFirestoreUserProfile(fbUser.uid);
      if (!profile) {
        profile = await createFirestoreUserProfile({
          uid: fbUser.uid,
          name: cleanName,
          email: fbUser.email || '',
          role,
          className: cleanClass,
        });
      } else {
        // Update existing profile's name (and class if student) so teacher/student info is always accurate
        const updatedClass = profile.role === 'student' ? (cleanClass || profile.className) : undefined;
        if (profile.role === 'student' && (!updatedClass || updatedClass.length < 2)) {
          setPendingStep({ fbUser, existingProfile: profile });
          setRole('student');
          setFullName(cleanName || profile.name);
          setClassName('');
          setError('Tài khoản Học sinh này cần bổ sung tên Lớp (VD: 10A1, 11A2, 12A1) trước khi vào web.');
          setLoading(false);
          return;
        }
        await updateFirestoreUserProfile({
          uid: fbUser.uid,
          name: cleanName,
          className: updatedClass,
        });
        profile = {
          ...profile,
          name: cleanName,
          className: updatedClass,
        };
      }

      const finalUser = await syncWithBackend(fbUser, profile);
      onSuccess(finalUser);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể đăng ký bằng Gmail Google. Vui lòng thử lại.'
      );
    } finally {
      setLoading(false);
    }
  };

  // TAB 2: Login existing Google account — if Gmail has no profile yet (or student lacks class), force completion step!
  const handleGoogleLogin = async () => {
    setError('');
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const fbUser = cred.user;
      const profile = await getFirestoreUserProfile(fbUser.uid);

      const missingProfile = !profile || !profile.name || profile.name.trim().length < 2;
      const missingStudentClass =
        profile?.role === 'student' && (!profile.className || profile.className.trim().length < 2);

      if (missingProfile || missingStudentClass) {
        setPendingStep({ fbUser, existingProfile: profile });
        setRole(profile?.role ?? defaultRole);
        setFullName(profile?.name || fbUser.displayName || '');
        setClassName(profile?.className || '');
        setError(
          missingStudentClass
            ? 'Tài khoản Học sinh chưa có thông tin Lớp. Vui lòng ghi rõ lớp của em để vào web.'
            : 'Gmail này chưa đăng ký thông tin trên web. Vui lòng điền Họ tên (và Lớp nếu là Học sinh) để hoàn tất đăng ký.'
        );
        return;
      }

      const finalUser = await syncWithBackend(fbUser, profile);
      onSuccess(finalUser);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể đăng nhập bằng Google. Vui lòng thử lại.'
      );
    } finally {
      setLoading(false);
    }
  };

  // COMPLETE PROFILE STEP: For Gmail users who clicked Login first before registering
  const handleCompletePendingProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingStep) return;

    const effectiveRole: UserRole = pendingStep.existingProfile?.role ?? role;
    const validationErr = validateProfileFields(effectiveRole, fullName, className);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setError('');
    setLoading(true);
    try {
      const { fbUser, existingProfile } = pendingStep;
      const cleanName = fullName.trim();
      const cleanClass = effectiveRole === 'student' ? className.trim().toUpperCase() : undefined;

      let profile: User;
      if (!existingProfile) {
        profile = await createFirestoreUserProfile({
          uid: fbUser.uid,
          name: cleanName,
          email: fbUser.email || '',
          role: effectiveRole,
          className: cleanClass,
        });
      } else {
        await updateFirestoreUserProfile({
          uid: fbUser.uid,
          name: cleanName,
          className: cleanClass,
        });
        profile = {
          ...existingProfile,
          name: cleanName,
          className: cleanClass,
        };
      }

      const finalUser = await syncWithBackend(fbUser, profile);
      setPendingStep(null);
      onSuccess(finalUser);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể lưu hồ sơ đăng ký. Vui lòng thử lại.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCancelPending = async () => {
    await signOut(auth).catch(() => {});
    setAuthToken(null);
    setPendingStep(null);
    setError('');
    onClose();
  };

  const copyShareUrl = () => {
    navigator.clipboard.writeText(window.location.origin);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  };

  const googleSvg = (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );

  const effectivePendingRole: UserRole = pendingStep?.existingProfile?.role ?? role;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#04081A]/78 backdrop-blur-md p-4">
      <div className="relative w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl border border-purple-400/35 bg-white p-6 text-slate-900 shadow-[0_24px_60px_rgba(6,11,34,0.65)]">
        <button
          type="button"
          onClick={pendingStep ? handleCancelPending : onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          aria-label="Đóng"
        >
          <X className="h-5 w-5" />
        </button>

        <h2 className="text-xl font-bold text-slate-900 pr-7">
          {pendingStep
            ? 'Hoàn tất đăng ký thông tin'
            : 'Đăng ký / Đăng nhập Math THPT Bình Long'}
        </h2>
        <p className="mt-1 text-xs sm:text-sm text-slate-600">
          {pendingStep
            ? 'Tài khoản Gmail đã được xác thực. Vui lòng điền đủ thông tin bên dưới để chính thức vào web.'
            : 'Sử dụng tài khoản Gmail (Google chính thức). Giáo viên cần đăng ký rõ Họ tên để hiện tên khi tải tài liệu; Học sinh bắt buộc đăng ký Họ tên và Lớp.'}
        </p>

        {notice && !pendingStep && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        {/* STEP FOR INCOMPLETE GOOGLE ACCOUNTS */}
        {pendingStep ? (
          <form onSubmit={handleCompletePendingProfile} className="mt-4 space-y-3.5 rounded-xl border border-blue-200 bg-blue-50/50 p-4">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              Gmail đã xác thực: <strong>{pendingStep.fbUser.email}</strong>
            </div>

            {!pendingStep.existingProfile && (
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Vai trò của bạn <span className="text-rose-600">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRole('teacher');
                      setError('');
                    }}
                    className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold transition-colors ${
                      role === 'teacher'
                        ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300'
                    }`}
                  >
                    <BookOpen className="h-4 w-4" />
                    Giáo viên
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRole('student');
                      setError('');
                    }}
                    className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold transition-colors ${
                      role === 'student'
                        ? 'border-teal-600 bg-teal-600 text-white shadow-xs'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300'
                    }`}
                  >
                    <GraduationCap className="h-4 w-4" />
                    Học sinh
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {effectivePendingRole === 'teacher'
                  ? 'Họ và tên Giáo viên (hiện khi tải tài liệu)'
                  : 'Họ và tên Học sinh'}{' '}
                <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={
                  effectivePendingRole === 'teacher'
                    ? 'VD: Thầy Nguyễn Minh Vũ hoặc Cô Trần Thị Lan'
                    : 'VD: Nguyễn Bảo Ngọc'
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>

            {effectivePendingRole === 'student' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Lớp đang học tại trường <span className="text-rose-600">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    required
                    value={className}
                    onChange={(e) => setClassName(e.target.value.toUpperCase())}
                    placeholder="Bắt buộc ghi rõ lớp — VD: 10A1, 11A3, 12A2"
                    className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 placeholder-slate-400 focus:border-teal-500 focus:outline-none"
                  />
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">Chọn nhanh đầu khối:</span>
                  {GRADE_PREFIXES.map((prefix) => (
                    <button
                      key={prefix}
                      type="button"
                      onClick={() => setClassName(prefix)}
                      className="rounded-md border border-teal-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-teal-700 hover:bg-teal-50"
                    >
                      {prefix}...
                    </button>
                  ))}
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleCancelPending}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex-1 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 py-2.5 text-sm font-bold text-white shadow-sm hover:brightness-110 transition-all disabled:opacity-50"
              >
                {loading ? 'Đang lưu hồ sơ...' : 'Hoàn tất đăng ký & Vào web'}
              </button>
            </div>
          </form>
        ) : (
          <>
            {/* 2 Clear Tabs: Register vs Login with Gmail */}
            <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-colors ${
                  tab === 'register'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserPlus className="h-3.5 w-3.5" />
                Đăng ký mới (Gmail)
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-colors ${
                  tab === 'login'
                    ? 'bg-amber-400 text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LogIn className="h-3.5 w-3.5" />
                Đăng nhập (Đã có)
              </button>
            </div>

            {tab === 'register' ? (
              <form
                onSubmit={handleGoogleRegister}
                className="mt-4 space-y-3.5 rounded-xl border border-blue-100 bg-blue-50/55 p-4"
              >
                <div>
                  <div className="text-xs font-semibold text-slate-700 mb-1.5">
                    Bước 1: Chọn vai trò đăng ký <span className="text-rose-600">*</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setRole('teacher');
                        setError('');
                      }}
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold transition-colors ${
                        role === 'teacher'
                          ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300'
                      }`}
                    >
                      <BookOpen className="h-4 w-4" />
                      Giáo viên
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRole('student');
                        setError('');
                      }}
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold transition-colors ${
                        role === 'student'
                          ? 'border-teal-600 bg-teal-600 text-white shadow-xs'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300'
                      }`}
                    >
                      <GraduationCap className="h-4 w-4" />
                      Học sinh
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Bước 2:{' '}
                    {role === 'teacher' ? 'Họ và tên Giáo viên' : 'Họ và tên Học sinh'}{' '}
                    <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={
                      role === 'teacher'
                        ? 'VD: Thầy Nguyễn Minh Vũ / Cô Trần Thị Lan'
                        : 'VD: Nguyễn Bảo Ngọc'
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                  />
                  {role === 'teacher' && (
                    <p className="mt-1 text-[11px] text-blue-800">
                      Tên này sẽ tự động hiển thị trên tất cả tài liệu, bài giảng và đề thi thầy/cô tải lên web.
                    </p>
                  )}
                </div>

                {role === 'student' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Bước 3: Ghi rõ Lớp đang học <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={className}
                      onChange={(e) => setClassName(e.target.value.toUpperCase())}
                      placeholder="Bắt buộc — VD: 10A1, 11A3, 12A2"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 placeholder-slate-400 focus:border-teal-500 focus:outline-none"
                    />
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">Điền nhanh đầu khối:</span>
                      {GRADE_PREFIXES.map((prefix) => (
                        <button
                          key={prefix}
                          type="button"
                          onClick={() => setClassName(prefix)}
                          className="rounded-md border border-teal-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-teal-700 hover:bg-teal-50"
                        >
                          {prefix}...
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {error && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white py-3 text-sm font-bold text-slate-800 hover:bg-slate-50 shadow-sm transition-all disabled:opacity-50"
                >
                  {googleSvg}
                  {loading
                    ? 'Đang xác thực Gmail...'
                    : 'Xác thực Gmail (Google) để hoàn tất đăng ký'}
                </button>
              </form>
            ) : (
              <div className="mt-4 space-y-3.5 rounded-xl border border-blue-100 bg-blue-50/55 p-4">
                <p className="text-xs text-slate-700 leading-relaxed">
                  Dành cho Giáo viên và Học sinh <strong>đã đăng ký hồ sơ trên web</strong>. Bấm nút bên dưới để chọn đúng tài khoản Gmail và vào học/làm việc ngay.
                </p>

                {error && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
                    {error}
                  </div>
                )}

                <button
                  type="button"
                  disabled={loading}
                  onClick={handleGoogleLogin}
                  className="w-full flex items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white py-3 text-sm font-bold text-slate-800 hover:bg-slate-50 shadow-sm transition-all disabled:opacity-50"
                >
                  {googleSvg}
                  {loading ? 'Đang đăng nhập Google...' : 'Đăng nhập bằng tài khoản Gmail (Google)'}
                </button>

                <p className="text-[11px] text-slate-500 text-center">
                  Nếu Gmail chưa đăng ký lần nào, hệ thống sẽ tự động yêu cầu điền Họ tên (và Lớp nếu là Học sinh) trước khi vào web.
                </p>
              </div>
            )}
          </>
        )}

        {/* Security standard note */}
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3 text-xs text-emerald-900">
          <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Đăng nhập Google chính thức:</strong> Bảo mật mật khẩu tối thiểu từ 6 ký tự chuẩn Google &amp; lưu trữ đám mây Firebase miễn phí.
          </p>
        </div>

        {/* Colleague & student invite link */}
        <div className="mt-3.5 pt-3 border-t border-slate-200">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-100 bg-slate-50 px-3 py-2">
            <span className="text-xs text-slate-600 truncate">
              Gửi link cho đồng nghiệp &amp; học sinh đăng ký Gmail miễn phí
            </span>
            <button
              type="button"
              onClick={copyShareUrl}
              className="flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
            >
              {copiedInvite ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedInvite ? 'Đã chép link' : 'Sao chép link'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
