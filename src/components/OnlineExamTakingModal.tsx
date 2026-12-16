import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Clock,
  Flag,
  Grid,
  Loader2,
  RotateCcw,
  Send,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import { gradeFourPartExam, isShortAnswerMatch } from '../lib/examGrading.ts';
import {
  buildStudentWeaknessAnalysis,
  formatClockMMSS,
  formatDurationVi,
  getCategoryMeta,
  isQuestionAnswered,
  prepareStudentExamQuestions,
} from '../lib/onlineExamHelpers.ts';
import { EssayAttachmentGallery, EssayWorkUploader } from './EssayWorkUploader.tsx';
import { MathDiagramPreview } from './MathDiagramPreview.tsx';
import { MathFormulaInput } from './MathFormulaInput.tsx';
import { MathText } from './MathText.tsx';
import { TrueFalseTable } from './TrueFalseTable.tsx';
import type {
  EssayAttachment,
  OnlineExamAttempt,
  OnlineExamRoom,
  Question,
  QuestionType,
  User,
} from '../types.ts';

interface OnlineExamTakingModalProps {
  room: OnlineExamRoom;
  questions: Question[];
  user: User;
  previousAttempts: OnlineExamAttempt[];
  initialReviewAttempt?: OnlineExamAttempt | null;
  onSubmitAttempt: (payload: {
    answers: Record<string, number | string | Array<boolean | null>>;
    essayAttachments: Record<string, EssayAttachment[]>;
    durationUsedSec: number;
    tabSwitchCount: number;
    autoSubmitted: boolean;
  }) => Promise<OnlineExamAttempt>;
  onClose: () => void;
}

interface StoredDraft {
  answers: Record<string, number | string | Array<boolean | null>>;
  flaggedIds: string[];
  startedAtMs: number;
  tabSwitchCount: number;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

export const OnlineExamTakingModal: React.FC<OnlineExamTakingModalProps> = ({
  room,
  questions,
  user,
  previousAttempts,
  initialReviewAttempt = null,
  onSubmitAttempt,
  onClose,
}) => {
  const draftKey = `online_exam_draft_${room.id}_${user.id}`;
  const totalDurationSec = Math.max(60, room.durationMinutes * 60);

  const [reviewAttempt, setReviewAttempt] = useState<OnlineExamAttempt | null>(
    initialReviewAttempt
  );
  const [allAttempts, setAllAttempts] = useState<OnlineExamAttempt[]>(previousAttempts);

  const loadInitialDraft = (): StoredDraft => {
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredDraft>;
        if (parsed && typeof parsed.startedAtMs === 'number' && parsed.startedAtMs > 0) {
          return {
            answers: parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {},
            flaggedIds: Array.isArray(parsed.flaggedIds) ? parsed.flaggedIds : [],
            startedAtMs: parsed.startedAtMs,
            tabSwitchCount: typeof parsed.tabSwitchCount === 'number' ? parsed.tabSwitchCount : 0,
          };
        }
      }
    } catch {
      // Ignore storage read issues
    }
    return {
      answers: {},
      flaggedIds: [],
      startedAtMs: Date.now(),
      tabSwitchCount: 0,
    };
  };

  const initialDraftRef = useRef<StoredDraft | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = loadInitialDraft();
  }

  const [answers, setAnswers] = useState<Record<string, number | string | Array<boolean | null>>>(
    initialDraftRef.current.answers
  );
  const [essayAttachments, setEssayAttachments] = useState<Record<string, EssayAttachment[]>>({});
  const [flaggedIds, setFlaggedIds] = useState<string[]>(initialDraftRef.current.flaggedIds);
  const [startedAtMs, setStartedAtMs] = useState<number>(initialDraftRef.current.startedAtMs);
  const [tabSwitchCount, setTabSwitchCount] = useState<number>(
    initialDraftRef.current.tabSwitchCount
  );
  const [remainingSec, setRemainingSec] = useState<number>(() => {
    const elapsed = Math.floor((Date.now() - initialDraftRef.current!.startedAtMs) / 1000);
    return Math.max(0, totalDurationSec - elapsed);
  });

  const [submitting, setSubmitting] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [blockingMsg, setBlockingMsg] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [tabWarningVisible, setTabWarningVisible] = useState(false);

  const autoSubmitFiredRef = useRef(false);
  const answersRef = useRef(answers);
  const attachmentsRef = useRef(essayAttachments);
  const tabSwitchRef = useRef(tabSwitchCount);
  const startedAtRef = useRef(startedAtMs);

  answersRef.current = answers;
  attachmentsRef.current = essayAttachments;
  tabSwitchRef.current = tabSwitchCount;
  startedAtRef.current = startedAtMs;

  useEffect(() => {
    setAllAttempts(previousAttempts);
  }, [previousAttempts]);

  const prepared = useMemo(
    () =>
      prepareStudentExamQuestions(
        questions,
        room,
        `${user.id}:${reviewAttempt ? reviewAttempt.attemptNumber : allAttempts.length + 1}`
      ),
    [questions, room, user.id, reviewAttempt, allAttempts.length]
  );

  const groupedParts = useMemo(() => {
    const groups: Array<{
      type: QuestionType;
      title: string;
      subtitle: string;
      items: Array<{ globalIdx: number; preparedItem: (typeof prepared)[number] }>;
    }> = [
      {
        type: 'mcq',
        title: 'Phần I · Trắc nghiệm nhiều lựa chọn',
        subtitle: 'Mỗi câu chọn 1 phương án đúng nhất (A, B, C hoặc D).',
        items: [],
      },
      {
        type: 'true_false',
        title: 'Phần II · Trắc nghiệm Đúng / Sai',
        subtitle: 'Tích chọn Đúng hoặc Sai cho từng phát biểu a), b), c), d) (chấm điểm bậc thang 0,1 – 0,25 – 0,5 – 1,0).',
        items: [],
      },
      {
        type: 'short_answer',
        title: 'Phần III · Trả lời ngắn',
        subtitle: 'Nhập kết quả số hoặc dùng bàn phím công thức Toán (chấp nhận phân số, căn thức, số thập phân).',
        items: [],
      },
      {
        type: 'essay',
        title: 'Phần IV · Tự luận',
        subtitle: 'Chụp ảnh bài làm trên giấy hoặc tải tệp PDF/Word lên để giáo viên chấm điểm.',
        items: [],
      },
    ];

    prepared.forEach((item, idx) => {
      const qt: QuestionType = item.question.questionType || 'mcq';
      const target = groups.find((g) => g.type === qt) ?? groups[0];
      target.items.push({ globalIdx: idx, preparedItem: item });
    });

    return groups.filter((g) => g.items.length > 0);
  }, [prepared]);

  const answeredCount = useMemo(() => {
    return prepared.filter((item) =>
      isQuestionAnswered(
        item.question,
        answers[item.question.id],
        (essayAttachments[item.question.id] || []).length
      )
    ).length;
  }, [prepared, answers, essayAttachments]);

  // Persist draft continuously to localStorage while taking exam
  useEffect(() => {
    if (reviewAttempt) return;
    try {
      const payload: StoredDraft = {
        answers,
        flaggedIds,
        startedAtMs,
        tabSwitchCount,
      };
      localStorage.setItem(draftKey, JSON.stringify(payload));
    } catch {
      // Ignore quota issues
    }
  }, [answers, flaggedIds, startedAtMs, tabSwitchCount, draftKey, reviewAttempt]);

  const unansweredItems = useMemo(() => {
    const list: Array<{ qId: string; label: string }> = [];
    groupedParts.forEach((group) => {
      const partShort = group.title.split('·')[0].trim();
      group.items.forEach(({ preparedItem }, localIdx) => {
        const q = preparedItem.question;
        const ans = answers[q.id];
        const filesCount = (essayAttachments[q.id] || []).length;
        const done =
          (q.questionType || 'mcq') === 'essay'
            ? filesCount > 0 || (typeof ans === 'string' && ans.trim().length > 0)
            : isQuestionAnswered(q, ans, filesCount);
        if (!done) {
          list.push({ qId: q.id, label: `${partShort} - Câu ${localIdx + 1}` });
        }
      });
    });
    return list;
  }, [groupedParts, answers, essayAttachments]);

  const missingEssayQuestions = useMemo(() => {
    return prepared.filter((p) => {
      if ((p.question.questionType || 'mcq') !== 'essay') return false;
      const files = essayAttachments[p.question.id] || [];
      const text = typeof answers[p.question.id] === 'string' ? (answers[p.question.id] as string).trim() : '';
      return files.length === 0 && text.length === 0;
    });
  }, [prepared, essayAttachments, answers]);

  const handleRequestManualSubmit = () => {
    if (submitting || reviewAttempt) return;
    setBlockingMsg('');
    setConfirmSubmitOpen(true);
  };

  const executeSubmit = useCallback(
    async (autoSubmitted: boolean) => {
      if (submitting || reviewAttempt) return;

      setSubmitting(true);
      setBlockingMsg('');
      setConfirmSubmitOpen(false);

      const usedSec = Math.min(
        totalDurationSec,
        Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000))
      );

      // Sanitize answers & attachments to avoid undefined/NaN payload failures in Firestore
      const cleanAnswers: Record<string, number | string | Array<boolean | null>> = {};
      for (const [k, v] of Object.entries(answersRef.current || {})) {
        if (v === undefined) continue;
        if (typeof v === 'number') {
          if (Number.isFinite(v)) cleanAnswers[k] = v;
        } else if (typeof v === 'string') {
          cleanAnswers[k] = v;
        } else if (Array.isArray(v)) {
          cleanAnswers[k] = v.map((item) => (typeof item === 'boolean' ? item : null));
        }
      }

      const cleanAttachments: Record<string, EssayAttachment[]> = {};
      for (const [k, list] of Object.entries(attachmentsRef.current || {})) {
        if (Array.isArray(list) && list.length > 0) {
          cleanAttachments[k] = list;
        }
      }

      try {
        const saved = await onSubmitAttempt({
          answers: cleanAnswers,
          essayAttachments: cleanAttachments,
          durationUsedSec: usedSec,
          tabSwitchCount: tabSwitchRef.current,
          autoSubmitted,
        });
        try {
          localStorage.removeItem(draftKey);
        } catch {
          // Ignore
        }
        setReviewAttempt(saved);
        setAllAttempts((prev) => {
          const exists = prev.some((a) => a.id === saved.id);
          return exists ? prev.map((a) => (a.id === saved.id ? saved : a)) : [...prev, saved];
        });
      } catch (err) {
        setBlockingMsg(
          err instanceof Error
            ? `Chưa nộp được bài: ${err.message}. Em giữ nguyên màn hình và bấm "Thử nộp lại" nhé!`
            : 'Mạng đang chập chờn nên chưa nộp được bài. Em giữ nguyên màn hình và bấm "Thử nộp lại" nhé!'
        );
        autoSubmitFiredRef.current = false;
      } finally {
        setSubmitting(false);
      }
    },
    [submitting, reviewAttempt, totalDurationSec, onSubmitAttempt, draftKey]
  );

  // Live countdown timer
  useEffect(() => {
    if (reviewAttempt) return;
    const tick = () => {
      const elapsed = Math.floor((Date.now() - startedAtRef.current) / 1000);
      const nextRemaining = Math.max(0, totalDurationSec - elapsed);
      setRemainingSec(nextRemaining);
      if (nextRemaining <= 0 && !autoSubmitFiredRef.current) {
        autoSubmitFiredRef.current = true;
        void executeSubmit(true);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [reviewAttempt, totalDurationSec, executeSubmit]);

  // Anti-cheat tab switch detector
  useEffect(() => {
    if (reviewAttempt || !room.detectTabSwitch) return;
    const onVisibilityChange = () => {
      if (document.hidden) {
        setTabSwitchCount((c) => c + 1);
        setTabWarningVisible(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [reviewAttempt, room.detectTabSwitch]);

  const toggleFlag = (qId: string) => {
    setFlaggedIds((prev) =>
      prev.includes(qId) ? prev.filter((id) => id !== qId) : [...prev, qId]
    );
  };

  const scrollToQuestion = (qId: string) => {
    const el = document.getElementById(`online-exam-q-${qId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setMobileNavOpen(false);
  };

  const handleStartRetake = () => {
    try {
      localStorage.removeItem(draftKey);
    } catch {
      // Ignore
    }
    const now = Date.now();
    autoSubmitFiredRef.current = false;
    setAnswers({});
    setEssayAttachments({});
    setFlaggedIds([]);
    setStartedAtMs(now);
    setTabSwitchCount(0);
    setRemainingSec(totalDurationSec);
    setTabWarningVisible(false);
    setBlockingMsg('');
    setReviewAttempt(null);
  };

  const catMeta = getCategoryMeta(room.category);
  const canShowSolutions =
    Boolean(reviewAttempt) && (room.showSolutionsAfterSubmit || room.status === 'closed');

  const timerTone =
    remainingSec <= 60
      ? 'border-rose-300 bg-rose-50 text-rose-800'
      : remainingSec <= 300
        ? 'border-amber-300 bg-amber-50 text-amber-800'
        : 'border-slate-200 bg-slate-50 text-slate-900';

  const weaknessInsight = useMemo(
    () => (reviewAttempt ? buildStudentWeaknessAnalysis(reviewAttempt) : null),
    [reviewAttempt]
  );

  // Also preview grading for review view
  const liveGradeCheck = useMemo(() => {
    if (!reviewAttempt) return null;
    return gradeFourPartExam(questions, reviewAttempt.answers || {});
  }, [reviewAttempt, questions]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Responsive Sticky Top Bar: never clips Nộp bài on narrow phones / Zalo WebView */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-3 sm:px-6 py-2.5 shrink-0">
        <div className="mx-auto max-w-[1360px] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
          <div className="flex items-start justify-between gap-2 min-w-0 sm:flex-1">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">{room.title}</h2>
              <div className="text-[11px] sm:text-xs text-slate-500 flex items-center gap-1.5 truncate">
                <span className="truncate">{catMeta.shortLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">
                  {user.name}
                  {user.className ? ` (${user.className})` : ''}
                </span>
                {!reviewAttempt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums font-semibold text-slate-700 shrink-0">
                      {answeredCount}/{prepared.length} câu
                    </span>
                  </>
                )}
              </div>
            </div>

            {!reviewAttempt && (
              <button
                type="button"
                onClick={onClose}
                title="Tạm rời giao diện (bài làm vẫn được tự lưu)"
                className="sm:hidden inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 sm:gap-3 shrink-0">
            {!reviewAttempt ? (
              <>
                {/* Live Countdown Clock */}
                <div
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 font-mono text-xs sm:text-base font-bold tabular-nums shrink-0 ${timerTone}`}
                  aria-live="polite"
                >
                  <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                  <span>{formatClockMMSS(remainingSec)}</span>
                  {remainingSec <= 60 && (
                    <span className="hidden md:inline font-sans text-xs font-semibold ml-1">
                      Còn dưới 1 phút
                    </span>
                  )}
                  {remainingSec > 60 && remainingSec <= 300 && (
                    <span className="hidden md:inline font-sans text-xs font-semibold ml-1">
                      Sắp hết giờ
                    </span>
                  )}
                </div>

                {/* Mobile Navigator Toggle */}
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  className="lg:hidden inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Grid className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  Phiếu câu
                </button>

                {/* Primary Submit CTA */}
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleRequestManualSubmit}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F2D7A] px-3.5 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-bold text-white hover:bg-blue-900 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  )}
                  {submitting ? 'Đang nộp...' : 'Nộp bài'}
                </button>
              </>
            ) : (
              <>
                {room.allowRetake && room.status === 'open' && (
                  <button
                    type="button"
                    onClick={handleStartRetake}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs sm:text-sm font-bold text-white hover:bg-teal-700 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Làm lại nâng điểm
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <X className="h-4 w-4" />
                  Thoát phòng thi
                </button>
              </>
            )}

            {!reviewAttempt && (
              <button
                type="button"
                onClick={onClose}
                title="Tạm rời giao diện (bài làm vẫn được tự lưu)"
                className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Always-visible Sticky Alert Area (outside scroll container so errors are NEVER hidden off-screen) */}
      {((!reviewAttempt && tabWarningVisible && room.detectTabSwitch) || blockingMsg) && (
        <div className="z-20 shrink-0 border-b border-slate-200 bg-white px-3 sm:px-6 py-2 space-y-2">
          <div className="mx-auto max-w-[1360px] space-y-2">
            {!reviewAttempt && tabWarningVisible && room.detectTabSwitch && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs sm:text-sm text-amber-950 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    Hệ thống ghi nhận em vừa rời màn hình phòng thi (
                    <strong className="tabular-nums">{tabSwitchCount}</strong> lần). Em hãy giữ nguyên
                    màn hình làm bài nhé.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setTabWarningVisible(false)}
                  className="text-amber-800 hover:text-amber-950 shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {blockingMsg && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm text-rose-900 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>{blockingMsg}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!reviewAttempt && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void executeSubmit(false)}
                      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
                    >
                      {submitting ? 'Đang thử lại...' : 'Thử nộp lại'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setBlockingMsg('')}
                    className="text-rose-700 hover:text-rose-950 shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-5">
        <div className="mx-auto max-w-[1360px]">

          {/* ================================================= */}
          {/* POST-SUBMIT RESULT & WEAKNESS ANALYTICS DASHBOARD */}
          {/* ================================================= */}
          {reviewAttempt && (
            <div className="mb-6 space-y-5">
              {/* Top Result Summary Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>
                        {reviewAttempt.autoSubmitted
                          ? 'Hết giờ — Hệ thống đã tự động thu bài'
                          : 'Đã nộp bài thành công'}
                      </span>
                    </div>
                    <h3 className="text-xl sm:text-2xl font-bold text-slate-950">
                      Kết quả lượt thi #{reviewAttempt.attemptNumber}
                    </h3>
                    <div className="text-xs sm:text-sm text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
                      <span>Thời gian làm: {formatDurationVi(reviewAttempt.durationUsedSec)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Trọn vẹn: {reviewAttempt.correctCount}/{reviewAttempt.totalQuestions} câu
                      </span>
                      {room.detectTabSwitch && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              reviewAttempt.tabSwitchCount > 0
                                ? 'font-semibold text-amber-700'
                                : 'text-slate-600'
                            }
                          >
                            Rời màn hình: {reviewAttempt.tabSwitchCount} lần
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-left sm:text-right">
                    <div className="text-xs font-semibold text-slate-500">Tổng điểm hiện tại</div>
                    <div className="mt-0.5 text-3xl sm:text-4xl font-extrabold text-[#0F2D7A] tabular-nums">
                      {reviewAttempt.totalScore}
                      <span className="text-lg font-semibold text-slate-400">
                        {' '}
                        / {reviewAttempt.maxTotalScore}
                      </span>
                    </div>
                    {reviewAttempt.status === 'pending_grading' && (
                      <div className="mt-1 text-xs font-semibold text-amber-700">
                        Phần Tự luận đang chờ thầy/cô chấm thêm điểm
                      </div>
                    )}
                  </div>
                </div>

                {/* 4-Part Breakdown & Weakness Insight */}
                {weaknessInsight && weaknessInsight.parts.length > 0 && (
                  <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    <div className="lg:col-span-7 space-y-3">
                      <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                        <Award className="h-4 w-4 text-blue-700" />
                        Chi tiết điểm theo từng phần
                      </h4>
                      <div className="space-y-2.5">
                        {weaknessInsight.parts.map((pt) => {
                          const barColor =
                            pt.percent >= 80
                              ? 'bg-emerald-600'
                              : pt.percent >= 50
                                ? 'bg-blue-600'
                                : 'bg-rose-600';
                          return (
                            <div key={pt.partKey} className="space-y-1">
                              <div className="flex items-center justify-between text-xs sm:text-sm">
                                <span className="font-medium text-slate-800">{pt.label}</span>
                                <span className="font-semibold text-slate-900 tabular-nums">
                                  {pt.score} / {pt.max} điểm ({pt.percent}%)
                                </span>
                              </div>
                              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${barColor}`}
                                  style={{ width: `${Math.min(100, Math.max(4, pt.percent))}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <TrendingUp className="h-4 w-4 text-teal-700" />
                        Nhận xét &amp; hướng ôn tập nhanh
                      </div>
                      {weaknessInsight.weakest && weaknessInsight.weakest.percent < 85 && (
                        <div className="text-xs text-slate-700">
                          Phần cần ưu tiên cải thiện:{' '}
                          <strong className="text-rose-700">
                            {weaknessInsight.weakest.label} ({weaknessInsight.weakest.percent}%)
                          </strong>
                        </div>
                      )}
                      <p className="text-xs sm:text-sm leading-relaxed text-slate-700">
                        {weaknessInsight.recommendation}
                      </p>
                      {reviewAttempt.essayFeedback && (
                        <div className="pt-2 mt-2 border-t border-slate-200 text-xs text-slate-800">
                          <span className="font-bold text-slate-900">Lời phê của thầy/cô: </span>
                          {reviewAttempt.essayFeedback}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Progress History across Practice Attempts */}
                {allAttempts.length >= 2 && (
                  <div className="mt-5 pt-5 border-t border-slate-200 space-y-3">
                    <h4 className="text-sm font-bold text-slate-900">
                      Tiến độ các lần luyện đề ({allAttempts.length} lượt)
                    </h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs sm:text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2 pr-3 font-semibold">Lượt thi</th>
                            <th className="py-2 px-3 font-semibold text-right">Điểm số</th>
                            <th className="py-2 px-3 font-semibold text-right">Thời gian</th>
                            <th className="py-2 pl-3 font-semibold text-right">Xem bài</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 tabular-nums">
                          {allAttempts.map((att) => (
                            <tr
                              key={att.id}
                              className={att.id === reviewAttempt.id ? 'bg-blue-50/60' : ''}
                            >
                              <td className="py-2 pr-3 font-medium text-slate-900">
                                Lần #{att.attemptNumber}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-[#0F2D7A]">
                                {att.totalScore} / {att.maxTotalScore}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600">
                                {formatDurationVi(att.durationUsedSec)}
                              </td>
                              <td className="py-2 pl-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => setReviewAttempt(att)}
                                  className="text-xs font-semibold text-blue-700 hover:underline"
                                >
                                  {att.id === reviewAttempt.id ? 'Đang xem' : 'Xem lại'}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {!canShowSolutions && (
                  <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                    Thầy/cô đang tạm ẩn đáp án chi tiết trong khi phòng kiểm tra còn mở. Khi phòng
                    thi đóng, em có thể quay lại xem đầy đủ lời giải.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================= */}
          {/* TWO-ZONE EXAM PAPER + STICKY NAVIGATOR            */}
          {/* ================================================= */}
          {(!reviewAttempt || canShowSolutions) && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left / Main Zone (~70% desktop): Exam Paper */}
              <div className="lg:col-span-8 xl:col-span-9 space-y-6">
                {room.instructions && !reviewAttempt && (
                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs sm:text-sm text-slate-700">
                    <span className="font-bold text-slate-900">Dặn dò của thầy/cô: </span>
                    {room.instructions}
                  </div>
                )}

                {groupedParts.map((group) => (
                  <section key={group.type} className="space-y-4">
                    <div className="border-b border-slate-200 pb-2">
                      <h3 className="text-base sm:text-lg font-bold text-slate-950">
                        {group.title}
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">{group.subtitle}</p>
                    </div>

                    <div className="space-y-4">
                      {group.items.map(({ globalIdx, preparedItem }, localIdx) => {
                        const q = preparedItem.question;
                        const qt: QuestionType = q.questionType || 'mcq';
                        const activeAnswers = reviewAttempt ? reviewAttempt.answers : answers;
                        const activeAttachments = reviewAttempt
                          ? reviewAttempt.essayAttachments || {}
                          : essayAttachments;
                        const ansVal = activeAnswers[q.id];
                        const isFlagged = flaggedIds.includes(q.id);
                        const labelText = `Câu ${localIdx + 1}`;

                        // PART II: True/False uses clean 3-column TrueFalseTable
                        if (qt === 'true_false' && Array.isArray(q.trueFalseItems)) {
                          const tfChoices: Array<boolean | null> = Array.isArray(ansVal)
                            ? [
                                ansVal[0] ?? null,
                                ansVal[1] ?? null,
                                ansVal[2] ?? null,
                                ansVal[3] ?? null,
                              ]
                            : [null, null, null, null];

                          return (
                            <div
                              key={q.id}
                              id={`online-exam-q-${q.id}`}
                              className="space-y-2 scroll-mt-24"
                            >
                              {!reviewAttempt && (
                                <div className="flex items-center justify-end">
                                  <button
                                    type="button"
                                    onClick={() => toggleFlag(q.id)}
                                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                                      isFlagged
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                                    }`}
                                  >
                                    <Flag className="h-3.5 w-3.5" />
                                    {isFlagged ? 'Đã đánh dấu xem lại' : 'Đánh dấu xem lại'}
                                  </button>
                                </div>
                              )}
                              <TrueFalseTable
                                questionLabel={labelText}
                                stem={q.content}
                                visualNode={
                                  q.visualSpec || q.imageDataUrl ? (
                                    <MathDiagramPreview
                                      role="question"
                                      spec={q.visualSpec}
                                      imageDataUrl={q.imageDataUrl}
                                      hideWhenEmpty
                                      compact
                                    />
                                  ) : undefined
                                }
                                statements={q.trueFalseItems.map((st, sIdx) => ({
                                  letter: ['a', 'b', 'c', 'd'][sIdx] || String(sIdx + 1),
                                  text: st.text,
                                  isTrue: st.isTrue,
                                }))}
                                choices={tfChoices}
                                disabled={Boolean(reviewAttempt)}
                                showResult={canShowSolutions}
                                onSelect={(sIdx, val) => {
                                  if (reviewAttempt) return;
                                  setAnswers((prev) => {
                                    const cur = Array.isArray(prev[q.id])
                                      ? [...(prev[q.id] as Array<boolean | null>)]
                                      : [null, null, null, null];
                                    cur[sIdx] = val;
                                    return { ...prev, [q.id]: cur };
                                  });
                                }}
                              />
                              {canShowSolutions && (q.explanation || q.solutionVisualSpec || q.solutionImageDataUrl) && (
                                <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs sm:text-sm text-slate-700 leading-relaxed space-y-2">
                                  {q.explanation && (
                                    <div>
                                      <span className="font-bold text-slate-900 mr-1.5">
                                        Lời giải chi tiết:
                                      </span>
                                      <MathText text={q.explanation} className="inline" />
                                    </div>
                                  )}
                                  <MathDiagramPreview
                                    role="solution"
                                    spec={q.solutionVisualSpec}
                                    imageDataUrl={q.solutionImageDataUrl}
                                    hideWhenEmpty
                                    compact
                                  />
                                </div>
                              )}
                            </div>
                          );
                        }

                        // PART I: MCQ 4 choices
                        if (qt === 'mcq') {
                          const pickedCanonical = typeof ansVal === 'number' ? ansVal : null;
                          const isCorrectMcq =
                            canShowSolutions && pickedCanonical === q.correctIndex;

                          return (
                            <article
                              key={q.id}
                              id={`online-exam-q-${q.id}`}
                              className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5 scroll-mt-24"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="text-sm sm:text-[15px] leading-relaxed text-slate-900">
                                  <span className="font-bold text-slate-950 mr-1.5">
                                    {labelText}.
                                  </span>
                                  <MathText text={q.content} className="inline" />
                                </div>

                                {!reviewAttempt ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleFlag(q.id)}
                                    title="Đánh dấu xem lại sau"
                                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold shrink-0 transition-colors ${
                                      isFlagged
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                                    }`}
                                  >
                                    <Flag className="h-3.5 w-3.5" />
                                    <span className="hidden sm:inline">
                                      {isFlagged ? 'Xem lại' : 'Đánh dấu'}
                                    </span>
                                  </button>
                                ) : (
                                  <span
                                    className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 ${
                                      isCorrectMcq ? 'text-emerald-700' : 'text-rose-700'
                                    }`}
                                  >
                                    {isCorrectMcq ? (
                                      <>
                                        <Check className="h-4 w-4" /> Đúng
                                      </>
                                    ) : (
                                      <>
                                        <X className="h-4 w-4" /> Sai
                                      </>
                                    )}
                                  </span>
                                )}
                              </div>

                              <MathDiagramPreview
                                role="question"
                                spec={q.visualSpec}
                                imageDataUrl={q.imageDataUrl}
                                hideWhenEmpty
                                compact
                              />

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {preparedItem.optionOrder.map((canonicalIdx, displayIdx) => {
                                  const optText = q.options[canonicalIdx] ?? '';
                                  const isPicked = pickedCanonical === canonicalIdx;
                                  const isKey = canonicalIdx === q.correctIndex;

                                  let btnStyle =
                                    'border-slate-200 bg-white text-slate-800 hover:border-blue-400 hover:bg-blue-50/40';
                                  if (canShowSolutions) {
                                    if (isKey) {
                                      btnStyle =
                                        'border-emerald-500 bg-emerald-50 text-emerald-950 font-semibold';
                                    } else if (isPicked && !isKey) {
                                      btnStyle = 'border-rose-400 bg-rose-50 text-rose-950';
                                    } else {
                                      btnStyle = 'border-slate-200 bg-slate-50/60 text-slate-600';
                                    }
                                  } else if (isPicked) {
                                    btnStyle =
                                      'border-blue-600 bg-blue-50 text-blue-950 font-semibold';
                                  }

                                  return (
                                    <button
                                      key={displayIdx}
                                      type="button"
                                      disabled={Boolean(reviewAttempt)}
                                      onClick={() =>
                                        setAnswers((prev) => ({
                                          ...prev,
                                          [q.id]: canonicalIdx,
                                        }))
                                      }
                                      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left text-sm min-h-[44px] transition-colors ${btnStyle}`}
                                    >
                                      <span
                                        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-xs font-bold ${
                                          isPicked
                                            ? 'border-blue-600 bg-blue-600 text-white'
                                            : canShowSolutions && isKey
                                              ? 'border-emerald-600 bg-emerald-600 text-white'
                                              : 'border-slate-300 bg-white text-slate-700'
                                        }`}
                                      >
                                        {OPTION_LETTERS[displayIdx]}
                                      </span>
                                      <MathText text={optText} className="leading-relaxed" />
                                    </button>
                                  );
                                })}
                              </div>

                              {canShowSolutions && (q.explanation || q.solutionVisualSpec || q.solutionImageDataUrl) && (
                                <div className="pt-3 border-t border-slate-100 text-xs sm:text-sm text-slate-700 leading-relaxed space-y-2">
                                  {q.explanation && (
                                    <div>
                                      <span className="font-bold text-slate-900 mr-1.5">
                                        Lời giải:
                                      </span>
                                      <MathText text={q.explanation} className="inline" />
                                    </div>
                                  )}
                                  <MathDiagramPreview
                                    role="solution"
                                    spec={q.solutionVisualSpec}
                                    imageDataUrl={q.solutionImageDataUrl}
                                    hideWhenEmpty
                                    compact
                                  />
                                </div>
                              )}
                            </article>
                          );
                        }

                        // PART III: Short Answer with MathFormulaInput
                        if (qt === 'short_answer') {
                          const textVal = typeof ansVal === 'string' ? ansVal : '';
                          const isMatch =
                            canShowSolutions && isShortAnswerMatch(textVal, q.shortAnswer);

                          return (
                            <article
                              key={q.id}
                              id={`online-exam-q-${q.id}`}
                              className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5 scroll-mt-24"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="text-sm sm:text-[15px] leading-relaxed text-slate-900">
                                  <span className="font-bold text-slate-950 mr-1.5">
                                    {labelText}.
                                  </span>
                                  <MathText text={q.content} className="inline" />
                                </div>
                                {!reviewAttempt && (
                                  <button
                                    type="button"
                                    onClick={() => toggleFlag(q.id)}
                                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold shrink-0 ${
                                      isFlagged
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                                    }`}
                                  >
                                    <Flag className="h-3.5 w-3.5" />
                                    <span className="hidden sm:inline">
                                      {isFlagged ? 'Xem lại' : 'Đánh dấu'}
                                    </span>
                                  </button>
                                )}
                              </div>

                              <MathDiagramPreview
                                role="question"
                                spec={q.visualSpec}
                                imageDataUrl={q.imageDataUrl}
                                hideWhenEmpty
                                compact
                              />

                              <MathFormulaInput
                                value={textVal}
                                disabled={Boolean(reviewAttempt)}
                                onChange={(val) =>
                                  setAnswers((prev) => ({
                                    ...prev,
                                    [q.id]: val,
                                  }))
                                }
                                placeholder="Nhập đáp số hoặc chọn công thức Toán (VD: -3/4, 2√3, 12,5)..."
                              />

                              {canShowSolutions && (
                                <div className="pt-3 border-t border-slate-100 space-y-2 text-xs sm:text-sm">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={`inline-flex items-center gap-1 font-bold ${
                                        isMatch ? 'text-emerald-700' : 'text-rose-700'
                                      }`}
                                    >
                                      {isMatch ? (
                                        <>
                                          <Check className="h-4 w-4" /> Trả lời chính xác
                                        </>
                                      ) : (
                                        <>
                                          <X className="h-4 w-4" /> Chưa khớp đáp án
                                        </>
                                      )}
                                    </span>
                                    <span className="text-slate-400">·</span>
                                    <span className="text-slate-800">
                                      Đáp án chuẩn:{' '}
                                      <strong className="text-emerald-800">
                                        <MathText
                                          text={q.shortAnswer || '—'}
                                          className="inline"
                                        />
                                      </strong>
                                    </span>
                                  </div>
                                  {q.explanation && (
                                    <div className="text-slate-700 leading-relaxed">
                                      <span className="font-bold text-slate-900 mr-1.5">
                                        Lời giải:
                                      </span>
                                      <MathText text={q.explanation} className="inline" />
                                    </div>
                                  )}
                                  <MathDiagramPreview
                                    role="solution"
                                    spec={q.solutionVisualSpec}
                                    imageDataUrl={q.solutionImageDataUrl}
                                    hideWhenEmpty
                                    compact
                                  />
                                </div>
                              )}
                            </article>
                          );
                        }

                        // PART IV: Essay with mandatory EssayWorkUploader
                        const essayFiles = activeAttachments[q.id] || [];
                        const essayNote = typeof ansVal === 'string' ? ansVal : '';
                        return (
                          <article
                            key={q.id}
                            id={`online-exam-q-${q.id}`}
                            className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5 scroll-mt-24"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="text-sm sm:text-[15px] leading-relaxed text-slate-900">
                                <span className="font-bold text-slate-950 mr-1.5">
                                  {labelText}.
                                </span>
                                <MathText text={q.content} className="inline" />
                              </div>
                              <span className="text-xs font-semibold text-slate-500 tabular-nums shrink-0">
                                {q.points ?? 1} điểm
                              </span>
                            </div>

                            <MathDiagramPreview
                              role="question"
                              spec={q.visualSpec}
                              imageDataUrl={q.imageDataUrl}
                              hideWhenEmpty
                              compact
                            />

                            {!reviewAttempt ? (
                              <div className="space-y-3">
                                <EssayWorkUploader
                                  attachments={essayFiles}
                                  onChange={(files) =>
                                    setEssayAttachments((prev) => ({ ...prev, [q.id]: files }))
                                  }
                                />
                                <textarea
                                  rows={2}
                                  value={essayNote}
                                  onChange={(e) =>
                                    setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                                  }
                                  placeholder="Ghi chú thêm cho thầy/cô (không bắt buộc)..."
                                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                                />
                              </div>
                            ) : (
                              <div className="space-y-2.5">
                                {essayFiles.length > 0 && (
                                  <EssayAttachmentGallery attachments={essayFiles} />
                                )}
                                {essayNote && (
                                  <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
                                    <strong>Ghi chú bài làm: </strong>
                                    {essayNote}
                                  </div>
                                )}
                                {typeof reviewAttempt.essayScores?.[q.id] === 'number' && (
                                  <div className="text-xs font-bold text-emerald-700 tabular-nums">
                                    Điểm giáo viên chấm: {reviewAttempt.essayScores[q.id]} /{' '}
                                    {q.points ?? 1} điểm
                                  </div>
                                )}
                                {canShowSolutions && (q.explanation || q.solutionVisualSpec || q.solutionImageDataUrl) && (
                                  <div className="pt-3 border-t border-slate-100 text-xs sm:text-sm text-slate-700 leading-relaxed space-y-2">
                                    {q.explanation && (
                                      <div>
                                        <span className="font-bold text-slate-900 mr-1.5">
                                          Hướng dẫn chấm / Lời giải:
                                        </span>
                                        <MathText text={q.explanation} className="inline" />
                                      </div>
                                    )}
                                    <MathDiagramPreview
                                      role="solution"
                                      spec={q.solutionVisualSpec}
                                      imageDataUrl={q.solutionImageDataUrl}
                                      hideWhenEmpty
                                      compact
                                    />
                                  </div>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))}

                {/* Prominent End-of-Exam Submit Card (always right after the last question on mobile & desktop) */}
                {!reviewAttempt && prepared.length > 0 && (
                  <div className="rounded-2xl border-2 border-blue-200 bg-blue-50/70 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div className="space-y-1">
                      <h4 className="text-base font-bold text-slate-950">
                        Hoàn thành bài thi trực tuyến
                      </h4>
                      <p className="text-xs sm:text-sm text-slate-700 tabular-nums">
                        Em đã trả lời{' '}
                        <strong className="text-[#0F2D7A]">
                          {answeredCount}/{prepared.length}
                        </strong>{' '}
                        câu hỏi.
                        {unansweredItems.length > 0
                          ? ` Còn ${unansweredItems.length} câu chưa làm — em có thể kiểm tra lại hoặc nộp ngay.`
                          : ' Em đã trả lời đầy đủ tất cả các câu hỏi!'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleRequestManualSubmit}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2D7A] px-6 py-3 text-sm font-bold text-white hover:bg-blue-900 disabled:opacity-60 shadow-sm transition-colors whitespace-nowrap shrink-0"
                    >
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      {submitting ? 'Đang nộp bài...' : 'Hoàn thành & Nộp bài thi'}
                    </button>
                  </div>
                )}
              </div>

              {/* Right Zone (~30% desktop sticky Question Navigator) */}
              <aside className="hidden lg:block lg:col-span-4 xl:col-span-3 lg:sticky lg:top-20">
                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <h4 className="text-sm font-bold text-slate-900">Phiếu điều hướng câu hỏi</h4>
                    <span className="text-xs font-semibold text-slate-600 tabular-nums">
                      {reviewAttempt
                        ? `${reviewAttempt.correctCount}/${reviewAttempt.totalQuestions} đúng`
                        : `${answeredCount}/${prepared.length} đã làm`}
                    </span>
                  </div>

                  {/* Legend */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-3 w-3 rounded border border-blue-600 bg-blue-600 inline-block" />
                      Đã làm
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-3 w-3 rounded border border-slate-300 bg-white inline-block" />
                      Chưa làm
                    </span>
                    {!reviewAttempt && (
                      <span className="inline-flex items-center gap-1">
                        <Flag className="h-3 w-3 text-amber-600" />
                        Xem lại ({flaggedIds.length})
                      </span>
                    )}
                  </div>

                  {/* Question Grid grouped cleanly by part */}
                  <div className="space-y-3.5 max-h-[55vh] overflow-y-auto pr-1">
                    {groupedParts.map((group) => (
                      <div key={group.type} className="space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-500">
                          {group.title.split('·')[0].trim()} ({group.items.length} câu)
                        </div>
                        <div className="grid grid-cols-5 gap-1.5">
                          {group.items.map(({ preparedItem }, localIdx) => {
                            const q = preparedItem.question;
                            const activeAns = reviewAttempt ? reviewAttempt.answers : answers;
                            const activeFiles = reviewAttempt
                              ? reviewAttempt.essayAttachments || {}
                              : essayAttachments;
                            const done = isQuestionAnswered(
                              q,
                              activeAns[q.id],
                              (activeFiles[q.id] || []).length
                            );
                            const flagged = !reviewAttempt && flaggedIds.includes(q.id);

                            let cellClass =
                              'border-slate-200 bg-white text-slate-700 hover:border-blue-400';
                            if (canShowSolutions && liveGradeCheck) {
                              const qt = q.questionType || 'mcq';
                              if (qt === 'mcq') {
                                cellClass =
                                  activeAns[q.id] === q.correctIndex
                                    ? 'border-emerald-600 bg-emerald-600 text-white'
                                    : 'border-rose-500 bg-rose-50 text-rose-800';
                              } else if (qt === 'short_answer') {
                                cellClass = isShortAnswerMatch(activeAns[q.id], q.shortAnswer)
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-rose-500 bg-rose-50 text-rose-800';
                              } else if (done) {
                                cellClass = 'border-blue-600 bg-blue-50 text-blue-900';
                              }
                            } else if (flagged) {
                              cellClass = 'border-amber-500 bg-amber-50 text-amber-900 font-bold';
                            } else if (done) {
                              cellClass = 'border-blue-600 bg-blue-600 text-white font-bold';
                            }

                            return (
                              <button
                                key={q.id}
                                type="button"
                                onClick={() => scrollToQuestion(q.id)}
                                className={`relative h-10 rounded-lg border text-xs tabular-nums transition-colors ${cellClass}`}
                                aria-label={`Đi tới câu ${localIdx + 1}`}
                              >
                                {localIdx + 1}
                                {flagged && (
                                  <Flag className="h-2.5 w-2.5 text-amber-600 absolute top-1 right-1" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  {!reviewAttempt && (
                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        Bài làm được tự động lưu liên tục trên máy. Hết giờ hệ thống sẽ tự thu bài
                        trọn vẹn.
                      </p>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleRequestManualSubmit}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F2D7A] px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-60 transition-colors"
                      >
                        <Send className="h-4 w-4" />
                        Hoàn thành &amp; Nộp bài
                      </button>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          )}
        </div>
      </div>

      {/* Always-visible Sticky Mobile / Tablet Bottom Action Bar */}
      {!reviewAttempt && (
        <div className="lg:hidden z-20 shrink-0 border-t border-slate-200 bg-white px-3 pt-2.5 pb-[max(0.65rem,env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(15,23,42,0.06)]">
          <div className="mx-auto max-w-[1360px] flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0 tabular-nums"
            >
              <Grid className="h-4 w-4 text-slate-600" />
              <span>
                {answeredCount}/{prepared.length} câu
              </span>
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={handleRequestManualSubmit}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2D7A] px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-900 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {submitting ? 'Đang nộp bài...' : 'Hoàn thành & Nộp bài'}
            </button>
          </div>
        </div>
      )}

      {/* Mobile / Tablet Question Navigator Modal Overlay */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-[55] lg:hidden flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-white p-4 sm:p-5 space-y-4 max-h-[85vh] flex flex-col shadow-xl">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 shrink-0">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Phiếu điều hướng câu hỏi</h4>
                <p className="text-xs text-slate-500 tabular-nums">
                  {reviewAttempt
                    ? `Đúng ${reviewAttempt.correctCount}/${reviewAttempt.totalQuestions} câu`
                    : `Đã làm ${answeredCount}/${prepared.length} câu`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3.5 pr-1">
              {groupedParts.map((group) => (
                <div key={group.type} className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-500">
                    {group.title.split('·')[0].trim()} ({group.items.length} câu)
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {group.items.map(({ preparedItem }, localIdx) => {
                      const q = preparedItem.question;
                      const activeAns = reviewAttempt ? reviewAttempt.answers : answers;
                      const activeFiles = reviewAttempt
                        ? reviewAttempt.essayAttachments || {}
                        : essayAttachments;
                      const done = isQuestionAnswered(
                        q,
                        activeAns[q.id],
                        (activeFiles[q.id] || []).length
                      );
                      const flagged = !reviewAttempt && flaggedIds.includes(q.id);
                      const cellClass = flagged
                        ? 'border-amber-500 bg-amber-50 text-amber-900 font-bold'
                        : done
                          ? 'border-blue-600 bg-blue-600 text-white font-bold'
                          : 'border-slate-200 bg-white text-slate-700';

                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => scrollToQuestion(q.id)}
                          className={`relative h-10 rounded-lg border text-xs tabular-nums ${cellClass}`}
                        >
                          {localIdx + 1}
                          {flagged && (
                            <Flag className="h-2.5 w-2.5 text-amber-600 absolute top-1 right-1" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {!reviewAttempt && (
              <div className="pt-3 border-t border-slate-100 shrink-0">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setMobileNavOpen(false);
                    handleRequestManualSubmit();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2D7A] px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-900 disabled:opacity-60"
                >
                  <Send className="h-4 w-4" />
                  Hoàn thành &amp; Nộp bài
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Centered Fixed Submit Confirmation Modal (NEVER hidden off-screen regardless of scroll position) */}
      {!reviewAttempt && confirmSubmitOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-base sm:text-lg font-bold text-slate-950">
                  Xác nhận nộp bài thi?
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 tabular-nums">
                  Em đã làm{' '}
                  <strong className="text-[#0F2D7A]">
                    {answeredCount}/{prepared.length}
                  </strong>{' '}
                  câu hỏi · Còn lại <strong>{formatClockMMSS(remainingSec)}</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {unansweredItems.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-2">
                <div className="text-xs font-bold text-amber-950">
                  Còn {unansweredItems.length} câu chưa trả lời (bấm để quay lại làm):
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {unansweredItems.slice(0, 16).map((item) => (
                    <button
                      key={item.qId}
                      type="button"
                      onClick={() => {
                        setConfirmSubmitOpen(false);
                        scrollToQuestion(item.qId);
                      }}
                      className="rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      {item.label}
                    </button>
                  ))}
                  {unansweredItems.length > 16 && (
                    <span className="text-[11px] text-amber-800 self-center">
                      +{unansweredItems.length - 16} câu khác
                    </span>
                  )}
                </div>
              </div>
            )}

            {missingEssayQuestions.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900 space-y-1.5">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                  Đề có {missingEssayQuestions.length} câu Tự luận (Phần IV) chưa tải ảnh/nhập lời giải
                </div>
                <p className="leading-relaxed text-rose-800">
                  Em nên quay lại chụp ảnh bài làm tự luận tải lên để thầy chấm điểm Phần IV. Nếu em
                  chỉ muốn nộp bài ngay bây giờ, máy vẫn chấm tự động đầy đủ Phần I, II, III.
                </p>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(false)}
                className="w-full sm:w-auto rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Quay lại làm tiếp
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void executeSubmit(false)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0F2D7A] px-5 py-2.5 text-xs sm:text-sm font-bold text-white hover:bg-blue-900 disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                {submitting ? 'Đang nộp bài...' : 'Xác nhận nộp bài ngay'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
