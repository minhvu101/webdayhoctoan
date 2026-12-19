import { GoogleGenAI } from '@google/genai';
import ExcelJS from 'exceljs';
import {
  OMR_TEMPLATES,
  createEmptyTfAnswer,
  formatOmrScore,
  gradeOmrSheet,
  normalizeOmrExamCode,
  normalizeOmrMcq,
  normalizeOmrSbd,
  normalizeOmrShortAnswer,
  normalizeOmrTf,
  type OmrExam,
  type OmrMcqChoice,
  type OmrScanRawAnswers,
  type OmrScanResult,
  type OmrTemplateId,
  type OmrTfAnswer,
} from '../src/lib/omrTypes.ts';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PRIMARY_OMR_MODEL = 'gemini-helium';
const FALLBACK_OMR_MODEL = 'gemini-3.5-flash-lite';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ để đọc ảnh phiếu trắc nghiệm.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildOmrJsonSchema(templateId: OmrTemplateId): Record<string, unknown> {
  const tpl = OMR_TEMPLATES[templateId];
  return {
    type: 'object',
    properties: {
      detectedTemplate: {
        type: 'string',
        enum: ['bw_10_11', 'color_12'],
        description: 'bw_10_11 if white/black 18/4/6 sheet (6-col SBD, 3-col Ma de); color_12 if pink 40/8/6 sheet (8-col SBD, 4-col Ma de).',
      },
      sbd: {
        type: 'string',
        description: `Digits read from section "7. Số báo danh" (${tpl.sbdDigits} columns, 0-9). Keep leading zeros.`,
      },
      studentName: {
        type: 'string',
        description: 'Handwritten name from line "4. Họ và tên thí sinh", or empty string if blank/illegible.',
      },
      studentClass: {
        type: 'string',
        description: 'Handwritten class name if written near header/name/room (e.g., 10A1, 11A3, 12D2), else empty string.',
      },
      examCode: {
        type: 'string',
        description: `Digits read from section "8. Mã đề thi" (${tpl.examCodeDigits} columns, 0-9). Keep leading zeros.`,
      },
      part1: {
        type: 'array',
        description: `Exactly ${tpl.part1Count} items for PHẦN I questions 1 to ${tpl.part1Count}.`,
        items: {
          type: 'object',
          properties: {
            q: { type: 'integer' },
            ans: { type: 'string', enum: ['A', 'B', 'C', 'D', '', 'MULTI'] },
          },
          required: ['q', 'ans'],
        },
      },
      part2: {
        type: 'array',
        description: `Exactly ${tpl.part2Count} items for PHẦN II True/False questions 1 to ${tpl.part2Count}.`,
        items: {
          type: 'object',
          properties: {
            q: { type: 'integer' },
            a: { type: 'string', enum: ['D', 'S', '', 'MULTI'] },
            b: { type: 'string', enum: ['D', 'S', '', 'MULTI'] },
            c: { type: 'string', enum: ['D', 'S', '', 'MULTI'] },
            d: { type: 'string', enum: ['D', 'S', '', 'MULTI'] },
          },
          required: ['q', 'a', 'b', 'c', 'd'],
        },
      },
      part3: {
        type: 'array',
        description: `Exactly ${tpl.part3Count} items for PHẦN III Short Answer questions 1 to ${tpl.part3Count}.`,
        items: {
          type: 'object',
          properties: {
            q: { type: 'integer' },
            ans: { type: 'string', description: 'Short answer up to 4 chars (e.g. "-2,5", "12", "0.75"), "" if blank, or "MULTI" if two bubbles darkened in same column.' },
          },
          required: ['q', 'ans'],
        },
      },
      warnings: {
        type: 'array',
        items: { type: 'string' },
        description: 'Short Vietnamese warnings about blurry image, tilt, shadows, missing SBD/exam code, or faint/ambiguous pencil shading.',
      },
    },
    required: ['detectedTemplate', 'sbd', 'studentName', 'studentClass', 'examCode', 'part1', 'part2', 'part3', 'warnings'],
  };
}

function buildOmrPrompt(templateId: OmrTemplateId): string {
  if (templateId === 'color_12') {
    return `Bạn là chuyên gia đọc phiếu trả lời trắc nghiệm (OMR) chính xác tuyệt đối của Bộ GD&ĐT Việt Nam.
Ảnh chụp là **PHIẾU TRẢ LỜI TRẮC NGHIỆM KHỐI 12 — BẢN MÀU HỒNG** (hoặc rất giống mẫu này):
- Góc trên bên phải:
  • Mục **7. Số báo danh**: gồm **8 cột**, mỗi cột các số từ 0 đến 9 (có ô viết tay phía trên). Đọc từng cột từ trái sang phải, giữ số 0 ở đầu.
  • Mục **8. Mã đề thi**: gồm **4 cột**, mỗi cột các số từ 0 đến 9 (có ô viết tay phía trên). Đọc từng cột từ trái sang phải, giữ số 0 ở đầu.
- Mục **4. Họ và tên thí sinh**: đọc chữ viết tay tiếng Việt nếu rõ nét (không đoán bừa nếu bỏ trống).
- **PHẦN I (40 câu trắc nghiệm A/B/C/D)**: xếp thành 4 cột × 10 câu (Cột 1: 1–10; Cột 2: 11–20; Cột 3: 21–30; Cột 4: 31–40). Mỗi hàng có 4 ô tròn A, B, C, D. Trả về đủ q từ 1 đến 40.
- **PHẦN II (8 câu Đúng/Sai)**: xếp thành 4 cặp khối (Câu 1–2, Câu 3–4, Câu 5–6, Câu 7–8). Mỗi câu có 4 ý a), b), c), d) với 2 cột **Đúng** (trả về "D") và **Sai** (trả về "S"). Trả về đủ q từ 1 đến 8.
- **PHẦN III (6 câu Trả lời ngắn)**: Câu 1 đến Câu 6, mỗi câu gồm **4 cột**:
  • Hàng trên cùng là ô vuông viết tay kết quả.
  • Hàng dấu trừ "-" (chỉ ở cột 1).
  • Hàng dấu phẩy "," (ở cột 2 hoặc cột 3).
  • Các hàng số 0 đến 9 (cả 4 cột).
  Đọc từng cột **từ trái sang phải** theo **ô tròn được tô đậm**, bỏ qua cột trống. Dùng dấu phẩy hoặc chấm đều được (ví dụ: "-2,5", "12", "0.75"). Nếu một cột tô 2 ô khác nhau thì trả về "MULTI".

QUY TẮC CHỐNG ĐỌC NHẦM:
1. Chỉ nhận những ô tròn **đã được tô đen / tô bút chì hoặc bút bi đậm rõ rệt**. Tuyệt đối KHÔNG nhầm vòng tròn rỗng in mực hồng, chữ số in mờ bên trong vòng tròn, viền khung, hay các ô vuông đen định vị ở mép phiếu.
2. Nếu trên một hàng (Phần I hoặc một ý Phần II) **không có ô nào tô**: trả về "".
3. Nếu trên một hàng **có từ 2 ô trở lên được tô đậm rõ rệt** (không phải vết tẩy rất mờ): trả về "MULTI".
4. Nếu học sinh ghi số tay ở ô vuông phía trên (SBD / Mã đề / Phần III) nhưng quên tô tròn phía dưới: vẫn đọc theo ô tròn nếu có; nếu ô tròn hoàn toàn trống thì đọc chữ viết tay và thêm 1 cảnh báo ngắn tiếng Việt trong warnings.
5. Tự động bù góc nghiêng, bóng đổ, ánh sáng yếu của ảnh chụp điện thoại; ghi chú rõ trong mảng warnings nếu ảnh bị mờ/cắt mép/lóa sáng làm giảm độ tin cậy.
Chỉ trả về JSON đúng schema đã yêu cầu.`;
  }

  return `Bạn là chuyên gia đọc phiếu trả lời trắc nghiệm (OMR) chính xác tuyệt đối chuẩn trường THPT Việt Nam.
Ảnh chụp là **PHIẾU TRẢ LỜI TRẮC NGHIỆM KHỐI 10 & 11 — BẢN MẪU TRẮNG ĐEN**:
- Góc trên bên phải:
  • Mục **7. Số báo danh**: gồm **6 cột**, mỗi cột các số từ 0 đến 9. Đọc từng cột từ trái sang phải, giữ số 0 ở đầu.
  • Mục **8. Mã đề thi**: gồm **3 cột**, mỗi cột các số từ 0 đến 9. Đọc từng cột từ trái sang phải, giữ số 0 ở đầu.
- Mục **4. Họ và tên thí sinh**: đọc chữ viết tay tiếng Việt nếu rõ nét (không đoán bừa nếu bỏ trống).
- **PHẦN I (18 câu trắc nghiệm A/B/C/D)**: xếp thành 2 cột bên trái (Cột 1: câu 1–10; Cột 2: câu 11–18). Mỗi hàng có 4 ô tròn A, B, C, D. Trả về đủ q từ 1 đến 18.
- **PHẦN II (4 câu Đúng/Sai)**: xếp thành 2 cặp khối (Câu 1–2 và Câu 3–4). Mỗi câu có 4 ý a), b), c), d) với 2 cột **Đúng** (trả về "D") và **Sai** (trả về "S"). Trả về đủ q từ 1 đến 4.
- **PHẦN III (6 câu Trả lời ngắn)**: trải ngang phía dưới phiếu (Câu 1 đến Câu 6), mỗi câu gồm **4 cột**:
  • Hàng trên cùng là 4 ô vuông viết tay kết quả.
  • Hàng dấu trừ "-" (ở cột 1).
  • Hàng dấu chấm "." / phẩy "," (ở cột 2 hoặc cột 3).
  • Các hàng số 0 đến 9 (cả 4 cột).
  Đọc từng cột **từ trái sang phải** theo **ô tròn được tô đậm**, bỏ qua cột trống. Ví dụ: "-2,5", "12", "0.75". Nếu một cột tô 2 ô khác nhau thì trả về "MULTI".

QUY TẮC CHỐNG ĐỌC NHẦM:
1. Chỉ nhận những ô tròn **đã được tô đen / tô bút chì hoặc bút bi đậm rõ rệt**. Tuyệt đối KHÔNG nhầm vòng tròn rỗng in mờ, khung chữ nhật, hay các ô vuông đen định vị (timing marks) nằm ở 4 góc và giữa phiếu.
2. Nếu trên một hàng (Phần I hoặc một ý Phần II) **không có ô nào tô**: trả về "".
3. Nếu trên một hàng **có từ 2 ô trở lên được tô đậm rõ rệt** (không phải vết tẩy rất mờ): trả về "MULTI".
4. Nếu học sinh chỉ ghi chữ/số tay ở ô trên (SBD / Mã đề / Phần III) mà quên tô ô tròn bên dưới: đọc chữ viết tay đó và thêm 1 cảnh báo ngắn tiếng Việt trong warnings.
5. Tự động bù góc nghiêng, bóng đổ, ánh sáng yếu của ảnh chụp điện thoại; ghi chú rõ trong mảng warnings nếu ảnh bị mờ/cắt mép/lóa sáng làm giảm độ tin cậy.
Chỉ trả về JSON đúng schema đã yêu cầu.`;
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new Error('AI không trả về dữ liệu nhận diện từ ảnh phiếu.');
  }
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('Dữ liệu nhận diện ảnh phiếu chưa đúng định dạng.');
  }
}

export async function scanOmrSheetWithAI(params: {
  imageBase64: string;
  mimeType: string;
  templateId: OmrTemplateId;
}): Promise<OmrScanRawAnswers> {
  const normalizedMime = String(params.mimeType || 'image/jpeg').trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
    throw new Error('Định dạng ảnh chưa hỗ trợ. Thầy vui lòng chụp hoặc tải ảnh JPG, PNG hoặc WebP.');
  }

  const rawBase64 = String(params.imageBase64 || '')
    .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '')
    .replace(/\s+/g, '');
  if (!rawBase64 || rawBase64.length < 100) {
    throw new Error('Ảnh phiếu trắc nghiệm bị trống hoặc không hợp lệ.');
  }
  // Cap ~4.5 MB raw decoded size (~6M base64 chars)
  if (rawBase64.length > 6_200_000) {
    throw new Error('Ảnh quá nặng. Hệ thống cần ảnh nén dưới 4MB để đọc nhanh và ổn định.');
  }

  const ai = getGeminiClient();
  const tpl = OMR_TEMPLATES[params.templateId];
  const prompt = buildOmrPrompt(params.templateId);
  const schema = buildOmrJsonSchema(params.templateId);

  const modelsToTry = [PRIMARY_OMR_MODEL, FALLBACK_OMR_MODEL];
  let parsed: Record<string, unknown> | null = null;
  let lastError: unknown = null;

  for (const model of modelsToTry) {
    try {
      const interaction = await ai.interactions.create({
        model,
        store: false,
        input: [
          {
            type: 'image',
            mime_type: normalizedMime as 'image/jpeg' | 'image/png' | 'image/webp',
            data: rawBase64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
        generation_config: {
          thinking_level: 'low',
        },
      });
      const text = interaction.output_text || '';
      if (!text.trim()) {
        throw new Error(`Model ${model} không trả về nội dung nhận diện.`);
      }
      parsed = extractJsonObject(text);
      break;
    } catch (err) {
      lastError = err;
      console.warn(`OMR scan failed on model ${model}:`, err instanceof Error ? err.message : String(err));
    }
  }

  if (!parsed) {
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    if (message.includes('429') || message.toLowerCase().includes('quota')) {
      throw new Error('Dịch vụ AI đọc ảnh đang tạm quá tải lượt gọi. Thầy đợi vài giây rồi chụp/chấm lại nhé.');
    }
    throw new Error('Không thể nhận diện ảnh phiếu lúc này. Thầy thử chụp rõ nét, đủ sáng và thẳng góc hơn nhé.');
  }

  const detectedTemplate: OmrTemplateId =
    parsed.detectedTemplate === 'color_12' || parsed.detectedTemplate === 'bw_10_11'
      ? parsed.detectedTemplate
      : params.templateId;

  const part1: Record<string, OmrMcqChoice> = {};
  for (let i = 1; i <= tpl.part1Count; i++) part1[String(i)] = '';
  if (Array.isArray(parsed.part1)) {
    for (const item of parsed.part1) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as { q?: unknown; ans?: unknown };
      const qNum = Number(obj.q);
      if (Number.isInteger(qNum) && qNum >= 1 && qNum <= tpl.part1Count) {
        part1[String(qNum)] = normalizeOmrMcq(obj.ans);
      }
    }
  }

  const part2: Record<string, OmrTfAnswer> = {};
  for (let i = 1; i <= tpl.part2Count; i++) part2[String(i)] = createEmptyTfAnswer();
  if (Array.isArray(parsed.part2)) {
    for (const item of parsed.part2) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as { q?: unknown; a?: unknown; b?: unknown; c?: unknown; d?: unknown };
      const qNum = Number(obj.q);
      if (Number.isInteger(qNum) && qNum >= 1 && qNum <= tpl.part2Count) {
        part2[String(qNum)] = {
          a: normalizeOmrTf(obj.a),
          b: normalizeOmrTf(obj.b),
          c: normalizeOmrTf(obj.c),
          d: normalizeOmrTf(obj.d),
        };
      }
    }
  }

  const part3: Record<string, string> = {};
  for (let i = 1; i <= tpl.part3Count; i++) part3[String(i)] = '';
  if (Array.isArray(parsed.part3)) {
    for (const item of parsed.part3) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as { q?: unknown; ans?: unknown };
      const qNum = Number(obj.q);
      if (Number.isInteger(qNum) && qNum >= 1 && qNum <= tpl.part3Count) {
        part3[String(qNum)] = normalizeOmrShortAnswer(String(obj.ans || '')).slice(0, 12);
      }
    }
  }

  const warnings: string[] = Array.isArray(parsed.warnings)
    ? parsed.warnings
        .map((w) => String(w || '').trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];

  if (detectedTemplate !== params.templateId) {
    warnings.unshift(
      `Ảnh giống mẫu "${OMR_TEMPLATES[detectedTemplate].shortLabel}" hơn mẫu đang chọn ("${OMR_TEMPLATES[params.templateId].shortLabel}"). Thầy kiểm tra lại mẫu phiếu nhé.`
    );
  }

  return {
    detectedTemplate,
    sbd: normalizeOmrSbd(String(parsed.sbd || '')).slice(0, 16),
    studentName: String(parsed.studentName || '').trim().slice(0, 80),
    studentClass: String(parsed.studentClass || '').trim().slice(0, 24),
    examCode: normalizeOmrExamCode(String(parsed.examCode || '')).slice(0, 12),
    part1,
    part2,
    part3,
    warnings,
  };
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

export async function exportOmrResultsExcel(params: {
  exam: OmrExam;
  results: OmrScanResult[];
}): Promise<Buffer> {
  const { exam } = params;
  const results = [...(Array.isArray(params.results) ? params.results : [])].sort((a, b) => {
    const sbdCmp = String(a.sbd || '').localeCompare(String(b.sbd || ''), 'vi');
    if (sbdCmp !== 0 && (a.sbd || b.sbd)) return sbdCmp;
    return String(a.studentName || '').localeCompare(String(b.studentName || ''), 'vi');
  });

  const tpl = OMR_TEMPLATES[exam.templateId];
  const WorkbookCtor =
    ExcelJS?.Workbook ??
    (ExcelJS as unknown as { default?: typeof ExcelJS })?.default?.Workbook;
  const wb = new WorkbookCtor();
  wb.creator = 'Math THPT Bình Long';
  wb.created = new Date();

  // Sheet 1: Bảng điểm tổng hợp
  const ws = wb.addWorksheet('Bảng điểm');
  ws.views = [{ state: 'frozen', ySplit: 6 }];

  ws.mergeCells('A1:K1');
  const titleCell = ws.getCell('A1');
  titleCell.value = `BẢNG ĐIỂM CHẤM PHIẾU TRẮC NGHIỆM — ${exam.title.toUpperCase()}`;
  titleCell.font = { name: 'Arial', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2D7A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(1).height = 30;

  ws.mergeCells('A2:K2');
  const subCell = ws.getCell('A2');
  subCell.value = `Mẫu phiếu: ${tpl.label}  |  Khối ${exam.grade}${exam.targetClass ? ` · Lớp ${exam.targetClass}` : ''}  |  Số mã đề: ${exam.answerKeys.map((k) => k.examCode).join(', ')}  |  Xuất lúc: ${formatDateTimeVi(new Date().toISOString())}`;
  subCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF334155' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(2).height = 20;

  const scores = results.map((r) => r.totalScore);
  const avgScore = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const maxScore = scores.length ? Math.max(...scores) : 0;
  const minScore = scores.length ? Math.min(...scores) : 0;

  ws.mergeCells('A4:K4');
  const statsCell = ws.getCell('A4');
  statsCell.value = `Tổng bài đã chấm: ${results.length}   |   Điểm TB: ${formatOmrScore(avgScore)}   |   Cao nhất: ${formatOmrScore(maxScore)}   |   Thấp nhất: ${formatOmrScore(minScore)}`;
  statsCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF0F172A' } };
  statsCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(4).height = 20;

  const headerRow = ws.getRow(6);
  headerRow.values = [
    'STT',
    'Số báo danh',
    'Họ và tên',
    'Lớp',
    'Mã đề',
    'Điểm P.I',
    'Điểm P.II',
    'Điểm P.III',
    'Tổng điểm',
    'Thời gian chấm',
    'Cảnh báo / Ghi chú',
  ];
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  results.forEach((r, idx) => {
    const row = ws.getRow(7 + idx);
    row.values = [
      idx + 1,
      r.sbd || '',
      r.studentName || '',
      r.studentClass || exam.targetClass || '',
      r.matchedExamCode || r.examCode || '',
      r.part1Score,
      r.part2Score,
      r.part3Score,
      r.totalScore,
      formatDateTimeVi(r.createdAt),
      (r.warnings || []).join('; ') + (r.manuallyEdited ? ' [Đã chỉnh tay]' : ''),
    ];
    row.height = 20;
    const isEven = idx % 2 === 1;
    row.eachCell((cell, colNumber) => {
      cell.font = {
        name: 'Arial',
        size: 10,
        bold: colNumber === 9,
        color: { argb: colNumber === 9 ? 'FF0F2D7A' : 'FF0F172A' },
      };
      if (isEven) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.alignment = {
        vertical: 'middle',
        horizontal: colNumber === 3 || colNumber === 11 ? 'left' : 'center',
        wrapText: colNumber === 11,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (colNumber >= 6 && colNumber <= 9) {
        cell.numFmt = '0.00';
      }
    });
  });

  ws.columns = [
    { width: 6 },
    { width: 15 },
    { width: 26 },
    { width: 10 },
    { width: 10 },
    { width: 11 },
    { width: 11 },
    { width: 11 },
    { width: 12 },
    { width: 19 },
    { width: 34 },
  ];

  // Sheet 2: Chi tiết bài làm
  const detailWs = wb.addWorksheet('Chi tiết bài làm');
  const detailHeaders: string[] = ['SBD', 'Họ và tên', 'Mã đề', 'Tổng điểm'];
  for (let i = 1; i <= tpl.part1Count; i++) detailHeaders.push(`I.${i}`);
  for (let i = 1; i <= tpl.part2Count; i++) detailHeaders.push(`II.${i}`);
  for (let i = 1; i <= tpl.part3Count; i++) detailHeaders.push(`III.${i}`);

  const dHeader = detailWs.getRow(1);
  dHeader.values = detailHeaders;
  dHeader.height = 24;
  dHeader.eachCell((cell) => {
    cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2D7A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });

  results.forEach((r, idx) => {
    const graded = gradeOmrSheet({
      exam,
      examCode: r.matchedExamCode || r.examCode,
      part1: r.part1,
      part2: r.part2,
      part3: r.part3,
    });
    const values: (string | number)[] = [
      r.sbd || '',
      r.studentName || '',
      r.matchedExamCode || r.examCode || '',
      r.totalScore,
    ];
    const statuses: ('ok' | 'bad' | 'warn' | 'skip')[] = ['skip', 'skip', 'skip', 'skip'];

    for (const item of graded.part1Items) {
      values.push(item.student === 'MULTI' ? 'ĐÚP' : item.student || '—');
      statuses.push(
        item.status === 'skipped'
          ? 'skip'
          : item.status === 'correct'
            ? 'ok'
            : item.status === 'multi' || item.status === 'blank'
              ? 'warn'
              : 'bad'
      );
    }
    for (const item of graded.part2Items) {
      const compact = (['a', 'b', 'c', 'd'] as const)
        .map((sub) => (item.student[sub] === 'MULTI' ? '?' : item.student[sub] || '-'))
        .join('');
      values.push(compact);
      statuses.push(
        item.skipped
          ? 'skip'
          : item.correctSubCount === item.activeSubCount
            ? 'ok'
            : item.correctSubCount === 0
              ? 'bad'
              : 'warn'
      );
    }
    for (const item of graded.part3Items) {
      values.push(item.student === 'MULTI' ? 'ĐÚP' : item.student || '—');
      statuses.push(
        item.status === 'skipped'
          ? 'skip'
          : item.status === 'correct'
            ? 'ok'
            : item.status === 'multi' || item.status === 'blank'
              ? 'warn'
              : 'bad'
      );
    }

    const row = detailWs.getRow(2 + idx);
    row.values = values;
    row.height = 19;
    row.eachCell((cell, colNumber) => {
      const st = statuses[colNumber - 1];
      cell.font = { name: 'Arial', size: 9, bold: colNumber === 4 };
      cell.alignment = { vertical: 'middle', horizontal: colNumber === 2 ? 'left' : 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (st === 'ok') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
        cell.font = { name: 'Arial', size: 9, color: { argb: 'FF065F46' } };
      } else if (st === 'bad') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
        cell.font = { name: 'Arial', size: 9, color: { argb: 'FF991B1B' } };
      } else if (st === 'warn') {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
        cell.font = { name: 'Arial', size: 9, color: { argb: 'FF92400E' } };
      }
    });
  });

  detailWs.columns = detailHeaders.map((h, i) => ({
    width: i === 0 ? 13 : i === 1 ? 24 : i === 2 ? 9 : i === 3 ? 10 : h.startsWith('II.') ? 8 : 7,
  }));

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
