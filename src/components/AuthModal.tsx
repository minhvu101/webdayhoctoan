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
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  User as UserIcon,
} from 'lucide-react';
import { signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import { apiFetch, setAuthToken } from '../lib/api.ts';
import {
  auth,
  firebaseProjectId,
  googleProvider,
  setAuthFlowInProgress,
} from '../lib/firebase.ts';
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

interface ParsedAuthError {
  message: string;
  unauthorizedDomain?: string;
}

function isInAppWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Zalo|FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|BytedanceWebview|TikTok|MicroMessenger/i.test(
    ua
  );
}

function parseGoogleAuthError(err: unknown, fallbackMessage: string): ParsedAuthError {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const combined = `${code} ${rawMessage}`.toLowerCase();

  if (combined.includes('disallowed_useragent') || isInAppWebView()) {
    return {
      message:
        'Google không cho phép đăng nhập trực tiếp bên trong trình duyệt của Zalo/Facebook. Em hãy bấm dấu 3 chấm (⋯) ở góc trên -> chọn "Mở bằng trình duyệt" (Safari hoặc Chrome), rồi đăng nhập lại bằng Google Gmail nhé!',
    };
  }

  if (code === 'auth/unauthorized-domain' || combined.includes('auth/unauthorized-domain')) {
    const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
    return {
      message: `Tên miền "${hostname || 'hiện tại'}" chưa được cấp phép đăng nhập Google trong Firebase Authentication.`,
      unauthorizedDomain: hostname || undefined,
    };
  }
  if (code === 'auth/popup-blocked' || combined.includes('auth/popup-blocked')) {
    return {
      message:
        'Trình duyệt đang chặn cửa sổ bật lên (Pop-up) đăng nhập Google. Vui lòng cho phép Pop-up cho trang web này rồi bấm lại.',
    };
  }
  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    combined.includes('auth/popup-closed-by-user') ||
    combined.includes('auth/cancelled-popup-request')
  ) {
    return {
      message: 'Cửa sổ chọn tài khoản Google đã bị đóng trước khi hoàn tất. Vui lòng bấm lại để xác thực Gmail.',
    };
  }
  if (code === 'auth/network-request-failed' || combined.includes('auth/network-request-failed')) {
    return {
      message: 'Không thể kết nối đến máy chủ Google/Firebase. Vui lòng kiểm tra kết nối mạng và thử lại.',
    };
  }
  if (code === 'auth/operation-not-allowed' || combined.includes('auth/operation-not-allowed')) {
    return {
      message: 'Phương thức đăng nhập Google chưa được bật trong Firebase Authentication của dự án.',
    };
  }
  if (code === 'auth/too-many-requests' || combined.includes('auth/too-many-requests')) {
    return {
      message: 'Bạn vừa thử đăng nhập quá nhiều lần liên tiếp. Vui lòng đợi vài phút rồi thử lại.',
    };
  }
  if (code === 'auth/user-disabled' || combined.includes('auth/user-disabled')) {
    return {
      message: 'Tài khoản Gmail này hiện đang bị vô hiệu hóa trong hệ thống.',
    };
  }

  // Parse structured FirestoreErrorInfo JSON if thrown by handleFirestoreError
  if (rawMessage.startsWith('{') && rawMessage.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(rawMessage) as { error?: string };
      const inner = (parsed.error || '').toLowerCase();
      if (inner.includes('permission-denied') || inner.includes('missing or insufficient permissions')) {
        return {
          message:
            'Không đủ quyền lưu hồ sơ tài khoản trên Firebase Firestore. Vui lòng kiểm tra tài khoản Google đã xác minh email và thử lại.',
        };
      }
      if (inner.includes('offline') || inner.includes('unavailable')) {
        return {
          message: 'Không thể kết nối tới cơ sở dữ liệu Firebase Firestore. Vui lòng thử lại sau giây lát.',
        };
      }
    } catch {
      // fall through
    }
  }

  return {
    message: rawMessage || fallbackMessage,
  };
}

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
  const [gmail, setGmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pendingStep, setPendingStep] = useState<PendingGoogleProfile | null>(pendingGoogle);
  const [error, setError] = useState('');
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);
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
      setGmail('');
      setPassword('');
      setConfirmPassword('');
      setLoginIdentifier('');
      setLoginPassword('');
      setShowPassword(false);
      setPendingStep(pendingGoogle);
      setError('');
      setUnauthorizedDomain(null);
      setCopiedDomain(false);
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

  // TAB 1A: Register new account with Gmail + Full Name (as Login Username) + Password
  const handlePasswordRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateProfileFields(role, fullName, className);
    if (validationErr) {
      setError(validationErr);
      setUnauthorizedDomain(null);
      return;
    }

    const cleanName = fullName.trim().replace(/\s+/g, ' ');
    const cleanEmail = gmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setError('Vui lòng nhập địa chỉ Gmail hợp lệ (VD: nguyenvana@gmail.com).');
      setUnauthorizedDomain(null);
      return;
    }
    if (password.length < 6) {
      setError('Mật khẩu cần tối thiểu 6 ký tự.');
      setUnauthorizedDomain(null);
      return;
    }
    if (password !== confirmPassword) {
      setError('Mật khẩu nhập lại chưa khớp. Vui lòng kiểm tra lại.');
      setUnauthorizedDomain(null);
      return;
    }

    setError('');
    setUnauthorizedDomain(null);
    setLoading(true);
    setAuthFlowInProgress(true);
    try {
      const res = await apiFetch<{ user: User; token: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          email: cleanEmail,
          username: cleanName,
          password,
          role,
          className: role === 'student' ? className.trim().toUpperCase() : undefined,
        }),
      });
      await signOut(auth).catch(() => {});
      setAuthToken(res.token);
      onSuccess(res.user);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tạo tài khoản mới. Vui lòng thử lại.'
      );
    } finally {
      setAuthFlowInProgress(false);
      setLoading(false);
    }
  };

  // TAB 2A: Login with Username/Gmail + Password
  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = loginIdentifier.trim();
    if (!cleanId || !loginPassword) {
      setError('Vui lòng nhập Tên đăng nhập (hoặc Gmail) và Mật khẩu.');
      setUnauthorizedDomain(null);
      return;
    }

    setError('');
    setUnauthorizedDomain(null);
    setLoading(true);
    setAuthFlowInProgress(true);
    try {
      const res = await apiFetch<{ user: User; token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: cleanId,
          password: loginPassword,
        }),
      });
      await signOut(auth).catch(() => {});
      setAuthToken(res.token);
      onSuccess(res.user);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Tên đăng nhập hoặc mật khẩu không đúng.'
      );
    } finally {
      setAuthFlowInProgress(false);
      setLoading(false);
    }
  };

  // TAB 1B: Register new account with Google Gmail 1-click popup
  const handleGoogleRegister = async () => {
    const validationErr = validateProfileFields(role, fullName, className);
    if (validationErr) {
      setError(validationErr);
      setUnauthorizedDomain(null);
      return;
    }

    setError('');
    setUnauthorizedDomain(null);
    setLoading(true);
    setAuthFlowInProgress(true);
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
      const parsed = parseGoogleAuthError(
        err,
        'Không thể đăng ký bằng Gmail Google. Vui lòng thử lại.'
      );
      setError(parsed.message);
      setUnauthorizedDomain(parsed.unauthorizedDomain ?? null);
    } finally {
      setAuthFlowInProgress(false);
      setLoading(false);
    }
  };

  // TAB 2: Login existing Google account — if Gmail has no profile yet (or student lacks class), force completion step!
  const handleGoogleLogin = async () => {
    setError('');
    setUnauthorizedDomain(null);
    setLoading(true);
    setAuthFlowInProgress(true);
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
      const parsed = parseGoogleAuthError(
        err,
        'Không thể đăng nhập bằng Google. Vui lòng thử lại.'
      );
      setError(parsed.message);
      setUnauthorizedDomain(parsed.unauthorizedDomain ?? null);
    } finally {
      setAuthFlowInProgress(false);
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
      setUnauthorizedDomain(null);
      return;
    }

    setError('');
    setUnauthorizedDomain(null);
    setLoading(true);
    setAuthFlowInProgress(true);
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
      const parsed = parseGoogleAuthError(
        err,
        'Không thể lưu hồ sơ đăng ký. Vui lòng thử lại.'
      );
      setError(parsed.message);
      setUnauthorizedDomain(parsed.unauthorizedDomain ?? null);
    } finally {
      setAuthFlowInProgress(false);
      setLoading(false);
    }
  };

  const handleCancelPending = async () => {
    await signOut(auth).catch(() => {});
    setAuthToken(null);
    setPendingStep(null);
    setError('');
    setUnauthorizedDomain(null);
    onClose();
  };

  const copyShareUrl = () => {
    navigator.clipboard.writeText(window.location.origin);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  };

  const copyUnauthorizedDomain = () => {
    if (!unauthorizedDomain) return;
    navigator.clipboard.writeText(unauthorizedDomain);
    setCopiedDomain(true);
    setTimeout(() => setCopiedDomain(false), 2000);
  };

  const renderErrorBox = () => {
    if (!error) return null;
    const firebaseSettingsUrl = firebaseProjectId
      ? `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/settings`
      : 'https://console.firebase.google.com/';
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 space-y-2">
        <div className="font-semibold leading-relaxed">{error}</div>
        {unauthorizedDomain && (
          <div className="rounded-lg border border-rose-200/80 bg-white/90 p-2.5 text-[11px] text-slate-700 space-y-1.5">
            <div className="font-semibold text-slate-900">
              Cách mở khóa tên miền này trên Firebase (1 phút):
            </div>
            <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5">
              <code className="font-mono text-[11px] text-slate-900 truncate">
                {unauthorizedDomain}
              </code>
              <button
                type="button"
                onClick={copyUnauthorizedDomain}
                className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 shrink-0"
              >
                {copiedDomain ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedDomain ? 'Đã chép' : 'Sao chép'}
              </button>
            </div>
            <ol className="list-decimal list-inside space-y-0.5 text-slate-600 leading-relaxed">
              <li>
                Mở{' '}
                <a
                  href={firebaseSettingsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-blue-700 underline hover:text-blue-800"
                >
                  Firebase Console → Authentication → Settings
                </a>
                .
              </li>
              <li>
                Chọn mục <strong>Authorized domains</strong> → bấm <strong>Add domain</strong> và dán tên miền vừa sao chép.
              </li>
              <li>Tải lại trang (F5) rồi bấm xác thực Gmail lại.</li>
            </ol>
          </div>
        )}
      </div>
    );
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
            : 'Khuyên dùng nút Đăng nhập bằng Google (Gmail) để đồng bộ 100% Bài tập, Đề thi và Điểm số từ thầy/cô.'}
        </p>

        {isInAppWebView() && !pendingStep && (
          <div className="mt-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
            <div className="font-bold flex items-start gap-2 text-amber-900">
              <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <span>Em đang mở web bên trong Zalo / Facebook!</span>
            </div>
            <p className="leading-relaxed text-amber-900">
              Trình duyệt trong Zalo chặn cửa sổ Google và có thể không tải được đủ bài tập mới của thầy. Em hãy bấm nút <strong>⋯</strong> (góc trên bên phải) → chọn <strong>Mở bằng Safari / Chrome</strong> rồi đăng nhập bằng Google Gmail nhé.
            </p>
            <button
              type="button"
              onClick={copyShareUrl}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-amber-400 transition-colors"
            >
              {copiedInvite ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedInvite ? 'Đã chép link — Dán vào Safari / Chrome' : 'Chép link để dán vào Safari / Chrome'}
            </button>
          </div>
        )}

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

            {renderErrorBox()}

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
            {/* 2 Clear Tabs: Register vs Login */}
            <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setError('');
                  setUnauthorizedDomain(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-colors ${
                  tab === 'register'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserPlus className="h-3.5 w-3.5" />
                Đăng ký mới
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError('');
                  setUnauthorizedDomain(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-colors ${
                  tab === 'login'
                    ? 'bg-amber-400 text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LogIn className="h-3.5 w-3.5" />
                Đăng nhập
              </button>
            </div>

            {tab === 'register' ? (
              <form
                onSubmit={handlePasswordRegister}
                className="mt-4 space-y-3 rounded-xl border border-blue-100 bg-blue-50/55 p-4"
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
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2 text-xs font-semibold transition-colors ${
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
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2 text-xs font-semibold transition-colors ${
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
                    {role === 'teacher'
                      ? 'Tên đăng nhập (Họ và tên Giáo viên)'
                      : 'Tên đăng nhập (Họ và tên Học sinh)'}{' '}
                    <span className="text-rose-600">*</span>
                  </label>
                  <div className="relative">
                    <UserIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={
                        role === 'teacher'
                          ? 'VD: Thầy Nguyễn Minh Vũ / Cô Trần Thị Lan'
                          : 'VD: Nguyễn Bảo Ngọc'
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-blue-800">
                    {role === 'teacher'
                      ? 'Tên này vừa dùng để đăng nhập web, vừa tự động hiển thị đúng tên tác giả trên mọi tài liệu, bài giảng và đề thi thầy/cô tải lên.'
                      : 'Tên này vừa dùng để đăng nhập web, vừa tự động hiển thị đúng họ tên học sinh trên bảng điểm và bài làm.'}
                  </p>
                </div>

                {role === 'student' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Lớp đang học tại trường <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={className}
                      onChange={(e) => setClassName(e.target.value.toUpperCase())}
                      placeholder="Bắt buộc — VD: 10A1, 11A3, 12A2"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-900 placeholder-slate-400 focus:border-teal-500 focus:outline-none"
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

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Bước 3: Địa chỉ Gmail đăng ký <span className="text-rose-600">*</span>
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={gmail}
                      onChange={(e) => setGmail(e.target.value)}
                      placeholder="VD: ten.giaovien@gmail.com"
                      className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Mật khẩu (tối thiểu 6 ký tự) <span className="text-rose-600">*</span>
                    </label>
                    <div className="relative">
                      <KeyRound className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Nhập mật khẩu..."
                        className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-9 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nhập lại mật khẩu <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Nhập lại mật khẩu..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                </div>

                {renderErrorBox()}

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleGoogleRegister()}
                  className="w-full flex items-center justify-center gap-2 rounded-xl border-2 border-blue-500 bg-white py-2.5 text-xs font-extrabold text-blue-900 hover:bg-blue-50 shadow-sm transition-all disabled:opacity-50"
                >
                  {googleSvg}
                  Đăng ký nhanh bằng Google (Gmail) — Khuyên dùng
                </button>

                <div className="relative flex items-center py-0.5">
                  <div className="flex-grow border-t border-slate-200" />
                  <span className="mx-2.5 shrink-0 text-[11px] font-medium text-slate-500">
                    hoặc tạo mật khẩu riêng
                  </span>
                  <div className="flex-grow border-t border-slate-200" />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 py-2.5 text-sm font-bold text-white shadow-sm hover:brightness-110 transition-all disabled:opacity-50"
                >
                  {loading ? 'Đang tạo tài khoản...' : 'Tạo tài khoản mới & Vào web'}
                </button>
              </form>
            ) : (
              <div className="mt-4 space-y-3 rounded-xl border border-blue-100 bg-blue-50/55 p-4">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleGoogleLogin()}
                  className="w-full flex items-center justify-center gap-2 rounded-xl border-2 border-blue-500 bg-white py-3 text-xs font-extrabold text-blue-900 hover:bg-blue-50 shadow-sm transition-all disabled:opacity-50"
                >
                  {googleSvg}
                  {loading ? 'Đang đăng nhập Google...' : 'Đăng nhập nhanh bằng Google (Gmail) — Khuyên dùng'}
                </button>

                <div className="relative flex items-center py-0.5">
                  <div className="flex-grow border-t border-slate-200" />
                  <span className="mx-2.5 shrink-0 text-[11px] font-medium text-slate-500">
                    hoặc đăng nhập bằng Tên &amp; Mật khẩu
                  </span>
                  <div className="flex-grow border-t border-slate-200" />
                </div>

                <form onSubmit={handlePasswordLogin} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tên đăng nhập (Họ và tên) hoặc Gmail <span className="text-rose-600">*</span>
                    </label>
                    <div className="relative">
                      <UserIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        value={loginIdentifier}
                        onChange={(e) => setLoginIdentifier(e.target.value)}
                        placeholder="VD: Nguyễn Bảo Ngọc hoặc ten@gmail.com"
                        className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Mật khẩu <span className="text-rose-600">*</span>
                    </label>
                    <div className="relative">
                      <KeyRound className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Nhập mật khẩu..."
                        className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-10 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {renderErrorBox()}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 py-2.5 text-sm font-bold text-white shadow-sm hover:brightness-110 transition-all disabled:opacity-50"
                  >
                    {loading ? 'Đang đăng nhập...' : 'Đăng nhập bằng Tên đăng nhập & Mật khẩu'}
                  </button>
                </form>
              </div>
            )}
          </>
        )}

        {/* Security standard note */}
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3 text-xs text-emerald-900">
          <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Hỗ trợ 2 cách vào web:</strong> Đăng ký bằng Gmail với Tên đăng nhập &amp; Mật khẩu riêng (mã hóa an toàn) hoặc xác thực trực tiếp bằng Google.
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
