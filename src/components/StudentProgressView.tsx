import React, { useEffect, useState } from 'react';
import { TrendingUp, Award, BookOpen, CheckCircle2, Lock } from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { apiFetch } from '../lib/api.ts';
import { auth, isFirestoreQuotaCircuitOpen } from '../lib/firebase.ts';
import {
  getStudentSubmission,
  listFirestoreAssignments,
  listFirestoreMaterials,
  listStudentFirestoreExamAttempts,
} from '../lib/firestoreStore.ts';
import type { ExamAttempt, Submission, User } from '../types.ts';

interface StudentProgressViewProps {
  user: User | null;
  onOpenAuth: (mode: 'login' | 'register', role?: 'teacher' | 'student') => void;
}

interface AnalyticsData {
  examAttempts: ExamAttempt[];
  submissions: Submission[];
  completedMaterialsCount: number;
  totalMaterialsCount: number;
  avgScore: number;
  scoreHistory: { label: string; score: number; date: string; type: string }[];
}

export const StudentProgressView: React.FC<StudentProgressViewProps> = ({
  user,
  onOpenAuth,
}) => {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    (async () => {
      try {
        const apiData = await apiFetch<AnalyticsData>('/api/student/analytics');

        const apiHasData =
          apiData.examAttempts.length > 0 ||
          apiData.submissions.length > 0 ||
          apiData.totalMaterialsCount > 0;

        if (!auth.currentUser || apiHasData || isFirestoreQuotaCircuitOpen()) {
          setData(apiData);
          return;
        }

        const uid = auth.currentUser.uid;
        const [fsAttempts, fsAssignments, fsMaterials] = await Promise.all([
          listStudentFirestoreExamAttempts(uid).catch(() => []),
          listFirestoreAssignments().catch(() => []),
          listFirestoreMaterials(uid).catch(() => []),
        ]);

        // Cap per-assignment submission reads to 6 most recent assignments not already in API data
        const existingSubKeys = new Set(apiData.submissions.map((s) => `${s.assignmentId}_${s.studentId}`));
        const recentAssignments = [...fsAssignments]
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          .filter((a) => !existingSubKeys.has(`${a.id}_${uid}`))
          .slice(0, 6);
        const fsSubResults = await Promise.all(
          recentAssignments.map((a) => getStudentSubmission(a.id, uid))
        );
        const fsSubmissions = fsSubResults.filter((s): s is Submission => Boolean(s));

        const seenAttempts = new Set(fsAttempts.map((a) => a.id));
        const examAttempts = [
          ...fsAttempts,
          ...apiData.examAttempts.filter((a) => !seenAttempts.has(a.id)),
        ].sort((a, b) => b.completedAt.localeCompare(a.completedAt));

        const seenSubs = new Set(fsSubmissions.map((s) => `${s.assignmentId}_${s.studentId}`));
        const submissions = [
          ...fsSubmissions,
          ...apiData.submissions.filter(
            (s) => !seenSubs.has(`${s.assignmentId}_${s.studentId}`)
          ),
        ].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));

        const fsCompletedCount = fsMaterials.filter((m) =>
          m.completedByStudentIds.includes(uid)
        ).length;
        const completedMaterialsCount = apiData.completedMaterialsCount + fsCompletedCount;
        const totalMaterialsCount = apiData.totalMaterialsCount + fsMaterials.length;

        const allScores = [
          ...examAttempts.map((a) => ({
            label: a.examTitle.slice(0, 22),
            score: a.score,
            date: a.completedAt.slice(0, 10),
            type: 'Đề luyện',
          })),
          ...submissions
            .filter((s) => s.status === 'graded')
            .map((s) => ({
              label: s.assignmentTitle.slice(0, 22),
              score: s.totalScore,
              date: s.submittedAt.slice(0, 10),
              type: 'Bài tập',
            })),
        ];

        const avgScore =
          allScores.length > 0
            ? Number(
                (allScores.reduce((acc, s) => acc + s.score, 0) / allScores.length).toFixed(2)
              )
            : 0;

        setData({
          examAttempts,
          submissions,
          completedMaterialsCount,
          totalMaterialsCount,
          avgScore,
          scoreHistory: [...allScores].reverse(),
        });
      } finally {
        setLoading(false);
      }
    })();
  }, [user?.id]);

  if (!user) {
    return (
      <div className="rounded-2xl border border-teal-200 bg-white p-10 text-center shadow-sm space-y-4">
        <Lock className="h-10 w-10 text-teal-600 mx-auto" />
        <h1 className="text-xl font-bold text-slate-900">Xem Điểm & Kết Quả Rèn Luyện Cá Nhân</h1>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Học sinh chỉ cần đăng ký và đăng nhập tài khoản miễn phí để lưu toàn bộ điểm luyện đề, bài tập được giao và lời phê của giáo viên.
        </p>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onOpenAuth('register', 'student')}
            className="rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700 shadow-xs"
          >
            Đăng ký tài khoản miễn phí
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('login', 'student')}
            className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:border-blue-500 hover:text-blue-700"
          >
            Đăng nhập
          </button>
        </div>
      </div>
    );
  }

  if (loading || !data) {
    return <div className="h-64 rounded-2xl border border-blue-100 bg-white/80 animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-blue-200/80 bg-white p-5 shadow-sm">
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
          <TrendingUp className="h-5 w-5 text-teal-600" />
          Hồ Sơ Điểm Số & Kết Quả Rèn Luyện — {user.name}
        </h1>
        <p className="mt-1 text-xs text-slate-600">
          {user.className ? `Lớp ${user.className} · ` : ''}Trường THPT Bình Long · Dữ liệu đồng bộ theo tài khoản cá nhân
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Award className="h-3.5 w-3.5 text-amber-500" />
            Điểm trung bình rèn luyện
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-amber-600 tabular-nums">
            {data.avgScore} / 10
          </div>
        </div>
        <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">Số đề đã luyện</div>
          <div className="mt-1.5 text-2xl font-extrabold text-blue-700 tabular-nums">
            {data.examAttempts.length}
          </div>
        </div>
        <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">Bài tập đã nộp</div>
          <div className="mt-1.5 text-2xl font-extrabold text-teal-600 tabular-nums">
            {data.submissions.length}
          </div>
        </div>
        <div className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <BookOpen className="h-3.5 w-3.5 text-blue-600" />
            Bài giảng tự học xong
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-slate-900 tabular-nums">
            {data.completedMaterialsCount} / {data.totalMaterialsCount}
          </div>
        </div>
      </div>

      {/* Progress Chart */}
      <div className="rounded-2xl border border-blue-200/80 bg-white p-6 shadow-sm">
        <h2 className="font-bold text-slate-900 text-sm mb-4">Biểu đồ tiến bộ điểm số qua các bài kiểm tra</h2>
        {data.scoreHistory.length === 0 ? (
          <div className="h-52 flex items-center justify-center text-xs text-slate-500">
            Hãy vào mục "Ngân hàng đề" hoặc "Bài tập" để làm bài đầu tiên và theo dõi biểu đồ điểm tại đây.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.scoreHistory}>
                <defs>
                  <linearGradient id="scoreGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0D9488" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#0D9488" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 11 }} />
                <YAxis domain={[0, 10]} tick={{ fill: '#64748B', fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#BFDBFE',
                    borderRadius: '12px',
                    fontSize: '12px',
                    color: '#0F172A',
                    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="score"
                  name="Điểm số"
                  stroke="#0D9488"
                  strokeWidth={2.5}
                  fill="url(#scoreGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Detailed History Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-blue-200/80 bg-white p-5 shadow-sm space-y-3">
          <h2 className="font-bold text-slate-900 text-sm">Lịch sử luyện đề trắc nghiệm</h2>
          {data.examAttempts.length === 0 ? (
            <div className="text-xs text-slate-500">Chưa có lượt thi thử nào.</div>
          ) : (
            <div className="space-y-2.5">
              {data.examAttempts.map((att) => (
                <div
                  key={att.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{att.examTitle}</div>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      Đúng {att.correctCount}/{att.totalQuestions} câu · Ngày {att.completedAt.slice(0, 10)}
                    </div>
                  </div>
                  <div className="text-base font-extrabold text-blue-700 tabular-nums shrink-0">
                    {att.score} đ
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-blue-200/80 bg-white p-5 shadow-sm space-y-3">
          <h2 className="font-bold text-slate-900 text-sm">Kết quả bài tập được giao & Nhận xét của Giáo viên</h2>
          {data.submissions.length === 0 ? (
            <div className="text-xs text-slate-500">Chưa có bài tập nào được nộp.</div>
          ) : (
            <div className="space-y-2.5">
              {data.submissions.map((sub) => (
                <div
                  key={sub.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900">{sub.assignmentTitle}</div>
                    <span className="text-sm font-extrabold text-teal-600 tabular-nums shrink-0">
                      {sub.totalScore} / {sub.maxTotalScore} đ
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 tabular-nums flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    <span>
                      Trắc nghiệm: {sub.mcqScore}/{sub.mcqMaxScore} ·{' '}
                      {sub.status === 'graded' ? 'Giáo viên đã chấm xong' : 'Tự luận đang chờ giáo viên chấm'}
                    </span>
                  </div>
                  {sub.essayFeedback && (
                    <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Lời phê GV: {sub.essayFeedback}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
