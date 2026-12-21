import ExcelJS from 'exceljs';
import { computeRoomAnalytics, formatDurationVi, getCategoryMeta } from '../src/lib/onlineExamHelpers.ts';
import type { OnlineExamAttempt, OnlineExamRoom, Question } from '../src/types.ts';

function stripLatexLight(text: string): string {
  return String(text || '')
    .replace(/\$\$/g, '')
    .replace(/\$/g, '')
    .replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatDateTimeVi(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return iso;
  }
}

export async function exportOnlineExamRoomExcel(params: {
  room: OnlineExamRoom;
  attempts: OnlineExamAttempt[];
  questions: Question[];
}): Promise<Buffer> {
  const { room } = params;
  const attempts = Array.isArray(params.attempts) ? params.attempts : [];
  const questions = Array.isArray(params.questions) ? params.questions : [];
  const roomTitle = String(room?.title || 'Phòng thi trực tuyến');
  const roomGrade = String(room?.grade || '');
  const roomTargetClass = String(room?.targetClass || 'Chung');
  const roomDuration = Number(room?.durationMinutes) || 45;

  const WorkbookCtor =
    ExcelJS?.Workbook ??
    (ExcelJS as unknown as { default?: typeof ExcelJS })?.default?.Workbook;
  const wb = new WorkbookCtor();
  wb.creator = 'Math THPT Bình Long';
  wb.created = new Date();

  const analytics = computeRoomAnalytics(questions, attempts);
  const catMeta = getCategoryMeta(room?.category || 'midterm_final');

  // ======================================
  // SHEET 1: BẢNG ĐIỂM PHÒNG THI
  // ======================================
  const ws = wb.addWorksheet('BangDiemPhongThi', {
    views: [{ state: 'frozen', ySplit: 6 }],
  });

  ws.mergeCells('A1:N1');
  const titleCell = ws.getCell('A1');
  titleCell.value = `BẢNG ĐIỂM PHÒNG THI TRỰC TUYẾN — ${roomTitle.toUpperCase()}`;
  titleCell.font = { name: 'Times New Roman', size: 14, bold: true, color: { argb: 'FF0F2D7A' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:N2');
  const subCell = ws.getCell('A2');
  subCell.value = `Phân loại: ${catMeta.label} | Khối ${roomGrade} — Lớp: ${roomTargetClass} | Thời lượng: ${roomDuration} phút | Chế độ: ${room?.mode === 'exam' ? 'Kiểm tra lấy điểm' : 'Luyện đề'}`;
  subCell.font = { name: 'Times New Roman', size: 11, italic: true, color: { argb: 'FF334155' } };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 20;

  ws.mergeCells('A3:N3');
  const statCell = ws.getCell('A3');
  statCell.value = `Tổng lượt nộp: ${analytics.totalAttempts} (${analytics.uniqueStudents} HS) | Điểm TB (thang 10): ${analytics.avgScore} | Cao nhất: ${analytics.highestScore} | Thấp nhất: ${analytics.lowestScore} | Cảnh báo rời tab: ${analytics.tabWarningCount}`;
  statCell.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FF0F766E' } };
  statCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(3).height = 20;

  ws.addRow([]);

  const headers = [
    'STT',
    'Họ và tên học sinh',
    'Lớp',
    'Lần làm',
    'Phần I (TN)',
    'Phần II (Đ/S)',
    'Phần III (TLN)',
    'Phần IV (TL)',
    'Tổng điểm',
    'Thang điểm',
    'Thời gian làm',
    'Rời màn hình',
    'Hình thức nộp',
    'Thời điểm nộp',
  ];

  const headerRow = ws.addRow(headers);
  headerRow.height = 26;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2D7A' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  const sortedAttempts = [...attempts].sort((a, b) => {
    const clsCmp = (a.studentClass || '').localeCompare(b.studentClass || '', 'vi');
    if (clsCmp !== 0) return clsCmp;
    const nameCmp = (a.studentName || '').localeCompare(b.studentName || '', 'vi');
    if (nameCmp !== 0) return nameCmp;
    return (a.attemptNumber ?? 1) - (b.attemptNumber ?? 1);
  });

  sortedAttempts.forEach((att, idx) => {
    const row = ws.addRow([
      idx + 1,
      att.studentName || 'Học sinh',
      att.studentClass || roomTargetClass,
      att.attemptNumber ?? 1,
      (att.part1Max ?? 0) > 0 ? (att.part1Score ?? 0) : '-',
      (att.part2Max ?? 0) > 0 ? (att.part2Score ?? 0) : '-',
      (att.part3Max ?? 0) > 0 ? (att.part3Score ?? 0) : '-',
      (att.part4Max ?? 0) > 0 ? (att.status === 'graded' ? (att.part4Score ?? 0) : 'Chờ chấm') : '-',
      att.totalScore ?? 0,
      att.maxTotalScore ?? 10,
      formatDurationVi(att.durationUsedSec ?? 0),
      att.tabSwitchCount ?? 0,
      att.autoSubmitted ? 'Hết giờ tự thu' : 'Học sinh nộp',
      att.submittedAt ? formatDateTimeVi(att.submittedAt) : '-',
    ]);
    row.height = 22;
    row.eachCell((cell, colIdx) => {
      cell.font = {
        name: 'Times New Roman',
        size: 11,
        bold: colIdx === 9,
        color:
          colIdx === 12 && (att.tabSwitchCount ?? 0) > 0
            ? { argb: 'FFB91C1C' }
            : colIdx === 9
              ? { argb: 'FF0F2D7A' }
              : { argb: 'FF0F172A' },
      };
      cell.alignment = {
        horizontal: colIdx === 2 ? 'left' : 'center',
        vertical: 'middle',
      };
      if (idx % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
  });

  // Summary rating footer (merged pairs so no label or count is clipped)
  ws.addRow([]);
  const summaryRow = ws.addRow([
    '',
    'PHÂN LOẠI PHỔ ĐIỂM (THANG 10):',
    '',
    `Tốt (≥8,0): ${analytics.ratingCounts.tot}`,
    '',
    `Khá (6,5–7,9): ${analytics.ratingCounts.kha}`,
    '',
    `Đạt (5,0–6,4): ${analytics.ratingCounts.dat}`,
    '',
    `Chưa đạt (<5,0): ${analytics.ratingCounts.chuaDat}`,
  ]);
  const sRowIdx = summaryRow.number;
  ws.mergeCells(`B${sRowIdx}:C${sRowIdx}`);
  ws.mergeCells(`D${sRowIdx}:E${sRowIdx}`);
  ws.mergeCells(`F${sRowIdx}:G${sRowIdx}`);
  ws.mergeCells(`H${sRowIdx}:I${sRowIdx}`);
  ws.mergeCells(`J${sRowIdx}:K${sRowIdx}`);
  summaryRow.height = 22;
  summaryRow.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FF0F172A' } };
  summaryRow.alignment = { vertical: 'middle', horizontal: 'left' };

  ws.columns = [
    { width: 6 },
    { width: 28 },
    { width: 10 },
    { width: 9 },
    { width: 12 },
    { width: 13 },
    { width: 14 },
    { width: 13 },
    { width: 12 },
    { width: 11 },
    { width: 16 },
    { width: 13 },
    { width: 16 },
    { width: 19 },
  ];

  // ======================================
  // SHEET 2: THỐNG KÊ CÂU SAI NHIỀU
  // ======================================
  const ws2 = wb.addWorksheet('ThongKeCauSai', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  ws2.mergeCells('A1:G1');
  const s2Title = ws2.getCell('A1');
  s2Title.value = `THỐNG KÊ CÂU HỌC SINH SAI NHIỀU NHẤT — ${roomTitle.toUpperCase()}`;
  s2Title.font = { name: 'Times New Roman', size: 13, bold: true, color: { argb: 'FFB91C1C' } };
  s2Title.alignment = { horizontal: 'center', vertical: 'middle' };
  ws2.getRow(1).height = 26;

  ws2.mergeCells('A2:G2');
  const s2Sub = ws2.getCell('A2');
  s2Sub.value = 'Sắp xếp giảm dần theo tỉ lệ làm sai để thầy/cô ưu tiên chữa nhanh trên lớp.';
  s2Sub.font = { name: 'Times New Roman', size: 10, italic: true, color: { argb: 'FF475569' } };
  s2Sub.alignment = { horizontal: 'center', vertical: 'middle' };

  ws2.addRow([]);

  const h2 = ws2.addRow([
    'Thứ tự ưu tiên',
    'Câu số',
    'Dạng câu hỏi',
    'Nội dung tóm tắt',
    'Số lượt đúng',
    'Số lượt sai',
    'Tỉ lệ sai (%)',
  ]);
  h2.height = 24;
  h2.eachCell((cell) => {
    cell.font = { name: 'Times New Roman', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF991B1B' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  const typeLabelMap: Record<string, string> = {
    mcq: 'Trắc nghiệm 4 lựa chọn',
    true_false: 'Đúng / Sai (4 ý)',
    short_answer: 'Trả lời ngắn',
    essay: 'Tự luận',
  };

  analytics.questionStats.forEach((qs, idx) => {
    const r = ws2.addRow([
      idx + 1,
      `Câu ${qs.index}`,
      typeLabelMap[qs.questionType] || qs.questionType,
      stripLatexLight(qs.content).slice(0, 140),
      qs.correctCount,
      qs.wrongCount,
      `${qs.wrongRate}%`,
    ]);
    r.height = 24;
    r.eachCell((cell, colIdx) => {
      cell.font = {
        name: 'Times New Roman',
        size: 11,
        bold: colIdx === 7 && qs.wrongRate >= 50,
        color: colIdx === 7 && qs.wrongRate >= 50 ? { argb: 'FFB91C1C' } : { argb: 'FF0F172A' },
      };
      cell.alignment = {
        horizontal: colIdx === 4 ? 'left' : 'center',
        vertical: 'middle',
        wrapText: colIdx === 4,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
  });

  ws2.columns = [
    { width: 14 },
    { width: 10 },
    { width: 22 },
    { width: 52 },
    { width: 14 },
    { width: 13 },
    { width: 14 },
  ];

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
