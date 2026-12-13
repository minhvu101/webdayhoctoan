import React, { useMemo, useState } from 'react';
import { Calculator, ChevronDown, ChevronUp, Search } from 'lucide-react';
import { MathText } from './MathText.tsx';

export interface MathSymbolItem {
  /** KaTeX preview shown on the button */
  preview: string;
  /** LaTeX template inserted into the active input; `§` marks where the cursor lands */
  template: string;
  /** Vietnamese name + searchable keywords */
  label: string;
  keywords: string;
}

interface MathSymbolCategory {
  id: string;
  label: string;
  items: MathSymbolItem[];
}

const MATH_CATEGORIES: MathSymbolCategory[] = [
  {
    id: 'basic',
    label: 'Cơ bản & Đại số',
    items: [
      { preview: '$\\frac{a}{b}$', template: '\\frac{§}{}', label: 'Phân số', keywords: 'phan so frac chia' },
      { preview: '$x^{2}$', template: 'x^{2}§', label: 'Bình phương (x²)', keywords: 'binh phuong mu 2 x2' },
      { preview: '$x^{3}$', template: 'x^{3}§', label: 'Lập phương (x³)', keywords: 'lap phuong mu 3 x3' },
      { preview: '$a^{n}$', template: '{§}^{}', label: 'Lũy thừa / Số mũ', keywords: 'luy thua so mu pow' },
      { preview: '$a_{n}$', template: '{§}_{}', label: 'Chỉ số dưới', keywords: 'chi so duoi sub' },
      { preview: '$\\sqrt{x}$', template: '\\sqrt{§}', label: 'Căn bậc 2', keywords: 'can bac 2 sqrt' },
      { preview: '$\\sqrt[3]{x}$', template: '\\sqrt[3]{§}', label: 'Căn bậc 3', keywords: 'can bac 3' },
      { preview: '$\\sqrt[n]{x}$', template: '\\sqrt[§]{}', label: 'Căn bậc n', keywords: 'can bac n' },
      { preview: '$|x|$', template: '\\left| § \\right|', label: 'Giá trị tuyệt đối', keywords: 'tri tuyet doi abs' },
      { preview: '$\\pm$', template: '\\pm §', label: 'Cộng trừ (±)', keywords: 'cong tru pm' },
      { preview: '$\\cdot$', template: '\\cdot §', label: 'Dấu nhân chấm (·)', keywords: 'nhan cham dot' },
      { preview: '$\\times$', template: '\\times §', label: 'Dấu nhân chéo (×)', keywords: 'nhan cheo times' },
      { preview: '$\\ne$', template: '\\ne §', label: 'Khác (≠)', keywords: 'khac neq' },
      { preview: '$\\le$', template: '\\le §', label: 'Nhỏ hơn hoặc bằng (≤)', keywords: 'nho hon bang leq' },
      { preview: '$\\ge$', template: '\\ge §', label: 'Lớn hơn hoặc bằng (≥)', keywords: 'lon hon bang geq' },
      { preview: '$\\approx$', template: '\\approx §', label: 'Xấp xỉ (≈)', keywords: 'xap xi gan bang' },
      { preview: '$\\equiv$', template: '\\equiv §', label: 'Đồng nhất / Đồng dư (≡)', keywords: 'dong nhat dong du equiv' },
      { preview: '$\\vdots$', template: '\\vdots §', label: 'Chia hết (⋮)', keywords: 'chia het vdots' },
      { preview: '$\\infty$', template: '\\infty§', label: 'Vô cực (∞)', keywords: 'vo cuc vo cung' },
      { preview: '$-\\infty$', template: '-\\infty§', label: 'Âm vô cực (-∞)', keywords: 'am vo cuc' },
      { preview: '$+\\infty$', template: '+\\infty§', label: 'Dương vô cực (+∞)', keywords: 'duong vo cuc' },
      { preview: '$\\begin{cases} a \\\\ b \\end{cases}$', template: '\\begin{cases} § \\\\  \\end{cases}', label: 'Hệ phương trình (Và)', keywords: 'he phuong trinh ngoac nhon va cases' },
      { preview: '$\\left[\\begin{array}{l} a \\\\ b \\end{array}\\right.$', template: '\\left[\\begin{array}{l} § \\\\  \\end{array}\\right.', label: 'Hoặc (Ngoặc vuông)', keywords: 'hoac ngoac vuong nghiem' },
      { preview: '$\\left( \\dots \\right)$', template: '\\left( § \\right)', label: 'Ngoặc tròn lớn', keywords: 'ngoac tron lon' },
      { preview: '$\\left[ \\dots \\right]$', template: '\\left[ § \\right]', label: 'Ngoặc vuông lớn', keywords: 'ngoac vuong lon' },
    ],
  },
  {
    id: 'calculus',
    label: 'Giải tích 11–12',
    items: [
      { preview: '$\\lim\\limits_{x \\to x_0}$', template: '\\lim\\limits_{x \\to §}', label: 'Giới hạn hàm số', keywords: 'gioi han lim' },
      { preview: '$\\lim\\limits_{x \\to +\\infty}$', template: '\\lim\\limits_{x \\to +\\infty} §', label: 'Giới hạn ra +∞', keywords: 'gioi han duong vo cuc' },
      { preview: '$\\lim\\limits_{x \\to -\\infty}$', template: '\\lim\\limits_{x \\to -\\infty} §', label: 'Giới hạn ra -∞', keywords: 'gioi han am vo cuc' },
      { preview: '$\\lim\\limits_{x \\to x_0^{+}}$', template: '\\lim\\limits_{x \\to §^{+}}', label: 'Giới hạn bên phải', keywords: 'gioi han phai cong' },
      { preview: '$\\lim\\limits_{x \\to x_0^{-}}$', template: '\\lim\\limits_{x \\to §^{-}}', label: 'Giới hạn bên trái', keywords: 'gioi han trai tru' },
      { preview: '$\\to$', template: '\\to §', label: 'Tiến tới (→)', keywords: 'tien toi mui ten to' },
      { preview: "$f'(x)$", template: "f'(x)§", label: "Đạo hàm f'(x)", keywords: 'dao ham cap 1' },
      { preview: "$f''(x)$", template: "f''(x)§", label: "Đạo hàm cấp 2 f''(x)", keywords: 'dao ham cap 2' },
      { preview: "$y'$", template: "y'§", label: "Đạo hàm y'", keywords: 'dao ham y phay' },
      { preview: "$y''$", template: "y''§", label: "Đạo hàm cấp 2 y''", keywords: 'dao ham cap 2 y hai phay' },
      { preview: '$\\max$', template: '\\max_{§} ', label: 'Giá trị lớn nhất (max)', keywords: 'gtln max lon nhat' },
      { preview: '$\\min$', template: '\\min_{§} ', label: 'Giá trị nhỏ nhất (min)', keywords: 'gtnn min nho nhat' },
      { preview: '$\\int f(x)\\,dx$', template: '\\int §\\,dx', label: 'Nguyên hàm', keywords: 'nguyen ham tich phan bat dinh int' },
      { preview: '$\\int_{a}^{b}$', template: '\\int_{§}^{} \\,dx', label: 'Tích phân xác định', keywords: 'tich phan xac dinh can' },
      { preview: '$\\pi\\int_{a}^{b} f^2(x)\\,dx$', template: '\\pi\\int_{§}^{} \\left(  \\right)^2\\,dx', label: 'Thể tích khối tròn xoay', keywords: 'the tich tron xoay tich phan' },
      { preview: '$\\Big|_{a}^{b}$', template: '\\Big|_{§}^{}', label: 'Thế cận tích phân', keywords: 'the can tich phan' },
      { preview: '$\\log_{a} b$', template: '\\log_{§}{}', label: 'Logarit cơ số a', keywords: 'logarit log co so' },
      { preview: '$\\ln x$', template: '\\ln §', label: 'Logarit tự nhiên (ln)', keywords: 'ln logarit tu nhien' },
      { preview: '$\\lg x$', template: '\\lg §', label: 'Logarit thập phân (lg)', keywords: 'lg logarit thap phan' },
      { preview: '$e^{x}$', template: 'e^{§}', label: 'Hàm số mũ cơ số e', keywords: 'ham mu e^x' },
      { preview: '$a^{x}$', template: 'a^{§}', label: 'Hàm số mũ a^x', keywords: 'ham mu a^x' },
      { preview: '$\\sum_{k=1}^{n}$', template: '\\sum_{k=1}^{§} ', label: 'Tổng Sigma (∑)', keywords: 'tong sigma sum' },
    ],
  },
  {
    id: 'trig',
    label: 'Lượng giác',
    items: [
      { preview: '$\\sin x$', template: '\\sin §', label: 'sin', keywords: 'sin luong giac' },
      { preview: '$\\cos x$', template: '\\cos §', label: 'cos', keywords: 'cos luong giac' },
      { preview: '$\\tan x$', template: '\\tan §', label: 'tan', keywords: 'tan tg luong giac' },
      { preview: '$\\cot x$', template: '\\cot §', label: 'cot', keywords: 'cot cotg luong giac' },
      { preview: '$\\sin^{2}x$', template: '\\sin^{2}§', label: 'sin²', keywords: 'sin binh phuong' },
      { preview: '$\\cos^{2}x$', template: '\\cos^{2}§', label: 'cos²', keywords: 'cos binh phuong' },
      { preview: '$\\arcsin$', template: '\\arcsin §', label: 'arcsin', keywords: 'arcsin' },
      { preview: '$\\arccos$', template: '\\arccos §', label: 'arccos', keywords: 'arccos' },
      { preview: '$\\arctan$', template: '\\arctan §', label: 'arctan', keywords: 'arctan' },
      { preview: '$\\pi$', template: '\\pi§', label: 'Số Pi (π)', keywords: 'pi radian' },
      { preview: '$\\frac{\\pi}{2}$', template: '\\frac{\\pi}{2}§', label: 'π/2', keywords: 'pi chia 2' },
      { preview: '$\\frac{\\pi}{3}$', template: '\\frac{\\pi}{3}§', label: 'π/3', keywords: 'pi chia 3' },
      { preview: '$\\frac{\\pi}{4}$', template: '\\frac{\\pi}{4}§', label: 'π/4', keywords: 'pi chia 4' },
      { preview: '$\\frac{\\pi}{6}$', template: '\\frac{\\pi}{6}§', label: 'π/6', keywords: 'pi chia 6' },
      { preview: '$k\\pi$', template: 'k\\pi§', label: 'kπ', keywords: 'k pi duoi nghiem' },
      { preview: '$k2\\pi$', template: 'k2\\pi§', label: 'k2π', keywords: 'k2pi 2kpi' },
      { preview: '$k \\in \\mathbb{Z}$', template: 'k \\in \\mathbb{Z}§', label: 'k ∈ Z', keywords: 'k thuoc z' },
      { preview: '$^{\\circ}$', template: '^{\\circ}§', label: 'Ký hiệu độ (°)', keywords: 'do goc deg' },
    ],
  },
  {
    id: 'geometry',
    label: 'Hình học & Oxyz',
    items: [
      { preview: '$\\overrightarrow{AB}$', template: '\\overrightarrow{§}', label: 'Vectơ 2 chữ cái (AB)', keywords: 'vecto vector mui ten' },
      { preview: '$\\vec{a}$', template: '\\vec{§}', label: 'Vectơ 1 chữ cái', keywords: 'vecto nho u n a b' },
      { preview: '$\\vec{0}$', template: '\\vec{0}§', label: 'Vectơ không', keywords: 'vecto khong 0' },
      { preview: '$|\\vec{a}|$', template: '\\left|\\vec{§}\\right|', label: 'Độ dài vectơ', keywords: 'do dai vecto modun' },
      { preview: '$\\vec{a}\\cdot\\vec{b}$', template: '\\vec{§} \\cdot \\vec{}', label: 'Tích vô hướng', keywords: 'tich vo huong vecto' },
      { preview: '$[\\vec{a}, \\vec{b}]$', template: '[\\vec{§}, \\vec{}]', label: 'Tích có hướng', keywords: 'tich co huong oxyz' },
      { preview: '$(\\vec{a}, \\vec{b})$', template: '(\\vec{§}, \\vec{})', label: 'Góc giữa 2 vectơ', keywords: 'goc hai vecto' },
      { preview: '$\\widehat{ABC}$', template: '\\widehat{§}', label: 'Ký hiệu góc', keywords: 'goc hat' },
      { preview: '$\\triangle ABC$', template: '\\triangle §', label: 'Tam giác (△)', keywords: 'tam giac triangle' },
      { preview: '$\\perp$', template: '\\perp §', label: 'Vuông góc (⊥)', keywords: 'vuong goc perp' },
      { preview: '$\\parallel$', template: '\\parallel §', label: 'Song song (∥)', keywords: 'song song parallel' },
      { preview: '$\\sim$', template: '\\sim §', label: 'Đồng dạng (~)', keywords: 'dong dang' },
      { preview: '$\\cong$', template: '\\cong §', label: 'Bằng nhau hình học (≅)', keywords: 'bang nhau hinh' },
      { preview: '$\\overline{AB}$', template: '\\overline{§}', label: 'Đoạn thẳng / Gạch ngang', keywords: 'doan thang gach ngang' },
      { preview: '$d(M,(P))$', template: 'd(§, (P))', label: 'Khoảng cách điểm tới MP/ĐT', keywords: 'khoang cach diem mat phang duong thang' },
      { preview: '$Oxy$', template: 'Oxy§', label: 'Hệ tọa độ Oxy', keywords: 'oxy mat phang toa do' },
      { preview: '$Oxyz$', template: 'Oxyz§', label: 'Hệ tọa độ Oxyz', keywords: 'oxyz khong gian' },
      { preview: '$\\vec{n}=(A;B;C)$', template: '\\vec{n} = (§; ; )', label: 'Vectơ pháp tuyến', keywords: 'phap tuyen mat phang' },
      { preview: '$\\vec{u}=(a;b;c)$', template: '\\vec{u} = (§; ; )', label: 'Vectơ chỉ phương', keywords: 'chi phuong duong thang' },
      { preview: '$Ax+By+Cz+D=0$', template: '§x + y + z +  = 0', label: 'PT mặt phẳng Oxyz', keywords: 'mat phang oxyz' },
      {
        preview: '$\\frac{x-x_0}{a}=\\frac{y-y_0}{b}=\\frac{z-z_0}{c}$',
        template: '\\frac{x-§}{} = \\frac{y-}{} = \\frac{z-}{}',
        label: 'PT chính tắc đường thẳng',
        keywords: 'chinh tac duong thang oxyz',
      },
      {
        preview: '$\\begin{cases}x=x_0+at\\\\y=y_0+bt\\\\z=z_0+ct\\end{cases}$',
        template: '\\begin{cases} x = § + t \\\\ y =  + t \\\\ z =  + t \\end{cases}',
        label: 'PT tham số đường thẳng Oxyz',
        keywords: 'tham so duong thang oxyz',
      },
      {
        preview: '$(x-a)^2+(y-b)^2+(z-c)^2=R^2$',
        template: '(x-§)^2 + (y-)^2 + (z-)^2 = R^2',
        label: 'PT mặt cầu Oxyz',
        keywords: 'mat cau oxyz',
      },
      {
        preview: '$\\frac{x^2}{a^2}+\\frac{y^2}{b^2}=1$',
        template: '\\frac{x^2}{§} + \\frac{y^2}{} = 1',
        label: 'PT chính tắc Elip (Oxy)',
        keywords: 'elip conic oxy',
      },
    ],
  },
  {
    id: 'sets',
    label: 'Tập hợp & Logic',
    items: [
      { preview: '$\\mathbb{R}$', template: '\\mathbb{R}§', label: 'Tập số thực R', keywords: 'tap so thuc r' },
      { preview: '$\\mathbb{N}$', template: '\\mathbb{N}§', label: 'Tập số tự nhiên N', keywords: 'tap so tu nhien n' },
      { preview: '$\\mathbb{N}^*$', template: '\\mathbb{N}^*§', label: 'Tập N*', keywords: 'n sao' },
      { preview: '$\\mathbb{Z}$', template: '\\mathbb{Z}§', label: 'Tập số nguyên Z', keywords: 'so nguyen z' },
      { preview: '$\\mathbb{Q}$', template: '\\mathbb{Q}§', label: 'Tập số hữu tỉ Q', keywords: 'huu ti q' },
      { preview: '$\\mathbb{C}$', template: '\\mathbb{C}§', label: 'Tập số phức C', keywords: 'so phuc c' },
      { preview: '$\\in$', template: '\\in §', label: 'Thuộc (∈)', keywords: 'thuoc in' },
      { preview: '$\\notin$', template: '\\notin §', label: 'Không thuộc (∉)', keywords: 'khong thuoc notin' },
      { preview: '$\\subset$', template: '\\subset §', label: 'Tập con (⊂)', keywords: 'tap con subset' },
      { preview: '$\\not\\subset$', template: '\\not\\subset §', label: 'Không là tập con', keywords: 'khong la tap con' },
      { preview: '$\\varnothing$', template: '\\varnothing§', label: 'Tập rỗng (∅)', keywords: 'tap rong empty' },
      { preview: '$\\cup$', template: '\\cup §', label: 'Hợp (∪)', keywords: 'hop cup' },
      { preview: '$\\cap$', template: '\\cap §', label: 'Giao (∩)', keywords: 'giao cap' },
      { preview: '$\\setminus$', template: '\\setminus §', label: 'Hiệu tập hợp (\\)', keywords: 'hieu tap hop tru' },
      { preview: '$\\Rightarrow$', template: '\\Rightarrow §', label: 'Suy ra (⇒)', keywords: 'suy ra mui ten' },
      { preview: '$\\Leftrightarrow$', template: '\\Leftrightarrow §', label: 'Tương đương (⇔)', keywords: 'tuong duong khi va chi khi' },
      { preview: '$\\forall$', template: '\\forall §', label: 'Với mọi (∀)', keywords: 'voi moi forall' },
      { preview: '$\\exists$', template: '\\exists §', label: 'Tồn tại (∃)', keywords: 'ton tai exists' },
      { preview: '$\\overline{P}$', template: '\\overline{§}', label: 'Mệnh đề phủ định', keywords: 'phu dinh menh de' },
      { preview: '$(a; b)$', template: '(§; )', label: 'Khoảng (a; b)', keywords: 'khoang mo' },
      { preview: '$[a; b]$', template: '[§; ]', label: 'Đoạn [a; b]', keywords: 'doan dong' },
      { preview: '$[a; b)$', template: '[§; )', label: 'Nửa khoảng [a; b)', keywords: 'nua khoang' },
      { preview: '$(a; b]$', template: '(§; ]', label: 'Nửa khoảng (a; b]', keywords: 'nua khoang' },
    ],
  },
  {
    id: 'prob',
    label: 'Tổ hợp · XS · Thống kê',
    items: [
      { preview: '$C_{n}^{k}$', template: 'C_{§}^{}', label: 'Tổ hợp C_n^k', keywords: 'to hop cnk' },
      { preview: '$A_{n}^{k}$', template: 'A_{§}^{}', label: 'Chỉnh hợp A_n^k', keywords: 'chinh hop ank' },
      { preview: '$P_{n}$', template: 'P_{§}', label: 'Hoán vị P_n', keywords: 'hoan vi pn' },
      { preview: '$n!$', template: '§!', label: 'Giai thừa (n!)', keywords: 'giai thua factorial' },
      { preview: '$P(A)$', template: 'P(§)', label: 'Xác suất P(A)', keywords: 'xac suat pa' },
      { preview: '$P(A \\mid B)$', template: 'P(§ \\mid B)', label: 'Xác suất có điều kiện P(A|B)', keywords: 'xac suat dieu kien bayes' },
      { preview: '$P(A \\cup B)$', template: 'P(§ \\cup )', label: 'Xác suất biến cố hợp', keywords: 'xac suat hop' },
      { preview: '$P(A \\cap B)$', template: 'P(§ \\cap )', label: 'Xác suất biến cố giao', keywords: 'xac suat giao' },
      { preview: '$\\overline{A}$', template: '\\overline{§}', label: 'Biến cố đối', keywords: 'bien co doi gach ngang' },
      { preview: '$\\Omega$', template: '\\Omega§', label: 'Không gian mẫu (Ω)', keywords: 'khong gian mau omega' },
      { preview: '$n(\\Omega)$', template: 'n(\\Omega)§', label: 'Số phần tử không gian mẫu', keywords: 'n omega' },
      { preview: '$\\overline{x}$', template: '\\overline{x}§', label: 'Số trung bình (x̄)', keywords: 'trung binh thong ke' },
      { preview: '$M_{e}$', template: 'M_{e}§', label: 'Trung vị (Me)', keywords: 'trung vi me thong ke' },
      { preview: '$M_{o}$', template: 'M_{o}§', label: 'Mốt (Mo)', keywords: 'mot mo thong ke' },
      { preview: '$s^{2}$', template: 's^{2}§', label: 'Phương sai (s²)', keywords: 'phuong sai thong ke' },
      { preview: '$Q_{1}, Q_{2}, Q_{3}$', template: 'Q_{§}', label: 'Tứ phân vị', keywords: 'tu phan vi q1 q2 q3' },
      { preview: '$\\Delta_{Q}$', template: '\\Delta_{Q}§', label: 'Khoảng tứ phân vị (ΔQ)', keywords: 'khoang tu phan vi delta q' },
    ],
  },
  {
    id: 'greek',
    label: 'Hy Lạp & Dãy số',
    items: [
      { preview: '$\\alpha$', template: '\\alpha§', label: 'Alpha (α)', keywords: 'alpha goc' },
      { preview: '$\\beta$', template: '\\beta§', label: 'Beta (β)', keywords: 'beta' },
      { preview: '$\\gamma$', template: '\\gamma§', label: 'Gamma (γ)', keywords: 'gamma' },
      { preview: '$\\Delta$', template: '\\Delta§', label: 'Delta (Δ)', keywords: 'delta biet thuc' },
      { preview: "$\\Delta'$", template: "\\Delta'§", label: "Delta phẩy (Δ')", keywords: 'delta phay' },
      { preview: '$\\varphi$', template: '\\varphi§', label: 'Phi (φ)', keywords: 'phi varphi' },
      { preview: '$\\theta$', template: '\\theta§', label: 'Theta (θ)', keywords: 'theta' },
      { preview: '$\\lambda$', template: '\\lambda§', label: 'Lambda (λ)', keywords: 'lambda' },
      { preview: '$\\mu$', template: '\\mu§', label: 'Mu (μ)', keywords: 'mu' },
      { preview: '$\\sigma$', template: '\\sigma§', label: 'Sigma nhỏ (σ)', keywords: 'sigma do lech chuan' },
      { preview: '$\\omega$', template: '\\omega§', label: 'Omega nhỏ (ω)', keywords: 'omega' },
      { preview: '$\\varepsilon$', template: '\\varepsilon§', label: 'Epsilon (ε)', keywords: 'epsilon' },
      { preview: '$u_{n}$', template: 'u_{§}', label: 'Số hạng dãy số u_n', keywords: 'day so cap so cong nhan un' },
      { preview: '$u_{n+1}$', template: 'u_{n+1}§', label: 'Số hạng u_{n+1}', keywords: 'day so truy hoi' },
      { preview: '$S_{n}$', template: 'S_{§}', label: 'Tổng n số hạng đầu S_n', keywords: 'tong cap so sn' },
      { preview: '$\\overline{z}$', template: '\\overline{z}§', label: 'Số phức liên hợp', keywords: 'so phuc lien hop' },
    ],
  },
];

interface MathSymbolToolbarProps {
  onInsert: (templateWithMarker: string) => void;
  activeFieldLabel?: string;
}

export const MathSymbolToolbar: React.FC<MathSymbolToolbarProps> = ({
  onInsert,
  activeFieldLabel,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [activeCategory, setActiveCategory] = useState<string>('basic');
  const [query, setQuery] = useState('');

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return MATH_CATEGORIES.find((c) => c.id === activeCategory)?.items ?? [];
    }
    return MATH_CATEGORIES.flatMap((c) => c.items).filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.template.toLowerCase().includes(q)
    );
  }, [activeCategory, query]);

  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50/55 overflow-hidden">
      {/* Toolbar Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-gradient-to-r from-blue-50 to-indigo-50 border-b border-blue-100">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-900 hover:text-blue-700"
        >
          <Calculator className="h-4 w-4 text-blue-600" />
          <span>Bảng Ký Hiệu Toán THPT (Chèn trực tiếp như MathType)</span>
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        <div className="flex items-center gap-2">
          {activeFieldLabel && (
            <span className="text-[11px] font-semibold text-indigo-700 bg-white border border-indigo-200 rounded-md px-2 py-0.5">
              Đang chèn vào: {activeFieldLabel}
            </span>
          )}
          {expanded && (
            <div className="relative">
              <Search className="h-3 w-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm ký hiệu (VD: tích phân, vectơ)..."
                className="w-44 sm:w-52 rounded-lg border border-blue-200 bg-white pl-6 pr-2 py-1 text-[11px] text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>

      {expanded && (
        <div className="p-2.5 space-y-2">
          {/* Category Tabs */}
          {!query.trim() && (
            <div className="flex flex-wrap gap-1">
              {MATH_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setActiveCategory(cat.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    activeCategory === cat.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:border-blue-400 hover:text-blue-700'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          )}

          {/* Symbol Grid */}
          {filteredItems.length === 0 ? (
            <div className="py-3 text-center text-xs text-slate-500">
              Không tìm thấy ký hiệu khớp &quot;{query}&quot;. Thầy/cô thử tìm bằng tên tiếng Việt (VD: căn, phân số, đạo hàm, góc, vectơ).
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-0.5">
              {filteredItems.map((item, idx) => (
                <button
                  key={`${item.label}-${idx}`}
                  type="button"
                  title={`${item.label} — Bấm để chèn vào vị trí con trỏ`}
                  onMouseDown={(e) => {
                    // Keep focus & caret inside the active question/option input
                    e.preventDefault();
                    onInsert(item.template);
                  }}
                  className="inline-flex items-center justify-center min-w-[38px] min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 hover:border-blue-500 hover:bg-blue-50 hover:text-blue-900 shadow-2xs transition-colors text-xs"
                >
                  <MathText text={item.preview} className="leading-snug pointer-events-none" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
