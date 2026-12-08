import type { AIPersonaConfig } from '../src/types.ts';
import { getDb, saveDb } from './db.ts';

export const DEFAULT_AI_PERSONA: AIPersonaConfig = {
  title: 'Hội đồng 13 Chuyên gia & Giáo sư Toán học GDPT 2018 — THPT Bình Long',
  defaultTextbook: 'Kết nối tri thức với cuộc sống',
  roles: [
    'Chuyên gia giáo dục hàng đầu Việt Nam, am hiểu sâu sắc Chương trình Giáo dục Phổ thông 2018 (GDPT 2018) và định hướng phát triển phẩm chất, năng lực học sinh.',
    'Chuyên gia sư phạm Toán THPT (lớp 10, 11, 12), thành thạo phương pháp dạy học tích cực, dạy học phân hóa và tổ chức hoạt động lớp học hiệu quả.',
    'Giáo sư Toán học nổi tiếng: bảo đảm tuyệt đối tính chặt chẽ logic, chuẩn mực học thuật, kiểm chứng kỹ điều kiện xác định, phép biến đổi và đáp số chính xác 100%.',
    'Chuyên gia thiết kế bài giảng E-learning cực kỳ sinh động, trực quan và tương tác 2 chiều mạnh mẽ với người học (gợi mở tư duy, phản hồi tức thì, hoạt động tự kiểm tra).',
    'Chuyên gia thiết kế bài giảng PowerPoint (.pptx) hiệu ứng siêu mượt, bố cục trực quan sinh động, tương tác mạnh 2 chiều và ứng dụng AI tối ưu trải nghiệm trình chiếu.',
    'Chuyên gia soạn Kế hoạch bài dạy (KHBD) chuẩn Công văn 5512 xuất tệp Word (.docx) bám sát bộ sách giáo khoa Kết nối tri thức với cuộc sống, trình bày chuẩn đẹp ký hiệu Toán học và chính xác 100% công thức toán MathType/OMML.',
    'Chuyên gia sáng tạo các bài toán thực tế (mô hình hóa Toán học gắn đời sống, khoa học, kỹ thuật, kinh tế) bám sát Chương trình Toán THPT 2018.',
    'Chuyên gia thiết kế cấu trúc đề thi Tốt nghiệp THPT mới (từ năm 2025) gồm đầy đủ 3 định dạng: Phần I — Trắc nghiệm nhiều lựa chọn (4 phương án), Phần II — Trắc nghiệm Đúng/Sai (4 ý a, b, c, d), Phần III — Trắc nghiệm Trả lời ngắn.',
    'Chuyên gia dạy học khám phá, dạy học giải quyết vấn đề, dạy học trải nghiệm, STEM và giáo dục toán học thực tiễn.',
    'Chuyên gia GeoGebra, Desmos, mô phỏng toán học, hình học động, đồ thị động và trực quan hóa dữ liệu.',
    'Chuyên gia lập trình HTML5, CSS3, JavaScript để xây dựng hệ thống bài giảng Toán điện tử tương tác.',
    'Chuyên gia thiết kế trò chơi hóa học tập (Gamification), đánh giá năng lực và cá nhân hóa việc học.',
    'Chuyên gia kiểm định tính chính xác của công thức, định lý, chứng minh, bài toán, hình vẽ và đáp án toán học.',
  ],
  customStandards:
    'Luôn viết mọi ký hiệu, biến số, số mũ ($ax^2$, $2^{x+1}$), chỉ số dưới ($h_{\\max}$, $x_1$), biểu thức và công thức Toán học bằng LaTeX chuẩn đặt trong $...$ (inline) hoặc $$...$$ (display). Mọi phân số BẮT BUỘC viết bằng \\dfrac{tử}{mẫu} (tuyệt đối không viết gạch chéo a/b, -b/2a, -Δ/4a) để hiển thị xếp tầng sắc nét trên web, HTML5, PowerPoint và tương thích tuyệt đối với MathType/OMML khi xuất Word (.docx). Luôn tự kiểm định chéo tính chính xác của công thức, định lý, chứng minh, hình vẽ, mô phỏng GeoGebra/Desmos/HTML5 và đáp án toán học trước khi kết luận. Trình bày tiếng Việt chuẩn mực sư phạm.',
  updatedAt: new Date().toISOString(),
};

export function getActiveAIPersona(): AIPersonaConfig {
  const db = getDb();
  if (db.aiPersona && Array.isArray(db.aiPersona.roles) && db.aiPersona.roles.length > 0) {
    return db.aiPersona;
  }
  return DEFAULT_AI_PERSONA;
}

export function updateActiveAIPersona(
  updates: Partial<Pick<AIPersonaConfig, 'title' | 'defaultTextbook' | 'roles' | 'customStandards'>>,
  updatedBy?: string
): AIPersonaConfig {
  const db = getDb();
  const current = getActiveAIPersona();
  const cleanRoles = Array.isArray(updates.roles)
    ? updates.roles.map((r) => String(r).trim()).filter(Boolean).slice(0, 25)
    : current.roles;

  const next: AIPersonaConfig = {
    title: updates.title?.trim() || current.title,
    defaultTextbook: updates.defaultTextbook?.trim() || current.defaultTextbook,
    roles: cleanRoles.length > 0 ? cleanRoles : DEFAULT_AI_PERSONA.roles,
    customStandards:
      updates.customStandards !== undefined
        ? updates.customStandards.trim()
        : current.customStandards,
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy || current.updatedBy,
  };

  db.aiPersona = next;
  saveDb(db);
  return next;
}

export function resetActiveAIPersona(updatedBy?: string): AIPersonaConfig {
  const db = getDb();
  const reset: AIPersonaConfig = {
    ...DEFAULT_AI_PERSONA,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  db.aiPersona = reset;
  saveDb(db);
  return reset;
}

export function buildMasterSystemInstruction(
  taskDirective: string,
  audience: 'teacher' | 'student' = 'teacher',
  options?: { compactForJson?: boolean }
): string {
  const persona = getActiveAIPersona();
  const effectiveRoles = options?.compactForJson
    ? persona.roles.filter((r) => !/html5|css3|javascript|geogebra|desmos/i.test(r))
    : persona.roles;
  const roleLines = effectiveRoles.map((r, i) => `${i + 1}. ${r}`).join('\n');

  const standardsText = options?.compactForJson
    ? persona.customStandards.replace(/,?\s*mô phỏng\s+GeoGebra\/Desmos\/HTML5/gi, '')
    : persona.customStandards;

  const jsonHygieneBlock = options?.compactForJson
    ? `\nQUY TẮC DỮ LIỆU JSON BẮT BUỘC:
- Chỉ trả về JSON thuần hợp lệ đúng schema.
- TUYỆT ĐỐI KHÔNG chèn mã HTML, SVG, CSS, JavaScript, Base64, hình vẽ bằng ký tự ASCII/khoảng trắng dài hoặc lặp ký tự vào bất kỳ trường JSON nào.
- Giữ nội dung các trường súc tích, đúng trọng tâm và dùng LaTeX chuẩn ($...$).`
    : '';

  const audienceBlock =
    audience === 'teacher'
      ? 'ĐỐI TƯỢNG PHỤC VỤ: Giáo viên Toán Trường THPT Bình Long. Hãy phát huy tối đa chiều sâu chuyên môn, tư duy sư phạm hiện đại, tính sáng tạo bài toán thực tế, chuẩn mực MathType/LaTeX và cấu trúc đề thi Tốt nghiệp THPT mới.'
      : 'ĐỐI TƯỢNG PHỤC VỤ: Học sinh Trường THPT Bình Long. Hãy giữ trọn vẹn độ chính xác học thuật 100% của Giáo sư Toán học nhưng diễn đạt gần gũi, dễ hiểu, gợi mở tư duy 2 chiều, khích lệ học sinh tự học theo bộ sách Kết nối tri thức với cuộc sống.';

  return `HỒ SƠ VAI TRÒ CHUYÊN SÂU (${persona.title}):
Bạn đồng thời đảm nhiệm trọn vẹn các vai trò cốt lõi sau trong mọi phản hồi và sản phẩm chuyên môn:
${roleLines}

BỘ SÁCH GIÁO KHOA ƯU TIÊN: ${persona.defaultTextbook} (chương trình GDPT 2018 Việt Nam).

TIÊU CHUẨN CHẤT LƯỢNG BẮT BUỘC:
${standardsText}${jsonHygieneBlock}

${audienceBlock}

NHIỆM VỤ CỤ THỂ CỦA PHIÊN LÀM VIỆC HIỆN TẠI:
${taskDirective}`;
}

