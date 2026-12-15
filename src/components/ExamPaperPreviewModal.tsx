import React, { useState } from 'react';
import { Download, Eye, EyeOff, FileText, Loader2, Printer, X } from 'lucide-react';
import type { Exam, Question } from '../types.ts';
import { MathText } from './MathText.tsx';
import { MathDiagramPreview } from './MathDiagramPreview.tsx';
import { computeMcqOptionColumns, stripLeadingOptionPrefix } from '../lib/examLayout.ts';

interface ExamPaperPreviewModalProps {
  exam: Exam;
  questions: Question[];
  onClose: () => void;
  onDownloadWord: () => Promise<void> | void;
}

function fmtVnPoints(pts: number): string {
  const rounded = Number(pts.toFixed(2));
  return String(rounded).replace('.', ',');
}

function getQuestionPoints(q: Question): number {
  if (typeof q.points === 'number' && q.points > 0) return q.points;
  const qType = q.questionType || 'mcq';
  if (qType === 'true_false') return 1.0;
  if (qType === 'short_answer') return 0.5;
  if (qType === 'essay') return 1.5;
  return 0.25;
}

export const ExamPaperPreviewModal: React.FC<ExamPaperPreviewModalProps> = ({
  exam,
  questions,
  onClose,
  onDownloadWord,
}) => {
  const [showAnswers, setShowAnswers] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const mcq = questions.filter((q) => (q.questionType || 'mcq') === 'mcq');
  const tf = questions.filter((q) => q.questionType === 'true_false');
  const sa = questions.filter((q) => q.questionType === 'short_answer');
  const essay = questions.filter((q) => q.questionType === 'essay');
  const sumPts = (arr: Question[]) => arr.reduce((acc, q) => acc + getQuestionPoints(q), 0);

  const labels = ['A', 'B', 'C', 'D'];
  const tfLabels = ['a', 'b', 'c', 'd'];

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await onDownloadWord();
    } finally {
      setDownloading(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-5 print:static print:bg-white print:p-0"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative flex flex-col w-full max-w-5xl max-h-[92vh] rounded-2xl border border-slate-200 bg-slate-100 shadow-2xl overflow-hidden print:max-w-none print:max-h-none print:rounded-none print:border-0 print:shadow-none print:bg-white">
        {/* Top Action Bar (hidden when printing) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white border-b border-slate-200 px-4 sm:px-6 py-3 shrink-0 print:hidden">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-slate-900 truncate">
                Xem bản in đề thi — Chuẩn Times New Roman 13pt · Giãn dòng 1.15
              </div>
              <div className="text-[11px] text-slate-500">
                {exam.title} · {questions.length} câu · {exam.durationMinutes} phút
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAnswers((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                showAnswers
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-300 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700'
              }`}
            >
              {showAnswers ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showAnswers ? 'Ẩn đáp án' : 'Hiện đáp án & hướng dẫn'}
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-blue-400 hover:text-blue-700"
            >
              <Printer className="h-3.5 w-3.5" />
              In trực tiếp
            </button>

            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownload()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-extrabold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
            >
              {downloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Tải Word (.docx)
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng xem trước đề thi"
              className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable A4 Paper Preview */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 print:overflow-visible print:p-0">
          <div className="mx-auto max-w-[820px] bg-white text-black shadow-lg border border-slate-200 px-7 sm:px-14 py-9 sm:py-11 font-['Times_New_Roman',Times,serif] text-[13pt] leading-[1.15] print:shadow-none print:border-0 print:px-6 print:py-4">
            {/* Official 2-Column Exam Header */}
            <div className="grid grid-cols-12 gap-4 text-center pb-3">
              <div className="col-span-5 space-y-0.5">
                <div className="font-bold uppercase">TRƯỜNG THPT BÌNH LONG</div>
                <div className="font-bold uppercase underline underline-offset-4">TỔ TOÁN</div>
                <div className="italic text-[12pt] pt-0.5">ĐỀ CHÍNH THỨC</div>
              </div>
              <div className="col-span-7 space-y-0.5">
                <div className="font-bold uppercase text-[#1E3A8A]">{exam.title}</div>
                <div className="font-bold">Môn: TOÁN {exam.grade}</div>
                <div className="italic text-[12pt]">
                  Thời gian làm bài: {exam.durationMinutes} phút (không kể thời gian phát đề)
                </div>
              </div>
            </div>

            <div className="border-b-[1.5px] border-[#1E3A8A] pb-2 mb-4">
              Họ, tên thí sinh: ................................................................... Lớp: ............... SBD: .................
            </div>

            {/* PHẦN I: TRẮC NGHIỆM 4 ĐÁP ÁN */}
            {mcq.length > 0 && (
              <section className="mb-5">
                <div className="font-bold text-[#1E3A8A]">
                  PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn ({fmtVnPoints(sumPts(mcq))} điểm).
                </div>
                <div className="italic mb-2.5">
                  Thí sinh trả lời từ câu 1 đến câu {mcq.length}. Mỗi câu hỏi thí sinh chỉ chọn một phương án.
                </div>

                <div className="space-y-3">
                  {mcq.map((q, idx) => {
                    const cols = computeMcqOptionColumns(q.options);
                    const gridCls =
                      cols === 4
                        ? 'grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1'
                        : cols === 2
                          ? 'grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1'
                          : 'grid-cols-1 gap-y-1 pl-4';
                    return (
                      <div key={q.id} className="break-inside-avoid">
                        <div className="mb-1">
                          <span className="font-bold">Câu {idx + 1}. </span>
                          <MathText text={q.content} className="inline" />
                        </div>
                        {(q.visualSpec || q.imageDataUrl) && (
                          <div className="my-2">
                            <MathDiagramPreview
                              role="question"
                              spec={q.visualSpec}
                              imageDataUrl={q.imageDataUrl}
                              hideWhenEmpty
                              compact
                            />
                          </div>
                        )}
                        <div className={`grid ${gridCls}`}>
                          {[0, 1, 2, 3].map((optIdx) => {
                            const cleanOpt = stripLeadingOptionPrefix(q.options?.[optIdx] ?? '');
                            const isCorrect = showAnswers && q.correctIndex === optIdx;
                            return (
                              <div
                                key={optIdx}
                                className={
                                  isCorrect
                                    ? 'font-bold text-emerald-800 underline decoration-emerald-600'
                                    : ''
                                }
                              >
                                <span className="font-bold">{labels[optIdx]}. </span>
                                <MathText text={cleanOpt} className="inline" />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* PHẦN II: ĐÚNG / SAI */}
            {tf.length > 0 && (
              <section className="mb-5">
                <div className="font-bold text-[#1E3A8A]">
                  PHẦN II. Câu trắc nghiệm đúng sai ({fmtVnPoints(sumPts(tf))} điểm).
                </div>
                <div className="italic mb-2.5">
                  Thí sinh trả lời từ câu 1 đến câu {tf.length}. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.
                </div>

                <div className="space-y-3">
                  {tf.map((q, idx) => {
                    const items =
                      Array.isArray(q.trueFalseItems) && q.trueFalseItems.length === 4
                        ? q.trueFalseItems
                        : q.options.map((t) => ({ text: t, isTrue: false }));
                    return (
                      <div key={q.id} className="break-inside-avoid">
                        <div className="mb-1">
                          <span className="font-bold">Câu {idx + 1}. </span>
                          <MathText text={q.content} className="inline" />
                        </div>
                        {(q.visualSpec || q.imageDataUrl) && (
                          <div className="my-2">
                            <MathDiagramPreview
                              role="question"
                              spec={q.visualSpec}
                              imageDataUrl={q.imageDataUrl}
                              hideWhenEmpty
                              compact
                            />
                          </div>
                        )}
                        <div className="space-y-1 pl-5">
                          {items.map((stmt, sIdx) => (
                            <div key={sIdx}>
                              <span className="font-bold">{tfLabels[sIdx]}) </span>
                              <MathText text={stmt.text} className="inline" />
                              {showAnswers && (
                                <span
                                  className={`ml-2 font-bold ${
                                    stmt.isTrue ? 'text-emerald-700' : 'text-rose-700'
                                  }`}
                                >
                                  [{stmt.isTrue ? 'Đúng' : 'Sai'}]
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* PHẦN III: TRẢ LỜI NGẮN */}
            {sa.length > 0 && (
              <section className="mb-5">
                <div className="font-bold text-[#1E3A8A]">
                  PHẦN III. Câu trắc nghiệm trả lời ngắn ({fmtVnPoints(sumPts(sa))} điểm).
                </div>
                <div className="italic mb-2.5">
                  Thí sinh trả lời từ câu 1 đến câu {sa.length}.
                </div>

                <div className="space-y-3">
                  {sa.map((q, idx) => (
                    <div key={q.id} className="break-inside-avoid">
                      <div className="mb-1">
                        <span className="font-bold">Câu {idx + 1}. </span>
                        <MathText text={q.content} className="inline" />
                      </div>
                      {(q.visualSpec || q.imageDataUrl) && (
                        <div className="my-2">
                          <MathDiagramPreview
                            role="question"
                            spec={q.visualSpec}
                            imageDataUrl={q.imageDataUrl}
                            hideWhenEmpty
                            compact
                          />
                        </div>
                      )}
                      <div className="pl-5 italic">
                        Đáp số:{' '}
                        {showAnswers ? (
                          <span className="not-italic font-bold text-emerald-800">
                            <MathText text={q.shortAnswer || '—'} className="inline" />
                          </span>
                        ) : (
                          '..............................'
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* PHẦN IV: TỰ LUẬN */}
            {essay.length > 0 && (
              <section className="mb-5">
                <div className="font-bold text-[#1E3A8A]">
                  PHẦN IV. Tự luận ({fmtVnPoints(sumPts(essay))} điểm).
                </div>
                <div className="italic mb-2.5">
                  Thí sinh trình bày lời giải chi tiết vào giấy làm bài.
                </div>

                <div className="space-y-3">
                  {essay.map((q, idx) => (
                    <div key={q.id} className="break-inside-avoid">
                      <div className="mb-1">
                        <span className="font-bold">
                          Câu {idx + 1} ({fmtVnPoints(getQuestionPoints(q))} điểm).{' '}
                        </span>
                        <MathText text={q.content} className="inline" />
                      </div>
                      {(q.visualSpec || q.imageDataUrl) && (
                        <div className="my-2">
                          <MathDiagramPreview
                            role="question"
                            spec={q.visualSpec}
                            imageDataUrl={q.imageDataUrl}
                            hideWhenEmpty
                            compact
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            <div className="text-center font-bold italic pt-4">
              ------------- HẾT -------------
            </div>

            {/* OPTIONAL ANSWER KEY & DETAILED SOLUTIONS */}
            {showAnswers && (
              <div className="mt-8 pt-6 border-t-2 border-dashed border-slate-300 space-y-4">
                <div className="text-center font-bold uppercase text-[#1E3A8A] text-[14pt]">
                  ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM CHI TIẾT
                </div>

                {mcq.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-bold text-[#1E3A8A]">
                      PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn
                    </div>
                    {mcq.map((q, idx) => (
                      <div key={q.id} className="space-y-1">
                        <div>
                          <span className="font-bold">
                            Câu {idx + 1}: Chọn {labels[q.correctIndex] ?? 'A'}.{' '}
                          </span>
                          <MathText text={q.explanation} className="inline" />
                        </div>
                        {(q.solutionVisualSpec || q.solutionImageDataUrl) && (
                          <MathDiagramPreview
                            role="solution"
                            spec={q.solutionVisualSpec}
                            imageDataUrl={q.solutionImageDataUrl}
                            hideWhenEmpty
                            compact
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {tf.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-bold text-[#1E3A8A]">
                      PHẦN II. Câu trắc nghiệm đúng sai
                    </div>
                    {tf.map((q, idx) => {
                      const keyStr = (q.trueFalseItems || [])
                        .map((it, i) => `${tfLabels[i]}) ${it.isTrue ? 'Đúng' : 'Sai'}`)
                        .join(' ; ');
                      return (
                        <div key={q.id} className="space-y-1">
                          <div>
                            <span className="font-bold">Câu {idx + 1}: {keyStr}. </span>
                            <MathText text={q.explanation} className="inline" />
                          </div>
                          {(q.solutionVisualSpec || q.solutionImageDataUrl) && (
                            <MathDiagramPreview
                              role="solution"
                              spec={q.solutionVisualSpec}
                              imageDataUrl={q.solutionImageDataUrl}
                              hideWhenEmpty
                              compact
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {sa.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-bold text-[#1E3A8A]">
                      PHẦN III. Câu trắc nghiệm trả lời ngắn
                    </div>
                    {sa.map((q, idx) => (
                      <div key={q.id} className="space-y-1">
                        <div>
                          <span className="font-bold">
                            Câu {idx + 1}: Đáp số{' '}
                            <MathText text={q.shortAnswer || '—'} className="inline" />.{' '}
                          </span>
                          <MathText text={q.explanation} className="inline" />
                        </div>
                        {(q.solutionVisualSpec || q.solutionImageDataUrl) && (
                          <MathDiagramPreview
                            role="solution"
                            spec={q.solutionVisualSpec}
                            imageDataUrl={q.solutionImageDataUrl}
                            hideWhenEmpty
                            compact
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {essay.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-bold text-[#1E3A8A]">
                      PHẦN IV. Tự luận (Hướng dẫn chấm &amp; Biểu điểm)
                    </div>
                    {essay.map((q, idx) => (
                      <div key={q.id} className="space-y-1">
                        <div>
                          <span className="font-bold">
                            Câu {idx + 1} ({fmtVnPoints(getQuestionPoints(q))} điểm):{' '}
                          </span>
                          <MathText text={q.explanation} className="inline" />
                        </div>
                        {(q.solutionVisualSpec || q.solutionImageDataUrl) && (
                          <MathDiagramPreview
                            role="solution"
                            spec={q.solutionVisualSpec}
                            imageDataUrl={q.solutionImageDataUrl}
                            hideWhenEmpty
                            compact
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
