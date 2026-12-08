import PptxGenJS from 'pptxgenjs';
import type {
  SlideDeckData,
  SlideHighlightCard,
  SlideItem,
  SlideVisualStyle,
  SlideVisualTheme,
} from '../src/types.ts';
import {
  normalizeRichMathString,
  normalizeTexExpression,
  safeMathTruncate,
  splitBulletMathSafe,
} from '../src/lib/mathFormat.ts';
import {
  buildPptxBulletRuns,
  buildPptxMathRuns,
  convertTextWithLatexToUnicode,
  latexToReadableMath,
  texExpressionToPptxRuns,
  tokenizeFormulaForPptxStackedLayout,
} from './latexToUnicode.ts';

interface ThemePalette {
  id: SlideVisualTheme;
  isDarkBody: boolean;
  coverBg: string;
  coverPanelBg: string;
  coverSubText: string;
  bodyBg: string;
  headerBg: string;
  headerTitle: string;
  headerMeta: string;
  cardBg: string;
  cardAltBg: string;
  cardBorder: string;
  textPrimary: string;
  textMuted: string;
  formulaBg: string;
  formulaBorder: string;
  formulaText: string;
  calloutBg: string;
  calloutBorder: string;
  calloutText: string;
  footerText: string;
  accents: [string, string, string, string];
}

const THEMES: Record<SlideVisualTheme, ThemePalette> = {
  royal_modern: {
    id: 'royal_modern',
    isDarkBody: false,
    coverBg: '0B2563',
    coverPanelBg: '133585',
    coverSubText: 'BAE6FD',
    bodyBg: 'F4F7FC',
    headerBg: '0F2D7A',
    headerTitle: 'FFFFFF',
    headerMeta: 'BFDBFE',
    cardBg: 'FFFFFF',
    cardAltBg: 'EFF6FF',
    cardBorder: 'CBD5E1',
    textPrimary: '0F172A',
    textMuted: '475569',
    formulaBg: '0B2563',
    formulaBorder: 'F59E0B',
    formulaText: 'FDE047',
    calloutBg: 'FEF9E7',
    calloutBorder: 'F59E0B',
    calloutText: '78350F',
    footerText: '64748B',
    accents: ['2563EB', '0D9488', 'D97706', '4F46E5'],
  },
  game_arena: {
    id: 'game_arena',
    isDarkBody: true,
    coverBg: '090E26',
    coverPanelBg: '151F48',
    coverSubText: '7DD3FC',
    bodyBg: '0D142E',
    headerBg: '131E44',
    headerTitle: 'FFFFFF',
    headerMeta: '93C5FD',
    cardBg: '16224C',
    cardAltBg: '1D2B5E',
    cardBorder: '334B8F',
    textPrimary: 'F8FAFC',
    textMuted: 'CBD5E1',
    formulaBg: '070B1E',
    formulaBorder: 'FBBF24',
    formulaText: 'FDE047',
    calloutBg: '1A274F',
    calloutBorder: 'FBBF24',
    calloutText: 'FEF08A',
    footerText: '94A3B8',
    accents: ['38BDF8', '34D399', 'FBBF24', 'F472B6'],
  },
  emerald_stem: {
    id: 'emerald_stem',
    isDarkBody: false,
    coverBg: '064E3B',
    coverPanelBg: '0A664D',
    coverSubText: 'A7F3D0',
    bodyBg: 'F3FAF7',
    headerBg: '065F46',
    headerTitle: 'FFFFFF',
    headerMeta: 'A7F3D0',
    cardBg: 'FFFFFF',
    cardAltBg: 'ECFDF5',
    cardBorder: 'A7F3D0',
    textPrimary: '0F172A',
    textMuted: '334155',
    formulaBg: '064E3B',
    formulaBorder: 'F59E0B',
    formulaText: 'FDE68A',
    calloutBg: 'ECFDF5',
    calloutBorder: '059669',
    calloutText: '065F46',
    footerText: '475569',
    accents: ['059669', '0284C7', 'D97706', '7C3AED'],
  },
  warm_editorial: {
    id: 'warm_editorial',
    isDarkBody: false,
    coverBg: '1E293B',
    coverPanelBg: '2B3B52',
    coverSubText: 'FED7AA',
    bodyBg: 'FAF8F5',
    headerBg: '1E293B',
    headerTitle: 'FFFFFF',
    headerMeta: 'E2E8F0',
    cardBg: 'FFFFFF',
    cardAltBg: 'FFF7ED',
    cardBorder: 'E2E8F0',
    textPrimary: '0F172A',
    textMuted: '475569',
    formulaBg: '1E293B',
    formulaBorder: 'EA580C',
    formulaText: 'FDE047',
    calloutBg: 'FFF7ED',
    calloutBorder: 'EA580C',
    calloutText: '9A3412',
    footerText: '64748B',
    accents: ['EA580C', '2563EB', '0D9488', 'D97706'],
  },
};

function getTheme(themeId?: SlideVisualTheme): ThemePalette {
  if (themeId && themeId in THEMES) {
    return THEMES[themeId];
  }
  return THEMES.royal_modern;
}

function getLayoutLabel(item: SlideItem): string {
  if (item.interactiveQuestion || item.layout === 'quiz') return 'ĐẤU TRƯỜNG TƯƠNG TÁC';
  switch (item.visualStyle) {
    case 'story_journey':
      return 'HÀNH TRÌNH KHÁM PHÁ';
    case 'step_solution':
      return 'VÍ DỤ GIẢI TỪNG BƯỚC';
    case 'formula_spotlight':
      return 'CÔNG THỨC TRỌNG TÂM';
    case 'summary_pillars':
      return 'TỔNG KẾT & TỰ HỌC';
    case 'split_visual':
      return 'MINH HỌA TRỰC QUAN';
    default:
      break;
  }
  switch (item.layout) {
    case 'title':
      return 'TRANG BÌA BÀI GIẢNG';
    case 'example':
      return 'VÍ DỤ MINH HỌA';
    case 'summary':
      return 'TỔNG KẾT & TỰ HỌC';
    default:
      return 'KIẾN THỨC TRỌNG TÂM';
  }
}

function resolveVisualStyle(item: SlideItem, hasImage: boolean): SlideVisualStyle {
  if (item.interactiveQuestion || item.layout === 'quiz') return 'quiz_arena';
  if (item.visualStyle) {
    if (item.visualStyle === 'split_visual' && !hasImage) {
      return item.highlightCards && item.highlightCards.length >= 2 ? 'bento_cards' : 'step_solution';
    }
    return item.visualStyle;
  }
  if (item.layout === 'summary') return 'summary_pillars';
  if (hasImage) return 'split_visual';
  if (item.layout === 'example') return 'step_solution';
  if (item.mathFormula && item.mathFormula.trim().length > 0) return 'formula_spotlight';
  return 'bento_cards';
}

function parseBulletIntoCard(bullet: string, index: number, defaultTagPrefix: string): SlideHighlightCard {
  const clean = normalizeRichMathString(bullet).trim();
  const split = splitBulletMathSafe(clean);
  if (split) {
    return {
      tag: `${defaultTagPrefix} ${index + 1}`,
      heading: split.heading,
      body: split.body,
    };
  }
  return {
    tag: `${defaultTagPrefix} ${index + 1}`,
    heading: `${defaultTagPrefix} ${index + 1}`,
    body: clean,
  };
}

function deriveCards(item: SlideItem, tagPrefix = 'Ý chính'): SlideHighlightCard[] {
  if (Array.isArray(item.highlightCards) && item.highlightCards.length > 0) {
    return item.highlightCards.slice(0, 4).map((c, idx) => ({
      tag: c.tag ? normalizeRichMathString(c.tag) : `${tagPrefix} ${idx + 1}`,
      heading: normalizeRichMathString(c.heading || `${tagPrefix} ${idx + 1}`),
      body: normalizeRichMathString(c.body || ''),
    }));
  }

  const bullets = (item.bulletPoints || []).filter((b) => b && b.trim().length > 0);
  if (bullets.length >= 2) {
    return bullets.slice(0, 4).map((b, idx) => parseBulletIntoCard(b, idx, tagPrefix));
  }

  // Anti-empty-void fallback for legacy 1-bullet slides
  const primaryText = normalizeRichMathString(
    bullets[0] || item.title || 'Nội dung trọng tâm của bài học.'
  );
  return [
    {
      tag: 'Trọng tâm',
      heading: 'Nội dung cốt lõi',
      body: primaryText,
    },
    {
      tag: 'Thảo luận',
      heading: 'Hoạt động tại lớp',
      body: 'Học sinh trao đổi cặp đôi trong 2 phút, phân tích giả thiết và đề xuất hướng giải nhanh.',
    },
    {
      tag: 'Ghi nhớ',
      heading: 'Kết nối kiến thức',
      body: 'Liên hệ công thức trọng tâm với bài toán thực tế và kiểm tra lại điều kiện xác định.',
    },
  ];
}

function addHeaderAndFooter(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  item: SlideItem,
  deck: SlideDeckData,
  theme: ThemePalette
) {
  slide.background = { color: theme.bodyBg };

  // Top Header Bar
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 13.33,
    h: 1.04,
    fill: { color: theme.headerBg },
  });

  // Thin bottom accent rule under header
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 1.04,
    w: 13.33,
    h: 0.05,
    fill: { color: theme.accents[2] },
  });

  // Clean unboxed kicker text (Zero-pill discipline)
  const label = getLayoutLabel(item);
  slide.addText(`${label}  ·  TOÁN ${deck.grade}`, {
    x: 0.6,
    y: 0.14,
    w: 9.2,
    h: 0.26,
    fontSize: 9.5,
    bold: true,
    color: theme.accents[2],
    fontFace: 'Arial',
    charSpacing: 1.2,
  });

  // Slide counter & mini progress rail on top-right
  const total = Math.max(deck.slides.length, 1);
  const progressRatio = Math.min(Math.max(item.slideNumber / total, 0.05), 1);
  slide.addText(`${String(item.slideNumber).padStart(2, '0')} / ${String(total).padStart(2, '0')}`, {
    x: 10.6,
    y: 0.14,
    w: 2.13,
    h: 0.26,
    fontSize: 10.5,
    bold: true,
    color: theme.headerMeta,
    align: 'right',
    fontFace: 'Arial',
  });

  // Mini progress track under slide counter
  slide.addShape(pptx.ShapeType.rect, {
    x: 11.13,
    y: 0.44,
    w: 1.6,
    h: 0.06,
    fill: { color: theme.isDarkBody ? '334155' : '1E40AF' },
  });
  slide.addShape(pptx.ShapeType.rect, {
    x: 11.13,
    y: 0.44,
    w: Number((1.6 * progressRatio).toFixed(2)),
    h: 0.06,
    fill: { color: theme.accents[2] },
  });

  // Main slide title
  const titlePlainLen = convertTextWithLatexToUnicode(item.title).length;
  const titleFontSize = titlePlainLen > 52 ? 18.5 : 21;
  slide.addText(
    buildPptxMathRuns(item.title, {
      fontSize: titleFontSize,
      bold: true,
      color: theme.headerTitle,
      fontFace: 'Arial',
    }),
    {
      x: 0.6,
      y: 0.42,
      w: 10.35,
      h: 0.54,
      valign: 'middle',
    }
  );

  // Footer
  slide.addShape(pptx.ShapeType.line, {
    x: 0.6,
    y: 7.06,
    w: 12.13,
    h: 0,
    line: { color: theme.cardBorder, width: 0.6 },
  });
  slide.addText(`Math THPT Bình Long  ·  Toán ${deck.grade}  ·  ${convertTextWithLatexToUnicode(deck.topic)}`, {
    x: 0.6,
    y: 7.1,
    w: 10.4,
    h: 0.28,
    fontSize: 9.5,
    color: theme.footerText,
    fontFace: 'Arial',
  });
  slide.addText(`Slide ${item.slideNumber}/${total}`, {
    x: 11.1,
    y: 7.1,
    w: 1.63,
    h: 0.28,
    fontSize: 9.5,
    bold: true,
    color: theme.footerText,
    align: 'right',
    fontFace: 'Arial',
  });
}

function addCalloutBar(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: ThemePalette
) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x,
    y,
    w,
    h,
    fill: { color: theme.calloutBg },
    line: { color: theme.calloutBorder, width: 1.2 },
    rectRadius: 0.08,
  });
  const calloutFontSize = convertTextWithLatexToUnicode(text).length > 105 ? 11.5 : 12.5;
  slide.addText(
    buildPptxMathRuns(text, {
      fontSize: calloutFontSize,
      bold: true,
      color: theme.calloutText,
      fontFace: 'Arial',
    }),
    {
      x: x + 0.22,
      y: y + 0.05,
      w: w - 0.44,
      h: h - 0.1,
      valign: 'middle',
    }
  );
}

function addFormulaBox(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  formula: string,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: ThemePalette,
  label?: string
) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x,
    y,
    w,
    h,
    fill: { color: theme.formulaBg },
    line: { color: theme.formulaBorder, width: 1.5 },
    rectRadius: 0.1,
  });

  const showLabel = Boolean(label && h >= 1.12);
  if (showLabel && label) {
    slide.addText(label, {
      x: x + 0.22,
      y: y + 0.08,
      w: w - 0.44,
      h: 0.24,
      fontSize: 9,
      bold: true,
      color: theme.coverSubText,
      fontFace: 'Arial',
      charSpacing: 1,
    });
  }

  const innerTop = showLabel ? y + 0.34 : y + 0.06;
  const innerH = y + h - 0.06 - innerTop;
  const innerW = w - 0.4;
  const normalizedTex = normalizeTexExpression(formula);
  const readable = latexToReadableMath(normalizedTex);
  const stacked = tokenizeFormulaForPptxStackedLayout(normalizedTex);

  if (stacked.canStack && innerH >= 0.72) {
    const baseFont = innerH >= 1.05 ? 18 : 15;
    const fracFont = innerH >= 1.05 ? 14 : 12;
    const widths = stacked.tokens.map((tok) => {
      if (tok.kind === 'frac') {
        const chars = Math.max(tok.numDisplay.length, tok.denDisplay.length, 2);
        return Math.max(0.42, chars * (fracFont * 0.0112) + 0.18);
      }
      return Math.max(0.14, tok.displayText.length * (baseFont * 0.0108));
    });
    const totalW = widths.reduce((sum, v) => sum + v, 0);

    if (totalW <= innerW) {
      let curX = x + (w - totalW) / 2;
      const fracH = Math.min(innerH, 0.84);
      const fracTop = innerTop + (innerH - fracH) / 2;
      const midY = fracTop + fracH / 2;
      const halfH = fracH / 2 - 0.02;

      stacked.tokens.forEach((tok, idx) => {
        const tokW = widths[idx];
        if (tok.kind === 'text') {
          const runs = texExpressionToPptxRuns(tok.tex, {
            fontSize: baseFont,
            bold: true,
            color: theme.formulaText,
            fontFace: 'Cambria Math',
          });
          if (runs.length > 0) {
            slide.addText(runs, {
              x: curX - 0.02,
              y: innerTop,
              w: tokW + 0.06,
              h: innerH,
              align: 'center',
              valign: 'middle',
            });
          }
        } else {
          const numRuns = texExpressionToPptxRuns(tok.numTex, {
            fontSize: fracFont,
            bold: true,
            color: theme.formulaText,
            fontFace: 'Cambria Math',
          });
          const denRuns = texExpressionToPptxRuns(tok.denTex, {
            fontSize: fracFont,
            bold: true,
            color: theme.formulaText,
            fontFace: 'Cambria Math',
          });
          if (numRuns.length > 0) {
            slide.addText(numRuns, {
              x: curX,
              y: fracTop,
              w: tokW,
              h: halfH,
              align: 'center',
              valign: 'bottom',
            });
          }
          slide.addShape(pptx.ShapeType.line, {
            x: curX + 0.05,
            y: midY,
            w: Math.max(0.24, tokW - 0.1),
            h: 0,
            line: { color: theme.formulaText, width: 1.5 },
          });
          if (denRuns.length > 0) {
            slide.addText(denRuns, {
              x: curX,
              y: midY + 0.02,
              w: tokW,
              h: halfH,
              align: 'center',
              valign: 'top',
            });
          }
        }
        curX += tokW;
      });
      return;
    }
  }

  const fallbackRuns = texExpressionToPptxRuns(normalizedTex, {
    fontSize: readable.length > 48 ? 16 : w > 9 ? 22 : 17.5,
    bold: true,
    color: theme.formulaText,
    fontFace: 'Cambria Math',
  });
  slide.addText(
    fallbackRuns.length > 0
      ? fallbackRuns
      : [{ text: readable, options: { fontSize: 17.5, bold: true, color: theme.formulaText, fontFace: 'Cambria Math' } }],
    {
      x: x + 0.22,
      y: innerTop,
      w: w - 0.44,
      h: innerH,
      align: 'center',
      valign: 'middle',
    }
  );
}

function renderTitleSlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  item: SlideItem,
  deck: SlideDeckData,
  teacherName: string,
  theme: ThemePalette
) {
  slide.background = { color: theme.coverBg };

  // Top gold/accent hairline
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 13.33,
    h: 0.12,
    fill: { color: theme.accents[2] },
  });

  // Subtle geometric editorial accents on the right edge (clean, zero clutter)
  slide.addShape(pptx.ShapeType.ellipse, {
    x: 9.85,
    y: -0.9,
    w: 4.5,
    h: 4.5,
    fill: { color: theme.coverPanelBg },
    line: { color: theme.accents[0], width: 1.2 },
  });
  slide.addShape(pptx.ShapeType.ellipse, {
    x: 10.65,
    y: 0.05,
    w: 2.9,
    h: 2.9,
    fill: { color: theme.coverBg },
    line: { color: theme.accents[2], width: 1.2 },
  });

  // Bottom bar
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 6.72,
    w: 13.33,
    h: 0.78,
    fill: { color: theme.formulaBg },
  });

  // Clean unboxed kicker
  slide.addText(`TRƯỜNG THPT BÌNH LONG  ·  TOÁN LỚP ${deck.grade}  ·  BÀI GIẢNG TƯƠNG TÁC`, {
    x: 0.75,
    y: 0.85,
    w: 9.2,
    h: 0.34,
    fontSize: 11,
    bold: true,
    color: theme.accents[2],
    fontFace: 'Arial',
    charSpacing: 1.3,
  });

  // Display Title
  const coverTitleLen = convertTextWithLatexToUnicode(item.title).length;
  slide.addText(
    buildPptxMathRuns(item.title, {
      fontSize: coverTitleLen > 42 ? 30 : 36,
      bold: true,
      color: 'FFFFFF',
      fontFace: 'Arial',
    }),
    {
      x: 0.75,
      y: 1.32,
      w: 9.4,
      h: 1.75,
      valign: 'top',
    }
  );

  // Subtitle
  if (deck.subtitle) {
    slide.addText(
      buildPptxMathRuns(deck.subtitle, {
        fontSize: 16.5,
        color: theme.coverSubText,
        fontFace: 'Arial',
      }),
      {
        x: 0.75,
        y: 3.16,
        w: 9.4,
        h: 0.65,
        valign: 'top',
      }
    );
  }

  // Objective Cards row at bottom of cover (instead of dull bullet list)
  const cards = deriveCards(item, 'Mục tiêu').slice(0, 3);
  const count = cards.length;
  const gap = 0.25;
  const totalW = 11.83;
  const cardW = (totalW - gap * (count - 1)) / count;

  cards.forEach((card, idx) => {
    const cx = 0.75 + idx * (cardW + gap);
    const cy = 4.18;
    const ch = 2.15;
    const accent = theme.accents[idx % theme.accents.length];

    slide.addShape(pptx.ShapeType.roundRect, {
      x: cx,
      y: cy,
      w: cardW,
      h: ch,
      fill: { color: theme.coverPanelBg },
      line: { color: accent, width: 1.2 },
      rectRadius: 0.1,
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: cx,
      y: cy,
      w: cardW,
      h: 0.08,
      fill: { color: accent },
    });
    slide.addText(`0${idx + 1}  ·  ${card.tag || 'Mục tiêu'}`, {
      x: cx + 0.2,
      y: cy + 0.2,
      w: cardW - 0.4,
      h: 0.26,
      fontSize: 9.5,
      bold: true,
      color: theme.accents[2],
      fontFace: 'Arial',
    });
    slide.addText(
      buildPptxMathRuns(card.heading, {
        fontSize: 13.5,
        bold: true,
        color: 'FFFFFF',
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.2,
        y: cy + 0.48,
        w: cardW - 0.4,
        h: 0.42,
        valign: 'top',
      }
    );
    slide.addText(
      buildPptxMathRuns(card.body, {
        fontSize: 11.5,
        color: theme.coverSubText,
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.2,
        y: cy + 0.94,
        w: cardW - 0.4,
        h: 1.05,
        valign: 'top',
      }
    );
  });

  // Footer attribution
  slide.addText(
    `Giáo viên thực hiện: ${teacherName}  ·  Bộ bài giảng gồm ${deck.slides.length} slide tương tác`,
    {
      x: 0.75,
      y: 6.92,
      w: 11.83,
      h: 0.38,
      fontSize: 11.5,
      color: 'DBEAFE',
      fontFace: 'Arial',
      valign: 'middle',
    }
  );
}

function renderStoryJourneySlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  item: SlideItem,
  theme: ThemePalette,
  hasImage: boolean
) {
  const cards = deriveCards(item, 'Chặng');
  const leadRaw =
    item.bulletPoints[0] || `Khám phá lộ trình chinh phục "${item.title}" qua từng chặng thử thách.`;
  const leadTextLen = convertTextWithLatexToUnicode(leadRaw).length;

  if (hasImage && item.imageDataUrl) {
    renderSplitVisualSlide(pptx, slide, item, theme);
    return;
  }

  // Mission Brief Banner
  slide.addShape(pptx.ShapeType.roundRect, {
    x: 0.6,
    y: 1.26,
    w: 12.13,
    h: 1.02,
    fill: { color: theme.cardAltBg },
    line: { color: theme.accents[0], width: 1.2 },
    rectRadius: 0.1,
  });
  slide.addText('KỊCH BẢN & NHIỆM VỤ LỚP HỌC', {
    x: 0.85,
    y: 1.34,
    w: 11.6,
    h: 0.24,
    fontSize: 9.5,
    bold: true,
    color: theme.accents[0],
    fontFace: 'Arial',
    charSpacing: 1,
  });
  slide.addText(
    buildPptxMathRuns(leadRaw, {
      fontSize: leadTextLen > 110 ? 13 : 14.5,
      bold: true,
      color: theme.textPrimary,
      fontFace: 'Arial',
    }),
    {
      x: 0.85,
      y: 1.58,
      w: 11.6,
      h: 0.62,
      valign: 'middle',
    }
  );

  // Connected Horizontal Stage Track
  const stageCards = cards.slice(0, 4);
  const n = stageCards.length;
  const gap = 0.24;
  const totalW = 12.13;
  const cardW = (totalW - gap * (n - 1)) / n;
  const nodeY = 2.66;
  const cardY = 3.16;
  const hasBottomCallout = Boolean(item.callout || item.mathFormula);
  const cardH = hasBottomCallout ? 2.68 : 3.55;

  // Connecting rail behind numbered circles
  if (n >= 2) {
    const firstCenterX = 0.6 + cardW / 2;
    const lastCenterX = 0.6 + (n - 1) * (cardW + gap) + cardW / 2;
    slide.addShape(pptx.ShapeType.rect, {
      x: firstCenterX,
      y: nodeY + 0.18,
      w: lastCenterX - firstCenterX,
      h: 0.08,
      fill: { color: theme.accents[2] },
    });
  }

  stageCards.forEach((card, idx) => {
    const cx = 0.6 + idx * (cardW + gap);
    const accent = theme.accents[idx % theme.accents.length];
    const centerX = cx + cardW / 2;

    // Numbered circular station node
    slide.addShape(pptx.ShapeType.ellipse, {
      x: centerX - 0.24,
      y: nodeY,
      w: 0.48,
      h: 0.48,
      fill: { color: accent },
      line: { color: theme.bodyBg, width: 2 },
    });
    slide.addText(String(idx + 1), {
      x: centerX - 0.24,
      y: nodeY,
      w: 0.48,
      h: 0.48,
      fontSize: 15,
      bold: true,
      color: theme.isDarkBody ? '0F172A' : 'FFFFFF',
      align: 'center',
      valign: 'middle',
      fontFace: 'Arial',
    });

    // Stage Card
    slide.addShape(pptx.ShapeType.roundRect, {
      x: cx,
      y: cardY,
      w: cardW,
      h: cardH,
      fill: { color: theme.cardBg },
      line: { color: theme.cardBorder, width: 1.2 },
      rectRadius: 0.1,
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: cx,
      y: cardY,
      w: cardW,
      h: 0.08,
      fill: { color: accent },
    });

    slide.addText((card.tag || `Chặng ${idx + 1}`).toUpperCase(), {
      x: cx + 0.16,
      y: cardY + 0.2,
      w: cardW - 0.32,
      h: 0.24,
      fontSize: 9,
      bold: true,
      color: accent,
      fontFace: 'Arial',
    });
    slide.addText(
      buildPptxMathRuns(card.heading, {
        fontSize: n >= 4 ? 13 : 14.5,
        bold: true,
        color: theme.textPrimary,
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.16,
        y: cardY + 0.46,
        w: cardW - 0.32,
        h: 0.56,
        valign: 'top',
      }
    );
    slide.addText(
      buildPptxMathRuns(card.body, {
        fontSize: n >= 4 ? 11.5 : 12.5,
        color: theme.textMuted,
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.16,
        y: cardY + 1.06,
        w: cardW - 0.32,
        h: cardH - 1.2,
        valign: 'top',
        lineSpacingMultiple: 1.25,
      }
    );
  });

  if (item.mathFormula && item.callout) {
    addFormulaBox(pptx, slide, item.mathFormula, 0.6, 6.02, 5.75, 0.88, theme);
    addCalloutBar(pptx, slide, item.callout, 6.58, 6.02, 6.15, 0.88, theme);
  } else if (item.mathFormula) {
    addFormulaBox(pptx, slide, item.mathFormula, 0.6, 6.02, 12.13, 0.88, theme);
  } else if (item.callout) {
    addCalloutBar(pptx, slide, item.callout, 0.6, 6.02, 12.13, 0.88, theme);
  }
}

function renderBentoCardsSlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  item: SlideItem,
  theme: ThemePalette
) {
  const cards = deriveCards(item, 'Điểm nhấn').slice(0, 4);
  const hasFormula = Boolean(item.mathFormula && item.mathFormula.trim().length > 0);
  const hasCallout = Boolean(item.callout && item.callout.trim().length > 0);
  const hasBottomBar = hasFormula || hasCallout;
  const gridTop = 1.28;
  const gridBottom = hasBottomBar ? 5.88 : 6.86;
  const gridH = gridBottom - gridTop;

  if (cards.length === 4) {
    // Crisp 2x2 Bento Grid
    const gapX = 0.28;
    const gapY = 0.24;
    const cardW = (12.13 - gapX) / 2;
    const cardH = (gridH - gapY) / 2;

    cards.forEach((card, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = 0.6 + col * (cardW + gapX);
      const cy = gridTop + row * (cardH + gapY);
      const accent = theme.accents[idx % theme.accents.length];

      slide.addShape(pptx.ShapeType.roundRect, {
        x: cx,
        y: cy,
        w: cardW,
        h: cardH,
        fill: { color: theme.cardBg },
        line: { color: theme.cardBorder, width: 1.2 },
        rectRadius: 0.1,
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: cx,
        y: cy,
        w: cardW,
        h: 0.08,
        fill: { color: accent },
      });

      slide.addText(`0${idx + 1}  ·  ${card.tag || 'Trọng tâm'}`, {
        x: cx + 0.22,
        y: cy + 0.18,
        w: cardW - 0.44,
        h: 0.24,
        fontSize: 9.5,
        bold: true,
        color: accent,
        fontFace: 'Arial',
      });
      slide.addText(
        buildPptxMathRuns(card.heading, {
          fontSize: 15,
          bold: true,
          color: theme.textPrimary,
          fontFace: 'Arial',
        }),
        {
          x: cx + 0.22,
          y: cy + 0.44,
          w: cardW - 0.44,
          h: 0.42,
          valign: 'top',
        }
      );
      slide.addText(
        buildPptxMathRuns(card.body, {
          fontSize: 12.5,
          color: theme.textMuted,
          fontFace: 'Arial',
        }),
        {
          x: cx + 0.22,
          y: cy + 0.9,
          w: cardW - 0.44,
          h: cardH - 1.05,
          valign: 'top',
          lineSpacingMultiple: 1.25,
        }
      );
    });
  } else {
    // 2 or 3 Column Infographic Pillars
    const n = cards.length;
    const gapX = 0.26;
    const cardW = (12.13 - gapX * (n - 1)) / n;

    cards.forEach((card, idx) => {
      const cx = 0.6 + idx * (cardW + gapX);
      const accent = theme.accents[idx % theme.accents.length];

      slide.addShape(pptx.ShapeType.roundRect, {
        x: cx,
        y: gridTop,
        w: cardW,
        h: gridH,
        fill: { color: theme.cardBg },
        line: { color: theme.cardBorder, width: 1.2 },
        rectRadius: 0.1,
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: cx,
        y: gridTop,
        w: cardW,
        h: 0.1,
        fill: { color: accent },
      });

      // Number circle
      slide.addShape(pptx.ShapeType.ellipse, {
        x: cx + 0.24,
        y: gridTop + 0.28,
        w: 0.44,
        h: 0.44,
        fill: { color: accent },
      });
      slide.addText(`0${idx + 1}`, {
        x: cx + 0.24,
        y: gridTop + 0.28,
        w: 0.44,
        h: 0.44,
        fontSize: 12,
        bold: true,
        color: theme.isDarkBody ? '0F172A' : 'FFFFFF',
        align: 'center',
        valign: 'middle',
        fontFace: 'Arial',
      });

      slide.addText((card.tag || 'Kiến thức').toUpperCase(), {
        x: cx + 0.78,
        y: gridTop + 0.36,
        w: cardW - 1.0,
        h: 0.28,
        fontSize: 9.5,
        bold: true,
        color: accent,
        fontFace: 'Arial',
      });
      slide.addText(
        buildPptxMathRuns(card.heading, {
          fontSize: 16,
          bold: true,
          color: theme.textPrimary,
          fontFace: 'Arial',
        }),
        {
          x: cx + 0.24,
          y: gridTop + 0.88,
          w: cardW - 0.48,
          h: 0.65,
          valign: 'top',
        }
      );
      slide.addShape(pptx.ShapeType.line, {
        x: cx + 0.24,
        y: gridTop + 1.56,
        w: cardW - 0.48,
        h: 0,
        line: { color: theme.cardBorder, width: 0.8 },
      });
      slide.addText(
        buildPptxMathRuns(card.body, {
          fontSize: 13.5,
          color: theme.textMuted,
          fontFace: 'Arial',
        }),
        {
          x: cx + 0.24,
          y: gridTop + 1.72,
          w: cardW - 0.48,
          h: gridH - 1.92,
          valign: 'top',
          lineSpacingMultiple: 1.32,
        }
      );
    });
  }

  if (hasFormula && hasCallout) {
    addFormulaBox(pptx, slide, item.mathFormula!, 0.6, 6.02, 5.85, 0.88, theme);
    addCalloutBar(pptx, slide, item.callout!, 6.68, 6.02, 6.05, 0.88, theme);
  } else if (hasFormula) {
    addFormulaBox(pptx, slide, item.mathFormula!, 0.6, 6.02, 12.13, 0.88, theme);
  } else if (hasCallout) {
    addCalloutBar(pptx, slide, item.callout!, 0.6, 6.02, 12.13, 0.88, theme);
  }
}

function renderFormulaSpotlightSlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  item: SlideItem,
  theme: ThemePalette
) {
  const formula = item.mathFormula?.trim() || item.bulletPoints[0] || item.title;
  addFormulaBox(
    pptx,
    slide,
    formula,
    0.6,
    1.28,
    12.13,
    1.58,
    theme,
    'CÔNG THỨC & ĐỊNH LÝ CỐT LÕI'
  );

  const cards = deriveCards(item, 'Lưu ý').slice(0, 3);
  const n = cards.length;
  const gap = 0.26;
  const cardW = (12.13 - gap * (n - 1)) / n;
  const hasCallout = Boolean(item.callout);
  const cardY = 3.12;
  const cardH = hasCallout ? 2.74 : 3.74;

  cards.forEach((card, idx) => {
    const cx = 0.6 + idx * (cardW + gap);
    const accent = theme.accents[idx % theme.accents.length];

    slide.addShape(pptx.ShapeType.roundRect, {
      x: cx,
      y: cardY,
      w: cardW,
      h: cardH,
      fill: { color: theme.cardBg },
      line: { color: theme.cardBorder, width: 1.2 },
      rectRadius: 0.1,
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: cx,
      y: cardY,
      w: cardW,
      h: 0.08,
      fill: { color: accent },
    });

    slide.addText((card.tag || `Ứng dụng ${idx + 1}`).toUpperCase(), {
      x: cx + 0.2,
      y: cardY + 0.2,
      w: cardW - 0.4,
      h: 0.24,
      fontSize: 9.5,
      bold: true,
      color: accent,
      fontFace: 'Arial',
    });
    slide.addText(
      buildPptxMathRuns(card.heading, {
        fontSize: 14.5,
        bold: true,
        color: theme.textPrimary,
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.2,
        y: cardY + 0.48,
        w: cardW - 0.4,
        h: 0.5,
        valign: 'top',
      }
    );
    slide.addText(
      buildPptxMathRuns(card.body, {
        fontSize: 12.5,
        color: theme.textMuted,
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.2,
        y: cardY + 1.04,
        w: cardW - 0.4,
        h: cardH - 1.2,
        valign: 'top',
        lineSpacingMultiple: 1.28,
      }
    );
  });

  if (item.callout) {
    addCalloutBar(pptx, slide, item.callout, 0.6, 6.04, 12.13, 0.86, theme);
  }
}

function renderStepSolutionSlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  item: SlideItem,
  theme: ThemePalette
) {
  const problemRaw =
    item.bulletPoints[0] || `Giải bài toán minh họa cho chuyên đề "${item.title}".`;
  const problemTextLen = convertTextWithLatexToUnicode(problemRaw).length;
  slide.addShape(pptx.ShapeType.roundRect, {
    x: 0.6,
    y: 1.26,
    w: 12.13,
    h: 1.12,
    fill: { color: theme.cardAltBg },
    line: { color: theme.accents[0], width: 1.3 },
    rectRadius: 0.1,
  });
  slide.addText('ĐỀ BÀI MINH HỌA', {
    x: 0.84,
    y: 1.34,
    w: 11.6,
    h: 0.24,
    fontSize: 9.5,
    bold: true,
    color: theme.accents[0],
    fontFace: 'Arial',
    charSpacing: 1,
  });
  slide.addText(
    buildPptxMathRuns(problemRaw, {
      fontSize: problemTextLen > 125 ? 12.5 : 14,
      bold: true,
      color: theme.textPrimary,
      fontFace: 'Arial',
    }),
    {
      x: 0.84,
      y: 1.6,
      w: 11.6,
      h: 0.72,
      valign: 'middle',
    }
  );

  // Steps cards
  const stepCards =
    item.highlightCards && item.highlightCards.length >= 2
      ? deriveCards(item, 'Bước').slice(0, 4)
      : item.bulletPoints.length >= 2
        ? item.bulletPoints.slice(1, 5).map((b, i) => parseBulletIntoCard(b, i, 'Bước'))
        : deriveCards(item, 'Bước').slice(0, 3);

  const n = stepCards.length;
  const gap = 0.24;
  const cardW = (12.13 - gap * (n - 1)) / n;
  const hasBottom = Boolean(item.mathFormula || item.callout);
  const cardY = 2.6;
  const cardH = hasBottom ? 3.24 : 4.24;

  stepCards.forEach((step, idx) => {
    const cx = 0.6 + idx * (cardW + gap);
    const accent = theme.accents[idx % theme.accents.length];

    slide.addShape(pptx.ShapeType.roundRect, {
      x: cx,
      y: cardY,
      w: cardW,
      h: cardH,
      fill: { color: theme.cardBg },
      line: { color: theme.cardBorder, width: 1.2 },
      rectRadius: 0.1,
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: cx,
      y: cardY,
      w: cardW,
      h: 0.44,
      fill: { color: accent },
    });
    slide.addText(`BƯỚC ${idx + 1}`, {
      x: cx + 0.18,
      y: cardY + 0.04,
      w: cardW - 0.36,
      h: 0.36,
      fontSize: 11,
      bold: true,
      color: theme.isDarkBody ? '0F172A' : 'FFFFFF',
      valign: 'middle',
      fontFace: 'Arial',
    });

    slide.addText(
      buildPptxMathRuns(step.heading, {
        fontSize: n >= 4 ? 13 : 14.5,
        bold: true,
        color: theme.textPrimary,
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.18,
        y: cardY + 0.56,
        w: cardW - 0.36,
        h: 0.52,
        valign: 'top',
      }
    );
    slide.addText(
      buildPptxMathRuns(step.body, {
        fontSize: n >= 4 ? 11.5 : 12.5,
        color: theme.textMuted,
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.18,
        y: cardY + 1.14,
        w: cardW - 0.36,
        h: cardH - 1.3,
        valign: 'top',
        lineSpacingMultiple: 1.26,
      }
    );
  });

  if (item.mathFormula && item.callout) {
    addFormulaBox(pptx, slide, item.mathFormula, 0.6, 6.02, 5.75, 0.88, theme);
    addCalloutBar(pptx, slide, item.callout, 6.58, 6.02, 6.15, 0.88, theme);
  } else if (item.mathFormula) {
    addFormulaBox(pptx, slide, item.mathFormula, 0.6, 6.02, 12.13, 0.88, theme, 'KẾT QUẢ / CÔNG THỨC CHỐT');
  } else if (item.callout) {
    addCalloutBar(pptx, slide, item.callout, 0.6, 6.02, 12.13, 0.88, theme);
  }
}

function renderSplitVisualSlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  item: SlideItem,
  theme: ThemePalette
) {
  const leftW = 6.18;
  const rightX = 7.04;
  const rightW = 5.69;
  const hasFormula = Boolean(item.mathFormula && item.mathFormula.trim().length > 0);
  const hasCallout = Boolean(item.callout && item.callout.trim().length > 0);

  // Left Zone: Compact Highlight Cards (if available) or spacious bullets
  const cards = Array.isArray(item.highlightCards) ? item.highlightCards.slice(0, 3) : [];
  const leftTop = 1.28;
  const reservedBottom = (hasFormula ? 1.04 : 0) + (hasCallout ? 0.84 : 0);
  const leftMainH = 5.58 - reservedBottom;

  if (cards.length >= 2) {
    const gap = 0.16;
    const eachH = (leftMainH - gap * (cards.length - 1)) / cards.length;
    cards.forEach((c, idx) => {
      const cy = leftTop + idx * (eachH + gap);
      const accent = theme.accents[idx % theme.accents.length];

      slide.addShape(pptx.ShapeType.roundRect, {
        x: 0.6,
        y: cy,
        w: leftW,
        h: eachH,
        fill: { color: theme.cardBg },
        line: { color: theme.cardBorder, width: 1.1 },
        rectRadius: 0.08,
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: 0.6,
        y: cy,
        w: leftW,
        h: 0.06,
        fill: { color: accent },
      });
      slide.addText(
        buildPptxMathRuns(`${c.tag ? `${c.tag} · ` : ''}${c.heading}`, {
          fontSize: 12.5,
          bold: true,
          color: accent,
          fontFace: 'Arial',
        }),
        {
          x: 0.8,
          y: cy + 0.12,
          w: leftW - 0.4,
          h: 0.32,
        }
      );
      slide.addText(
        buildPptxMathRuns(c.body, {
          fontSize: 11.5,
          color: theme.textPrimary,
          fontFace: 'Arial',
        }),
        {
          x: 0.8,
          y: cy + 0.44,
          w: leftW - 0.4,
          h: Math.max(0.45, eachH - 0.52),
          valign: 'top',
        }
      );
    });
  } else {
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.6,
      y: leftTop,
      w: leftW,
      h: leftMainH,
      fill: { color: theme.cardBg },
      line: { color: theme.cardBorder, width: 1.2 },
      rectRadius: 0.1,
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.6,
      y: leftTop,
      w: leftW,
      h: 0.08,
      fill: { color: theme.accents[0] },
    });

    const totalChars = item.bulletPoints.join(' ').length;
    const bodyFontSize = totalChars > 320 || item.bulletPoints.length >= 5 ? 12.5 : 14;
    const bulletRuns = buildPptxBulletRuns(item.bulletPoints, {
      color: theme.textPrimary,
      fontSize: bodyFontSize,
      fontFace: 'Arial',
    });
    if (bulletRuns.length > 0) {
      slide.addText(bulletRuns, {
        x: 0.84,
        y: leftTop + 0.24,
        w: leftW - 0.48,
        h: leftMainH - 0.4,
        valign: 'top',
        lineSpacingMultiple: 1.32,
      });
    }
  }

  let cursorY = leftTop + leftMainH + 0.16;
  if (hasFormula) {
    addFormulaBox(pptx, slide, item.mathFormula!, 0.6, cursorY, leftW, 0.9, theme);
    cursorY += 1.04;
  }
  if (hasCallout) {
    addCalloutBar(pptx, slide, item.callout!, 0.6, cursorY, leftW, 0.72, theme);
  }

  // Right Zone: Framed High-DPI Diagram / Illustration
  slide.addShape(pptx.ShapeType.roundRect, {
    x: rightX,
    y: 1.28,
    w: rightW,
    h: 5.58,
    fill: { color: 'FFFFFF' },
    line: { color: theme.cardBorder, width: 1.4 },
    rectRadius: 0.1,
  });
  slide.addShape(pptx.ShapeType.rect, {
    x: rightX,
    y: 1.28,
    w: rightW,
    h: 0.42,
    fill: { color: theme.headerBg },
  });
  slide.addText('MINH HỌA TRỰC QUAN', {
    x: rightX + 0.2,
    y: 1.32,
    w: rightW - 0.4,
    h: 0.34,
    fontSize: 10,
    bold: true,
    color: theme.accents[2],
    valign: 'middle',
    fontFace: 'Arial',
    charSpacing: 1,
  });

  if (item.imageDataUrl) {
    slide.addImage({
      data: item.imageDataUrl,
      x: rightX + 0.18,
      y: 1.8,
      w: rightW - 0.36,
      h: 4.3,
      sizing: { type: 'contain', w: rightW - 0.36, h: 4.3 },
    });
  }

  const captionRaw = safeMathTruncate(
    normalizeRichMathString(item.imageCaption || item.visualSpec?.caption || 'Hình minh họa Toán học'),
    110
  );
  slide.addShape(pptx.ShapeType.roundRect, {
    x: rightX + 0.18,
    y: 6.22,
    w: rightW - 0.36,
    h: 0.48,
    fill: { color: 'EFF6FF' },
    line: { color: 'BFDBFE', width: 0.8 },
    rectRadius: 0.06,
  });
  slide.addText(
    buildPptxMathRuns(captionRaw, {
      fontSize: 10.5,
      bold: true,
      color: '0F2D7A',
      fontFace: 'Arial',
    }),
    {
      x: rightX + 0.26,
      y: 6.24,
      w: rightW - 0.52,
      h: 0.44,
      align: 'center',
      valign: 'middle',
    }
  );
}

function renderQuizArenaSlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  item: SlideItem,
  theme: ThemePalette
) {
  const q = item.interactiveQuestion;
  if (!q) {
    renderBentoCardsSlide(pptx, slide, item, theme);
    return;
  }

  // Question Arena Stage Box
  slide.addShape(pptx.ShapeType.roundRect, {
    x: 0.6,
    y: 1.26,
    w: 12.13,
    h: 1.64,
    fill: { color: theme.formulaBg },
    line: { color: theme.accents[2], width: 1.6 },
    rectRadius: 0.12,
  });
  slide.addText('CÂU HỎI THỬ THÁCH TẠI LỚP', {
    x: 0.88,
    y: 1.36,
    w: 11.5,
    h: 0.26,
    fontSize: 10,
    bold: true,
    color: theme.accents[2],
    fontFace: 'Arial',
    charSpacing: 1.2,
  });

  const qPlainLen = convertTextWithLatexToUnicode(q.question).length;
  slide.addText(
    buildPptxMathRuns(q.question, {
      fontSize: qPlainLen > 140 ? 15 : 17.5,
      bold: true,
      color: 'FFFFFF',
      fontFace: 'Arial',
    }),
    {
      x: 0.88,
      y: 1.64,
      w: 11.55,
      h: 1.14,
      valign: 'middle',
    }
  );

  // 2x2 Kahoot-style Option Grid
  const optionLabels = ['A', 'B', 'C', 'D'];
  const optionColors = ['2563EB', '0D9488', 'D97706', '7C3AED'];
  const gapX = 0.28;
  const gapY = 0.24;
  const tileW = (12.13 - gapX) / 2;
  const tileH = 1.28;
  const gridTop = 3.16;

  q.options.slice(0, 4).forEach((opt, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const tx = 0.6 + col * (tileW + gapX);
    const ty = gridTop + row * (tileH + gapY);
    const badgeCol = optionColors[idx % optionColors.length];

    slide.addShape(pptx.ShapeType.roundRect, {
      x: tx,
      y: ty,
      w: tileW,
      h: tileH,
      fill: { color: theme.cardBg },
      line: { color: badgeCol, width: 1.5 },
      rectRadius: 0.1,
    });

    // Square Letter Badge
    slide.addShape(pptx.ShapeType.roundRect, {
      x: tx + 0.18,
      y: ty + 0.24,
      w: 0.78,
      h: 0.78,
      fill: { color: badgeCol },
      rectRadius: 0.08,
    });
    slide.addText(optionLabels[idx], {
      x: tx + 0.18,
      y: ty + 0.24,
      w: 0.78,
      h: 0.78,
      fontSize: 20,
      bold: true,
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
      fontFace: 'Arial',
    });

    const optPlainLen = convertTextWithLatexToUnicode(opt).length;
    slide.addText(
      buildPptxMathRuns(opt, {
        fontSize: optPlainLen > 68 ? 13 : 15,
        bold: true,
        color: theme.textPrimary,
        fontFace: 'Arial',
      }),
      {
        x: tx + 1.12,
        y: ty + 0.14,
        w: tileW - 1.32,
        h: tileH - 0.28,
        valign: 'middle',
      }
    );
  });

  // Bottom Answer & Quick Explanation Ribbon
  const correctLetter = optionLabels[q.correctIndex] ?? 'A';
  const explanationRaw = (q.explanation || '').trim();
  const ribbonRaw = `ĐÁP ÁN ĐÚNG: ${correctLetter}${explanationRaw ? `  ·  ${explanationRaw}` : ''}`;
  slide.addShape(pptx.ShapeType.roundRect, {
    x: 0.6,
    y: 6.08,
    w: 12.13,
    h: 0.8,
    fill: { color: theme.isDarkBody ? '0F3D3E' : 'ECFDF5' },
    line: { color: '10B981', width: 1.2 },
    rectRadius: 0.08,
  });
  slide.addText(
    buildPptxMathRuns(safeMathTruncate(normalizeRichMathString(ribbonRaw), 210), {
      fontSize: 12,
      bold: true,
      color: theme.isDarkBody ? 'A7F3D0' : '065F46',
      fontFace: 'Arial',
    }),
    {
      x: 0.84,
      y: 6.14,
      w: 11.65,
      h: 0.68,
      valign: 'middle',
    }
  );
}

function renderSummaryPillarsSlide(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  item: SlideItem,
  theme: ThemePalette
) {
  const pillars = deriveCards(item, 'Trụ cột').slice(0, 3);
  const n = pillars.length;
  const gap = 0.28;
  const cardW = (12.13 - gap * (n - 1)) / n;
  const topY = 1.3;
  const cardH = 4.34;

  pillars.forEach((pillar, idx) => {
    const cx = 0.6 + idx * (cardW + gap);
    const accent = theme.accents[idx % theme.accents.length];

    slide.addShape(pptx.ShapeType.roundRect, {
      x: cx,
      y: topY,
      w: cardW,
      h: cardH,
      fill: { color: theme.cardBg },
      line: { color: theme.cardBorder, width: 1.2 },
      rectRadius: 0.12,
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: cx,
      y: topY,
      w: cardW,
      h: 0.56,
      fill: { color: accent },
    });
    slide.addText(`TRỤ CỘT 0${idx + 1}  ·  ${(pillar.tag || 'Ghi nhớ').toUpperCase()}`, {
      x: cx + 0.2,
      y: topY + 0.08,
      w: cardW - 0.4,
      h: 0.4,
      fontSize: 10.5,
      bold: true,
      color: theme.isDarkBody ? '0F172A' : 'FFFFFF',
      valign: 'middle',
      fontFace: 'Arial',
    });

    slide.addText(
      buildPptxMathRuns(pillar.heading, {
        fontSize: 16,
        bold: true,
        color: theme.textPrimary,
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.22,
        y: topY + 0.74,
        w: cardW - 0.44,
        h: 0.68,
        valign: 'top',
      }
    );
    slide.addText(
      buildPptxMathRuns(pillar.body, {
        fontSize: 13,
        color: theme.textMuted,
        fontFace: 'Arial',
      }),
      {
        x: cx + 0.22,
        y: topY + 1.5,
        w: cardW - 0.44,
        h: cardH - 1.72,
        valign: 'top',
        lineSpacingMultiple: 1.32,
      }
    );
  });

  // Bottom Homework / Next Mission Action Bar
  const actionText =
    item.callout ||
    (item.bulletPoints.length > 0
      ? `Nhiệm vụ tự học: ${item.bulletPoints[item.bulletPoints.length - 1]}`
      : 'Nhiệm vụ về nhà: Ôn tập sơ đồ kiến thức và hoàn thành phiếu luyện tập trên hệ thống.');

  if (item.mathFormula) {
    addFormulaBox(pptx, slide, item.mathFormula, 0.6, 5.88, 5.1, 1.0, theme);
    addCalloutBar(pptx, slide, actionText, 5.92, 5.88, 6.81, 1.0, theme);
  } else {
    addCalloutBar(pptx, slide, actionText, 0.6, 5.88, 12.13, 1.0, theme);
  }
}

export async function exportSlideDeckToPptx(
  deck: SlideDeckData,
  teacherName: string
): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = teacherName;
  pptx.company = 'Trường THPT Bình Long';
  pptx.title = deck.topic;

  const theme = getTheme(deck.theme);

  for (const item of deck.slides) {
    const slide = pptx.addSlide();

    if (item.layout === 'title') {
      renderTitleSlide(pptx, slide, item, deck, teacherName, theme);
    } else {
      addHeaderAndFooter(pptx, slide, item, deck, theme);

      const hasImage = Boolean(
        !item.interactiveQuestion &&
          item.imageDataUrl &&
          /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(item.imageDataUrl)
      );

      const style = resolveVisualStyle(item, hasImage);

      switch (style) {
        case 'quiz_arena':
          renderQuizArenaSlide(pptx, slide, item, theme);
          break;
        case 'story_journey':
          renderStoryJourneySlide(pptx, slide, item, theme, hasImage);
          break;
        case 'formula_spotlight':
          if (hasImage) {
            renderSplitVisualSlide(pptx, slide, item, theme);
          } else {
            renderFormulaSpotlightSlide(pptx, slide, item, theme);
          }
          break;
        case 'step_solution':
          if (hasImage) {
            renderSplitVisualSlide(pptx, slide, item, theme);
          } else {
            renderStepSolutionSlide(pptx, slide, item, theme);
          }
          break;
        case 'split_visual':
          renderSplitVisualSlide(pptx, slide, item, theme);
          break;
        case 'summary_pillars':
          renderSummaryPillarsSlide(pptx, slide, item, theme);
          break;
        case 'bento_cards':
        default:
          if (hasImage) {
            renderSplitVisualSlide(pptx, slide, item, theme);
          } else {
            renderBentoCardsSlide(pptx, slide, item, theme);
          }
          break;
      }
    }

    const notesParts: string[] = [];
    if (item.speakerNotes) notesParts.push(convertTextWithLatexToUnicode(item.speakerNotes));
    if (item.interactiveQuestion?.explanation) {
      notesParts.push(
        `Giải thích đáp án: ${convertTextWithLatexToUnicode(item.interactiveQuestion.explanation)}`
      );
    }
    if (notesParts.length > 0) {
      slide.addNotes(notesParts.join('\n\n'));
    }
  }

  const out = await pptx.write({ outputType: 'nodebuffer' });
  return Buffer.isBuffer(out) ? out : Buffer.from(out as Uint8Array);
}
