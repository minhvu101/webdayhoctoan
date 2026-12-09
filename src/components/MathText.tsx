import React, { memo, useMemo } from 'react';
import katex from 'katex';
import { formatMathPlainLabel, normalizeMathText, normalizeTexExpression } from '../lib/mathFormat.ts';

interface MathTextProps {
  text: string;
  className?: string;
}

const MAX_KATEX_CACHE = 1000;
const katexHtmlCache = new Map<string, string>();

function escapeHtmlSafe(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderKatexCached(rawExpr: string, displayMode: boolean): string {
  const expr = normalizeTexExpression(rawExpr);
  if (!expr) return '';
  const key = `${displayMode ? 'D' : 'I'}:${expr}`;
  const hit = katexHtmlCache.get(key);
  if (hit !== undefined) return hit;

  let html = katex.renderToString(expr, {
    displayMode,
    throwOnError: false,
    trust: false,
    strict: false,
    maxExpand: 500,
  });

  if (html.includes('katex-error')) {
    const readable = formatMathPlainLabel(expr);
    html = `<span class="font-serif italic tracking-normal">${escapeHtmlSafe(readable)}</span>`;
  }

  if (katexHtmlCache.size >= MAX_KATEX_CACHE) {
    const oldestKey = katexHtmlCache.keys().next().value;
    if (oldestKey !== undefined) {
      katexHtmlCache.delete(oldestKey);
    }
  }
  katexHtmlCache.set(key, html);
  return html;
}

export const MathText: React.FC<MathTextProps> = memo(({ text, className = '' }) => {
  const isInline = /\binline\b/.test(className);

  const renderedParts = useMemo(() => {
    if (!text) return [];
    const normalized = normalizeMathText(text);
    const tokens = normalized.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
    return tokens.map((part, idx) => {
      if (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) {
        const expr = part.slice(2, -2).trim();
        try {
          const html = renderKatexCached(expr, true);
          return (
            <div
              key={idx}
              className="my-1.5 overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        } catch {
          return (
            <span key={idx} className="font-mono text-blue-600">
              {part}
            </span>
          );
        }
      }
      if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
        const expr = part.slice(1, -1).trim();
        try {
          const html = renderKatexCached(expr, false);
          return (
            <span
              key={idx}
              className="inline align-baseline mx-0.5"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        } catch {
          return (
            <span key={idx} className="font-mono text-blue-600">
              {part}
            </span>
          );
        }
      }
      // Preserve line breaks inside plain text segments
      const lines = part.split('\n');
      return (
        <React.Fragment key={idx}>
          {lines.map((line, lineIdx) => (
            <React.Fragment key={lineIdx}>
              {line}
              {lineIdx < lines.length - 1 && <br />}
            </React.Fragment>
          ))}
        </React.Fragment>
      );
    });
  }, [text]);

  if (isInline) {
    return <span className={`leading-relaxed ${className}`}>{renderedParts}</span>;
  }
  return <div className={`leading-relaxed ${className}`}>{renderedParts}</div>;
});

MathText.displayName = 'MathText';
