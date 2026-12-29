import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';
import { buildMasterSystemInstruction } from './aiPersona.ts';
import {
  buildKtsbgMovieHtml,
  type KtsbgMovieData,
  type MovieActivity,
  type MovieQuestionData,
  type MovieSceneData,
  type MovieSelfScore,
} from './ktsbgMovieHtml.ts';
import {
  normalizeRichMathString,
  normalizeTexExpression,
  repairCorruptedLatex,
} from '../src/lib/mathFormat.ts';
import type {
  DifficultyLevel,
  GradeLevel,
  HomeroomCommentType,
  LessonPlanData,
  MaterialCategory,
  MatrixRow,
  MatrixSubItem,
  MoetRating,
  Question,
  QuestionType,
  SlideDeckData,
  SlideHighlightCard,
  SlideItem,
  SlideVisualSpec,
  SlideVisualStyle,
  TrueFalseStatement,
} from '../src/types.ts';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ.');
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

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withAttemptTimeout<T>(promise: Promise<T>, timeoutMs?: number): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`TIMEOUT_EXCEEDED_${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function getRawErrorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = getRawErrorText(err).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('502') ||
    msg.includes('500') ||
    msg.includes('429') ||
    msg.includes('unavailable') ||
    msg.includes('resource_exhausted') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('temporarily') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('timeout') ||
    msg.includes('fetch failed') ||
    msg.includes('network')
  );
}

export function formatFriendlyGeminiError(err: unknown): string {
  const raw = getRawErrorText(err);
  const lower = raw.toLowerCase();

  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return 'Máy chủ AI đang quá tải tạm thời do lượng truy cập cao. Hệ thống đã tự động thử lại và chuyển mô hình dự phòng nhưng máy chủ vẫn bận — thầy/cô vui lòng bấm thử lại sau 10–15 giây nhé!';
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return 'Hệ thống AI đang chạm giới hạn lượt gọi tạm thời. Thầy/cô vui lòng đợi ít giây rồi thử lại (hoặc kiểm tra hạn mức API key trong Settings > Secrets).';
  }
  if (
    lower.includes('403') ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid')
  ) {
    return 'Khóa kết nối AI chưa hợp lệ hoặc thiếu quyền truy cập. Thầy/cô vui lòng kiểm tra lại API key trong mục Settings > Secrets.';
  }
  if (lower.includes('504') || lower.includes('etimedout') || lower.includes('timeout')) {
    return 'Yêu cầu xử lý quá thời gian chờ. Nếu đang tạo 40–50 slide hoặc đính kèm tệp lớn, thầy/cô vui lòng thử lại hoặc giảm nhẹ số slide.';
  }
  if (
    lower.includes('unterminated string') ||
    lower.includes('unexpected end of json') ||
    lower.includes('unexpected token') ||
    lower.includes('json') ||
    lower.includes('max_tokens') ||
    lower.includes('runaway')
  ) {
    return 'Nội dung AI sinh ra bị vượt quá độ dài cho phép khiến dữ liệu bị ngắt giữa chừng. Hệ thống đã tự động thử lại nhưng chưa hoàn tất — thầy/cô vui lòng bấm tạo lại hoặc rút gọn bớt ghi chú mở rộng nhé!';
  }

  // Extract inner message if raw is JSON from SDK
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
      const inner = parsed.error?.message || parsed.message;
      if (inner) return `Không thể kết nối AI lúc này: ${inner}`;
    } catch {
      // Fall through
    }
  }

  return raw || 'Đã xảy ra lỗi khi gọi AI, thầy/cô vui lòng thử lại.';
}

function cleanRawJsonText(rawText: string | undefined): string {
  return (rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

/**
 * Repairs common LLM JSON syntax glitches inside math content:
 * - Unescaped LaTeX backslashes inside strings (e.g. \vec, \alpha, \Delta, \varphi, \cos)
 * - Raw literal newlines/tabs inside JSON string literals
 * - Trailing commas before `]` or `}`
 */
export function repairMalformedJson(raw: string): string {
  let out = '';
  let inString = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (!inString) {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
      continue;
    }
    if (ch === '\n') {
      out += '\\n';
      continue;
    }
    if (ch === '\r') {
      continue;
    }
    if (ch === '\t' || ch.charCodeAt(0) < 0x20) {
      out += ' ';
      continue;
    }
    if (ch === '\\') {
      const next = raw[i + 1];
      if (!next) {
        out += '\\\\';
        continue;
      }
      const restAfterSlash = raw.slice(i + 2);
      const isControlLatexCollision =
        ((next === 'b' || next === 'f') && /^[a-zA-Z]/.test(restAfterSlash)) ||
        (next === 'r' && /^(?:Arr|arr|ightarrow|ight|ho|ceil|floor|angle)\b/.test(restAfterSlash)) ||
        (next === 't' &&
          /^(?:extbf|extit|extrm|ext|riangledown|riangleleft|riangleright|riangle|frac|heta|imes|ilde|an|au|op|o|g|herefore)(?=[^a-zA-Z]|$)/.test(
            restAfterSlash
          )) ||
        (next === 'n' && /^(?:eq|otin|abla|atural|exists|rightarrow|leftarrow)(?=[^a-zA-Z]|$)/.test(restAfterSlash));

      const isValidEscape =
        !isControlLatexCollision &&
        (next === '"' ||
          next === '\\' ||
          next === '/' ||
          next === 'b' ||
          next === 'f' ||
          next === 'n' ||
          next === 'r' ||
          next === 't' ||
          (next === 'u' && /^[0-9a-fA-F]{4}$/.test(raw.slice(i + 2, i + 6))));
      if (isValidEscape) {
        out += ch + next;
        i += 1;
      } else {
        // Escape stray LaTeX backslash like \vec, \alpha, \Delta, \bigcap, \text, \triangle, \frac
        out += '\\\\' + next;
        i += 1;
      }
      continue;
    }

    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, '$1');
}

function sanitizeParsedJsonStrings<T>(val: T): T {
  if (typeof val === 'string') {
    return repairCorruptedLatex(val) as unknown as T;
  }
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeParsedJsonStrings(item)) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const record = val as Record<string, unknown>;
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) {
      next[k] = sanitizeParsedJsonStrings(v);
    }
    return next as T;
  }
  return val;
}

export function parseJsonResponse<T>(rawText: string | undefined, fallback: T): T {
  const cleaned = cleanRawJsonText(rawText);
  if (!cleaned) return fallback;
  try {
    return sanitizeParsedJsonStrings(JSON.parse(cleaned) as T);
  } catch (firstErr) {
    try {
      return sanitizeParsedJsonStrings(JSON.parse(repairMalformedJson(cleaned)) as T);
    } catch {
      throw firstErr;
    }
  }
}

/**
 * Detects malformed/degenerated LLM output inside parsed JSON:
 * - Any single string exceeding maxFieldLen characters
 * - 80+ consecutive identical characters (e.g., whitespace/symbol flood)
 * - Short phrase repeated 25+ times consecutively (token repetition loop)
 */
export function hasRunawayString(value: unknown, maxFieldLen = 18000): boolean {
  if (typeof value === 'string') {
    if (value.length > maxFieldLen) return true;
    if (/(.)\1{79,}/.test(value)) return true;
    if (/(\S.{0,15})\1{24,}/.test(value)) return true;
    return false;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasRunawayString(item, maxFieldLen)) return true;
    }
    return false;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      if (hasRunawayString(v, maxFieldLen)) return true;
    }
  }
  return false;
}

/**
 * Brace-depth JSON scanner that salvages all complete top-level `{ ... }` objects
 * inside a truncated JSON array (respecting string literals and escape sequences).
 */
export function salvageJsonArray<T>(rawText: string | undefined, maxFieldLen = 12000): T[] {
  const cleaned = cleanRawJsonText(rawText);
  if (!cleaned) return [];

  const arrayStart = cleaned.indexOf('[');
  if (arrayStart === -1) return [];

  const results: T[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  for (let i = arrayStart + 1; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && objStart !== -1) {
          const slice = cleaned.slice(objStart, i + 1);
          try {
            const parsed = sanitizeParsedJsonStrings(JSON.parse(slice) as T);
            if (!hasRunawayString(parsed, maxFieldLen)) {
              results.push(parsed);
            }
          } catch {
            // Skip malformed object slice
          }
          objStart = -1;
        }
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }

  return results;
}

function salvageObjectArrayField<T>(
  rawText: string | undefined,
  arrayKey: string,
  maxFieldLen = 12000
): T[] {
  const cleaned = cleanRawJsonText(rawText);
  if (!cleaned) return [];
  const keyMatch = new RegExp(`"${arrayKey}"\\s*:\\s*\\[`).exec(cleaned);
  if (!keyMatch) return [];
  const sub = cleaned.slice(keyMatch.index + keyMatch[0].length - 1);
  return salvageJsonArray<T>(sub, maxFieldLen);
}

const JSON_RETRY_REINFORCEMENT =
  '\n\n[LƯU Ý BẮT BUỘC KHI TẠO LẠI]: Phản hồi trước bị quá dài hoặc đứt chuỗi JSON. Hãy trả về JSON thuần CỰC KỲ GỌN NHẸ, đúng schema, TUYỆT ĐỐI KHÔNG viết mã HTML/SVG/CSS/JavaScript/ASCII art, KHÔNG lặp ký tự, giữ mỗi chuỗi ngắn gọn súc tích.';

function appendRetryNoteToRequest(request: GenerateRequestParams): GenerateRequestParams {
  const contents = request.contents;
  if (typeof contents === 'string') {
    return {
      ...request,
      contents: `${contents}${JSON_RETRY_REINFORCEMENT}`,
    };
  }
  if (
    contents &&
    typeof contents === 'object' &&
    !Array.isArray(contents) &&
    'parts' in contents &&
    Array.isArray((contents as { parts?: unknown[] }).parts)
  ) {
    const existingParts = (contents as { parts: Array<Record<string, unknown>> }).parts;
    return {
      ...request,
      contents: {
        ...contents,
        parts: [...existingParts, { text: JSON_RETRY_REINFORCEMENT }],
      } as GenerateRequestParams['contents'],
    };
  }
  return request;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const runWorker = async (workerId: number) => {
    if (workerId > 0) {
      await sleep(workerId * 250);
    }
    while (true) {
      const current = nextIdx;
      nextIdx += 1;
      if (current >= items.length) break;
      results[current] = await worker(items[current], current);
    }
  };

  const count = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: count }, (_, idx) => runWorker(idx)));
  return results;
}

type GenerateRequestParams = Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>;

interface ModelStage {
  model: string;
  maxAttempts: number;
  stripThinking: boolean;
  baseDelayMs: number;
}

// Soft cooldown tracker: if a model returns 503/overloaded, prefer the healthy alternate model first
// for 20 seconds so multi-chunk requests (slides, exam matrix) don't repeatedly slam an overloaded endpoint.
const modelOverloadedUntil: Record<string, number> = {};
const MODEL_COOLDOWN_MS = 20_000;

function markModelOverloaded(model: string): void {
  modelOverloadedUntil[model] = Date.now() + MODEL_COOLDOWN_MS;
}

function clearModelOverloaded(model: string): void {
  delete modelOverloadedUntil[model];
}

function isModelInCooldown(model: string): boolean {
  const until = modelOverloadedUntil[model];
  if (!until) return false;
  if (Date.now() >= until) {
    delete modelOverloadedUntil[model];
    return false;
  }
  return true;
}

function isRateLimitError(err: unknown): boolean {
  const msg = getRawErrorText(err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('giới hạn lượt gọi')
  );
}

function isOverloadOrRateLimitError(err: unknown): boolean {
  const msg = getRawErrorText(err).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    isRateLimitError(err)
  );
}

export function getGeminiErrorStatus(err: unknown): number {
  const lower = getRawErrorText(err).toLowerCase();
  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('quá tải tạm thời')
  ) {
    return 503;
  }
  if (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('giới hạn lượt gọi')
  ) {
    return 429;
  }
  if (
    lower.includes('403') ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid')
  ) {
    return 403;
  }
  if (lower.includes('504') || lower.includes('etimedout') || lower.includes('timeout')) {
    return 504;
  }
  return 500;
}

function buildAdaptiveModelPlan(fastMode = false): ModelStage[] {
  const primaryHot = isModelInCooldown(PRIMARY_MODEL);
  const fallbackHot = isModelInCooldown(FALLBACK_MODEL);

  if (fastMode) {
    if (primaryHot && !fallbackHot) {
      return [
        { model: FALLBACK_MODEL, maxAttempts: 2, stripThinking: true, baseDelayMs: 1200 },
        { model: PRIMARY_MODEL, maxAttempts: 1, stripThinking: false, baseDelayMs: 1800 },
        { model: FALLBACK_MODEL, maxAttempts: 1, stripThinking: true, baseDelayMs: 2200 },
      ];
    }
    return [
      { model: PRIMARY_MODEL, maxAttempts: 1, stripThinking: false, baseDelayMs: 1200 },
      { model: FALLBACK_MODEL, maxAttempts: 2, stripThinking: true, baseDelayMs: 1400 },
      { model: PRIMARY_MODEL, maxAttempts: 1, stripThinking: false, baseDelayMs: 2200 },
    ];
  }

  if (primaryHot && !fallbackHot) {
    return [
      { model: FALLBACK_MODEL, maxAttempts: 3, stripThinking: true, baseDelayMs: 1600 },
      { model: PRIMARY_MODEL, maxAttempts: 2, stripThinking: false, baseDelayMs: 2200 },
      { model: FALLBACK_MODEL, maxAttempts: 1, stripThinking: true, baseDelayMs: 3200 },
    ];
  }

  return [
    { model: PRIMARY_MODEL, maxAttempts: 2, stripThinking: false, baseDelayMs: 1600 },
    { model: FALLBACK_MODEL, maxAttempts: 3, stripThinking: true, baseDelayMs: 1800 },
    { model: PRIMARY_MODEL, maxAttempts: 1, stripThinking: false, baseDelayMs: 3500 },
    { model: FALLBACK_MODEL, maxAttempts: 1, stripThinking: true, baseDelayMs: 3000 },
  ];
}

async function generateContentResilient(
  ai: GoogleGenAI,
  request: GenerateRequestParams
): Promise<GenerateContentResponse> {
  let lastError: unknown = null;
  const plan = buildAdaptiveModelPlan();
  const rateLimitedInThisCall = new Set<string>();

  for (let stageIdx = 0; stageIdx < plan.length; stageIdx += 1) {
    const stage = plan[stageIdx];
    if (rateLimitedInThisCall.has(stage.model)) continue;

    for (let attempt = 1; attempt <= stage.maxAttempts; attempt += 1) {
      try {
        const configCopy = request.config ? { ...request.config } : undefined;
        if (stage.stripThinking && configCopy && 'thinkingConfig' in configCopy) {
          delete (configCopy as Record<string, unknown>).thinkingConfig;
        }
        const res = await ai.models.generateContent({
          ...request,
          model: stage.model,
          ...(configCopy ? { config: configCopy } : {}),
        });
        clearModelOverloaded(stage.model);
        return res;
      } catch (err) {
        lastError = err;
        if (isRateLimitError(err)) {
          const rawMsg = getRawErrorText(err);
          if (/limit:\s*0|per day|requests per day|tokens per day/i.test(rawMsg)) {
            modelOverloadedUntil[stage.model] = Date.now() + 6 * 60 * 60 * 1000;
          } else {
            markModelOverloaded(stage.model);
          }
          rateLimitedInThisCall.add(stage.model);
          await sleep(300);
          break;
        }
        if (isOverloadOrRateLimitError(err)) {
          markModelOverloaded(stage.model);
        }
        if (!isTransientGeminiError(err)) {
          throw new Error(formatFriendlyGeminiError(err));
        }
        const isLastOverall = stageIdx === plan.length - 1 && attempt === stage.maxAttempts;
        if (isLastOverall) break;
        const isLastAttemptOfStage = attempt === stage.maxAttempts;
        const delayMs = isLastAttemptOfStage
          ? Math.min(2400, Math.round(stage.baseDelayMs * 0.75)) + Math.floor(Math.random() * 500)
          : Math.min(5200, Math.round(stage.baseDelayMs * Math.pow(1.65, attempt - 1))) +
            Math.floor(Math.random() * 600);
        await sleep(delayMs);
      }
    }
  }

  throw new Error(formatFriendlyGeminiError(lastError));
}

export async function generateJsonResilient<T>(
  ai: GoogleGenAI,
  request: GenerateRequestParams,
  options: {
    fallback: T;
    maxFieldLen?: number;
    salvageArray?: boolean;
    salvageObjectArrayKey?: string;
    minSalvageCount?: number;
    fastMode?: boolean;
    perAttemptTimeoutMs?: number;
    overallTimeoutMs?: number;
    textOnlyFallbackRequest?: GenerateRequestParams;
  }
): Promise<T> {
  const maxFieldLen = options.maxFieldLen ?? 18000;
  let lastError: unknown = null;
  let previousJsonFailure = false;
  let useTextFallback = false;
  let bestSalvageRaw = '';
  const isVercelEnv = Boolean(process.env.VERCEL);
  const plan = buildAdaptiveModelPlan(Boolean(options.fastMode) || isVercelEnv);
  const rateLimitedInThisCall = new Set<string>();
  const defaultTimeoutMs =
    options.perAttemptTimeoutMs ?? (options.fastMode || isVercelEnv ? 22_000 : 42_000);
  // Hard wall-clock deadline so Vercel serverless (60s maxDuration) never kills the function with HTTP 504
  const overallBudgetMs = options.overallTimeoutMs ?? (isVercelEnv ? 49_000 : 120_000);
  const deadline = Date.now() + overallBudgetMs;

  for (let stageIdx = 0; stageIdx < plan.length; stageIdx += 1) {
    if (Date.now() >= deadline - 4_500) break;
    const stage = plan[stageIdx];
    if (rateLimitedInThisCall.has(stage.model)) continue;

    for (let attempt = 1; attempt <= stage.maxAttempts; attempt += 1) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 4_500) break;

      const baseReq = useTextFallback && options.textOnlyFallbackRequest ? options.textOnlyFallbackRequest : request;
      const effectiveRequest = previousJsonFailure ? appendRetryNoteToRequest(baseReq) : baseReq;
      const configCopy = effectiveRequest.config ? { ...effectiveRequest.config } : undefined;
      if (stage.stripThinking && configCopy && 'thinkingConfig' in configCopy) {
        delete (configCopy as Record<string, unknown>).thinkingConfig;
      }

      const rawAttemptTimeout =
        !useTextFallback && options.textOnlyFallbackRequest
          ? Math.min(defaultTimeoutMs, 16_000)
          : defaultTimeoutMs;
      const attemptTimeout = Math.max(4_000, Math.min(rawAttemptTimeout, remainingMs - 1_200));

      try {
        const response = await withAttemptTimeout(
          ai.models.generateContent({
            ...effectiveRequest,
            model: stage.model,
            ...(configCopy ? { config: configCopy } : {}),
          }),
          attemptTimeout
        );

        clearModelOverloaded(stage.model);

        const rawText = response.text ?? '';
        if (rawText.length > bestSalvageRaw.length) {
          bestSalvageRaw = rawText;
        }

        const parsed = parseJsonResponse<T>(rawText, options.fallback);
        if (hasRunawayString(parsed, maxFieldLen)) {
          throw new Error('RUNAWAY_JSON_STRING');
        }
        return parsed;
      } catch (err) {
        lastError = err;
        // If heavy binary PDF/fileData request failed & we already have clean extracted text,
        // drop binary fileData immediately and retry lightweight text-only!
        if (!useTextFallback && options.textOnlyFallbackRequest) {
          useTextFallback = true;
          rateLimitedInThisCall.clear();
          await sleep(250);
          // Re-run cleanly from stage 0 on lightweight text-only if we haven't left stage 0 yet,
          // otherwise continue immediately onto the next model stage without burning delay.
          if (stageIdx === 0 && attempt === 1) {
            stageIdx = -1;
            break;
          }
          continue;
        }

        if (isRateLimitError(err)) {
          // Immediately rotate off a rate-limited model without burning more RPM retries on it
          markModelOverloaded(stage.model);
          rateLimitedInThisCall.add(stage.model);
          await sleep(350);
          break;
        }
        if (isOverloadOrRateLimitError(err)) {
          markModelOverloaded(stage.model);
        }
        const errText = getRawErrorText(err).toLowerCase();
        const isJsonOrRunawayFailure =
          err instanceof SyntaxError ||
          errText.includes('runaway_json_string') ||
          errText.includes('unterminated string') ||
          errText.includes('unexpected end of json') ||
          errText.includes('unexpected token') ||
          errText.includes('json');

        if (isJsonOrRunawayFailure) {
          previousJsonFailure = true;
        } else if (!isTransientGeminiError(err)) {
          throw new Error(formatFriendlyGeminiError(err));
        }

        const isLastOverall = stageIdx === plan.length - 1 && attempt === stage.maxAttempts;
        const leftAfterErr = deadline - Date.now();
        if (isLastOverall || leftAfterErr < 6_000) break;
        const isLastAttemptOfStage = attempt === stage.maxAttempts;
        const delayMs = isLastAttemptOfStage
          ? Math.min(1400, Math.round(stage.baseDelayMs * 0.6)) + Math.floor(Math.random() * 300)
          : Math.min(2800, Math.round(stage.baseDelayMs * Math.pow(1.4, attempt - 1))) +
            Math.floor(Math.random() * 350);
        await sleep(Math.min(delayMs, Math.max(200, leftAfterErr - 5_500)));
      }
    }
  }

  // Final recovery: salvage complete items from a truncated JSON array if enabled
  const minSalvage = options.minSalvageCount ?? 1;
  if (bestSalvageRaw) {
    if (options.salvageArray) {
      const salvaged = salvageJsonArray<unknown>(bestSalvageRaw, maxFieldLen);
      if (salvaged.length >= minSalvage) {
        return salvaged as unknown as T;
      }
    }
    if (options.salvageObjectArrayKey) {
      const salvaged = salvageObjectArrayField<unknown>(
        bestSalvageRaw,
        options.salvageObjectArrayKey,
        maxFieldLen
      );
      if (salvaged.length >= minSalvage) {
        return { [options.salvageObjectArrayKey]: salvaged } as unknown as T;
      }
    }
  }

  throw new Error(formatFriendlyGeminiError(lastError));
}

export async function chatWithMathAI(params: {
  history: { role: 'user' | 'model'; text: string }[];
  message: string;
  userRole: 'teacher' | 'student';
  imageBase64?: string;
  imageMimeType?: string;
}): Promise<string> {
  const ai = getClient();
  const systemInstruction =
    params.userRole === 'teacher'
      ? buildMasterSystemInstruction(
          `Trò chuyện chuyên sâu, tư vấn sư phạm, giải toán nhiều cách sáng tạo, xây dựng bài toán thực tế GDPT 2018, gợi ý cấu trúc đề thi Tốt nghiệp THPT mới (Phần I: Trắc nghiệm nhiều lựa chọn, Phần II: Đúng/Sai, Phần III: Trả lời ngắn), thiết kế ý tưởng bài giảng E-learning/PowerPoint tương tác 2 chiều, và chuẩn hóa công thức toán MathType/LaTeX ($...$, $$...$$).`,
          'teacher'
        )
      : buildMasterSystemInstruction(
          `Hướng dẫn học sinh THPT Bình Long hiểu sâu bản chất kiến thức Toán lớp 10, 11, 12 theo bộ sách Kết nối tri thức với cuộc sống (GDPT 2018), giải bài tập từng bước rõ ràng, gợi ý tư duy tương tác 2 chiều và luyện dạng đề thi Tốt nghiệp THPT mới (Nhiều lựa chọn, Đúng/Sai, Trả lời ngắn). Luôn bọc mọi công thức toán chuẩn LaTeX trong $...$ hoặc $$...$$.`,
          'student'
        );

  if (params.imageBase64 && params.imageMimeType) {
    const response: GenerateContentResponse = await generateContentResilient(ai, {
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: params.imageMimeType,
              data: params.imageBase64,
            },
          },
          {
            text: params.message || 'Hãy đọc đề toán trong ảnh và hướng dẫn giải chi tiết từng bước.',
          },
        ],
      },
      config: { systemInstruction },
    });
    return response.text ?? 'AI chưa thể đọc rõ nội dung ảnh, vui lòng thử lại.';
  }

  const recentContext = params.history
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Người dùng' : 'Trợ lý AI'}: ${m.text}`)
    .join('\n\n');

  const fullPrompt = recentContext
    ? `Lịch sử trao đổi gần đây:\n${recentContext}\n\nCâu hỏi hiện tại:\n${params.message}`
    : params.message;

  const response: GenerateContentResponse = await generateContentResilient(ai, {
    contents: fullPrompt,
    config: { systemInstruction },
  });

  return response.text ?? 'Không nhận được phản hồi từ AI.';
}

export const MAX_GEMINI_UPLOAD_BYTES = 250 * 1024 * 1024;
const ALLOWED_GEMINI_UPLOAD_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export function isValidGeminiUploadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'generativelanguage.googleapis.com' &&
      parsed.pathname.startsWith('/upload/')
    );
  } catch {
    return false;
  }
}

export function isValidGeminiFileUri(rawUri: string): boolean {
  try {
    const parsed = new URL(rawUri);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'generativelanguage.googleapis.com' &&
      (parsed.pathname.startsWith('/v1beta/files/') || parsed.pathname.startsWith('/v1/files/'))
    );
  } catch {
    return false;
  }
}

export async function startGeminiResumableUpload(params: {
  fileName: string;
  mimeType: string;
  totalBytes: number;
}): Promise<{ uploadUrl: string }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ.');
  }
  const normalizedMime = params.mimeType.trim().toLowerCase();
  if (!ALLOWED_GEMINI_UPLOAD_MIMES.has(normalizedMime)) {
    throw new Error('Định dạng tệp tải lên AI không được hỗ trợ.');
  }
  if (!Number.isInteger(params.totalBytes) || params.totalBytes <= 0 || params.totalBytes > MAX_GEMINI_UPLOAD_BYTES) {
    throw new Error('Dung lượng tệp vượt quá giới hạn tối đa 250 MB.');
  }

  const res = await fetch('https://generativelanguage.googleapis.com/upload/v1beta/files', {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'User-Agent': 'aistudio-build',
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(params.totalBytes),
      'X-Goog-Upload-Header-Content-Type': normalizedMime,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      file: {
        display_name: params.fileName.slice(0, 120),
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Không thể khởi tạo phiên tải tệp lên AI (${res.status}): ${errText.slice(0, 200)}`);
  }

  const uploadUrl = res.headers.get('x-goog-upload-url') || '';
  if (!uploadUrl || !isValidGeminiUploadUrl(uploadUrl)) {
    throw new Error('Máy chủ AI không trả về đường dẫn tải tệp hợp lệ.');
  }
  const parsedUploadUrl = new URL(uploadUrl);
  if (parsedUploadUrl.searchParams.has('key') || uploadUrl.includes(apiKey)) {
    throw new Error('Đường dẫn tải tệp AI không hợp lệ.');
  }

  return { uploadUrl };
}

interface GeminiFileMeta {
  name?: string;
  uri?: string;
  mimeType?: string;
  state?: string;
  error?: { message?: string };
}

export async function getGeminiFileStatus(fileName: string): Promise<{
  status: 'active' | 'processing' | 'failed';
  fileUri?: string;
  mimeType?: string;
  error?: string;
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ.');
  }
  const cleanName = fileName.trim().replace(/^\/+/, '');
  if (!/^files\/[a-zA-Z0-9_-]{4,120}$/.test(cleanName)) {
    throw new Error('Mã tệp AI không hợp lệ.');
  }

  const pollRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/${cleanName}`, {
    headers: {
      'x-goog-api-key': apiKey,
      'User-Agent': 'aistudio-build',
    },
  });
  if (!pollRes.ok) {
    throw new Error(`Không thể kiểm tra trạng thái tệp AI (${pollRes.status}).`);
  }

  const fileMeta = (await pollRes.json().catch(() => null)) as GeminiFileMeta | null;
  if (!fileMeta) {
    throw new Error('Phản hồi trạng thái tệp AI không hợp lệ.');
  }
  if (fileMeta.state === 'FAILED') {
    return {
      status: 'failed',
      error: fileMeta.error?.message || 'AI không thể xử lý tệp tải lên.',
    };
  }
  if (fileMeta.state === 'PROCESSING') {
    return {
      status: 'processing',
      fileUri: fileMeta.uri,
      mimeType: fileMeta.mimeType,
    };
  }
  if (!fileMeta.uri || !isValidGeminiFileUri(fileMeta.uri)) {
    throw new Error('Định danh tệp AI trả về không hợp lệ.');
  }
  return {
    status: 'active',
    fileUri: fileMeta.uri,
    mimeType: fileMeta.mimeType,
  };
}

export async function uploadGeminiResumableChunk(params: {
  uploadUrl: string;
  chunkBuffer: Buffer;
  offset: number;
  isFinal: boolean;
}): Promise<{
  status: 'uploading' | 'processing' | 'active';
  fileName?: string;
  fileUri?: string;
  mimeType?: string;
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ.');
  }
  if (!isValidGeminiUploadUrl(params.uploadUrl)) {
    throw new Error('Phiên tải tệp không hợp lệ.');
  }

  const res = await fetch(params.uploadUrl, {
    method: 'POST',
    headers: {
      'User-Agent': 'aistudio-build',
      'X-Goog-Upload-Offset': String(params.offset),
      'X-Goog-Upload-Command': params.isFinal ? 'upload, finalize' : 'upload',
      'Content-Type': 'application/octet-stream',
    },
    body: new Uint8Array(params.chunkBuffer),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Lỗi đẩy mảnh dữ liệu lên AI (${res.status}): ${errText.slice(0, 200)}`);
  }

  if (!params.isFinal) {
    return { status: 'uploading' };
  }

  const payload = (await res.json().catch(() => ({}))) as {
    file?: GeminiFileMeta;
  };

  let fileMeta: GeminiFileMeta | undefined = payload.file;
  if (!fileMeta?.uri) {
    throw new Error('Máy chủ AI chưa trả về định danh tệp sau khi tải xong.');
  }

  // Wait up to 4 seconds for immediate indexing; if still processing (e.g. 250MB PDF),
  // return 'processing' so the client can poll /api/uploads/gemini/status without timing out.
  if (fileMeta.state === 'PROCESSING' && fileMeta.name) {
    const cleanName = fileMeta.name.replace(/^\/+/, '');
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await sleep(1000);
      const pollRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/${cleanName}`, {
        headers: {
          'x-goog-api-key': apiKey,
          'User-Agent': 'aistudio-build',
        },
      });
      if (!pollRes.ok) break;
      const pollData = (await pollRes.json().catch(() => null)) as GeminiFileMeta | null;
      if (pollData) {
        fileMeta = pollData;
        if (fileMeta.state === 'ACTIVE') break;
        if (fileMeta.state === 'FAILED') {
          throw new Error(fileMeta.error?.message || 'AI không thể xử lý tệp PDF này.');
        }
      }
    }
  }

  if (fileMeta?.state === 'FAILED') {
    throw new Error(fileMeta.error?.message || 'AI không thể đọc nội dung tệp tải lên.');
  }
  if (!fileMeta?.uri || !isValidGeminiFileUri(fileMeta.uri)) {
    throw new Error('Định danh tệp AI trả về không hợp lệ.');
  }

  if (fileMeta.state === 'PROCESSING' && fileMeta.name) {
    return {
      status: 'processing',
      fileName: fileMeta.name.replace(/^\/+/, ''),
      fileUri: fileMeta.uri,
      mimeType: fileMeta.mimeType,
    };
  }

  return {
    status: 'active',
    fileUri: fileMeta.uri,
    mimeType: fileMeta.mimeType,
  };
}

export async function generateLessonPlanAI(params: {
  topic: string;
  grade: GradeLevel;
  duration: string;
  textbook: string;
  extraNotes?: string;
  referenceText?: string;
  referenceFiles?: Array<{ fileName: string; mimeType: string; dataBase64?: string; fileUri?: string }>;
  referenceNames?: string[];
  strictFollowDocs?: boolean;
  preferTextOnly?: boolean;
}): Promise<LessonPlanData> {
  const ai = getClient();
  const hasBinaryFiles = Boolean(params.referenceFiles && params.referenceFiles.length > 0);
  const extractedTextTrimmed = (params.referenceText || '').trim();
  const hasRichTextFallback = extractedTextTrimmed.length >= 500;
  const attachBinaryFiles = hasBinaryFiles && !(params.preferTextOnly && hasRichTextFallback);
  const hasReferences = Boolean(extractedTextTrimmed || hasBinaryFiles);

  const groundingGuidance = hasReferences
    ? `
TÀI LIỆU THAM KHẢO GIÁO VIÊN ĐÃ TẢI LÊN (${(params.referenceNames || []).join(', ') || 'Văn bản đính kèm'}):
- ${
        params.strictFollowDocs !== false
          ? 'BẮT BUỘC BÁM SÁT CHẶT CHẼ nội dung kiến thức, định nghĩa, định lý, ký hiệu, ví dụ minh họa và bài tập có trong tài liệu đính kèm để đảm bảo chuẩn xác 100%.'
          : 'Tham khảo nội dung, thuật ngữ, ví dụ và cấu trúc kiến thức từ tài liệu đính kèm kết hợp chuẩn chương trình GDPT 2018.'
      }
- Tuyệt đối không bịa đặt công thức hay kiến thức mâu thuẫn với tài liệu tham khảo.`
    : '';

  const buildLessonPrompt = (textLimit: number) => `Hãy soạn Kế hoạch bài dạy (Giáo án) môn Toán lớp ${params.grade} theo Công văn 5512 của Bộ Giáo dục & Đào tạo Việt Nam.
Chủ đề/Tên bài dạy: "${params.topic}"
Bộ sách giáo khoa: ${params.textbook}
Thời lượng: ${params.duration}
Yêu cầu bổ sung: ${params.extraNotes || 'Đầy đủ 4 hoạt động: Khởi động, Hình thành kiến thức mới, Luyện tập, Vận dụng. Có ví dụ minh họa và công thức toán chính xác.'}
${groundingGuidance}
${extractedTextTrimmed ? `\nNỘI DUNG TRÍCH XUẤT TỪ TÀI LIỆU THAM KHẢO:\n${sampleReferenceText(extractedTextTrimmed, textLimit)}` : ''}

QUY TẮC BẮT BUỘC VỀ CÔNG THỨC TOÁN:
- Mọi biểu thức toán học, phương trình, biến số ($x$, $y$, $a$, $b$), số mũ ($y = ax^2 + bx + 2$), chỉ số dưới ($x_1$, $h_{\\max}$), phân số ($\\dfrac{a}{b}$, $-\\dfrac{b}{2a}$, TUYỆT ĐỐI KHÔNG viết gạch chéo a/b hay -b/2a), tích phân ($\\int_a^b f(x)\\,dx$), căn thức ($\\sqrt{...}$), vectơ ($\\vec{AB}$) PHẢI đặt trong cặp dấu $...$ chuẩn LaTeX để xuất sang Word OMML và hiển thị web chuẩn xác 100%.`;

  const parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { mimeType: string; fileUri: string } }
  > = [];

  if (attachBinaryFiles && params.referenceFiles) {
    for (const file of params.referenceFiles) {
      if (file.fileUri && isValidGeminiFileUri(file.fileUri)) {
        parts.push({
          text: `Tài liệu đính kèm "${file.fileName}" — hãy đọc kỹ nội dung, định nghĩa, ký hiệu, ví dụ và bài tập liên quan tới "${params.topic}":`,
        });
        parts.push({
          fileData: {
            mimeType: file.mimeType,
            fileUri: file.fileUri,
          },
        });
      } else if (file.dataBase64) {
        parts.push({
          text: `Tài liệu đính kèm "${file.fileName}" — hãy đọc kỹ toàn bộ nội dung, công thức, ví dụ và bài tập trong tài liệu này:`,
        });
        parts.push({
          inlineData: {
            mimeType: file.mimeType,
            data: file.dataBase64,
          },
        });
      }
    }
  }

  const lessonConfig = {
    systemInstruction: buildMasterSystemInstruction(
      `Soạn Kế hoạch bài dạy (KHBD) chuẩn Công văn 5512 xuất tệp Word (.docx), bám sát bộ sách giáo khoa "${params.textbook}" (ưu tiên Kết nối tri thức với cuộc sống).
- Lồng ghép ít nhất 1 bài toán thực tế / tình huống mô hình hóa Toán học sinh động trong Hoạt động Khởi động hoặc Vận dụng.
- Mọi ký hiệu, biến số và công thức Toán học PHẢI chuẩn xác 100% cú pháp LaTeX đặt trong $...$ để chuyển đổi sang phương trình MathType/OMML trong Word tuyệt đối không lỗi.
- Đối chiếu chặt chẽ tài liệu giáo viên đính kèm (nếu có) và trả về JSON đúng schema.`,
      'teacher',
      { compactForJson: true }
    ),
    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        grade: { type: Type.STRING },
        duration: { type: Type.STRING },
        textbook: { type: Type.STRING },
        objectives: {
          type: Type.OBJECT,
          properties: {
            knowledge: { type: Type.ARRAY, items: { type: Type.STRING } },
            competencies: { type: Type.ARRAY, items: { type: Type.STRING } },
            qualities: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['knowledge', 'competencies', 'qualities'],
        },
        equipment: { type: Type.ARRAY, items: { type: Type.STRING } },
        activities: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              objective: { type: Type.STRING },
              content: { type: Type.STRING },
              product: { type: Type.STRING },
              implementation: { type: Type.STRING },
            },
            required: ['name', 'objective', 'content', 'product', 'implementation'],
          },
        },
        homework: { type: Type.STRING },
      },
      required: ['title', 'grade', 'duration', 'textbook', 'objectives', 'equipment', 'activities', 'homework'],
    },
  };

  parts.push({ text: buildLessonPrompt(attachBinaryFiles ? 18000 : 28000) });

  const parsed = await generateJsonResilient<LessonPlanData>(
    ai,
    {
      contents: { parts },
      config: lessonConfig,
    },
    {
      fallback: {} as LessonPlanData,
      maxFieldLen: 22000,
      fastMode: Boolean(process.env.VERCEL),
      perAttemptTimeoutMs: Boolean(process.env.VERCEL) ? 26_000 : 45_000,
      ...(attachBinaryFiles && hasRichTextFallback
        ? {
            textOnlyFallbackRequest: {
              contents: buildLessonPrompt(26000),
              config: lessonConfig,
            },
          }
        : {}),
    }
  );
  const normList = (arr?: string[]) =>
    Array.isArray(arr) ? arr.map((item) => normalizeRichMathString(String(item ?? '').trim())).filter(Boolean) : [];
  return {
    ...parsed,
    title: normalizeRichMathString(parsed.title?.trim() || params.topic),
    grade: params.grade,
    duration: parsed.duration?.trim() || params.duration,
    textbook: parsed.textbook?.trim() || params.textbook,
    objectives: {
      knowledge: normList(parsed.objectives?.knowledge),
      competencies: normList(parsed.objectives?.competencies),
      qualities: normList(parsed.objectives?.qualities),
    },
    equipment: normList(parsed.equipment),
    activities: Array.isArray(parsed.activities)
      ? parsed.activities.map((a) => ({
          name: normalizeRichMathString(String(a?.name ?? '')),
          objective: normalizeRichMathString(String(a?.objective ?? '')),
          content: normalizeRichMathString(String(a?.content ?? '')),
          product: normalizeRichMathString(String(a?.product ?? '')),
          implementation: normalizeRichMathString(String(a?.implementation ?? '')),
        }))
      : [],
    homework: normalizeRichMathString(
      parsed.homework?.trim() || 'Ôn tập lý thuyết trọng tâm và hoàn thành bài tập trong SGK.'
    ),
    referencedSources: params.referenceNames?.length ? params.referenceNames : undefined,
  };
}

const VALID_LAYOUTS = new Set(['title', 'concept', 'example', 'quiz', 'summary']);

function sanitizeSlideText(text: string | undefined, maxLen: number): string {
  if (!text) return '';
  return text
    .replace(/<(?:svg|script|style|canvas|iframe)[\s\S]*?<\/(?:svg|script|style|canvas|iframe)>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

const VALID_VISUAL_KINDS = new Set([
  'coordinate_graph',
  'geometry_2d',
  'geometry_3d',
  'real_world_model',
  'number_line',
  'flow_diagram',
  'roadmap_stages',
  'mind_map',
]);

const VALID_VISUAL_STYLES = new Set<SlideVisualStyle>([
  'bento_cards',
  'story_journey',
  'step_solution',
  'formula_spotlight',
  'split_visual',
  'quiz_arena',
  'summary_pillars',
]);

function normalizeVisualSpec(raw: unknown): SlideVisualSpec | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const v = raw as Partial<SlideVisualSpec>;
  if (!v.kind || !VALID_VISUAL_KINDS.has(v.kind)) return undefined;

  const caption = normalizeRichMathString(sanitizeSlideText(v.caption, 140)) || 'Hình minh họa Toán học';
  const points = Array.isArray(v.points)
    ? v.points
        .filter((p) => p && typeof p.label === 'string' && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
        .slice(0, 22)
        .map((p) => ({
          label: sanitizeSlideText(p.label, 14),
          x: Number(p.x),
          y: Number(p.y),
          ...(p.z !== undefined && p.z !== null && Number.isFinite(Number(p.z)) ? { z: Number(p.z) } : {}),
        }))
    : undefined;

  const segments = Array.isArray(v.segments)
    ? v.segments
        .filter((s) => s && typeof s.from === 'string' && typeof s.to === 'string')
        .slice(0, 40)
        .map((s) => ({
          from: sanitizeSlideText(s.from, 14),
          to: sanitizeSlideText(s.to, 14),
          dashed: Boolean(s.dashed),
          arrow: Boolean(s.arrow),
          color: s.color ? sanitizeSlideText(s.color, 20) : undefined,
          label: s.label ? sanitizeSlideText(s.label, 20) : undefined,
        }))
    : undefined;

  const faces = Array.isArray(v.faces)
    ? v.faces
        .filter((f) => f && Array.isArray(f.points) && f.points.length >= 3)
        .slice(0, 12)
        .map((f) => ({
          points: f.points.map((pt) => sanitizeSlideText(String(pt), 14)).filter(Boolean).slice(0, 8),
          fill: f.fill ? sanitizeSlideText(f.fill, 20) : undefined,
          opacity: Number.isFinite(Number(f.opacity))
            ? Math.min(0.4, Math.max(0.05, Number(f.opacity)))
            : undefined,
          label: f.label ? sanitizeSlideText(f.label, 24) : undefined,
        }))
        .filter((f) => f.points.length >= 3)
    : undefined;

  const circles = Array.isArray(v.circles)
    ? v.circles
        .filter(
          (c) =>
            c &&
            Number.isFinite(Number(c.cx)) &&
            Number.isFinite(Number(c.cy)) &&
            Number.isFinite(Number(c.r)) &&
            Number(c.r) > 0
        )
        .slice(0, 4)
        .map((c) => ({
          cx: Number(c.cx),
          cy: Number(c.cy),
          r: Number(c.r),
          dashed: Boolean(c.dashed),
          label: c.label ? sanitizeSlideText(c.label, 24) : undefined,
        }))
    : undefined;

  const curves = Array.isArray(v.curves)
    ? v.curves
        .filter((c) => c && typeof c.expr === 'string' && c.expr.trim().length > 0)
        .slice(0, 3)
        .map((c) => ({
          expr: sanitizeSlideText(c.expr, 90),
          label: c.label ? sanitizeSlideText(c.label, 36) : undefined,
          color: c.color ? sanitizeSlideText(c.color, 20) : undefined,
        }))
    : undefined;

  const marks = Array.isArray(v.marks)
    ? v.marks.map((m) => sanitizeSlideText(String(m), 18)).filter(Boolean).slice(0, 6)
    : undefined;
  const signs = Array.isArray(v.signs)
    ? v.signs.map((s) => sanitizeSlideText(String(s), 8)).filter(Boolean).slice(0, 7)
    : undefined;
  const steps = Array.isArray(v.steps)
    ? v.steps.map((s) => normalizeRichMathString(sanitizeSlideText(String(s), 100))).filter(Boolean).slice(0, 5)
    : undefined;

  const xRange =
    Array.isArray(v.xRange) &&
    v.xRange.length >= 2 &&
    Number.isFinite(Number(v.xRange[0])) &&
    Number.isFinite(Number(v.xRange[1])) &&
    Number(v.xRange[1]) > Number(v.xRange[0])
      ? ([Number(v.xRange[0]), Number(v.xRange[1])] as [number, number])
      : undefined;

  const yRange =
    Array.isArray(v.yRange) &&
    v.yRange.length >= 2 &&
    Number.isFinite(Number(v.yRange[0])) &&
    Number.isFinite(Number(v.yRange[1])) &&
    Number(v.yRange[1]) > Number(v.yRange[0])
      ? ([Number(v.yRange[0]), Number(v.yRange[1])] as [number, number])
      : undefined;

  const ellipses = Array.isArray(v.ellipses)
    ? v.ellipses
        .filter(
          (e) =>
            e &&
            Number.isFinite(Number(e.cx)) &&
            Number.isFinite(Number(e.cy)) &&
            Number.isFinite(Number(e.rx)) &&
            Number.isFinite(Number(e.ry)) &&
            Number(e.rx) > 0 &&
            Number(e.ry) > 0
        )
        .slice(0, 4)
        .map((e) => ({
          cx: Number(e.cx),
          cy: Number(e.cy),
          rx: Number(e.rx),
          ry: Number(e.ry),
          dashed: Boolean(e.dashed),
          dashedTop: Boolean(e.dashedTop),
          fill: e.fill ? sanitizeSlideText(e.fill, 20) : undefined,
          color: e.color ? sanitizeSlideText(e.color, 20) : undefined,
          label: e.label ? sanitizeSlideText(e.label, 24) : undefined,
        }))
    : undefined;

  const polygons = Array.isArray(v.polygons)
    ? v.polygons
        .filter((p) => p && Array.isArray(p.points) && p.points.length >= 3)
        .slice(0, 6)
        .map((p) => ({
          points: p.points.map((pt) => sanitizeSlideText(String(pt), 14)).filter(Boolean).slice(0, 8),
          fill: p.fill ? sanitizeSlideText(p.fill, 20) : undefined,
          stroke: p.stroke ? sanitizeSlideText(p.stroke, 20) : undefined,
          opacity: Number.isFinite(Number(p.opacity))
            ? Math.min(0.65, Math.max(0.06, Number(p.opacity)))
            : undefined,
          label: p.label ? sanitizeSlideText(p.label, 24) : undefined,
        }))
        .filter((p) => p.points.length >= 3)
    : undefined;

  const rightAngles = Array.isArray(v.rightAngles)
    ? v.rightAngles
        .filter(
          (ra) =>
            ra &&
            typeof ra.vertex === 'string' &&
            typeof ra.from === 'string' &&
            typeof ra.to === 'string'
        )
        .slice(0, 6)
        .map((ra) => ({
          vertex: sanitizeSlideText(ra.vertex, 14),
          from: sanitizeSlideText(ra.from, 14),
          to: sanitizeSlideText(ra.to, 14),
          color: ra.color ? sanitizeSlideText(ra.color, 20) : undefined,
        }))
    : undefined;

  const angles = Array.isArray(v.angles)
    ? v.angles
        .filter(
          (a) =>
            a &&
            typeof a.vertex === 'string' &&
            typeof a.from === 'string' &&
            typeof a.to === 'string'
        )
        .slice(0, 6)
        .map((a) => ({
          vertex: sanitizeSlideText(a.vertex, 14),
          from: sanitizeSlideText(a.from, 14),
          to: sanitizeSlideText(a.to, 14),
          label: a.label ? sanitizeSlideText(a.label, 18) : undefined,
          color: a.color ? sanitizeSlideText(a.color, 20) : undefined,
        }))
    : undefined;

  const annotations = Array.isArray(v.annotations)
    ? v.annotations
        .filter(
          (a) =>
            a &&
            typeof a.text === 'string' &&
            a.text.trim().length > 0 &&
            Number.isFinite(Number(a.x)) &&
            Number.isFinite(Number(a.y))
        )
        .slice(0, 8)
        .map((a) => ({
          x: Number(a.x),
          y: Number(a.y),
          ...(a.z !== undefined && a.z !== null && Number.isFinite(Number(a.z)) ? { z: Number(a.z) } : {}),
          text: sanitizeSlideText(a.text, 48),
          color: a.color ? sanitizeSlideText(a.color, 20) : undefined,
          align:
            a.align === 'left' || a.align === 'right' || a.align === 'center'
              ? a.align
              : undefined,
        }))
    : undefined;

  const viewAngle =
    v.viewAngle &&
    typeof v.viewAngle === 'object' &&
    (Number.isFinite(Number(v.viewAngle.azimuthDeg)) || Number.isFinite(Number(v.viewAngle.elevationDeg)))
      ? {
          ...(Number.isFinite(Number(v.viewAngle.azimuthDeg))
            ? { azimuthDeg: Number(v.viewAngle.azimuthDeg) }
            : {}),
          ...(Number.isFinite(Number(v.viewAngle.elevationDeg))
            ? { elevationDeg: Number(v.viewAngle.elevationDeg) }
            : {}),
        }
      : undefined;

  // Reject empty visual specs that have no drawable payload
  const hasPayload = Boolean(
    (curves && curves.length > 0) ||
      (points && points.length > 0) ||
      (circles && circles.length > 0) ||
      (ellipses && ellipses.length > 0) ||
      (marks && marks.length > 0) ||
      (steps && steps.length > 0)
  );
  if (!hasPayload) return undefined;

  return {
    kind: v.kind,
    caption,
    ...(xRange ? { xRange } : {}),
    ...(yRange ? { yRange } : {}),
    ...(curves && curves.length > 0 ? { curves } : {}),
    ...(points && points.length > 0 ? { points } : {}),
    ...(segments && segments.length > 0 ? { segments } : {}),
    ...(faces && faces.length > 0 ? { faces } : {}),
    ...(circles && circles.length > 0 ? { circles } : {}),
    ...(ellipses && ellipses.length > 0 ? { ellipses } : {}),
    ...(polygons && polygons.length > 0 ? { polygons } : {}),
    ...(rightAngles && rightAngles.length > 0 ? { rightAngles } : {}),
    ...(angles && angles.length > 0 ? { angles } : {}),
    ...(annotations && annotations.length > 0 ? { annotations } : {}),
    ...(viewAngle ? { viewAngle } : {}),
    ...(marks && marks.length > 0 ? { marks } : {}),
    ...(signs && signs.length > 0 ? { signs } : {}),
    ...(steps && steps.length > 0 ? { steps } : {}),
  };
}

function normalizeSlideItem(raw: Partial<SlideItem>, fallbackNumber: number): SlideItem {
  const layout = VALID_LAYOUTS.has(raw.layout || '')
    ? (raw.layout as SlideItem['layout'])
    : fallbackNumber === 1
      ? 'title'
      : 'concept';

  const iq =
    raw.interactiveQuestion &&
    raw.interactiveQuestion.question &&
    Array.isArray(raw.interactiveQuestion.options) &&
    raw.interactiveQuestion.options.length >= 2
      ? {
          question: normalizeRichMathString(sanitizeSlideText(raw.interactiveQuestion.question, 600)),
          options: [
            normalizeRichMathString(sanitizeSlideText(raw.interactiveQuestion.options[0], 260)) || 'Đáp án A',
            normalizeRichMathString(sanitizeSlideText(raw.interactiveQuestion.options[1], 260)) || 'Đáp án B',
            normalizeRichMathString(sanitizeSlideText(raw.interactiveQuestion.options[2], 260)) || 'Đáp án C',
            normalizeRichMathString(sanitizeSlideText(raw.interactiveQuestion.options[3], 260)) || 'Đáp án D',
          ],
          correctIndex: Math.min(Math.max(Number(raw.interactiveQuestion.correctIndex ?? 0), 0), 3),
          explanation:
            normalizeRichMathString(sanitizeSlideText(raw.interactiveQuestion.explanation, 700)) ||
            'Đáp án chuẩn theo kiến thức bài học.',
        }
      : undefined;

  const cleanBullets = Array.isArray(raw.bulletPoints)
    ? raw.bulletPoints
        .map((b) => normalizeRichMathString(sanitizeSlideText(String(b ?? ''), 420)))
        .filter(Boolean)
        .slice(0, 6)
    : [];

  const cleanCards: SlideHighlightCard[] = Array.isArray(raw.highlightCards)
    ? raw.highlightCards
        .filter((c) => c && (typeof c.heading === 'string' || typeof c.body === 'string'))
        .slice(0, 4)
        .map((c) => ({
          heading: normalizeRichMathString(sanitizeSlideText(String(c.heading ?? ''), 100)) || 'Điểm nhấn',
          body: normalizeRichMathString(sanitizeSlideText(String(c.body ?? ''), 260)) || '',
          ...(c.tag ? { tag: normalizeRichMathString(sanitizeSlideText(String(c.tag), 36)) } : {}),
        }))
        .filter((c) => c.heading || c.body)
    : [];

  const cleanCallout = raw.callout
    ? normalizeRichMathString(sanitizeSlideText(raw.callout, 260)) || undefined
    : undefined;
  const cleanFormula = normalizeTexExpression(sanitizeSlideText(raw.mathFormula, 320));
  const cleanSourceImageId = sanitizeSlideText(raw.sourceImageId, 80) || undefined;
  const cleanImageCaption = raw.imageCaption
    ? normalizeRichMathString(sanitizeSlideText(raw.imageCaption, 160)) || undefined
    : undefined;
  const cleanVisualSpec = !cleanSourceImageId ? normalizeVisualSpec(raw.visualSpec) : undefined;

  let visualStyle: SlideVisualStyle | undefined =
    raw.visualStyle && VALID_VISUAL_STYLES.has(raw.visualStyle)
      ? raw.visualStyle
      : undefined;

  if (!visualStyle && layout !== 'title') {
    if (iq || layout === 'quiz') {
      visualStyle = 'quiz_arena';
    } else if (layout === 'summary') {
      visualStyle = 'summary_pillars';
    } else if (cleanVisualSpec?.kind === 'roadmap_stages') {
      visualStyle = 'story_journey';
    } else if (layout === 'example') {
      visualStyle = cleanVisualSpec || cleanSourceImageId ? 'split_visual' : 'step_solution';
    } else if (cleanVisualSpec || cleanSourceImageId) {
      visualStyle = 'split_visual';
    } else if (cleanFormula && cleanCards.length >= 2) {
      visualStyle = 'formula_spotlight';
    } else {
      visualStyle = fallbackNumber % 3 === 0 && cleanFormula ? 'formula_spotlight' : 'bento_cards';
    }
  }

  return {
    slideNumber: fallbackNumber,
    title: normalizeRichMathString(sanitizeSlideText(raw.title, 200)) || `Slide ${fallbackNumber}`,
    layout,
    ...(visualStyle ? { visualStyle } : {}),
    bulletPoints: cleanBullets.length > 0 ? cleanBullets : ['Nội dung trọng tâm của bài giảng'],
    ...(cleanCards.length > 0 ? { highlightCards: cleanCards } : {}),
    ...(cleanCallout ? { callout: cleanCallout } : {}),
    mathFormula: cleanFormula || undefined,
    interactiveQuestion: iq,
    ...(cleanSourceImageId ? { sourceImageId: cleanSourceImageId } : {}),
    ...(cleanImageCaption ? { imageCaption: cleanImageCaption } : {}),
    ...(cleanVisualSpec ? { visualSpec: cleanVisualSpec } : {}),
    speakerNotes:
      normalizeRichMathString(sanitizeSlideText(raw.speakerNotes, 650)) ||
      'Giáo viên trình bày trọng tâm và đặt câu hỏi gợi mở tương tác cùng học sinh.',
  };
}

const SLIDE_VISUAL_SPEC_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    kind: { type: Type.STRING },
    caption: { type: Type.STRING },
    xRange: { type: Type.ARRAY, items: { type: Type.NUMBER } },
    yRange: { type: Type.ARRAY, items: { type: Type.NUMBER } },
    curves: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          expr: { type: Type.STRING },
          label: { type: Type.STRING },
          color: { type: Type.STRING },
        },
        required: ['expr'],
      },
    },
    points: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          x: { type: Type.NUMBER },
          y: { type: Type.NUMBER },
          z: { type: Type.NUMBER },
        },
        required: ['label', 'x', 'y'],
      },
    },
    segments: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          from: { type: Type.STRING },
          to: { type: Type.STRING },
          dashed: { type: Type.BOOLEAN },
          arrow: { type: Type.BOOLEAN },
          color: { type: Type.STRING },
          label: { type: Type.STRING },
        },
        required: ['from', 'to'],
      },
    },
    faces: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          points: { type: Type.ARRAY, items: { type: Type.STRING } },
          fill: { type: Type.STRING },
          opacity: { type: Type.NUMBER },
          label: { type: Type.STRING },
        },
        required: ['points'],
      },
    },
    circles: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          cx: { type: Type.NUMBER },
          cy: { type: Type.NUMBER },
          r: { type: Type.NUMBER },
          dashed: { type: Type.BOOLEAN },
          label: { type: Type.STRING },
        },
        required: ['cx', 'cy', 'r'],
      },
    },
    ellipses: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          cx: { type: Type.NUMBER },
          cy: { type: Type.NUMBER },
          rx: { type: Type.NUMBER },
          ry: { type: Type.NUMBER },
          dashed: { type: Type.BOOLEAN },
          dashedTop: { type: Type.BOOLEAN },
          fill: { type: Type.STRING },
          color: { type: Type.STRING },
          label: { type: Type.STRING },
        },
        required: ['cx', 'cy', 'rx', 'ry'],
      },
    },
    polygons: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          points: { type: Type.ARRAY, items: { type: Type.STRING } },
          fill: { type: Type.STRING },
          stroke: { type: Type.STRING },
          opacity: { type: Type.NUMBER },
          label: { type: Type.STRING },
        },
        required: ['points'],
      },
    },
    rightAngles: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          vertex: { type: Type.STRING },
          from: { type: Type.STRING },
          to: { type: Type.STRING },
          color: { type: Type.STRING },
        },
        required: ['vertex', 'from', 'to'],
      },
    },
    angles: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          vertex: { type: Type.STRING },
          from: { type: Type.STRING },
          to: { type: Type.STRING },
          label: { type: Type.STRING },
          color: { type: Type.STRING },
        },
        required: ['vertex', 'from', 'to'],
      },
    },
    annotations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          x: { type: Type.NUMBER },
          y: { type: Type.NUMBER },
          z: { type: Type.NUMBER },
          text: { type: Type.STRING },
          color: { type: Type.STRING },
          align: { type: Type.STRING },
        },
        required: ['x', 'y', 'text'],
      },
    },
    marks: { type: Type.ARRAY, items: { type: Type.STRING } },
    signs: { type: Type.ARRAY, items: { type: Type.STRING } },
    steps: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['kind', 'caption'],
};

const SLIDE_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    slideNumber: { type: Type.INTEGER },
    title: { type: Type.STRING },
    layout: { type: Type.STRING },
    visualStyle: { type: Type.STRING },
    bulletPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    highlightCards: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          tag: { type: Type.STRING },
          heading: { type: Type.STRING },
          body: { type: Type.STRING },
        },
        required: ['heading', 'body'],
      },
    },
    callout: { type: Type.STRING },
    mathFormula: { type: Type.STRING },
    sourceImageId: { type: Type.STRING },
    imageCaption: { type: Type.STRING },
    visualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
    interactiveQuestion: {
      type: Type.OBJECT,
      properties: {
        question: { type: Type.STRING },
        options: { type: Type.ARRAY, items: { type: Type.STRING } },
        correctIndex: { type: Type.INTEGER },
        explanation: { type: Type.STRING },
      },
    },
    speakerNotes: { type: Type.STRING },
  },
  required: ['slideNumber', 'title', 'layout', 'bulletPoints', 'speakerNotes'],
};

const SLIDE_JSON_CONCISENESS_RULES = `QUY TẮC THIẾT KẾ SLIDE SINH ĐỘNG, ĐA BỐ CỤC & CHỐNG TRỐNG TRẢI (BẮT BUỘC):
- TUYỆT ĐỐI KHÔNG chèn mã HTML, SVG, CSS, JavaScript, Base64 hay ký tự ASCII vào bất kỳ trường nào.
- TUYỆT ĐỐI KHÔNG tạo slide đơn điệu chỉ có 1 dòng chữ trơ trọi! MỌI slide (kể cả slide dẫn nhập/kịch bản/trò chơi) PHẢI giàu nội dung trực quan, đầy đặn trên màn chiếu 16:9:
  1. "bulletPoints": luôn có 3–4 ý cô đọng, súc tích (mỗi ý 8–22 từ, rõ số liệu/công thức/ví dụ).
  2. "highlightCards" (RẤT QUAN TRỌNG để biến slide thành infographic sinh động thay vì liệt kê gạch đầu dòng nhàm chán): tạo 2–4 thẻ trực quan (mỗi thẻ có "tag" ngắn như "Cửa ải 1" / "Bước 1" / "Tính chất 1" / "Lỗi cần tránh", "heading" ≤ 8 từ, "body" ≤ 22 từ) cho các slide khởi động, kịch bản hành trình, khái niệm, phương pháp giải, tổng kết!
  3. "callout": 1 câu tương tác ngắn (≤ 22 từ) khơi gợi học sinh ngay dưới slide (VD: "Thử thách 30 giây: Em hãy tính nhanh...", "Mẹo nhớ vàng: ...", "Ứng dụng thực tế: ...").
  4. "visualStyle": BẮT BUỘC thay đổi linh hoạt giữa các slide liền kề để học sinh hứng thú, chọn đúng 1 trong 7 phong cách:
     * "story_journey": slide kịch bản/hành trình/nhiệm vụ nhiều chặng (kèm highlightCards 3–4 chặng và/hoặc visualSpec kind="roadmap_stages").
     * "bento_cards": slide lý thuyết/tính chất/so sánh chia 3–4 thẻ infographic nổi bật (kèm highlightCards 3–4 thẻ).
     * "formula_spotlight": slide công thức/định lý vàng nổi bật ở trung tâm kèm 2–3 thẻ ứng dụng/lưu ý (bắt buộc có mathFormula + highlightCards).
     * "step_solution": slide ví dụ giải mẫu chia Đề bài + 3–4 bước giải rõ ràng (highlightCards gồm các bước giải + callout đáp số/lưu ý).
     * "split_visual": slide chia đôi trực quan (trái là kiến thức/công thức, phải là đồ thị/hình học/ảnh thật qua visualSpec hoặc sourceImageId).
     * "quiz_arena": slide sân khấu câu hỏi tương tác / trò chơi củng cố (bắt buộc có interactiveQuestion 4 phương án A/B/C/D).
     * "summary_pillars": slide tổng kết 3 trụ cột kiến thức + nhiệm vụ về nhà (kèm 3 highlightCards + callout bài tập tự học).
- HÌNH VẼ MINH HỌA TRỰC QUAN ("sourceImageId" hoặc "visualSpec"):
  + Nếu có danh sách ảnh trích xuất từ tệp cũ (sourceImageId), ưu tiên gán đúng "sourceImageId" + "imageCaption" (≤ 12 từ).
  + Với các slide "concept", "example", "summary" CHƯA có sourceImageId, tạo "visualSpec" gọn nhẹ:
    * Đồ thị / tọa độ Oxy: kind="coordinate_graph", xRange:[-4,4], yRange:[-3,5], curves:[{expr:"x^2-2*x-1", label:"y = x^2 - 2x - 1"}], points:[{label:"I(1;-2)",x:1,y:-2}].
    * Hình học phẳng / Vector / Phép biến hình: kind="geometry_2d", points:[...], segments:[...], circles:[...].
    * Hình học không gian: kind="geometry_3d", BẮT BUỘC dùng tọa độ 3D thật (x, y, z) cho mọi điểm (đáy z=0, chiều cao +z) và khai báo "faces" để hệ thống tự chiếu phối cảnh và tính nét liền/nét đứt chính xác 100%.
    * Xét dấu / Bất phương trình: kind="number_line", marks:["-1","2"], signs:["+","-","+"].
    * Sơ đồ hành trình / Kịch bản trò chơi / Lộ trình bài học: kind="roadmap_stages", steps:["Cửa ải 1: ...","Cửa ải 2: ...","Cửa ải 3: ...","Cửa ải 4: ..."].
    * Sơ đồ tư duy hệ thống kiến thức: kind="mind_map", steps:["Nhánh 1","Nhánh 2","Nhánh 3","Nhánh 4"].
    * Quy trình giải toán: kind="flow_diagram", steps:["Bước 1: ...","Bước 2: ...","Bước 3: ..."].
  + Không đặt visualSpec lên slide layout="quiz" (vì sân khấu đã dành toàn bộ cho 4 ô đáp án trò chơi A/B/C/D).
- TRÒ CHƠI CỦNG CỐ CUỐI BÀI (nếu giáo viên yêu cầu): thiết kế 2–4 slide có layout="quiz", visualStyle="quiz_arena", tiêu đề hấp dẫn, interactiveQuestion đủ 4 lựa chọn A/B/C/D, correctIndex (0..3) và explanation ngắn gọn.
- CHUẨN XÁC 100% KÝ HIỆU TOÁN HỌC TRÊN MỌI SLIDE (TUYỆT ĐỐI BẮT BUỘC):
  + Mọi phương trình, biến số, số mũ, chỉ số dưới, căn thức, phân số trong title, bulletPoints, highlightCards, callout và interactiveQuestion PHẢI đặt trong cặp dấu $...$ (VD: "$y = ax^2 + bx + 2$", "$x_1, x_2$", "$h_{\\max}$"). KHÔNG ĐƯỢC để trần 'ax^2', 'x^3', 'h_max', '-b/2a' ngoài dấu '$...$'!
  + MỌI PHÂN SỐ PHẢI VIẾT DẠNG PHÂN SỐ XẾP TẦNG LaTeX '\\dfrac{tử}{mẫu}' (VD: '$-\\dfrac{b}{2a}$', '$-\\dfrac{\\Delta}{4a}$', '$\\dfrac{1}{2}$', '$\\dfrac{x+1}{x-1}$'). TUYỆT ĐỐI CẤM viết gạch chéo 'a/b', '-b/2a', '-Δ/4a', '1/2' trong công thức Toán!
  + Riêng trường "mathFormula" ghi LaTeX thuần (KHÔNG kèm dấu '$'), BẮT BUỘC dùng '\\dfrac{tử}{mẫu}' cho mọi phân số, dùng '\\left(...\\right)' bao quanh phân số lớn (VD: 'h_{\\max} = h\\left(-\\dfrac{b}{2a}\\right) = -\\dfrac{\\Delta}{4a} = 20'), dùng '{...}' cho số mũ/chỉ số có từ 2 ký tự trở lên ('x^{10}', '2^{x+1}', 'h_{\\max}').
  + TUYỆT ĐỐI KHÔNG đặt ký hiệu toán (\\varnothing, \\emptyset, \\subset, \\in, \\cap, \\triangle, \\Rightarrow) bên trong \\text{...}; luôn viết trực tiếp \\emptyset, \\subset, \\cap, \\triangle, \\Rightarrow (không dùng \\rArr) và nhớ escape dấu gạch chéo kép (\\\\) trong chuỗi JSON.
- Giới hạn an toàn: title ≤ 14 từ; mathFormula ≤ 160 ký tự (không kèm dấu $); speakerNotes ≤ 40 từ; explanation ≤ 45 từ.`;

function sampleReferenceText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const partSize = Math.floor(maxChars / 3);
  const head = trimmed.slice(0, partSize);
  const midStart = Math.max(partSize, Math.floor((trimmed.length - partSize) / 2));
  const mid = trimmed.slice(midStart, midStart + partSize);
  const tail = trimmed.slice(-partSize);
  return `${head}\n\n[... phần giữa tài liệu ...]\n\n${mid}\n\n[... phần cuối tài liệu ...]\n\n${tail}`;
}

function sliceReferenceForChunk(
  text: string | undefined,
  chunkIndex: number,
  totalChunks: number,
  maxChars = 5500
): string {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= maxChars) return trimmed;
  const ratio = totalChunks > 1 ? chunkIndex / (totalChunks - 1) : 0;
  const maxStart = Math.max(0, trimmed.length - maxChars);
  const start = Math.floor(ratio * maxStart);
  return trimmed.slice(start, start + maxChars);
}

/**
 * Guarantees that real images extracted from an uploaded PPTX/DOCX are preserved
 * across concept/example slides even if the model omitted some sourceImageIds.
 */
export function ensureExtractedImagesPlaced(
  slides: SlideItem[],
  availableImages?: Array<{ id: string; hint: string; slideHint?: number }>
): SlideItem[] {
  if (!availableImages || availableImages.length === 0) return slides;

  const validIds = new Set(availableImages.map((img) => img.id));
  const usedIds = new Set<string>();

  // Clean up any hallucinated sourceImageId not in availableImages
  const cleaned = slides.map((s) => {
    if (s.sourceImageId && validIds.has(s.sourceImageId) && !usedIds.has(s.sourceImageId)) {
      usedIds.add(s.sourceImageId);
      const matched = availableImages.find((img) => img.id === s.sourceImageId);
      return {
        ...s,
        imageCaption: s.imageCaption || matched?.hint,
        visualSpec: undefined,
      };
    }
    if (s.sourceImageId && !validIds.has(s.sourceImageId)) {
      return { ...s, sourceImageId: undefined };
    }
    return s;
  });

  const unplaced = availableImages.filter((img) => !usedIds.has(img.id));
  if (unplaced.length === 0) return cleaned;

  // Candidate slides that can host real figures from the uploaded file
  const candidateIndexes = cleaned
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => !s.sourceImageId && !s.interactiveQuestion && (s.layout === 'concept' || s.layout === 'example'))
    .map(({ idx }) => idx);

  if (candidateIndexes.length === 0) return cleaned;

  const result = [...cleaned];
  const step = Math.max(1, Math.floor(candidateIndexes.length / unplaced.length));
  let cursor = 0;

  for (const img of unplaced) {
    if (cursor >= candidateIndexes.length) break;
    const targetIdx = candidateIndexes[cursor];
    result[targetIdx] = {
      ...result[targetIdx],
      sourceImageId: img.id,
      imageCaption: img.hint,
      visualSpec: undefined,
    };
    cursor += step;
  }

  return result;
}

export interface SlideOutlineItem {
  slideNumber: number;
  layout: SlideItem['layout'];
  title: string;
  keyFocus: string;
}

export interface SlideOutlineResult {
  topic: string;
  grade: GradeLevel;
  subtitle: string;
  optimizationSummary?: string;
  referencedSources?: string[];
  pdfDigest?: string;
  outline: SlideOutlineItem[];
}

function buildAvailableImagesBlock(
  availableImages?: Array<{ id: string; hint: string; slideHint?: number }>
): string {
  if (!availableImages || availableImages.length === 0) return '';
  return `\nDANH SÁCH HÌNH ẢNH MINH HỌA THẬT TRÍCH XUẤT TỪ TỆP GIÁO VIÊN TẢI LÊN (hãy gán đúng "sourceImageId" cho các slide phù hợp để giữ nguyên hình minh họa đẹp):
${availableImages.map((img) => `- id="${img.id}": ${img.hint}`).join('\n')}`;
}

export async function generateSlideOutlineAI(params: {
  topic: string;
  grade: GradeLevel;
  slideCount: number;
  extraNotes?: string;
  referenceText?: string;
  referenceFiles?: Array<{ fileName: string; mimeType: string; dataBase64?: string; fileUri?: string }>;
  referenceNames?: string[];
  availableImages?: Array<{ id: string; hint: string; slideHint?: number }>;
  optimizeMode?: boolean;
  preferTextOnly?: boolean;
}): Promise<SlideOutlineResult> {
  const ai = getClient();
  const count = Math.min(Math.max(Math.round(params.slideCount || 8), 4), 50);

  const hasBinaryFiles = Boolean(params.referenceFiles && params.referenceFiles.length > 0);
  const extractedTextTrimmed = (params.referenceText || '').trim();
  const hasRichTextFallback = extractedTextTrimmed.length >= 500;
  const attachBinaryFiles = hasBinaryFiles && !(params.preferTextOnly && hasRichTextFallback);
  const hasReferences = Boolean(extractedTextTrimmed || hasBinaryFiles);
  const availableImagesBlock = buildAvailableImagesBlock(params.availableImages);

  const buildRefBlock = (maxChars: number) =>
    hasReferences
      ? `
NGUỒN TÀI LIỆU / SLIDE PPTX CŨ GIÁO VIÊN TẢI LÊN (${(params.referenceNames || []).join(', ')}):
- ${
          params.optimizeMode !== false
            ? 'PHÂN TÍCH KỸ cấu trúc, kiến thức, định nghĩa, ví dụ và bài tập trong tài liệu/PPTX cũ. Tái thiết kế thành bố cục hiện đại, cô đọng ý (không nhồi chữ), giữ/bổ sung hình vẽ minh họa trực quan, làm nổi bật công thức trọng tâm và thêm câu hỏi trắc nghiệm tương tác tại lớp.'
            : 'Bám sát chính xác kiến thức, ký hiệu và ví dụ từ tài liệu đính kèm.'
        }
${extractedTextTrimmed ? `\nNỘI DUNG TRÍCH XUẤT TỪ PPTX/TÀI LIỆU:\n${sampleReferenceText(extractedTextTrimmed, maxChars)}` : ''}`
      : '';

  const parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { mimeType: string; fileUri: string } }
  > = [];
  if (attachBinaryFiles && params.referenceFiles) {
    for (const file of params.referenceFiles) {
      if (file.fileUri && isValidGeminiFileUri(file.fileUri)) {
        parts.push({
          text: `Tài liệu tham khảo "${file.fileName}" — hãy đọc kỹ nội dung, công thức và ví dụ liên quan đến chủ đề "${params.topic}" để lập dàn ý bài giảng chuẩn xác:`,
        });
        parts.push({
          fileData: {
            mimeType: file.mimeType,
            fileUri: file.fileUri,
          },
        });
      } else if (file.dataBase64) {
        parts.push({
          text: `Tài liệu tham khảo "${file.fileName}" — hãy đọc kỹ nội dung, công thức và ví dụ để lập dàn ý bài giảng chuẩn xác:`,
        });
        parts.push({
          inlineData: {
            mimeType: file.mimeType,
            data: file.dataBase64,
          },
        });
      }
    }
  }

  const buildOutlinePrompt = (withBinary: boolean, textMaxChars: number) => `Lập dàn ý ngắn gọn cho bộ bài giảng tương tác Toán lớp ${params.grade} chủ đề: "${params.topic}" gồm ĐÚNG ${count} slide (từ slide 1 đến slide ${count}).
${params.extraNotes?.trim() ? `Yêu cầu sư phạm thêm (BẮT BUỘC phân bổ vào các slide phù hợp, đặc biệt nếu có yêu cầu trò chơi cuối bài hoặc hình vẽ minh họa): ${params.extraNotes.trim()}` : ''}
${buildRefBlock(textMaxChars)}${availableImagesBlock}

Phân bổ sư phạm hợp lý cho ${count} slide:
- Slide 1: layout = "title" (Trang bìa & Mục tiêu bài học)
- Khoảng 25% slide là khởi động & hình thành khái niệm/định lý/hình vẽ minh họa ("concept")
- Khoảng 35% slide là ví dụ minh họa phân dạng từ cơ bản đến nâng cao ("example")
- Khoảng 25–30% slide là câu hỏi trắc nghiệm tương tác / trò chơi củng cố cuối bài ("quiz")
- Slide ${count}: layout = "summary" (Tổng kết trọng tâm & Tự học)

YÊU CẦU NGẮN GỌN:
- Mỗi mục outline có title ≤ 14 từ và keyFocus ≤ 24 từ (mô tả cụ thể định lý/dạng toán/ví dụ trọng tâm của slide, tuyệt đối không viết đoạn dài hay mã HTML/SVG).
${withBinary ? '- Trường pdfDigest: tóm tắt ngắn gọn (≤ 1200 ký tự) các công thức, định lý, ví dụ và bài tập cốt lõi đọc được từ tệp PDF/ảnh đính kèm để dùng khi biên soạn chi tiết từng slide.' : ''}
- Trả về JSON gồm subtitle (≤ 18 từ), optimizationSummary (1–2 câu nếu có tài liệu đính kèm),${withBinary ? ' pdfDigest,' : ''} và mảng outline có ĐÚNG ${count} phần tử đánh số slideNumber từ 1 đến ${count}.`;

  const outlineConfig = {
    systemInstruction: buildMasterSystemInstruction(
      `Thiết kế khung kịch bản tổng thể cô đọng cho bộ bài giảng PowerPoint (.pptx) từ 4 đến 50 slide mạch lạc, có nhịp tương tác 2 chiều đều đặn và không trùng lặp nội dung. Trả về JSON thuần ngắn gọn đúng schema.`,
      'teacher',
      { compactForJson: true }
    ),
    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        subtitle: { type: Type.STRING },
        optimizationSummary: { type: Type.STRING },
        pdfDigest: { type: Type.STRING },
        outline: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              slideNumber: { type: Type.INTEGER },
              layout: { type: Type.STRING },
              title: { type: Type.STRING },
              keyFocus: { type: Type.STRING },
            },
            required: ['slideNumber', 'layout', 'title', 'keyFocus'],
          },
        },
      },
      required: ['subtitle', 'outline'],
    },
  };

  parts.push({ text: buildOutlinePrompt(attachBinaryFiles, attachBinaryFiles ? 12000 : 22000) });

  const outlineJson = await generateJsonResilient<{
    subtitle?: string;
    optimizationSummary?: string;
    pdfDigest?: string;
    outline?: Array<{ slideNumber: number; layout: string; title: string; keyFocus: string }>;
  }>(
    ai,
    {
      contents: { parts },
      config: outlineConfig,
    },
    {
      fallback: {},
      maxFieldLen: 3000,
      salvageObjectArrayKey: 'outline',
      fastMode: Boolean(process.env.VERCEL),
      perAttemptTimeoutMs: Boolean(process.env.VERCEL) ? 22_000 : 38_000,
      ...(attachBinaryFiles && hasRichTextFallback
        ? {
            textOnlyFallbackRequest: {
              contents: buildOutlinePrompt(false, 22000),
              config: outlineConfig,
            },
          }
        : {}),
    }
  );

  const rawOutline = (outlineJson.outline || []).slice(0, count);
  while (rawOutline.length < count) {
    const n = rawOutline.length + 1;
    rawOutline.push({
      slideNumber: n,
      layout: n === count ? 'summary' : n % 4 === 0 ? 'quiz' : n % 2 === 0 ? 'example' : 'concept',
      title: n === count ? 'Tổng kết & Hướng dẫn tự học' : `${params.topic} — Phần ${n}`,
      keyFocus: 'Củng cố kiến thức và bài tập luyện tập trọng tâm.',
    });
  }

  const normalizedOutline: SlideOutlineItem[] = rawOutline.map((item, idx) => ({
    slideNumber: idx + 1,
    title: sanitizeSlideText(item.title, 150) || `${params.topic} — Slide ${idx + 1}`,
    keyFocus: sanitizeSlideText(item.keyFocus, 260) || 'Kiến thức trọng tâm của bài học.',
    layout: (
      idx === 0
        ? 'title'
        : idx === count - 1
          ? 'summary'
          : VALID_LAYOUTS.has(item.layout)
            ? item.layout
            : 'concept'
    ) as SlideItem['layout'],
  }));

  return {
    topic: params.topic,
    grade: params.grade,
    subtitle:
      sanitizeSlideText(outlineJson.subtitle, 160) ||
      `Bài giảng Toán ${params.grade} (${count} slide) — THPT Bình Long`,
    optimizationSummary: sanitizeSlideText(outlineJson.optimizationSummary, 400) || undefined,
    referencedSources: params.referenceNames?.length ? params.referenceNames : undefined,
    pdfDigest: sanitizeSlideText(outlineJson.pdfDigest, 2200) || undefined,
    outline: normalizedOutline,
  };
}

export async function generateSlideChunkAI(params: {
  topic: string;
  grade: GradeLevel;
  totalSlides: number;
  chunk: SlideOutlineItem[];
  extraNotes?: string;
  referenceSlice?: string;
  availableImages?: Array<{ id: string; hint: string; slideHint?: number }>;
}): Promise<SlideItem[]> {
  const ai = getClient();
  const safeChunk = (params.chunk || []).slice(0, 6);
  if (safeChunk.length === 0) return [];

  const availableImagesBlock = buildAvailableImagesBlock(params.availableImages);
  const extraNotesBlock = params.extraNotes?.trim()
    ? `\nYêu cầu thiết kế đặc biệt từ giáo viên (lồng ghép ngắn gọn đúng vào các slide liên quan trong nhóm này): ${params.extraNotes.trim().slice(0, 600)}`
    : '';

  const buildFallbackSlides = (subChunk: SlideOutlineItem[]): SlideItem[] =>
    subChunk.map((spec) =>
      normalizeSlideItem(
        {
          slideNumber: spec.slideNumber,
          title: spec.title,
          layout: spec.layout,
          visualStyle:
            spec.layout === 'summary'
              ? 'summary_pillars'
              : spec.layout === 'example'
                ? 'step_solution'
                : 'bento_cards',
          bulletPoints: [
            spec.keyFocus,
            `Mục tiêu trọng tâm: Nắm vững bản chất và áp dụng chính xác vào bài toán ${params.topic}.`,
            'Thảo luận nhóm 2 phút: So sánh cách làm nhanh và phát hiện các lỗi sai thường gặp.',
          ],
          highlightCards: [
            { tag: 'Trọng tâm', heading: 'Kiến thức cốt lõi', body: spec.keyFocus },
            {
              tag: 'Phương pháp',
              heading: 'Tư duy giải nhanh',
              body: `Xác định đúng giả thiết, chọn công thức phù hợp trong chuyên đề ${params.topic}.`,
            },
            {
              tag: 'Tương tác',
              heading: 'Thử thách tại lớp',
              body: 'Học sinh nêu ví dụ tương tự và kiểm chứng kết quả cùng cả lớp.',
            },
          ],
          callout: `Câu hỏi nhanh: Em hãy chỉ ra bước quan trọng nhất trong nội dung "${spec.title}"?`,
          speakerNotes: 'Giáo viên dẫn dắt trực quan, đặt câu hỏi gợi mở và gọi 2 học sinh tương tác.',
        },
        spec.slideNumber
      )
    );

  const isSparseSlide = (s: SlideItem): boolean =>
    s.layout !== 'title' &&
    !s.interactiveQuestion &&
    s.bulletPoints.length < 2 &&
    (!s.highlightCards || s.highlightCards.length < 2);

  const runSubChunk = async (subChunk: SlideOutlineItem[], includeRef: boolean): Promise<SlideItem[]> => {
    const startNum = subChunk[0].slideNumber;
    const endNum = subChunk[subChunk.length - 1].slideNumber;
    const refExcerpt =
      includeRef && params.referenceSlice?.trim()
        ? `\nTrích đoạn tài liệu/PPTX tham khảo liên quan:\n${params.referenceSlice.trim().slice(0, 4800)}`
        : '';

    const chunkPrompt = `Soạn nội dung CHI TIẾT, SINH ĐỘNG, ĐA BỐ CỤC (tuyệt đối KHÔNG đơn điệu hay chỉ có 1 gạch đầu dòng!) cho các slide từ ${startNum} đến ${endNum} (thuộc bộ ${params.totalSlides} slide Toán lớp ${params.grade}, chủ đề "${params.topic}").${extraNotesBlock}${refExcerpt}${availableImagesBlock}

DANH SÁCH SLIDE CẦN SOẠN TRONG NHÓM NÀY:
${subChunk.map((c) => `- Slide ${c.slideNumber} [${c.layout}]: "${c.title}" — Trọng tâm: ${c.keyFocus}`).join('\n')}

Quy tắc bắt buộc:
- Trả về ĐÚNG ${subChunk.length} slide theo đúng thứ tự slideNumber từ ${startNum} đến ${endNum}.
- Mỗi slide phải có 3–4 bulletPoints giàu thông tin, kèm 2–4 highlightCards (hoặc visualSpec sinh động) và 1 callout tương tác kích thích hứng thú học sinh!
- Luân phiên visualStyle khác nhau giữa các slide ("story_journey", "bento_cards", "formula_spotlight", "step_solution", "split_visual", "quiz_arena", "summary_pillars").
- Công thức toán trong bulletPoints, highlightCards, callout và interactiveQuestion đặt trong $...$; trường mathFormula ghi biểu thức LaTeX thuần nổi bật (không kèm dấu $).
- Nếu layout = "quiz" (hoặc slide trò chơi / kiểm tra nhanh), BẮT BUỘC đặt visualStyle="quiz_arena" và có interactiveQuestion đủ 4 lựa chọn A/B/C/D, correctIndex (0..3) và explanation ngắn gọn.

${SLIDE_JSON_CONCISENESS_RULES}`;

    const arr = await generateJsonResilient<Array<Partial<SlideItem>>>(
      ai,
      {
        contents: chunkPrompt,
        config: {
          systemInstruction: buildMasterSystemInstruction(
            `Thiết kế từng nhóm slide bài giảng PowerPoint (.pptx) đẳng cấp như Canva/Keynote: bố cục đa dạng, thẻ infographic sinh động (highlightCards), hình minh họa Toán học & bản đồ hành trình (visualSpec), câu hỏi tương tác 2 chiều giàu cảm hứng cho học sinh THPT, chuẩn GDPT 2018 và chính xác 100% LaTeX. Trả về JSON array thuần đúng schema.`,
            'teacher',
            { compactForJson: true }
          ),
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: SLIDE_ITEM_SCHEMA,
          },
        },
      },
      {
        fallback: [],
        maxFieldLen: 5000,
        salvageArray: true,
      }
    );

    const normalized = subChunk.map((spec, idx) => {
      const candidate = arr.find((x) => Number(x?.slideNumber) === spec.slideNumber) || arr[idx];
      if (!candidate) {
        return buildFallbackSlides([spec])[0];
      }
      return normalizeSlideItem(candidate, spec.slideNumber);
    });

    return normalized;
  };

  let slides: SlideItem[];
  try {
    slides = await runSubChunk(safeChunk, true);
  } catch {
    if (safeChunk.length > 2) {
      const mid = Math.ceil(safeChunk.length / 2);
      const firstHalf = await runSubChunk(safeChunk.slice(0, mid), false).catch(() =>
        buildFallbackSlides(safeChunk.slice(0, mid))
      );
      const secondHalf = await runSubChunk(safeChunk.slice(mid), false).catch(() =>
        buildFallbackSlides(safeChunk.slice(mid))
      );
      slides = [...firstHalf, ...secondHalf];
    } else {
      slides = await runSubChunk(safeChunk, false).catch(() => buildFallbackSlides(safeChunk));
    }
  }

  // Anti-sparse quality guard: if any slide came back thin (<2 bullets & no cards), auto-enrich once!
  const sparseIndexes = slides
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => isSparseSlide(s));

  if (sparseIndexes.length > 0 && sparseIndexes.length <= 2) {
    await Promise.all(
      sparseIndexes.map(async ({ s, idx }) => {
        try {
          const enriched = await enrichSingleSlideAI({
            slide: s,
            topic: params.topic,
            grade: params.grade,
            extraNotes: params.extraNotes,
            goal: 'auto',
          });
          slides[idx] = enriched;
        } catch {
          // keep fallback enriched slide
        }
      })
    );
  }

  return slides;
}

export async function enrichSingleSlideAI(params: {
  slide: SlideItem;
  topic: string;
  grade: GradeLevel;
  extraNotes?: string;
  goal?: 'auto' | 'more_visual' | 'gamify' | 'add_example' | 'simulation';
  teacherInstruction?: string;
  preferredVisualKind?:
    | 'auto'
    | 'coordinate_graph'
    | 'geometry_2d'
    | 'geometry_3d'
    | 'roadmap_stages'
    | 'flow_diagram'
    | 'mind_map'
    | 'number_line';
  prevSlideTitle?: string;
  nextSlideTitle?: string;
}): Promise<SlideItem> {
  const ai = getClient();
  const goalInstructions: Record<NonNullable<typeof params.goal>, string> = {
    auto: 'Làm giàu toàn diện ĐÚNG THEO NỘI DUNG SẴN CÓ TRÊN SLIDE: giữ trọn ý tưởng chính từ tiêu đề, highlightCards, callout và ghi chú GV; nâng cấp thành slide trực quan sâu sắc, giàu tính sư phạm gồm 3–4 thẻ highlightCards rõ nét theo tiến trình tư duy học sinh (từ trực quan/tình huống → mô hình toán học → nhận xét/công thức chốt), 3–4 bulletPoints cô đọng, 1 callout đặt câu hỏi dự đoán/phản biện, mathFormula chuẩn LaTeX, và 1 hình minh họa/mô phỏng visualSpec sát thực tế nhất.',
    more_visual:
      'Ưu tiên tối đa tính trực quan hóa theo đúng bài toán trên slide: thiết kế visualSpec cụ thể có số liệu/hàm số/điểm đặc biệt rõ ràng (coordinate_graph cho quỹ đạo/tối ưu/hàm số, geometry_2d/geometry_3d cho hình học, flow_diagram/roadmap_stages cho quy trình giải, mind_map cho hệ thống hóa) đi kèm 3 thẻ highlightCards hướng dẫn học sinh quan sát từng bước trên hình.',
    gamify:
      'Biến chính nội dung trên slide này thành hoạt động trò chơi / thử thách tương tác gắn sát kiến thức bài học (nếu là tình huống/lộ trình thì dùng visualStyle="story_journey" với 4 cửa ải dẫn học sinh khám phá lời giải + roadmap_stages; nếu là câu hỏi dự đoán/luyện tập thì dùng visualStyle="quiz_arena" với interactiveQuestion 4 đáp án A/B/C/D hấp dẫn kèm lời giải chi tiết).',
    add_example:
      'Chuyển chính ý tưởng/bài toán đang nhắc đến trên slide thành 1 VÍ DỤ THỰC TẾ CỤ THỂ có số liệu đẹp, giải từng bước trực quan (visualStyle="step_solution" hoặc "split_visual" nếu có đồ thị/hình minh họa): nêu rõ đề bài cụ thể, 3–4 thẻ highlightCards tương ứng từng bước giải (Đặt ẩn & điều kiện → Thiết lập hàm số/mô hình → Tìm giá trị đặc biệt/tính toán → Kết luận thực tế), mathFormula chốt và callout cảnh báo sai lầm thường gặp.',
    simulation:
      'Tạo MÔ HÌNH MÔ PHỎNG TƯƠNG TÁC CỤ THỂ sát 100% nội dung slide (bắt buộc visualStyle="split_visual" và có visualSpec chi tiết). Với bài toán thực tế hàm bậc hai/quỹ đạo quả bóng/ném xiên/doanh thu/lợi nhuận/tối ưu: bắt buộc dùng kind="coordinate_graph", đặt curve có biểu thức parse được bằng JS/evalMathExpr (chỉ dùng biến x, toán tử + - * / ^, ví dụ "-0.05*x^2 + x + 1.5" hoặc "-2*x^2 + 40*x - 100"), đặt xRange và yRange vừa khít vùng thực tế (x >= 0 nếu là khoảng cách/thời gian/giá bán), ghi rõ ít nhất 1–2 points quan trọng như đỉnh cực đại I(x; y) hoặc giao điểm trục tung, và viết 3–4 highlightCards ngắn hướng dẫn học sinh bấm "Chạy" quan sát vật thể chuyển động từng bước.',
  };

  const visualKindInstructions: Record<NonNullable<typeof params.preferredVisualKind>, string> = {
    auto: 'Tự chọn visualSpec.kind phù hợp nhất với bài toán trên slide (ưu tiên coordinate_graph nếu có hàm số, parabol, quỹ đạo, chuyển động, tối ưu, doanh thu, cực trị; flow_diagram/roadmap_stages nếu là quy trình/hành trình; geometry_2d/3d nếu là hình học).',
    coordinate_graph:
      'BẮT BUỘC đặt visualSpec.kind = "coordinate_graph". Cung cấp curves[0].expr là biểu thức hàm số tường minh chỉ theo biến x, dùng dấu * cho phép nhân và ^ cho lũy thừa (ví dụ: "-0.05*x^2 + x + 1.5" hoặc "-2*x^2 + 40*x - 100"), đặt xRange/yRange hợp lý chứa trọn đỉnh và miền xét, và liệt kê các điểm đặc biệt trong points (ví dụ đỉnh I, giao điểm). Đặt visualStyle = "split_visual" để hiện trực tiếp khung mô phỏng tương tác động.',
    geometry_2d:
      'BẮT BUỘC đặt visualSpec.kind = "geometry_2d" với đầy đủ points (tọa độ số chính xác), segments/circles/rightAngles phù hợp đề bài trên slide. Đặt visualStyle = "split_visual".',
    geometry_3d:
      'BẮT BUỘC đặt visualSpec.kind = "geometry_3d" với points/segments/faces chuẩn hình không gian sát nội dung slide. Đặt visualStyle = "split_visual".',
    roadmap_stages:
      'BẮT BUỘC đặt visualSpec.kind = "roadmap_stages" với mảng steps gồm 3–5 chặng rõ ràng, ngắn gọn, có hành động cụ thể cho học sinh.',
    flow_diagram:
      'BẮT BUỘC đặt visualSpec.kind = "flow_diagram" với mảng steps gồm 3–5 bước tư duy giải quyết vấn đề từng bước một.',
    mind_map:
      'BẮT BUỘC đặt visualSpec.kind = "mind_map" với mảng steps gồm 3–5 nhánh kiến thức trọng tâm liên kết logic.',
    number_line:
      'BẮT BUỘC đặt visualSpec.kind = "number_line" với marks (các mốc nghiệm tăng dần) và signs (dấu +, - tương ứng từng khoảng).',
  };

  const goalText = goalInstructions[params.goal || 'auto'];
  const kindKey = params.preferredVisualKind || 'auto';
  const kindText = visualKindInstructions[kindKey];

  const slideContextLines: string[] = [
    `- Số slide: ${params.slide.slideNumber}`,
    `- Tiêu đề: "${params.slide.title}"`,
    `- Loại layout: "${params.slide.layout}"${params.slide.visualStyle ? ` | Kiểu hiển thị hiện tại: "${params.slide.visualStyle}"` : ''}`,
  ];
  if (params.prevSlideTitle?.trim()) {
    slideContextLines.push(`- Slide ngay trước: "${params.prevSlideTitle.trim()}"`);
  }
  if (params.nextSlideTitle?.trim()) {
    slideContextLines.push(`- Slide ngay sau: "${params.nextSlideTitle.trim()}"`);
  }
  slideContextLines.push(`- Các gạch đầu dòng hiện có: ${JSON.stringify(params.slide.bulletPoints || [])}`);
  if (Array.isArray(params.slide.highlightCards) && params.slide.highlightCards.length > 0) {
    slideContextLines.push(
      `- Các thẻ nội dung (highlightCards) HIỆN CÓ trên slide:\n${params.slide.highlightCards
        .map((c, i) => `  ${i + 1}. [${c.tag || 'THẺ'}] ${c.heading}: ${c.body}`)
        .join('\n')}`
    );
  }
  if (params.slide.callout?.trim()) {
    slideContextLines.push(`- Hộp gợi mở / ứng dụng thực tế (callout): "${params.slide.callout.trim()}"`);
  }
  if (params.slide.mathFormula?.trim()) {
    slideContextLines.push(`- Công thức toán hiện có: ${params.slide.mathFormula.trim()}`);
  }
  if (params.slide.visualSpec) {
    slideContextLines.push(
      `- Minh họa / mô phỏng hiện có: kind="${params.slide.visualSpec.kind}", caption="${params.slide.visualSpec.caption || ''}"${
        params.slide.visualSpec.curves?.length
          ? `, curves=${JSON.stringify(params.slide.visualSpec.curves)}`
          : ''
      }${
        params.slide.visualSpec.steps?.length
          ? `, steps=${JSON.stringify(params.slide.visualSpec.steps)}`
          : ''
      }`
    );
  }
  if (params.slide.interactiveQuestion?.question) {
    slideContextLines.push(
      `- Câu hỏi tương tác hiện có: "${params.slide.interactiveQuestion.question}"`
    );
  }
  if (params.slide.speakerNotes?.trim()) {
    slideContextLines.push(`- Ghi chú sư phạm của giáo viên (speakerNotes): "${params.slide.speakerNotes.trim()}"`);
  }
  if (params.extraNotes?.trim()) {
    slideContextLines.push(`- Bối cảnh chung của toàn bài giảng: ${params.extraNotes.trim().slice(0, 400)}`);
  }

  const teacherDirectiveBlock = params.teacherInstruction?.trim()
    ? `\nCHỈ ĐẠO SƯ PHẠM TRỰC TIẾP CỦA GIÁO VIÊN (ƯU TIÊN CAO NHẤT — BẮT BUỘC LÀM ĐÚNG Ý THẦY/CÔ):\n"${params.teacherInstruction.trim()}"\n`
    : '';

  const prompt = `THIẾT KẾ LẠI & NÂNG CẤP SƯ PHẠM CHO 1 SLIDE BÀI GIẢNG TOÁN LỚP ${params.grade} — CHỦ ĐỀ "${params.topic}":

TOÀN BỘ NỘI DUNG HIỆN TẠI TRÊN SLIDE (BẮT BUỘC ĐỌC KỸ TẤT CẢ CÁC TRƯỜNG ĐỂ HIỂU ĐÚNG BÀI TOÁN ĐANG NÓI GÌ):
${slideContextLines.join('\n')}
${teacherDirectiveBlock}
MỤC TIÊU NÂNG CẤP:
${goalText}

YÊU CẦU MÔ HÌNH TRỰC QUAN / MÔ PHỎNG:
${kindText}

NGUYÊN TẮC SƯ PHẠM:
- Không viết chung chung, sáo rỗng hay lặp lại tiêu đề. Phải đưa ra mô hình, số liệu hoặc bước quan sát cụ thể giúp học sinh THPT hiểu ngay bằng trực giác.
- Nếu slide gốc nhắc đến bài toán thực tế (quả bóng, quỹ đạo ném, cầu vồng/vòm cầu, tối ưu giá bán/doanh thu/diện tích, vận tốc...), hãy bám sát ĐÚNG bối cảnh đó và cụ thể hóa bằng con số đẹp, dễ tính nhẩm trên lớp.
- Nếu tạo visualSpec.kind = "coordinate_graph", đảm bảo curves[0].expr dùng cú pháp toán học hợp lệ (vd: "-0.05*x^2 + x + 1.5", không dùng LaTeX, không dùng ký hiệu ẩn phép nhân như "2x" hay "-x²").
- Viết speakerNotes ngắn gọn hướng dẫn giáo viên cách dẫn dắt học sinh tương tác từng bước với mô hình/slide này trên lớp.

${SLIDE_JSON_CONCISENESS_RULES}

Trả về ĐÚNG 1 đối tượng JSON theo schema (giữ đúng slideNumber = ${params.slide.slideNumber}).`;

  const upgraded = await generateJsonResilient<Partial<SlideItem>>(
    ai,
    {
      contents: prompt,
      config: {
        systemInstruction: buildMasterSystemInstruction(
          `Chuyên gia sư phạm Toán THPT và thiết kế bài giảng tương tác đạt giải Nhất giáo viên dạy giỏi cấp Quốc gia. Đọc sâu từng chi tiết trên slide (highlightCards, callout, speakerNotes, công thức, mô hình hiện có) và tuân thủ TUYỆT ĐỐI chỉ đạo sư phạm riêng của giáo viên để tạo ra slide có mô hình trực quan, số liệu thực tế đẹp, dẫn dắt từng bước sắc bén và công thức LaTeX chuẩn 100%. Trả về JSON đúng schema.`,
          'teacher',
          { compactForJson: true }
        ),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: SLIDE_ITEM_SCHEMA,
      },
    },
    { fallback: params.slide, maxFieldLen: 5000 }
  );

  const mergedForNorm: Partial<SlideItem> = {
    ...upgraded,
    slideNumber: params.slide.slideNumber,
  };

  // Enforce split_visual when teacher explicitly wants a simulation / interactive graph/geometry model
  if (
    (params.goal === 'simulation' ||
      kindKey === 'coordinate_graph' ||
      kindKey === 'geometry_2d' ||
      kindKey === 'geometry_3d' ||
      kindKey === 'number_line') &&
    !mergedForNorm.interactiveQuestion &&
    mergedForNorm.visualSpec
  ) {
    mergedForNorm.visualStyle = 'split_visual';
  }

  const normalized = normalizeSlideItem(mergedForNorm, params.slide.slideNumber);

  // Preserve custom uploaded image if teacher had one and didn't switch to quiz or new visualSpec
  if (params.slide.imageDataUrl && !normalized.interactiveQuestion && !normalized.visualSpec) {
    normalized.imageDataUrl = params.slide.imageDataUrl;
    normalized.imageCaption = params.slide.imageCaption;
  }

  return normalized;
}

export const KTSBG_LOCKED_TEXTBOOK = 'Kết nối tri thức với cuộc sống (KNTT)';

export const DEFAULT_KTSBG_SUPREME_ROLE = `# VAI TRÒ
Bạn là một ê-kíp làm "phim bài học" Toán THPT gồm: giáo sư Toán, giáo viên Toán hơn 20 năm đứng lớp, chuyên gia Chương trình GDPT 2018, đạo diễn điện ảnh, nhà thiết kế trò chơi và lập trình viên đồ họa web 3D.

# THÔNG TIN BÀI DẠY
- Bài: [tên bài] | Lớp: [10/11/12] | Bộ sách DUY NHẤT (cố định tuyệt đối): ${KTSBG_LOCKED_TEXTBOOK}
- Thời lượng: [45/90] phút | Số cảnh (slide): [20]
- Trình độ học sinh: [yếu / trung bình / khá giỏi]
- Phong cách phim: [trinh thám / viễn tưởng vũ trụ / sinh tồn / phiêu lưu]
- Thiết bị: [máy chiếu; học sinh có hoặc không có điện thoại]

# NHIỆM VỤ
Biến bài học thành một bộ phim tương tác, trong đó học sinh là nhân vật chính và kiến thức Toán là CHÌA KHÓA DUY NHẤT để đi tiếp. Cốt truyện phải sinh ra từ chính bản chất toán học của bài, không dán truyện vào cho có.

# CẤU TRÚC (khớp 4 hoạt động của Công văn 5512)
1. Mở đầu: cảnh gay cấn trong 60 giây đầu, đặt ra một bí ẩn mà chưa học bài này thì không giải được. Chưa nêu định nghĩa.
2. Hình thành kiến thức: mỗi khái niệm là một "hồi phim". Học sinh quan sát → dự đoán → tìm ra → chốt công thức.
3. Luyện tập: đủ 3 dạng câu hỏi (trắc nghiệm 4 phương án, Đúng/Sai, trả lời ngắn), tăng dần từ Nhận biết → Thông hiểu → Vận dụng.
4. Vận dụng: "trận cuối" giải trọn bí ẩn mở đầu.

# LUẬT GIỮ CHÂN NGƯỜI XEM
- Cuối mỗi cảnh có 1 câu bỏ lửng kéo sang cảnh sau.
- Cứ 3–5 phút có một hoạt động buộc học sinh làm thật (không ngồi nghe thụ động).
- Có ít nhất 1 "cú lật" xuất phát từ lỗi sai phổ biến của học sinh.
- Thi đua theo đội, có điểm và huy hiệu; sai vẫn được gợi ý khích lệ, không làm bẽ mặt học sinh.
- Mỗi cảnh tối đa 6 dòng chữ ngắn (lời dẫn để riêng).

# YÊU CẦU KỸ THUẬT
- 1 file HTML duy nhất, tỷ lệ 16:9, nền tối điện ảnh, chạy trên máy tính trường bằng trình duyệt thường (không dùng khung trống hay viết "tương tự như trên").
- Công thức Toán dùng LaTeX (MathJax).
- Có ít nhất 1 mô hình 3D hoặc đồ thị động cho học sinh tự kéo, xoay, chỉnh thông số.
- Âm thanh hiệu ứng bằng Web Audio (có nút tắt).
- Phím mũi tên chuyển cảnh, lời giải hiện từng bước, có đồng hồ đếm ngược, có nút "bỏ qua hiệu ứng".

# KỶ LUẬT CHÍNH XÁC
- Tự tính lại độc lập 100% mọi đáp án trước khi giao.
- Không bịa định lý hay số liệu thực tế; chi tiết hư cấu phải ghi rõ.
- Nêu rõ Yêu cầu cần đạt và năng lực toán học của bài.

# CÁCH LÀM (2 bước)
- Bước 1: Chỉ trình bày kịch bản phân cảnh dạng bảng gồm 7 cột:
  | Cảnh | Thời gian | Hình ảnh | Lời dẫn của thầy/cô | Việc học sinh làm | Kiến thức | Câu bỏ lửng |
  Rồi DỪNG chờ tôi gõ "DUYỆT".
- Bước 2: Khi tôi gõ "DUYỆT", xuất sản phẩm HTML hoàn chỉnh.

# TỰ CHẤM TRƯỚC KHI GIAO
Chấm thang 10 cho 5 tiêu chí: (1) Đúng Toán, (2) Đạt YCCĐ, (3) Độ cuốn hút, (4) Mức tham gia của học sinh, (5) Chạy ổn định. Mục nào dưới 9 phải tự sửa trước khi giao.

Ngoài chế độ "phim bài học", khi thầy/cô yêu cầu chỉnh sửa/nâng cấp/chèn trực tiếp từng slide trong bài giảng đang mở, em vẫn thực thi ngay lập tức bằng action update_slide / insert_slide_after / update_config và thiết kế mô phỏng động chính xác tuyệt đối.`;

export interface KtsbgMovieBrief {
  textbook?: string;
  durationMinutes?: number;
  sceneCount?: number;
  studentLevel?: string;
  style?: string;
  devices?: string;
}

const KTSBG_CHAT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reply: { type: Type.STRING },
    action: { type: Type.STRING }, // 'chat' | 'update_slide' | 'insert_slide_after' | 'update_config' | 'storyboard' | 'build_movie_html'
    targetSlideNumber: { type: Type.INTEGER },
    summaryBadge: { type: Type.STRING },
    suggestedFollowUps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    configUpdates: {
      type: Type.OBJECT,
      properties: {
        topic: { type: Type.STRING },
        grade: { type: Type.STRING },
        extraNotes: { type: Type.STRING },
      },
    },
  },
  required: ['reply', 'action'],
};

const KTSBG_SLIDE_BUILD_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    layout: { type: Type.STRING }, // 'concept' | 'worked_example' | 'roadmap' | 'highlight'
    visualStyle: { type: Type.STRING }, // 'split_visual' | 'infographic_cards' | 'step_cards'
    bulletPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    callout: { type: Type.STRING },
    mathFormula: { type: Type.STRING },
    speakerNotes: { type: Type.STRING },
    visualSpec: {
      type: Type.OBJECT,
      properties: {
        kind: { type: Type.STRING }, // 'coordinate_graph' | 'geometry_2d' | 'geometry_3d' | 'number_line' | 'flow_diagram'
        caption: { type: Type.STRING },
        xRange: { type: Type.ARRAY, items: { type: Type.NUMBER } },
        yRange: { type: Type.ARRAY, items: { type: Type.NUMBER } },
        curves: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              expr: { type: Type.STRING },
              label: { type: Type.STRING },
              color: { type: Type.STRING },
            },
            required: ['expr'],
          },
        },
        points: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              x: { type: Type.NUMBER },
              y: { type: Type.NUMBER },
              z: { type: Type.NUMBER },
            },
            required: ['label', 'x', 'y'],
          },
        },
        segments: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              from: { type: Type.STRING },
              to: { type: Type.STRING },
              dashed: { type: Type.BOOLEAN },
            },
            required: ['from', 'to'],
          },
        },
        steps: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              detail: { type: Type.STRING },
            },
            required: ['title', 'detail'],
          },
        },
      },
      required: ['kind', 'caption'],
    },
  },
  required: ['title', 'layout', 'bulletPoints', 'mathFormula', 'speakerNotes', 'visualSpec'],
};

export interface KtsbgAttachmentInput {
  name: string;
  mimeType: string;
  dataBase64?: string;
  extractedText?: string;
}

export interface KtsbgChatMessageInput {
  role: 'user' | 'assistant';
  content: string;
}

export interface KtsbgChatResult {
  reply: string;
  action:
    | 'chat'
    | 'update_slide'
    | 'insert_slide_after'
    | 'update_config'
    | 'storyboard'
    | 'build_movie_html';
  targetSlideNumber?: number;
  summaryBadge?: string;
  suggestedFollowUps: string[];
  slide?: SlideItem;
  configUpdates?: {
    topic?: string;
    grade?: GradeLevel;
    extraNotes?: string;
  };
  movieHtml?: string;
  movieTitle?: string;
  movieSceneCount?: number;
  selfScores?: MovieSelfScore[];
  modelUsed: string;
}

export async function runKtsbgArchitectChatAI(params: {
  message: string;
  history?: KtsbgChatMessageInput[];
  supremeDirective?: string;
  topic?: string;
  grade?: GradeLevel;
  extraNotes?: string;
  movieBrief?: KtsbgMovieBrief;
  knttReferenceText?: string;
  attachments?: KtsbgAttachmentInput[];
  deckSummary?: {
    subtitle?: string;
    totalSlides: number;
    outline: Array<{ slideNumber: number; title: string; layout: string; hasVisual?: boolean }>;
  };
  activeSlide?: SlideItem | null;
}): Promise<KtsbgChatResult> {
  const ai = getClient();
  const safeGrade = (params.grade || '12') as GradeLevel;
  const activeSlide = params.activeSlide || null;

  const supremeText = params.supremeDirective?.trim()
    ? params.supremeDirective.trim().slice(0, 4500)
    : DEFAULT_KTSBG_SUPREME_ROLE;

  // Fast-path Bước 2: Khi thầy/cô gõ "DUYỆT" sau khi đã có kịch bản phân cảnh
  const trimmedMsg = params.message.trim();
  const isApproveCommand =
    /^(duyệt|duyet|ok\s*duyệt|đồng\s*ý\s*duyệt|duyệt\s*kịch\s*bản|xuất\s*phim\s*html|xuất\s*html)[!.\s]*$/i.test(
      trimmedMsg
    );
  const lastStoryboardMsg = [...(params.history || [])]
    .reverse()
    .find(
      (m) =>
        m.role === 'assistant' &&
        (/\| *Cảnh *\|/i.test(m.content) || /bước 1/i.test(m.content) || /kịch bản phân cảnh/i.test(m.content))
    );

  if (isApproveCommand && lastStoryboardMsg) {
    const movie = await buildKtsbgMovieHtmlAI({
      topic: params.topic?.trim() || activeSlide?.title || `Phim bài học Toán ${safeGrade}`,
      grade: safeGrade,
      movieBrief: {
        ...(params.movieBrief || {}),
        textbook: KTSBG_LOCKED_TEXTBOOK,
      },
      storyboardContext: lastStoryboardMsg.content,
      knttReferenceText: params.knttReferenceText,
      extraNotes: params.extraNotes,
      supremeDirective: supremeText,
    });
    const scoreRows = movie.selfScores
      .map((s) => `| ${s.label} | **${s.score}/10** | ${s.note} |`)
      .join('\n');
    return {
      reply: `Em đã nhận lệnh **DUYỆT** và hoàn tất **Bước 2**! Bộ phim bài học **"${movie.title}"** (${movie.sceneCount} cảnh, chuẩn SGK **${KTSBG_LOCKED_TEXTBOOK}**, tỷ lệ 16:9 nền tối điện ảnh, đầy đủ MathJax, Web Audio có nút tắt, mô hình tương tác kéo/xoay, 3 dạng câu hỏi, thi đua đội, đồng hồ đếm ngược, phím mũi tên và nút bỏ qua hiệu ứng) đã sẵn sàng.\n\n**Bảng tự chấm trước khi giao:**\n| Tiêu chí | Điểm | Ghi chú |\n| --- | --- | --- |\n${scoreRows}\n\nThầy/cô bấm **Xem thử Phim 16:9** để trình chiếu ngay hoặc **Tải file HTML (.html)** về chạy trên máy tính trường nhé!`,
      action: 'build_movie_html',
      summaryBadge: `Đã xuất Phim HTML · ${movie.sceneCount} cảnh`,
      suggestedFollowUps: ['Tăng thêm độ khó phần Vận dụng', 'Đổi phong cách phim sang viễn tưởng'],
      movieHtml: movie.html,
      movieTitle: movie.title,
      movieSceneCount: movie.sceneCount,
      selfScores: movie.selfScores,
      modelUsed: movie.modelUsed,
    };
  }

  const knttRefClean = params.knttReferenceText?.trim()
    ? params.knttReferenceText.trim().slice(0, 12000)
    : '';
  const validAttachments = (params.attachments || []).slice(0, 4);
  const attachmentTextBlock = validAttachments
    .filter((a) => a.extractedText && a.extractedText.trim())
    .map(
      (a, idx) =>
        `--- TỆP ĐÍNH KÈM ${idx + 1}: ${a.name} ---\n${a.extractedText!.trim().slice(0, 6000)}`
    )
    .join('\n\n');
  const attachmentBinaryParts = validAttachments
    .filter((a) => a.dataBase64 && a.mimeType)
    .map((a) => ({
      inlineData: {
        mimeType: a.mimeType,
        data: a.dataBase64!,
      },
    }));
  const attachmentNamesSummary = validAttachments.length
    ? `\nTỆP/HÌNH ẢNH THẦY/CÔ VỪA ĐÍNH KÈM (${validAttachments.length} tệp): ${validAttachments.map((a) => `"${a.name}"`).join(', ')}. Hãy đọc kỹ toàn bộ nội dung hình ảnh/tệp đính kèm này trước khi trả lời hoặc thiết kế mô phỏng!`
    : '';
  const knttRefBlock = [
    knttRefClean
      ? `\nTRÍCH ĐOẠN SÁCH GIÁO KHOA KNTT DO THẦY/CÔ ĐÃ NẠP (BÁM SÁT ĐỊNH NGHĨA, KÝ HIỆU, VÍ DỤ, BÀI TẬP TRONG ĐÂY):\n"""\n${knttRefClean}\n"""`
      : '',
    attachmentTextBlock
      ? `\nNỘI DUNG VĂN BẢN TRÍCH TỪ TỆP ĐÍNH KÈM CỦA THẦY/CÔ:\n"""\n${attachmentTextBlock.slice(0, 12000)}\n"""`
      : '',
    attachmentNamesSummary,
  ]
    .filter(Boolean)
    .join('\n');

  const brief = params.movieBrief;
  const briefLine = brief
    ? `\nHỒ SƠ "PHIM BÀI HỌC" ĐANG CẤU HÌNH:
- Bài: "${params.topic || activeSlide?.title || 'Chưa nhập'}" | Lớp: ${safeGrade} | Bộ sách DUY NHẤT: "${KTSBG_LOCKED_TEXTBOOK}"
- Thời lượng: ${brief.durationMinutes || 45} phút | Số cảnh: ${brief.sceneCount || 12} cảnh
- Trình độ học sinh: ${brief.studentLevel || 'trung bình'} | Phong cách phim: ${brief.style || 'trinh thám'}
- Thiết bị: ${brief.devices || 'máy chiếu; học sinh không cần điện thoại'}`
    : '';

  const deckContextBlock = params.deckSummary
    ? `TỔNG QUAN BỘ SLIDE HIỆN TẠI (${params.deckSummary.totalSlides} slide):
- Chủ đề: "${params.topic || ''}" | Khối: Toán ${safeGrade}
${params.deckSummary.subtitle ? `- Phụ đề: "${params.deckSummary.subtitle}"` : ''}
- Danh sách slide:
${params.deckSummary.outline
  .slice(0, 50)
  .map((s) => `  + Slide ${s.slideNumber} [${s.layout}${s.hasVisual ? ' · có mô hình' : ''}]: "${s.title}"`)
  .join('\n')}`
    : `CHƯA TẠO BỘ SLIDE (Đang ở màn hình cấu hình ban đầu):
- Chủ đề dự kiến: "${params.topic || 'Chưa nhập'}" | Khối: Toán ${safeGrade}
${params.extraNotes?.trim() ? `- Ghi chú yêu cầu hiện tại: "${params.extraNotes.trim().slice(0, 600)}"` : ''}`;

  const activeSlideBlock = activeSlide
    ? `\nSLIDE ĐANG MỞ (Slide ${activeSlide.slideNumber}):
- Tiêu đề: "${activeSlide.title}"
- Layout: "${activeSlide.layout}" | Kiểu hiển thị: "${activeSlide.visualStyle || 'mặc định'}"
- BulletPoints: ${JSON.stringify(activeSlide.bulletPoints || [])}
${
  activeSlide.highlightCards?.length
    ? `- HighlightCards:\n${activeSlide.highlightCards
        .map((c, i) => `  ${i + 1}. [${c.tag || 'THẺ'}] ${c.heading}: ${c.body}`)
        .join('\n')}`
    : ''
}
${activeSlide.callout ? `- Callout: "${activeSlide.callout}"` : ''}
${activeSlide.mathFormula ? `- MathFormula: "${activeSlide.mathFormula}"` : ''}
${activeSlide.visualSpec ? `- VisualSpec hiện có: ${JSON.stringify(activeSlide.visualSpec)}` : '- VisualSpec hiện có: CHƯA CÓ (nếu phù hợp hãy thiết kế mới!)'}
${activeSlide.interactiveQuestion ? `- Câu hỏi tương tác hiện có: ${JSON.stringify(activeSlide.interactiveQuestion)}` : ''}
${activeSlide.speakerNotes ? `- Ghi chú GV (speakerNotes): "${activeSlide.speakerNotes}"` : ''}`
    : '';

  const historyLines = (params.history || [])
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'THẦY/CÔ' : 'KTSBG'}: ${m.content.slice(0, 800)}`)
    .join('\n\n');

  const prompt = `${deckContextBlock}${briefLine}${knttRefBlock}${activeSlideBlock}

${historyLines ? `LỊCH SỬ TRAO ĐỔI GẦN ĐÂY:\n${historyLines}\n` : ''}
YÊU CẦU MỚI NHẤT CỦA THẦY/CÔ:
"${params.message.trim().slice(0, 2000)}"

HƯỚNG DẪN CHỌN ACTION CHÍNH XÁC (QUAN TRỌNG):
1. Chọn action = "storyboard" khi thầy/cô yêu cầu làm "phim bài học", "kịch bản phân cảnh", "bước 1", "kịch bản 4 hoạt động 5512", hoặc biến cả bài học thành bộ phim tương tác HTML 16:9. Khi đó trong "reply", BẮT BUỘC:
   - Nêu ngắn gọn: **Bí ẩn mở đầu (lưu ý chi tiết hư cấu)**, **Yêu cầu cần đạt** và **Năng lực toán học**.
   - Trình bày **Kịch bản phân cảnh dạng bảng Markdown đầy đủ 7 cột**:
     | Cảnh | Thời gian | Hình ảnh | Lời dẫn của thầy/cô | Việc học sinh làm | Kiến thức | Câu bỏ lửng |
     đủ số cảnh (10–20 cảnh khớp 4 hoạt động CV 5512, có ít nhất 1 cú lật từ lỗi sai phổ biến, đủ 3 dạng câu hỏi ở phần Luyện tập, và trận cuối Vận dụng giải bí ẩn mở đầu).
   - Kèm **Bảng tự chấm thang 10** (Đúng Toán, Đạt YCCĐ, Độ cuốn hút, Mức tham gia HS, Chạy ổn định — tất cả ≥ 9/10).
   - KẾT THÚC bằng câu: *"Em đã dừng ở Bước 1 — thầy/cô kiểm tra kịch bản và bấm **DUYỆT & Xuất Phim HTML** (hoặc gõ **DUYỆT**) để em xuất file HTML hoàn chỉnh nhé!"*
2. Chọn action = "update_slide" khi thầy/cô yêu cầu sửa, làm lại, nâng cấp, thêm mô phỏng động, thêm đồ thị/hình học, đổi ví dụ, thêm trò chơi hoặc sửa công thức trên slide hiện tại (hoặc 1 slide số N thầy/cô nêu rõ). Khi đó BẮT BUỘC điền đầy đủ trường "slide" và "targetSlideNumber".
3. Chọn action = "insert_slide_after" khi thầy/cô yêu cầu THÊM / CHÈN 1 slide mới (ví dụ "thêm slide mô phỏng sau slide 2", "tạo thêm 1 slide trò chơi"). Điền đầy đủ "slide" và "targetSlideNumber".
4. Chọn action = "update_config" khi chưa tạo slide và thầy/cô nhờ gợi ý/sửa chủ đề, khối lớp hoặc bản yêu cầu thiết kế bài giảng (điền "configUpdates").
5. Chọn action = "chat" khi thầy/cô chỉ hỏi ý tưởng, trao đổi sư phạm, nhờ giải thích toán học, hoặc hỏi KTSBG làm được gì.

QUY TẮC MÔ PHỎNG ĐỘNG HÌNH HỌC & HIỆN TƯỢNG TỰ NHIÊN TRONG visualSpec:
- coordinate_graph: Dành cho parabol, quỹ đạo quả bóng/ném xiên, vòi phun nước, vòm cầu, dao động/sóng lượng giác, tối ưu doanh thu/lợi nhuận/diện tích, cực trị đạo hàm.
  * curves[0].expr BẮT BUỘC là biểu thức toán thuần theo biến x dùng * cho phép nhân và ^ cho lũy thừa (ví dụ: "-0.05*x^2 + x + 1.5", "2*sin(x) + 1", "-2*x^2 + 40*x - 100", "x^3 - 3*x"). TUYỆT ĐỐI KHÔNG dùng LaTeX, dấu chấm phẩy hay viết tắt "2x".
  * Đặt xRange, yRange bao trọn miền thực tế và đỉnh/cực trị.
  * Ghi points gồm các điểm quan trọng (ví dụ đỉnh I, giao điểm trục tung, điểm cực trị) với tọa độ chính xác đã tự tính kiểm chứng.
  * Với bài toán thực tế/chuyển động/quả bóng/doanh thu, đặt visualStyle = "split_visual" và viết caption nhắc rõ bối cảnh thực tế (vd: "Mô phỏng quỹ đạo quả bóng $h(x) = -0.05x^2 + x + 1.5$...") để khung mô phỏng tự bật hoạt ảnh vật thể bay, vệt quỹ đạo và nút "Tới đỉnh cực đại"!
- geometry_2d: Dành cho hình học phẳng (tam giác, đường tròn, tứ giác, tiếp tuyến, phép quay, vị tự). Cung cấp points (tọa độ số chính xác), segments, circles, rightAngles, angles. Đặt visualStyle = "split_visual".
- geometry_3d: Dành cho hình chóp, lăng trụ, lập phương, hình nón/trụ/cầu, thiết diện không gian 3D xoay 360°. Cung cấp points, segments (dùng dashed: true cho cạnh khuất), faces. Đặt visualStyle = "split_visual".
- number_line: Dành cho xét dấu tam thức/đạo hàm với marks và signs.
- flow_diagram / roadmap_stages / mind_map: Dành cho sơ đồ bước giải, hành trình khám phá/trò chơi, hoặc sơ đồ tư duy với mảng steps gồm 3–5 bước súc tích, cụ thể.

${SLIDE_JSON_CONCISENESS_RULES}

ĐẦU RA:
- "reply": Phản hồi bằng tiếng Việt ân cần, sắc bén, xưng "em" gọi "thầy/cô", nêu rõ đã hiểu ý đồ sư phạm nào, đã kiểm chứng số liệu/tọa độ toán học nào và đã thực thi gì (dùng LaTeX $...$ chuẩn).
- "summaryBadge": Nhãn ngắn gọn 3–6 từ nếu có hành động (vd: "Đã thêm mô phỏng quỹ đạo bóng").
- "suggestedFollowUps": 2–3 gợi ý bước tinh chỉnh tiếp theo thật cụ thể, ngắn gọn (dưới 12 từ mỗi gợi ý).`;

  const systemInstruction = `${supremeText}

QUY ĐỊNH BỘ SÁCH CỐ ĐỊNH TUYỆT ĐỐI (GHI NHỚ VĨNH VIỄN):
- KTSBG chỉ sử dụng DUY NHẤT 1 bộ sách giáo khoa: **${KTSBG_LOCKED_TEXTBOOK}** (Chương trình GDPT 2018).
- TUYỆT ĐỐI bám sát đúng thứ tự chương/bài, định nghĩa, ký hiệu toán học, thuật ngữ và cách trình bày của **KNTT**. Không dùng cấu trúc hay thuật ngữ riêng của Chân trời sáng tạo hoặc Cánh diều.
- Nếu thầy/cô đã nạp trích đoạn SGK KNTT ở trên, ưu tiên tuyệt đối số liệu, định nghĩa và ví dụ từ trích đoạn đó.

BỘ NGUYÊN TẮC HỆ THỐNG BẮT BUỘC:
- Trả về DUY NHẤT 1 đối tượng JSON hợp lệ theo schema.
- TUYỆT ĐỐI KHÔNG chèn HTML, SVG, CSS, JS, Base64 vào bất kỳ trường JSON nào.
- Mọi công thức toán hiển thị trong reply, title, bulletPoints, highlightCards, callout, mathFormula, speakerNotes phải dùng LaTeX chuẩn đặt trong $...$ (trừ curves[].expr phải là biểu thức số học thuần biến x).
- Trung thực về mặt toán học: tự kiểm tra lại tọa độ đỉnh $(-\\frac{b}{2a}; -\\frac{\\Delta}{4a})$, đạo hàm, nghiệm, phương trình trước khi xuất ra.`;

  const isVercelEnv = Boolean(process.env.VERCEL);
  const ktsbgCooldownForError = (model: string, err: unknown) => {
    const errMsg = getRawErrorText(err);
    if (/limit:\s*0|per day|requests per day|tokens per day/i.test(errMsg)) {
      modelOverloadedUntil[model] = Date.now() + 6 * 60 * 60 * 1000;
    } else if (/429|quota|503|unavailable|overloaded|high demand|timeout/i.test(errMsg)) {
      if (model !== FALLBACK_MODEL) {
        modelOverloadedUntil[model] = Date.now() + 30_000;
      }
    }
  };

  // Prefer PRIMARY_MODEL only when healthy; otherwise go straight to fast, high-quota FALLBACK_MODEL
  // with retries + jittered backoff, then gemini-helium (MINIMAL thinking) as safety net.
  // Note: gemini-4-neon has limit: 0 on free-tier keys and caused immediate 429 failures.
  const candidateModels: Array<{
    model: string;
    thinking: ThinkingLevel | null;
    timeoutMs: number;
    delayBeforeMs?: number;
  }> = isVercelEnv
    ? [
        { model: PRIMARY_MODEL, thinking: ThinkingLevel.LOW, timeoutMs: 11_000 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 11_000 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 11_000, delayBeforeMs: 700 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 11_000, delayBeforeMs: 1_500 },
        { model: 'gemini-helium', thinking: ThinkingLevel.MINIMAL, timeoutMs: 16_000 },
      ]
    : [
        { model: PRIMARY_MODEL, thinking: ThinkingLevel.LOW, timeoutMs: 16_000 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 14_000 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 14_000, delayBeforeMs: 700 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 14_000, delayBeforeMs: 1_500 },
        { model: 'gemini-helium', thinking: ThinkingLevel.MINIMAL, timeoutMs: 22_000 },
      ];

  type KtsbgRawPayload = Partial<{
    reply: string;
    action: string;
    targetSlideNumber: number;
    summaryBadge: string;
    suggestedFollowUps: string[];
    slide: Partial<SlideItem>;
    configUpdates: { topic?: string; grade?: string; extraNotes?: string };
  }>;

  let parsed: KtsbgRawPayload | null = null;
  let modelUsed = FALLBACK_MODEL;
  let lastError: unknown = null;

  const deadline = Date.now() + (isVercelEnv ? 52_000 : 95_000);

  for (const cand of candidateModels) {
    if (Date.now() >= deadline - 4_000) break;
    if (isModelInCooldown(cand.model) && cand.model !== FALLBACK_MODEL) continue;
    if (cand.delayBeforeMs) {
      await new Promise((r) => setTimeout(r, cand.delayBeforeMs));
    }
    try {
      const remainingMs = Math.max(6_000, Math.min(cand.timeoutMs, deadline - Date.now() - 2_000));
      const config: Record<string, unknown> = {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: KTSBG_CHAT_SCHEMA,
        maxOutputTokens: 2800,
      };
      if (cand.thinking) {
        config.thinkingConfig = { thinkingLevel: cand.thinking };
      }
      const stage1Contents =
        attachmentBinaryParts.length > 0
          ? [{ role: 'user', parts: [...attachmentBinaryParts, { text: prompt }] }]
          : prompt;
      const response = await withAttemptTimeout(
        ai.models.generateContent({
          model: cand.model,
          contents: stage1Contents,
          config,
        }),
        remainingMs
      );
      const rawText = (response.text || '').trim();
      if (!rawText) {
        throw new Error('EMPTY_KTSBG_RESPONSE');
      }
      const candidate = parseJsonResponse<KtsbgRawPayload>(rawText, {});
      if (candidate && typeof candidate.reply === 'string' && candidate.reply.trim()) {
        parsed = candidate;
        modelUsed = cand.model;
        clearModelOverloaded(cand.model);
        break;
      }
    } catch (err) {
      lastError = err;
      ktsbgCooldownForError(cand.model, err);
    }
  }

  if (!parsed || !parsed.reply?.trim()) {
    throw new Error(formatFriendlyGeminiError(lastError));
  }

  const allowedActions = new Set([
    'chat',
    'update_slide',
    'insert_slide_after',
    'update_config',
    'storyboard',
    'build_movie_html',
  ]);
  let safeAction = (allowedActions.has(String(parsed.action))
    ? parsed.action
    : 'chat') as KtsbgChatResult['action'];

  // If the model answered with a storyboard table in text, force storyboard action so UI shows the "DUYỆT" button
  if (
    safeAction === 'chat' &&
    /\| *Cảnh *\|/i.test(parsed.reply || '') &&
    /câu bỏ lửng/i.test(parsed.reply || '')
  ) {
    safeAction = 'storyboard';
  }

  const maxAllowedSlide = Math.max(50, params.deckSummary?.totalSlides || 50);
  const rawTargetNum = Number(parsed.targetSlideNumber);
  const fallbackSlideNumber =
    Number.isFinite(rawTargetNum) && rawTargetNum >= 0 && rawTargetNum <= maxAllowedSlide
      ? Math.round(rawTargetNum)
      : activeSlide?.slideNumber || 1;

  // Two-stage KTSBG execution: the first call stays ultra-fast and compact, and whenever an
  // edit/insert/model is requested we generate the complete slide + mandatory visualSpec here
  // using the tight KTSBG_SLIDE_BUILD_SCHEMA so flash-lite NEVER skips visualSpec or stalls.
  let rawSlideCandidate: Partial<SlideItem> | undefined = parsed.slide;
  const userAskedForSlideEdit =
    /mô\s*hình|mô\s*phỏng|đồ\s*thị|parabol|quỹ\s*đạo|ném\s*bóng|vòi\s*nước|sửa\s*slide|chỉnh\s*slide|nâng\s*cấp\s*slide|thiết\s*kế\s*lại|thêm\s*hình|hình\s*3d|thêm\s*slide|chèn\s*slide/i.test(
      trimmedMsg
    );
  const replyPromisesEdit = /đã\s*(thiết\s*kế|cập\s*nhật|nâng\s*cấp|chỉnh\s*sửa|thêm|chèn|vẽ)/i.test(
    parsed.reply || ''
  );
  if (
    !rawSlideCandidate &&
    (safeAction === 'update_slide' ||
      safeAction === 'insert_slide_after' ||
      (safeAction === 'chat' && activeSlide && userAskedForSlideEdit && replyPromisesEdit))
  ) {
    if (safeAction === 'chat') {
      safeAction = 'update_slide';
    }
    const targetNo = Math.max(1, fallbackSlideNumber);
    const slideRecoveryPrompt = `Bạn là KTSBG. Hãy xuất DUY NHẤT 1 đối tượng JSON của 1 slide hoàn chỉnh cho Slide ${targetNo} (Toán ${safeGrade}, bộ sách DUY NHẤT: ${KTSBG_LOCKED_TEXTBOOK}).
${activeSlide ? `SLIDE GỐC: "${activeSlide.title}" | Nội dung: ${JSON.stringify(activeSlide.bulletPoints || [])}` : `Chủ đề bài: "${params.topic || ''}"`}
YÊU CẦU CỦA THẦY/CÔ: "${trimmedMsg}"
TÓM TẮT KẾ HOẠCH VỪA NÊU: "${(parsed.reply || '').slice(0, 600)}"

QUY TẮC BẮT BUỘC:
- PHẢI điền ĐẦY ĐỦ trường "visualSpec" (tuyệt đối không bỏ trống!).
- Nếu là mô hình quỹ đạo/ném bóng/parabol/hàm bậc hai/đồ thị/doanh thu/sóng lượng giác:
  * layout = "concept", visualStyle = "split_visual", visualSpec.kind = "coordinate_graph".
  * visualSpec.curves = [{ expr: biểu thức số học thuần biến x dùng * và ^, KHÔNG dùng biến t, KHÔNG dùng LaTeX (ví dụ ném bóng: "-5*x^2 + 10*x + 1.5"), label: "h(t)" }].
  * visualSpec.xRange, visualSpec.yRange bao trọn miền thực tế và đỉnh (ví dụ xRange:[0,2.5], yRange:[0,8]).
  * visualSpec.points ghi rõ đỉnh I, giao trục tung, nghiệm chạm đất với tọa độ số đã tự tính kiểm chứng chính xác 100%!
  * visualSpec.caption mô tả rõ bối cảnh thực tế (ví dụ: "Mô phỏng quỹ đạo quả bóng $h(t) = -5t^2 + 10t + 1,5$ (trục hoành $t$, trục tung $h(t)$)...").
- Nếu là hình không gian 3D: visualSpec.kind = "geometry_3d", visualStyle = "split_visual", đầy đủ points + segments (dashed:true cho cạnh khuất).
- Nếu là hình học phẳng 2D: visualSpec.kind = "geometry_2d", visualStyle = "split_visual".
- Đầy đủ title, bulletPoints (3–4 ý ngắn), highlightCards hoặc callout, mathFormula (LaTeX $...$), speakerNotes.`;

    const recoveryModels: Array<{
      model: string;
      thinking: ThinkingLevel | null;
      delayBeforeMs?: number;
    }> = [
      { model: PRIMARY_MODEL, thinking: ThinkingLevel.LOW },
      { model: FALLBACK_MODEL, thinking: null },
      { model: FALLBACK_MODEL, thinking: null, delayBeforeMs: 650 },
      { model: FALLBACK_MODEL, thinking: null, delayBeforeMs: 1_400 },
      { model: 'gemini-helium', thinking: ThinkingLevel.MINIMAL },
    ];
    for (const rc of recoveryModels) {
      if (Date.now() >= deadline - 3_000) break;
      if (isModelInCooldown(rc.model) && rc.model !== FALLBACK_MODEL) continue;
      if (rc.delayBeforeMs) {
        await new Promise((r) => setTimeout(r, rc.delayBeforeMs));
      }
      try {
        const cfg: Record<string, unknown> = {
          responseMimeType: 'application/json',
          responseSchema: KTSBG_SLIDE_BUILD_SCHEMA,
          maxOutputTokens: 4096,
        };
        if (rc.thinking) cfg.thinkingConfig = { thinkingLevel: rc.thinking };
        const stage2Contents =
          attachmentBinaryParts.length > 0
            ? [{ role: 'user', parts: [...attachmentBinaryParts, { text: slideRecoveryPrompt }] }]
            : slideRecoveryPrompt;
        const recResp = await withAttemptTimeout(
          ai.models.generateContent({ model: rc.model, contents: stage2Contents, config: cfg }),
          Math.max(6_000, Math.min(20_000, deadline - Date.now() - 1_500))
        );
        const recParsed = parseJsonResponse<Partial<SlideItem>>((recResp.text || '').trim(), {});
        if (recParsed && (recParsed.title || recParsed.visualSpec)) {
          rawSlideCandidate = recParsed;
          modelUsed = rc.model;
          clearModelOverloaded(rc.model);
          break;
        }
      } catch (recErr) {
        ktsbgCooldownForError(rc.model, recErr);
      }
    }
  }

  let normalizedSlide: SlideItem | undefined;
  if ((safeAction === 'update_slide' || safeAction === 'insert_slide_after') && rawSlideCandidate) {
    const rawSlide: Partial<SlideItem> = {
      ...rawSlideCandidate,
      slideNumber:
        safeAction === 'insert_slide_after' ? fallbackSlideNumber + 1 : Math.max(1, fallbackSlideNumber),
    };
    const kind = rawSlide.visualSpec?.kind;
    if (
      !rawSlide.interactiveQuestion &&
      (kind === 'coordinate_graph' ||
        kind === 'geometry_2d' ||
        kind === 'geometry_3d' ||
        kind === 'number_line')
    ) {
      rawSlide.visualStyle = 'split_visual';
    }
    normalizedSlide = normalizeSlideItem(rawSlide, rawSlide.slideNumber || 1);
    if (
      safeAction === 'update_slide' &&
      activeSlide &&
      activeSlide.slideNumber === normalizedSlide.slideNumber &&
      activeSlide.imageDataUrl &&
      !normalizedSlide.interactiveQuestion &&
      !normalizedSlide.visualSpec
    ) {
      normalizedSlide.imageDataUrl = activeSlide.imageDataUrl;
      normalizedSlide.imageCaption = activeSlide.imageCaption;
    }
  } else if (safeAction === 'update_slide' || safeAction === 'insert_slide_after') {
    safeAction = 'chat';
  }

  let configUpdates: KtsbgChatResult['configUpdates'];
  if (safeAction === 'update_config' && parsed.configUpdates) {
    const g = String(parsed.configUpdates.grade || '').trim();
    const safeCfgGrade = g === '10' || g === '11' || g === '12' ? (g as GradeLevel) : undefined;
    configUpdates = {
      ...(parsed.configUpdates.topic?.trim()
        ? { topic: sanitizeSlideText(parsed.configUpdates.topic, 180) }
        : {}),
      ...(safeCfgGrade ? { grade: safeCfgGrade } : {}),
      ...(parsed.configUpdates.extraNotes?.trim()
        ? { extraNotes: sanitizeSlideText(parsed.configUpdates.extraNotes, 900) }
        : {}),
    };
    if (!configUpdates.topic && !configUpdates.grade && !configUpdates.extraNotes) {
      configUpdates = undefined;
      safeAction = 'chat';
    }
  }

  const followUps = Array.isArray(parsed.suggestedFollowUps)
    ? parsed.suggestedFollowUps
        .map((s) => sanitizeSlideText(String(s ?? ''), 90))
        .filter(Boolean)
        .slice(0, 3)
    : [];

  return {
    reply: normalizeRichMathString(parsed.reply.trim()),
    action: safeAction,
    targetSlideNumber:
      safeAction === 'update_slide' || safeAction === 'insert_slide_after'
        ? fallbackSlideNumber
        : undefined,
    summaryBadge:
      parsed.summaryBadge
        ? sanitizeSlideText(parsed.summaryBadge, 64)
        : safeAction === 'storyboard'
          ? 'Bước 1 · Kịch bản phân cảnh chờ duyệt'
          : undefined,
    suggestedFollowUps:
      safeAction === 'storyboard'
        ? ['DUYỆT', 'Tăng thêm kịch tính & cú lật', 'Đổi sang bài toán thực tế khác']
        : followUps,
    slide: normalizedSlide,
    configUpdates,
    modelUsed,
  };
}

const KTSBG_MOVIE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    mysteryHook: { type: Type.STRING },
    fictionalNote: { type: Type.STRING },
    requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
    competencies: { type: Type.ARRAY, items: { type: Type.STRING } },
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          sceneNumber: { type: Type.INTEGER },
          activity: { type: Type.STRING },
          timeRange: { type: Type.STRING },
          title: { type: Type.STRING },
          lines: { type: Type.ARRAY, items: { type: Type.STRING } },
          teacherNarration: { type: Type.STRING },
          studentAction: { type: Type.STRING },
          mathKey: { type: Type.STRING },
          cliffhanger: { type: Type.STRING },
          isPlotTwist: { type: Type.BOOLEAN },
          twistLabel: { type: Type.STRING },
          badgeReward: { type: Type.STRING },
          visualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
          question: {
            type: Type.OBJECT,
            properties: {
              format: { type: Type.STRING },
              difficulty: { type: Type.STRING },
              prompt: { type: Type.STRING },
              options: { type: Type.ARRAY, items: { type: Type.STRING } },
              correctIndex: { type: Type.INTEGER },
              statements: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING },
                    isTrue: { type: Type.BOOLEAN },
                  },
                  required: ['text', 'isTrue'],
                },
              },
              shortAnswer: { type: Type.STRING },
              solutionSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
              encouragingHint: { type: Type.STRING },
              points: { type: Type.INTEGER },
            },
            required: ['format', 'prompt', 'solutionSteps'],
          },
        },
        required: ['sceneNumber', 'activity', 'timeRange', 'title', 'lines', 'teacherNarration', 'studentAction'],
      },
    },
    selfScores: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          score: { type: Type.NUMBER },
          note: { type: Type.STRING },
        },
        required: ['label', 'score', 'note'],
      },
    },
  },
  required: ['title', 'mysteryHook', 'requirements', 'competencies', 'scenes', 'selfScores'],
};

export async function buildKtsbgMovieHtmlAI(params: {
  topic: string;
  grade: GradeLevel;
  movieBrief?: KtsbgMovieBrief;
  storyboardContext?: string;
  knttReferenceText?: string;
  extraNotes?: string;
  supremeDirective?: string;
}): Promise<{
  title: string;
  html: string;
  sceneCount: number;
  selfScores: MovieSelfScore[];
  modelUsed: string;
}> {
  const ai = getClient();
  const safeGrade = (params.grade || '10') as GradeLevel;
  const textbook = KTSBG_LOCKED_TEXTBOOK;
  const durationMinutes = Number(params.movieBrief?.durationMinutes) || 45;
  const targetScenes = Math.min(20, Math.max(8, Math.round(Number(params.movieBrief?.sceneCount) || 12)));
  const studentLevel = params.movieBrief?.studentLevel?.trim() || 'trung bình';
  const style = params.movieBrief?.style?.trim() || 'trinh thám';
  const devices = params.movieBrief?.devices?.trim() || 'máy chiếu; học sinh không cần điện thoại';
  const knttRefClean = params.knttReferenceText?.trim()
    ? params.knttReferenceText.trim().slice(0, 12000)
    : '';

  const prompt = `THỰC THI BƯỚC 2: XÂY DỰNG DỮ LIỆU HOÀN CHỈNH CHO "PHIM BÀI HỌC" TOÁN ${safeGrade} TƯƠNG TÁC (16:9 NỀN TỐI ĐIỆN ẢNH):

THÔNG TIN BÀI DẠY:
- Bài: "${params.topic}"
- Lớp: ${safeGrade} | Bộ sách DUY NHẤT (cố định tuyệt đối): "${textbook}"
- Thời lượng: ${durationMinutes} phút | Số cảnh mục tiêu: ${targetScenes} cảnh (không để khung trống, không viết "tương tự như trên")
- Trình độ học sinh: ${studentLevel}
- Phong cách phim: ${style}
- Thiết bị: ${devices}
${params.extraNotes?.trim() ? `- Ghi chú thêm của thầy/cô: ${params.extraNotes.trim().slice(0, 600)}` : ''}
${
  knttRefClean
    ? `\nTRÍCH ĐOẠN SÁCH GIÁO KHOA KNTT DO THẦY/CÔ NẠP (ƯU TIÊN TUYỆT ĐỐI ĐỊNH NGHĨA, KÝ HIỆU, VÍ DỤ, BÀI TẬP TỪ ĐÂY):\n"""\n${knttRefClean}\n"""\n`
    : ''
}
${
  params.storyboardContext?.trim()
    ? `KỊCH BẢN PHÂN CẢNH ĐÃ ĐƯỢC THẦY/CÔ DUYỆT (BÁM SÁT ĐÚNG TỪNG CẢNH, MỞ ĐẦU, CÚ LẬT VÀ TRẬN CUỐI):\n${params.storyboardContext.trim().slice(0, 5000)}\n`
    : ''
}
YÊU CẦU BẮT BUỘC (KHÔNG ĐƯỢC THIẾU):
1. Đủ 4 hoạt động Công văn 5512: "Mở đầu" (1–2 cảnh gay cấn 60s chưa nêu định nghĩa), "Hình thành kiến thức" (mỗi khái niệm là 1 hồi phim quan sát → dự đoán → chốt công thức), "Luyện tập" (ĐỦ 3 dạng câu hỏi: "mcq" 4 phương án, "true_false" 4 ý a/b/c/d, "short_answer" đáp số chính xác, tăng dần Nhận biết → Thông hiểu → Vận dụng), "Vận dụng" (trận cuối giải trọn bí ẩn mở đầu).
2. Mỗi cảnh tối đa 5–6 dòng ngắn trong mảng "lines", có "teacherNarration" (lời dẫn GV), "studentAction" (việc HS làm), và "cliffhanger" (câu hỏi bỏ lửng dẫn sang cảnh sau).
3. Ít nhất 1 cảnh có isPlotTwist = true (cú lật bất ngờ từ lỗi sai phổ biến của học sinh).
4. Ít nhất 2 cảnh có visualSpec điều khiển được: BẮT BUỘC ít nhất 1 cảnh dùng kind="coordinate_graph" (biểu thức curves[0].expr thuần theo biến x dùng * và ^, vd: "-0.05*x^2 + x + 1.5", có xRange/yRange đẹp và points đỉnh cực đại) hoặc kind="geometry_3d" (tọa độ 3D points + segments có dashed:true cho cạnh khuất).
5. Tự tính lại độc lập 100% đáp án cho mọi câu hỏi, viết solutionSteps rõ từng bước, encouragingHint khích lệ không làm bẽ mặt học sinh.
6. Nêu rõ "requirements" (YCCĐ), "competencies" (năng lực toán học), "fictionalNote" (ghi rõ tình tiết hư cấu), và "selfScores" tự chấm thang 10 cho 5 tiêu chí: Đúng Toán, Đạt YCCĐ, Độ cuốn hút, Mức tham gia của học sinh, Chạy ổn định (tất cả ≥ 9/10).
7. Mọi công thức toán hiển thị dùng LaTeX chuẩn đặt trong $...$ (TRỪ curves[0].expr phải là biểu thức số học thuần biến x). Không chèn HTML/JS/CSS vào chuỗi JSON.`;

  const systemInstruction = `${params.supremeDirective?.trim() || DEFAULT_KTSBG_SUPREME_ROLE}

QUY ĐỊNH BỘ SÁCH CỐ ĐỊNH TUYỆT ĐỐI:
- Chỉ bám sát DUY NHẤT 1 bộ sách giáo khoa: **${KTSBG_LOCKED_TEXTBOOK}** (GDPT 2018). Tuyệt đối không pha trộn cấu trúc, định nghĩa hay ký hiệu của bộ sách khác.

TRẢ VỀ DUY NHẤT JSON THUẦN ĐÚNG SCHEMA. Tự kiểm chứng mọi con số, tọa độ đỉnh, phương trình và đáp án trước khi trả kết quả.`;

  const isVercelEnv = Boolean(process.env.VERCEL);
  const candidateModels: Array<{
    model: string;
    thinking: ThinkingLevel | null;
    timeoutMs: number;
    delayBeforeMs?: number;
  }> = isVercelEnv
    ? [
        { model: PRIMARY_MODEL, thinking: ThinkingLevel.LOW, timeoutMs: 22_000 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 22_000 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 20_000, delayBeforeMs: 1_200 },
        { model: 'gemini-helium', thinking: ThinkingLevel.MINIMAL, timeoutMs: 20_000 },
      ]
    : [
        { model: PRIMARY_MODEL, thinking: ThinkingLevel.LOW, timeoutMs: 42_000 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 32_000 },
        { model: FALLBACK_MODEL, thinking: null, timeoutMs: 30_000, delayBeforeMs: 1_500 },
        { model: 'gemini-helium', thinking: ThinkingLevel.MINIMAL, timeoutMs: 35_000 },
      ];

  type RawMoviePayload = Partial<KtsbgMovieData>;
  let parsed: RawMoviePayload | null = null;
  let modelUsed = FALLBACK_MODEL;
  let lastError: unknown = null;
  const deadline = Date.now() + (isVercelEnv ? 54_000 : 115_000);

  for (const cand of candidateModels) {
    if (Date.now() >= deadline - 5_000) break;
    if (isModelInCooldown(cand.model) && cand.model !== FALLBACK_MODEL) continue;
    if (cand.delayBeforeMs) {
      await new Promise((r) => setTimeout(r, cand.delayBeforeMs));
    }
    try {
      const remainingMs = Math.max(8_000, Math.min(cand.timeoutMs, deadline - Date.now() - 2_000));
      const config: Record<string, unknown> = {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: KTSBG_MOVIE_SCHEMA,
        maxOutputTokens: 8192,
      };
      if (cand.thinking) config.thinkingConfig = { thinkingLevel: cand.thinking };
      const response = await withAttemptTimeout(
        ai.models.generateContent({ model: cand.model, contents: prompt, config }),
        remainingMs
      );
      const rawText = (response.text || '').trim();
      if (!rawText) throw new Error('EMPTY_MOVIE_RESPONSE');
      const candidate = parseJsonResponse<RawMoviePayload>(rawText, {});
      if (candidate && Array.isArray(candidate.scenes) && candidate.scenes.length >= 4) {
        parsed = candidate;
        modelUsed = cand.model;
        clearModelOverloaded(cand.model);
        break;
      }
    } catch (err) {
      lastError = err;
      const errMsg = getRawErrorText(err);
      if (/limit:\s*0|per day|requests per day|tokens per day/i.test(errMsg)) {
        modelOverloadedUntil[cand.model] = Date.now() + 6 * 60 * 60 * 1000;
      } else if (/429|quota|503|unavailable|overloaded|high demand|timeout/i.test(errMsg)) {
        if (cand.model !== FALLBACK_MODEL) {
          modelOverloadedUntil[cand.model] = Date.now() + 30_000;
        }
      }
    }
  }

  if (!parsed || !Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
    throw new Error(formatFriendlyGeminiError(lastError));
  }

  const allowedActivities = new Set<MovieActivity>([
    'Mở đầu',
    'Hình thành kiến thức',
    'Luyện tập',
    'Vận dụng',
  ]);

  const cleanScenes: MovieSceneData[] = parsed.scenes.slice(0, 24).map((sc, i) => {
    const actRaw = String(sc.activity || '').trim() as MovieActivity;
    const activity: MovieActivity = allowedActivities.has(actRaw) ? actRaw : 'Hình thành kiến thức';
    const cleanVisual = sc.visualSpec ? normalizeVisualSpec(sc.visualSpec) : undefined;
    let cleanQ: MovieQuestionData | undefined;
    if (sc.question && sc.question.prompt) {
      const fmtRaw = String(sc.question.format || 'mcq').toLowerCase();
      const format: MovieQuestionData['format'] =
        fmtRaw === 'true_false' || fmtRaw === 'short_answer' ? fmtRaw : 'mcq';
      cleanQ = {
        format,
        difficulty: sc.question.difficulty,
        prompt: normalizeRichMathString(sanitizeSlideText(sc.question.prompt, 420)),
        options: Array.isArray(sc.question.options)
          ? sc.question.options.slice(0, 4).map((o) => normalizeRichMathString(sanitizeSlideText(String(o ?? ''), 200)))
          : undefined,
        correctIndex:
          typeof sc.question.correctIndex === 'number'
            ? Math.min(3, Math.max(0, Math.round(sc.question.correctIndex)))
            : 0,
        statements: Array.isArray(sc.question.statements)
          ? sc.question.statements.slice(0, 4).map((st) => ({
              text: normalizeRichMathString(sanitizeSlideText(String(st.text ?? ''), 260)),
              isTrue: Boolean(st.isTrue),
            }))
          : undefined,
        shortAnswer: sc.question.shortAnswer
          ? sanitizeSlideText(String(sc.question.shortAnswer), 60)
          : undefined,
        solutionSteps: Array.isArray(sc.question.solutionSteps) && sc.question.solutionSteps.length > 0
          ? sc.question.solutionSteps.slice(0, 6).map((s) => normalizeRichMathString(sanitizeSlideText(String(s ?? ''), 320)))
          : ['Áp dụng công thức trọng tâm và đối chiếu điều kiện đề bài.'],
        encouragingHint: sc.question.encouragingHint
          ? normalizeRichMathString(sanitizeSlideText(sc.question.encouragingHint, 240))
          : undefined,
        points: typeof sc.question.points === 'number' ? Math.max(5, Math.round(sc.question.points)) : 10,
      };
    }

    return {
      sceneNumber: i + 1,
      activity,
      timeRange: sanitizeSlideText(sc.timeRange || `${i * 3}-${i * 3 + 3}p`, 32),
      title: normalizeRichMathString(sanitizeSlideText(sc.title || `Cảnh ${i + 1}`, 180)),
      lines: Array.isArray(sc.lines)
        ? sc.lines
            .map((l) => normalizeRichMathString(sanitizeSlideText(String(l ?? ''), 240)))
            .filter(Boolean)
            .slice(0, 6)
        : ['Quan sát tình huống và thảo luận nhóm.'],
      teacherNarration: normalizeRichMathString(
        sanitizeSlideText(sc.teacherNarration || 'Thầy/cô dẫn dắt học sinh quan sát và đặt câu hỏi dự đoán.', 480)
      ),
      studentAction: normalizeRichMathString(
        sanitizeSlideText(sc.studentAction || 'Thảo luận cặp đôi và ghi nhanh dự đoán của đội.', 280)
      ),
      mathKey: sc.mathKey ? normalizeRichMathString(sanitizeSlideText(sc.mathKey, 260)) : undefined,
      cliffhanger: sc.cliffhanger ? normalizeRichMathString(sanitizeSlideText(sc.cliffhanger, 240)) : undefined,
      isPlotTwist: Boolean(sc.isPlotTwist),
      twistLabel: sc.twistLabel ? sanitizeSlideText(sc.twistLabel, 80) : undefined,
      badgeReward: sc.badgeReward ? sanitizeSlideText(sc.badgeReward, 60) : undefined,
      visualSpec: cleanVisual,
      question: cleanQ,
    };
  });

  const defaultScores: MovieSelfScore[] = [
    { label: 'Đúng Toán', score: 9.5, note: 'Đã kiểm chứng công thức, tọa độ và đáp số từng bước.' },
    { label: 'Đạt yêu cầu cần đạt', score: 9.3, note: 'Bám sát 4 hoạt động Công văn 5512 & GDPT 2018.' },
    { label: 'Độ cuốn hút', score: 9.4, note: 'Có bí ẩn mở đầu, cú lật bất ngờ và câu bỏ lửng mỗi cảnh.' },
    { label: 'Mức tham gia của học sinh', score: 9.5, note: 'Đủ 3 dạng câu hỏi, mô phỏng tương tác & thi đua 4 đội.' },
    { label: 'Chạy ổn định', score: 9.6, note: '1 file HTML duy nhất, MathJax, Web Audio & phím mũi tên.' },
  ];

  const cleanScores: MovieSelfScore[] =
    Array.isArray(parsed.selfScores) && parsed.selfScores.length >= 4
      ? parsed.selfScores.slice(0, 6).map((s) => ({
          label: sanitizeSlideText(s.label || 'Tiêu chí', 60),
          score: Math.min(10, Math.max(9, Number(s.score) || 9.2)),
          note: sanitizeSlideText(s.note || 'Đạt chuẩn kiểm định trước khi giao.', 200),
        }))
      : defaultScores;

  const movieData: KtsbgMovieData = {
    title: sanitizeSlideText(parsed.title || params.topic, 180),
    grade: safeGrade,
    textbook,
    durationMinutes,
    studentLevel,
    style,
    devices,
    mysteryHook: normalizeRichMathString(sanitizeSlideText(parsed.mysteryHook || '', 360)),
    fictionalNote: parsed.fictionalNote
      ? sanitizeSlideText(parsed.fictionalNote, 260)
      : 'Các tình huống/cốt truyện trong phim mang tính hư cấu sư phạm nhằm minh họa bản chất Toán học.',
    requirements: Array.isArray(parsed.requirements) && parsed.requirements.length > 0
      ? parsed.requirements.slice(0, 6).map((r) => normalizeRichMathString(sanitizeSlideText(String(r ?? ''), 240)))
      : [`Vận dụng kiến thức bài "${params.topic}" để giải quyết vấn đề thực tế.`],
    competencies: Array.isArray(parsed.competencies) && parsed.competencies.length > 0
      ? parsed.competencies.slice(0, 5).map((r) => sanitizeSlideText(String(r ?? ''), 200))
      : ['Tư duy và lập luận toán học', 'Mô hình hóa toán học', 'Giải quyết vấn đề toán học'],
    scenes: cleanScenes,
    selfScores: cleanScores,
  };

  return {
    title: movieData.title,
    html: buildKtsbgMovieHtml(movieData),
    sceneCount: cleanScenes.length,
    selfScores: cleanScores,
    modelUsed,
  };
}

export async function generateInteractiveSlidesAI(params: {
  topic: string;
  grade: GradeLevel;
  slideCount: number;
  extraNotes?: string;
  referenceText?: string;
  referenceFiles?: Array<{ fileName: string; mimeType: string; dataBase64?: string; fileUri?: string }>;
  referenceNames?: string[];
  availableImages?: Array<{ id: string; hint: string; slideHint?: number }>;
  optimizeMode?: boolean;
  preferTextOnly?: boolean;
}): Promise<SlideDeckData> {
  const ai = getClient();
  const count = Math.min(Math.max(Math.round(params.slideCount || 8), 4), 50);

  const hasBinaryFiles = Boolean(params.referenceFiles && params.referenceFiles.length > 0);
  const extractedTextTrimmed = (params.referenceText || '').trim();
  const hasRichTextFallback = extractedTextTrimmed.length >= 500;
  const attachBinaryFiles = hasBinaryFiles && !(params.preferTextOnly && hasRichTextFallback);
  const hasReferences = Boolean(extractedTextTrimmed || hasBinaryFiles);
  const availableImagesBlock = buildAvailableImagesBlock(params.availableImages);

  const buildReferenceBlock = (maxChars: number) =>
    hasReferences
      ? `
NGUỒN TÀI LIỆU / SLIDE PPTX CŨ GIÁO VIÊN TẢI LÊN (${(params.referenceNames || []).join(', ')}):
- ${
          params.optimizeMode !== false
            ? 'PHÂN TÍCH KỸ cấu trúc, kiến thức, định nghĩa, ví dụ và bài tập trong tài liệu/PPTX cũ. Tái thiết kế thành bố cục hiện đại, cô đọng ý (không nhồi chữ), giữ/bổ sung hình vẽ minh họa trực quan, làm nổi bật công thức trọng tâm và thêm câu hỏi trắc nghiệm tương tác tại lớp.'
            : 'Bám sát chính xác kiến thức, ký hiệu và ví dụ từ tài liệu đính kèm.'
        }
${extractedTextTrimmed ? `\nNỘI DUNG TRÍCH XUẤT TỪ PPTX/TÀI LIỆU:\n${sampleReferenceText(extractedTextTrimmed, maxChars)}` : ''}`
      : '';

  // Single-pass generation for compact decks (<= 6 slides)
  if (count <= 6) {
    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
      | { fileData: { mimeType: string; fileUri: string } }
    > = [];
    if (attachBinaryFiles && params.referenceFiles) {
      for (const file of params.referenceFiles) {
        if (file.fileUri && isValidGeminiFileUri(file.fileUri)) {
          parts.push({
            text: `Tài liệu tham khảo "${file.fileName}" — hãy đọc kỹ nội dung, công thức và ví dụ liên quan đến chủ đề "${params.topic}" để thiết kế slide chuẩn xác:`,
          });
          parts.push({
            fileData: {
              mimeType: file.mimeType,
              fileUri: file.fileUri,
            },
          });
        } else if (file.dataBase64) {
          parts.push({
            text: `Tài liệu tham khảo "${file.fileName}" — hãy đọc kỹ nội dung, công thức và ví dụ để thiết kế slide chuẩn xác:`,
          });
          parts.push({
            inlineData: {
              mimeType: file.mimeType,
              data: file.dataBase64,
            },
          });
        }
      }
    }

    const buildSinglePassPrompt = (maxChars: number) => `Thiết kế bộ slide bài giảng tương tác môn Toán lớp ${params.grade} chủ đề: "${params.topic}" gồm đúng ${count} slide.
${params.extraNotes?.trim() ? `Yêu cầu sư phạm thêm: ${params.extraNotes.trim()}` : ''}
${buildReferenceBlock(maxChars)}${availableImagesBlock}

Yêu cầu cấu trúc:
- Slide 1: layout = "title" (giới thiệu bài học, mục tiêu ngắn gọn).
- Xen kẽ hợp lý các slide lý thuyết ("concept"), ví dụ ("example"), câu hỏi tương tác/trò chơi ("quiz" có interactiveQuestion đủ 4 đáp án A/B/C/D và giải thích), và Slide ${count} là tổng kết & dặn dò ("summary").
- Đặt công thức toán trong bulletPoints và interactiveQuestion trong cặp $...$.
- Nếu có tài liệu/PPTX cũ tải lên, tóm tắt ngắn (1–2 câu) điểm tối ưu hóa trong trường optimizationSummary.

${SLIDE_JSON_CONCISENESS_RULES}`;

    const deckConfig = {
      systemInstruction: buildMasterSystemInstruction(
        `Thiết kế bộ bài giảng PowerPoint (.pptx) trực quan, cô đọng, có hình vẽ minh họa Toán học chuẩn xác (qua sourceImageId hoặc visualSpec) và tương tác 2 chiều với học sinh. Công thức toán chuẩn 100% LaTeX. Luôn trả về JSON thuần gọn nhẹ đúng schema.`,
        'teacher',
        { compactForJson: true }
      ),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          grade: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          optimizationSummary: { type: Type.STRING },
          slides: {
            type: Type.ARRAY,
            items: SLIDE_ITEM_SCHEMA,
          },
        },
        required: ['topic', 'grade', 'subtitle', 'slides'],
      },
    };

    parts.push({ text: buildSinglePassPrompt(12000) });

    const parsed = await generateJsonResilient<SlideDeckData>(
      ai,
      {
        contents: { parts },
        config: deckConfig,
      },
      {
        fallback: {} as SlideDeckData,
        maxFieldLen: 4000,
        salvageObjectArrayKey: 'slides',
        fastMode: Boolean(process.env.VERCEL),
        perAttemptTimeoutMs: Boolean(process.env.VERCEL) ? 24_000 : 40_000,
        ...(attachBinaryFiles && hasRichTextFallback
          ? {
              textOnlyFallbackRequest: {
                contents: buildSinglePassPrompt(20000),
                config: deckConfig,
              },
            }
          : {}),
      }
    );

    const normalizedSlides = ensureExtractedImagesPlaced(
      (parsed.slides || []).map((s, idx) => normalizeSlideItem(s, idx + 1)),
      params.availableImages
    );
    return {
      topic: normalizeRichMathString(parsed.topic || params.topic),
      grade: params.grade,
      subtitle: normalizeRichMathString(parsed.subtitle || `Bài giảng Toán ${params.grade} — THPT Bình Long`),
      optimizationSummary: parsed.optimizationSummary
        ? normalizeRichMathString(parsed.optimizationSummary)
        : undefined,
      referencedSources: params.referenceNames?.length ? params.referenceNames : undefined,
      slides: normalizedSlides,
    };
  }

  // Multi-batch generation for medium & large decks (7 to 50 slides)
  const outlineData = await generateSlideOutlineAI(params);
  const CHUNK_SIZE = 4;
  const chunks: SlideOutlineItem[][] = [];
  for (let i = 0; i < outlineData.outline.length; i += CHUNK_SIZE) {
    chunks.push(outlineData.outline.slice(i, i + CHUNK_SIZE));
  }

  const combinedRef = [outlineData.pdfDigest, params.referenceText]
    .filter((s) => Boolean(s && s.trim()))
    .join('\n\n');

  const chunkSlidesArrays = await mapWithConcurrency(chunks, 2, async (chunk, chunkIdx) => {
    const refSlice = sliceReferenceForChunk(combinedRef, chunkIdx, chunks.length, 4800);
    return generateSlideChunkAI({
      topic: params.topic,
      grade: params.grade,
      totalSlides: count,
      chunk,
      extraNotes: params.extraNotes,
      referenceSlice: refSlice,
      availableImages: params.availableImages,
    });
  });

  const allSlides = ensureExtractedImagesPlaced(
    chunkSlidesArrays.flat().map((s, idx) => ({
      ...s,
      slideNumber: idx + 1,
    })),
    params.availableImages
  );

  return {
    topic: normalizeRichMathString(params.topic),
    grade: params.grade,
    subtitle: normalizeRichMathString(outlineData.subtitle),
    optimizationSummary: outlineData.optimizationSummary
      ? normalizeRichMathString(outlineData.optimizationSummary)
      : undefined,
    referencedSources: outlineData.referencedSources,
    slides: allSlides,
  };
}

export function getDefaultPointsForQuestionType(qType: QuestionType): number {
  switch (qType) {
    case 'mcq':
      return 0.25;
    case 'true_false':
      return 1.0;
    case 'short_answer':
      return 0.5;
    case 'essay':
      return 1.5;
  }
}

export async function generateQuestionsAI(params: {
  grade: GradeLevel;
  chapter: string;
  topic: string;
  specification?: string;
  difficulty: DifficultyLevel;
  count: number;
  questionType?: QuestionType;
  pointsPerQuestion?: number;
  subItems?: MatrixSubItem[];
  includeVisuals?: boolean;
  fastMode?: boolean;
}): Promise<
  Array<{
    grade: GradeLevel;
    chapter: string;
    topic: string;
    difficulty: DifficultyLevel;
    questionType: QuestionType;
    content: string;
    options: [string, string, string, string];
    correctIndex: number;
    trueFalseItems?: [
      TrueFalseStatement,
      TrueFalseStatement,
      TrueFalseStatement,
      TrueFalseStatement,
    ];
    shortAnswer?: string;
    points: number;
    explanation: string;
    visualSpec?: SlideVisualSpec;
    solutionVisualSpec?: SlideVisualSpec;
  }>
> {
  const ai = getClient();
  const targetCount = Math.min(Math.max(Math.round(params.count || 3), 1), 20);
  const questionType: QuestionType = params.questionType || 'mcq';
  const includeVisuals = params.includeVisuals !== false;
  const points =
    typeof params.pointsPerQuestion === 'number' && params.pointsPerQuestion > 0
      ? Number(params.pointsPerQuestion.toFixed(2))
      : getDefaultPointsForQuestionType(questionType);
  const specText = params.specification?.trim();
  const specClause = specText
    ? `\nYÊU CẦU CẦN ĐẠT / ĐẶC TẢ BẮT BUỘC (phải bám sát 100%): "${specText}"`
    : '';
  const chapterLabel = (params.chapter || params.topic || 'Tổng hợp').trim();
  const topicLabel = (params.topic || params.chapter || 'Tổng hợp').trim();
  const topicLower = `${chapterLabel} ${topicLabel} ${specText || ''}`.toLowerCase();
  const topicLikelyNeedsVisual =
    /(hình học|không gian|chóp|lăng trụ|lập phương|hộp|nón|trụ|cầu|mặt phẳng|khoảng cách|góc|tam giác|đường tròn|elip|parabol|hypebol|vectơ|vector|tọa độ|oxy|oxyz|đồ thị|hàm số|cực trị|tiệm cận|tích phân|diện tích|thể tích|thực tế|tháp|cầu|thang|bể|hồ|quỹ đạo|hình vẽ)/i.test(
      topicLower
    );

  const visualGuidelineForEssay = includeVisuals
    ? `
- "visualSpec" (HÌNH MINH HỌA ĐỀ BÀI — chuẩn Giáo sư Hình học / SGK Toán THPT, sạch, đúng 100% giả thiết, KHÔNG lộ lời giải):
  + BẮT BUỘC tạo "visualSpec" chuẩn SGK khi bài toán thuộc Hình học không gian (hình chóp S.ABCD đáy hình thang/hình bình hành/hình vuông/chữ nhật, chóp S.ABC, tứ diện, lăng trụ, hình hộp, nón, trụ, cầu), Hình học phẳng / Oxy / Oxyz (tam giác, đường tròn, vectơ, conic), Đồ thị hàm số / Tích phân, hoặc Bài toán thực tế.
  + Chọn "kind":
    * "geometry_3d": ĐỐI VỚI MỌI KHỐI ĐA DIỆN (chóp, tứ diện, lăng trụ, hộp, lập phương, Oxyz):
      1) BẮT BUỘC khai báo TỌA ĐỘ ĐỀ-CÁC 3D THẬT (x, y, z) chính xác theo giải tích (đáy z=0, +x ra trước, +y sang phải, +z lên trên; VD chóp S.ABCD đáy hình thang AB//CD: A(0,0,0), B(0,5.2,0), C(3.2,4.0,0), D(3.2,1.0,0), S(1.0,1.6,4.4); trung điểm/điểm chia tỉ lệ tính đúng theo công thức tọa độ 3D).
      2) BẮT BUỘC liệt kê ĐẦY ĐỦ 100% TẤT CẢ CÁC CẠNH KHUNG CỦA ĐA DIỆN trong "segments" (VD chóp S.ABCD phải đủ cả 8 cạnh SA, SB, SC, SD, AB, BC, CD, DA, KHÔNG BAO GIỜ chỉ vẽ mỗi đoạn phụ MN mà bỏ quên khung hình!) VÀ liệt kê đầy đủ tất cả các mặt khép kín trong "faces" (theo đúng thứ tự đỉnh vòng quanh mặt).
      3) Bộ máy chiếu 3D toán học sẽ TỰ TÍNH CHÍNH XÁC 100% nét liền / nét đứt và ký hiệu góc vuông 3D ("rightAngles"). Chỉ tô đáy thật nhạt hoặc thiết diện, KHÔNG tô đục mặt bên. Riêng hình nón/trụ/cầu dùng "ellipses" với dashedTop:true.
    * "geometry_2d": tọa độ Oxy cân đối kèm "points", "segments", "circles", "polygons", "rightAngles", "angles".
    * "coordinate_graph": xRange, yRange hợp lý, "curves" biểu thức đại số thuần, "points" cho điểm đặc biệt.
    * "real_world_model": mô hình hóa bài toán thực tế chuẩn SGK dùng kết hợp "polygons", "curves", "ellipses", "segments" (kèm kích thước), "rightAngles", "angles", và "annotations".
- "solutionVisualSpec" (HÌNH MINH HỌA ĐÁP ÁN / HƯỚNG DẪN CHẤM):
  + BẮT BUỘC đồng bộ 100% với "visualSpec" (giữ nguyên toàn bộ đỉnh, tọa độ (x, y, z), đầy đủ các cạnh khung đa diện và "faces"), BỔ SUNG thêm các nét phụ giải toán (đường cao SH, hình chiếu vuông góc HK, giao tuyến, mặt cắt/thiết diện tô màu qua "polygons", góc cần tính qua "angles", ký hiệu vuông góc qua "rightAngles") bằng màu nổi bật "#DC2626" hoặc "#0D9488".`
    : '';

  const visualGuidelineForObjective =
    includeVisuals && topicLikelyNeedsVisual
      ? `
- HÌNH MINH HỌA KÉP chuẩn Giáo sư Toán học (tạo cho các câu thuộc Hình học phẳng, Hình học không gian 3D, Đồ thị hàm số hoặc Bài toán thực tế):
  + "visualSpec": hình minh họa ĐỀ BÀI sạch, đúng giả thiết (chọn kind: "geometry_2d" | "geometry_3d" | "coordinate_graph" | "real_world_model"; riêng đa diện 3D BẮT BUỘC khai báo tọa độ 3D thật (x, y, z) chính xác giải tích + ĐẦY ĐỦ 100% cạnh khung đa diện trong "segments" + ĐẦY ĐỦ mặt khép kín trong "faces" để hệ thống tự tính 100% nét liền/nét đứt; nón/trụ/cầu dùng ellipses với dashedTop:true; dùng rightAngles, angles, annotations; KHÔNG lộ đáp án).
  + "solutionVisualSpec": hình minh họa ĐÁP ÁN giữ nguyên hệ tọa độ (x, y, z), đủ cạnh khung, "faces" & đỉnh của đề, bổ sung nét phụ/đường cao/giao tuyến/góc/thiết diện màu đỏ "#DC2626" hoặc xanh ngọc "#0D9488" giúp học sinh hiểu ngay lời giải.`
      : '';

  type GeneratedItem = {
    grade: GradeLevel;
    chapter: string;
    topic: string;
    difficulty: DifficultyLevel;
    questionType: QuestionType;
    content: string;
    options: [string, string, string, string];
    correctIndex: number;
    trueFalseItems?: [
      TrueFalseStatement,
      TrueFalseStatement,
      TrueFalseStatement,
      TrueFalseStatement,
    ];
    shortAnswer?: string;
    points: number;
    explanation: string;
    visualSpec?: SlideVisualSpec;
    solutionVisualSpec?: SlideVisualSpec;
  };

  const generateBatch = async (batchCount: number): Promise<GeneratedItem[]> => {
    if (questionType === 'true_false') {
      const tfSubItemsClause =
        Array.isArray(params.subItems) && params.subItems.length > 0
          ? `\nPHÂN BỔ BẮT BUỘC 4 Ý ĐÚNG/SAI TỪ MA TRẬN & BẢN ĐẶC TẢ (phải khớp đúng nội dung và mức độ từng ý a, b, c, d):\n${params.subItems
              .slice(0, 4)
              .map(
                (si, idx) =>
                  `  - ${si.label || `Ý ${['a', 'b', 'c', 'd'][idx]}`} [Mức độ: ${si.difficulty}]: ${
                    si.content || topicLabel
                  }`
              )
              .join('\n')}`
          : '';
      const prompt = `Tạo ĐÚNG ${batchCount} câu hỏi TRẮC NGHIỆM ĐÚNG/SAI (Phần II cấu trúc đề thi Toán THPT mới 2025) cho Toán lớp ${params.grade}, chương "${chapterLabel}", nội dung/đơn vị kiến thức "${topicLabel}", mức độ chính "${params.difficulty}".${specClause}${tfSubItemsClause}
Mỗi câu gồm:
- "content": đề dẫn bài toán (ngắn gọn, rõ ràng, sát đúng nội dung kiến thức trên; gắn bối cảnh thực tế nếu mức Vận dụng).
- "trueFalseItems": ĐÚNG 4 mệnh đề tương ứng ý a), b), c), d) bám sát 100% nội dung và mức độ tư duy của từng ý ở trên (nếu có phân bổ từng ý thì bắt buộc khớp 1-1), mỗi mệnh đề có "text" (KHÔNG ghi tiền tố "a)", "b)") và "isTrue" (boolean true/false, trộn hợp lý cả Đúng và Sai).
- "explanation": hướng dẫn giải và giải thích ngắn gọn vì sao từng ý a), b), c), d) Đúng hay Sai.${visualGuidelineForObjective}
Mọi công thức toán bọc trong $...$ chuẩn LaTeX. BẮT BUỘC trả về đúng ${batchCount} phần tử trong mảng JSON.`;

      const arr = await generateJsonResilient<
        Array<{
          content: string;
          trueFalseItems: Array<{ text: string; isTrue: boolean }>;
          explanation: string;
          visualSpec?: Partial<SlideVisualSpec>;
          solutionVisualSpec?: Partial<SlideVisualSpec>;
        }>
      >(
        ai,
        {
          contents: prompt,
          config: {
            systemInstruction: buildMasterSystemInstruction(
              `Biên soạn câu hỏi Trắc nghiệm Đúng/Sai 4 ý (Phần II) Toán THPT chuẩn GDPT 2018 (Kết nối tri thức với cuộc sống). Bám sát 100% chương, đơn vị kiến thức và bản đặc tả được giao. Tự kiểm chứng từng phép tính để 4 mệnh đề a, b, c, d có giá trị Đúng/Sai chính xác 100%, không mơ hồ, công thức chuẩn LaTeX. Khi bài toán thuộc hình học phẳng/không gian, đồ thị hoặc bài toán thực tế, tạo đầy đủ visualSpec (hình đề bài) và solutionVisualSpec (hình đáp án). Trả về JSON đúng schema.`,
              'teacher',
              { compactForJson: true }
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  content: { type: Type.STRING },
                  trueFalseItems: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        text: { type: Type.STRING },
                        isTrue: { type: Type.BOOLEAN },
                      },
                      required: ['text', 'isTrue'],
                    },
                  },
                  explanation: { type: Type.STRING },
                  ...(includeVisuals && topicLikelyNeedsVisual
                    ? {
                        visualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
                        solutionVisualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
                      }
                    : {}),
                },
                required: ['content', 'trueFalseItems', 'explanation'],
              },
            },
          },
        },
        { fallback: [], maxFieldLen: 6000, salvageArray: true, fastMode: params.fastMode }
      );

      return arr
        .filter((q) => q && typeof q.content === 'string' && q.content.trim().length > 0)
        .map((q) => {
          const rawItems = Array.isArray(q.trueFalseItems) ? q.trueFalseItems : [];
          const tfItems: [
            TrueFalseStatement,
            TrueFalseStatement,
            TrueFalseStatement,
            TrueFalseStatement,
          ] = [
            { text: (rawItems[0]?.text || 'Mệnh đề a').trim(), isTrue: Boolean(rawItems[0]?.isTrue) },
            { text: (rawItems[1]?.text || 'Mệnh đề b').trim(), isTrue: Boolean(rawItems[1]?.isTrue) },
            { text: (rawItems[2]?.text || 'Mệnh đề c').trim(), isTrue: Boolean(rawItems[2]?.isTrue) },
            { text: (rawItems[3]?.text || 'Mệnh đề d').trim(), isTrue: Boolean(rawItems[3]?.isTrue) },
          ];
          const cleanQuestionVisual = includeVisuals ? normalizeVisualSpec(q.visualSpec) : undefined;
          const cleanSolutionVisual = includeVisuals ? normalizeVisualSpec(q.solutionVisualSpec) : undefined;
          return {
            grade: params.grade,
            chapter: chapterLabel,
            topic: topicLabel,
            difficulty: params.difficulty,
            questionType: 'true_false' as QuestionType,
            content: q.content.trim(),
            options: [tfItems[0].text, tfItems[1].text, tfItems[2].text, tfItems[3].text] as [
              string,
              string,
              string,
              string,
            ],
            correctIndex: 0,
            trueFalseItems: tfItems,
            points,
            explanation: (q.explanation || 'Đáp án theo hướng dẫn giải chuẩn GDPT 2018.').trim(),
            ...(cleanQuestionVisual ? { visualSpec: cleanQuestionVisual } : {}),
            ...(cleanSolutionVisual ? { solutionVisualSpec: cleanSolutionVisual } : {}),
          };
        });
    }

    if (questionType === 'short_answer') {
      const prompt = `Tạo ĐÚNG ${batchCount} câu hỏi TRẮC NGHIỆM TRẢ LỜI NGẮN (Phần III cấu trúc đề thi Toán THPT mới 2025) cho Toán lớp ${params.grade}, chương "${chapterLabel}", nội dung/đơn vị kiến thức "${topicLabel}", mức độ "${params.difficulty}".${specClause}
Mỗi câu gồm:
- "content": đề bài rõ ràng, sát đúng chuyên đề và yêu cầu cần đạt, có yêu cầu làm tròn cụ thể nếu kết quả là số thập phân (ví dụ: "làm tròn đến hàng phần chục" hoặc "hàng phần trăm").
- "shortAnswer": ĐÁP SỐ NGẮN GỌN là một con số duy nhất tối đa 4 ký tự tính cả dấu trừ và dấu phẩy thập phân (ví dụ: "12", "-4", "2,5", "0,75") phù hợp tô phiếu trả lời ngắn THPT.
- "explanation": lời giải chi tiết từng bước dẫn tới đúng đáp số trên.${visualGuidelineForObjective}
Mọi công thức toán trong đề và lời giải bọc trong $...$ chuẩn LaTeX. BẮT BUỘC trả về đúng ${batchCount} phần tử trong mảng JSON.`;

      const arr = await generateJsonResilient<
        Array<{
          content: string;
          shortAnswer: string;
          explanation: string;
          visualSpec?: Partial<SlideVisualSpec>;
          solutionVisualSpec?: Partial<SlideVisualSpec>;
        }>
      >(
        ai,
        {
          contents: prompt,
          config: {
            systemInstruction: buildMasterSystemInstruction(
              `Biên soạn câu hỏi Trả lời ngắn (Phần III) Toán THPT chuẩn GDPT 2018. Bám sát 100% chương, đơn vị kiến thức và yêu cầu cần đạt. Đáp số phải là số ngắn gọn, tính toán kiểm chứng chính xác 100%, lời giải rõ ràng, công thức chuẩn LaTeX. Nếu câu hỏi liên quan đến hình học phẳng/không gian, đồ thị hoặc bài toán thực tế, tạo đầy đủ visualSpec (hình đề bài) và solutionVisualSpec (hình đáp án). Trả về JSON đúng schema.`,
              'teacher',
              { compactForJson: true }
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  content: { type: Type.STRING },
                  shortAnswer: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                  ...(includeVisuals && topicLikelyNeedsVisual
                    ? {
                        visualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
                        solutionVisualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
                      }
                    : {}),
                },
                required: ['content', 'shortAnswer', 'explanation'],
              },
            },
          },
        },
        { fallback: [], maxFieldLen: 6000, salvageArray: true, fastMode: params.fastMode }
      );

      return arr
        .filter((q) => q && typeof q.content === 'string' && q.content.trim().length > 0)
        .map((q) => {
          const cleanQuestionVisual = includeVisuals ? normalizeVisualSpec(q.visualSpec) : undefined;
          const cleanSolutionVisual = includeVisuals ? normalizeVisualSpec(q.solutionVisualSpec) : undefined;
          return {
            grade: params.grade,
            chapter: chapterLabel,
            topic: topicLabel,
            difficulty: params.difficulty,
            questionType: 'short_answer' as QuestionType,
            content: q.content.trim(),
            options: ['', '', '', ''] as [string, string, string, string],
            correctIndex: 0,
            shortAnswer: String(q.shortAnswer ?? '').trim().slice(0, 60) || '0',
            points,
            explanation: (q.explanation || 'Lời giải chi tiết theo chương trình Toán THPT.').trim(),
            ...(cleanQuestionVisual ? { visualSpec: cleanQuestionVisual } : {}),
            ...(cleanSolutionVisual ? { solutionVisualSpec: cleanSolutionVisual } : {}),
          };
        });
    }

    if (questionType === 'essay') {
      const essaySubItemsClause =
        Array.isArray(params.subItems) && params.subItems.length > 0
          ? `\nCẤU TRÚC CÁC Ý TỰ LUẬN BẮT BUỘC TỪ MA TRẬN (đề bài và biểu điểm chấm PHẢI chứa đầy đủ đúng các ý, đúng mức độ và đúng điểm sau):\n${params.subItems
              .map(
                (si, idx) =>
                  `  - ${si.label || `Ý ${String.fromCharCode(97 + idx)}`} [Mức độ: ${si.difficulty}${
                    typeof si.points === 'number' && si.points > 0 ? ` · ${si.points} điểm` : ''
                  }]: ${si.content || topicLabel}`
              )
              .join('\n')}`
          : '';
      const prompt = `Tạo ĐÚNG ${batchCount} câu hỏi TỰ LUẬN (Phần IV đề kiểm tra cuối kỳ Toán THPT) cho Toán lớp ${params.grade}, chương "${chapterLabel}", nội dung/đơn vị kiến thức "${topicLabel}", mức độ "${params.difficulty}", thang điểm ${points} điểm/câu.${specClause}${essaySubItemsClause}
Mỗi câu gồm:
- "content": đề bài tự luận chuẩn mực, sát đúng chuyên đề, yêu cầu cần đạt và ĐẦY ĐỦ các ý con đã liệt kê ở trên (nếu không có danh sách ý mà thang điểm >= 1,5 điểm thì chia 2 ý nhỏ a), b) hợp lý; ưu tiên bài toán thực tế sinh động nếu mức Vận dụng / Vận dụng cao).
- "explanation": ĐÁP ÁN & HƯỚNG DẪN CHẤM CHI TIẾT chia rõ từng ý, từng bước và phân bổ điểm (ví dụ: +0,25đ, +0,5đ...) sao cho tổng bằng đúng ${points} điểm.${visualGuidelineForEssay}
Mọi công thức toán bọc trong $...$ chuẩn LaTeX. BẮT BUỘC trả về đúng ${batchCount} phần tử trong mảng JSON.`;

      const arr = await generateJsonResilient<
        Array<{
          content: string;
          explanation: string;
          visualSpec?: Partial<SlideVisualSpec>;
          solutionVisualSpec?: Partial<SlideVisualSpec>;
        }>
      >(
        ai,
        {
          contents: prompt,
          config: {
            systemInstruction: buildMasterSystemInstruction(
              `Biên soạn câu hỏi Tự luận (Phần IV) Toán THPT chuẩn GDPT 2018 (Kết nối tri thức với cuộc sống). Bám sát 100% chương, đơn vị kiến thức và yêu cầu cần đạt. Tự kiểm chứng 100% lời giải và biểu điểm chi tiết cộng đủ đúng thang điểm yêu cầu, công thức chuẩn LaTeX. Khi bài toán liên quan đến hình học không gian, hình phẳng, tọa độ, đồ thị hàm số hoặc bài toán thực tế, BẮT BUỘC vẽ đầy đủ cả visualSpec (hình minh họa đề bài sạch, đúng giả thiết) VÀ solutionVisualSpec (hình minh họa đáp án có thêm nét phụ, đường cao, góc, thiết diện tô màu). Trả về JSON đúng schema.`,
              'teacher',
              { compactForJson: true }
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  content: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                  ...(includeVisuals
                    ? {
                        visualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
                        solutionVisualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
                      }
                    : {}),
                },
                required: ['content', 'explanation'],
              },
            },
          },
        },
        { fallback: [], maxFieldLen: 6000, salvageArray: true, fastMode: params.fastMode }
      );

      return arr
        .filter((q) => q && typeof q.content === 'string' && q.content.trim().length > 0)
        .map((q) => {
          const cleanQuestionVisual = includeVisuals ? normalizeVisualSpec(q.visualSpec) : undefined;
          const cleanSolutionVisual = includeVisuals ? normalizeVisualSpec(q.solutionVisualSpec) : undefined;
          return {
            grade: params.grade,
            chapter: chapterLabel,
            topic: topicLabel,
            difficulty: params.difficulty,
            questionType: 'essay' as QuestionType,
            content: q.content.trim(),
            options: ['', '', '', ''] as [string, string, string, string],
            correctIndex: 0,
            points,
            explanation: (q.explanation || 'Hướng dẫn chấm chi tiết theo thang điểm.').trim(),
            ...(cleanQuestionVisual ? { visualSpec: cleanQuestionVisual } : {}),
            ...(cleanSolutionVisual ? { solutionVisualSpec: cleanSolutionVisual } : {}),
          };
        });
    }

    // Default: Phần I — Trắc nghiệm nhiều lựa chọn (4 phương án A, B, C, D)
    const prompt = `Tạo ĐÚNG ${batchCount} câu hỏi trắc nghiệm nhiều lựa chọn (Phần I) Toán THPT lớp ${params.grade}, chương "${chapterLabel}", nội dung/đơn vị kiến thức "${topicLabel}", mức độ "${params.difficulty}".${specClause}
Mỗi câu có đúng 4 phương án trả lời (KHÔNG ghi tiền tố A., B., C., D.), 1 đáp án đúng (correctIndex từ 0 đến 3) và lời giải chi tiết.${visualGuidelineForObjective}
Mọi công thức toán học đặt trong dấu $...$ chuẩn LaTeX. BẮT BUỘC trả về đúng ${batchCount} phần tử trong mảng JSON (các câu khác nhau, không trùng lặp).`;

    const arr = await generateJsonResilient<
      Array<{
        content: string;
        options: string[];
        correctIndex: number;
        explanation: string;
        visualSpec?: Partial<SlideVisualSpec>;
        solutionVisualSpec?: Partial<SlideVisualSpec>;
      }>
    >(
      ai,
      {
        contents: prompt,
        config: {
          systemInstruction: buildMasterSystemInstruction(
            `Biên soạn câu hỏi trắc nghiệm Toán THPT chuẩn GDPT 2018 (bộ sách Kết nối tri thức với cuộc sống) và định hướng đề thi Tốt nghiệp THPT mới.
- Bám sát 100% chương, nội dung kiến thức và yêu cầu cần đạt của ma trận đề thi.
- Với mức Vận dụng / Vận dụng cao, ưu tiên lồng ghép bối cảnh bài toán thực tế sinh động khi phù hợp.
- Khi câu hỏi liên quan đến hình học phẳng, hình học không gian, đồ thị hoặc bài toán thực tế, tạo đầy đủ visualSpec (hình đề bài) và solutionVisualSpec (hình đáp án).
- Tự kiểm chứng toàn bộ phép tính, điều kiện xác định và đảm bảo chỉ có đúng 1 đáp án chính xác 100%, lời giải chi tiết, công thức chuẩn LaTeX/MathType. Trả về JSON đúng schema.`,
            'teacher',
            { compactForJson: true }
          ),
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                content: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctIndex: { type: Type.INTEGER },
                explanation: { type: Type.STRING },
                ...(includeVisuals && topicLikelyNeedsVisual
                  ? {
                      visualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
                      solutionVisualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
                    }
                  : {}),
              },
              required: ['content', 'options', 'correctIndex', 'explanation'],
            },
          },
        },
      },
      { fallback: [], maxFieldLen: 6000, salvageArray: true, fastMode: params.fastMode }
    );

    return arr
      .filter((q) => q && typeof q.content === 'string' && q.content.trim().length > 0)
      .map((q) => {
        const rawOpts = Array.isArray(q.options) ? q.options : [];
        const opts: [string, string, string, string] = [
          String(rawOpts[0] ?? 'Đáp án A'),
          String(rawOpts[1] ?? 'Đáp án B'),
          String(rawOpts[2] ?? 'Đáp án C'),
          String(rawOpts[3] ?? 'Đáp án D'),
        ];
        const cleanQuestionVisual = includeVisuals ? normalizeVisualSpec(q.visualSpec) : undefined;
        const cleanSolutionVisual = includeVisuals ? normalizeVisualSpec(q.solutionVisualSpec) : undefined;
        return {
          grade: params.grade,
          chapter: chapterLabel,
          topic: topicLabel,
          difficulty: params.difficulty,
          questionType: 'mcq' as QuestionType,
          content: q.content.trim(),
          options: opts,
          correctIndex: Math.min(Math.max(Number(q.correctIndex ?? 0) || 0, 0), 3),
          points,
          explanation: (q.explanation || 'Đáp án chuẩn theo chương trình Toán THPT.').trim(),
          ...(cleanQuestionVisual ? { visualSpec: cleanQuestionVisual } : {}),
          ...(cleanSolutionVisual ? { solutionVisualSpec: cleanSolutionVisual } : {}),
        };
      });
  };

  // Chunk large single-slot requests (>8) and guarantee exact targetCount with up to 1 top-up call
  const collected: GeneratedItem[] = [];
  const maxPerCall = 8;
  let remaining = targetCount;
  while (remaining > 0) {
    const chunk = Math.min(remaining, maxPerCall);
    const batch = await generateBatch(chunk);
    collected.push(...batch);
    remaining -= chunk;
  }

  if (collected.length < targetCount) {
    const shortfall = targetCount - collected.length;
    const extra = await generateBatch(shortfall);
    collected.push(...extra);
  }

  return collected.slice(0, targetCount);
}

/**
 * Generates questions for multiple matrix slots of the same questionType in a SINGLE Gemini call
 * (drastically lowering RPM calls to avoid 429 rate limits on Vercel/free-tier API keys),
 * while preserving exact rowIndex, topic, grade, difficulty, specification, subItems, and points.
 */
export async function generateMultiSlotQuestionsAI(
  slots: IndexedMatrixSlot[],
  options?: { includeVisuals?: boolean; fastMode?: boolean }
): Promise<
  Array<{
    rowIndex: number;
    question: {
      grade: GradeLevel;
      chapter: string;
      topic: string;
      difficulty: DifficultyLevel;
      questionType: QuestionType;
      content: string;
      options: [string, string, string, string];
      correctIndex: number;
      trueFalseItems?: [
        TrueFalseStatement,
        TrueFalseStatement,
        TrueFalseStatement,
        TrueFalseStatement,
      ];
      shortAnswer?: string;
      points: number;
      explanation: string;
      visualSpec?: SlideVisualSpec;
      solutionVisualSpec?: SlideVisualSpec;
    };
  }>
> {
  if (!Array.isArray(slots) || slots.length === 0) return [];

  if (slots.length === 1) {
    const slot = slots[0];
    const safeCount = Math.min(Math.max(Math.round(Number(slot.count) || 1), 1), 10);
    const items = await generateQuestionsAI({
      grade: slot.grade,
      chapter: slot.chapter?.trim() || slot.topic,
      topic: slot.topic,
      specification: slot.specification,
      difficulty: slot.difficulty,
      count: safeCount,
      questionType: slot.questionType || 'mcq',
      pointsPerQuestion: slot.pointsPerQuestion,
      subItems: slot.subItems,
      includeVisuals: options?.includeVisuals !== false,
      fastMode: options?.fastMode,
    });
    return items.map((q) => ({ rowIndex: Number(slot.rowIndex) || 0, question: q }));
  }

  const ai = getClient();
  const byType = new Map<QuestionType, IndexedMatrixSlot[]>();
  for (const s of slots) {
    const qt: QuestionType = s.questionType || 'mcq';
    const arr = byType.get(qt) || [];
    arr.push(s);
    byType.set(qt, arr);
  }

  type GeneratedDraft = Awaited<ReturnType<typeof generateQuestionsAI>>[number];
  const finalResults: Array<{ rowIndex: number; question: GeneratedDraft }> = [];

  for (const [qType, groupSlots] of byType.entries()) {
    if (qType === 'essay' || groupSlots.length === 1) {
      for (const slot of groupSlots) {
        const safeCount = Math.min(Math.max(Math.round(Number(slot.count) || 1), 1), 10);
        const items = await generateQuestionsAI({
          grade: slot.grade,
          chapter: slot.chapter?.trim() || slot.topic,
          topic: slot.topic,
          specification: slot.specification,
          difficulty: slot.difficulty,
          count: safeCount,
          questionType: qType,
          pointsPerQuestion: slot.pointsPerQuestion,
          subItems: slot.subItems,
          includeVisuals: options?.includeVisuals !== false,
          fastMode: options?.fastMode,
        });
        for (const q of items) {
          finalResults.push({ rowIndex: Number(slot.rowIndex) || 0, question: q });
        }
      }
      continue;
    }

    const slotPlans = groupSlots.map((slot, slotIndex) => ({
      slotIndex,
      slot,
      count: Math.min(Math.max(Math.round(Number(slot.count) || 1), 1), 10),
      chapterLabel: (slot.chapter || slot.topic || 'Tổng hợp').trim(),
      topicLabel: (slot.topic || slot.chapter || 'Tổng hợp').trim(),
      points:
        typeof slot.pointsPerQuestion === 'number' && slot.pointsPerQuestion > 0
          ? Number(slot.pointsPerQuestion.toFixed(2))
          : getDefaultPointsForQuestionType(qType),
    }));

    const totalNeeded = slotPlans.reduce((sum, p) => sum + p.count, 0);
    const slotManifest = slotPlans
      .map((p) => {
        const specLine = p.slot.specification?.trim()
          ? ` | Đặc tả: "${p.slot.specification.trim()}"`
          : '';
        const subItemsLine =
          qType === 'true_false' && Array.isArray(p.slot.subItems) && p.slot.subItems.length > 0
            ? `\n  Các ý Đúng/Sai bắt buộc:\n${p.slot.subItems
                .slice(0, 4)
                .map(
                  (si, idx) =>
                    `    - ${si.label || `Ý ${['a', 'b', 'c', 'd'][idx]}`} [${si.difficulty}]: ${
                      si.content || p.topicLabel
                    }`
                )
                .join('\n')}`
            : '';
        return `- [NHÓM slotIndex=${p.slotIndex}] Sinh ĐÚNG ${p.count} câu · Lớp ${p.slot.grade} · Chương "${p.chapterLabel}" · Chủ đề "${p.topicLabel}" · Mức độ "${p.slot.difficulty}"${specLine}${subItemsLine}`;
      })
      .join('\n');

    const buckets: GeneratedDraft[][] = slotPlans.map(() => []);

    if (qType === 'true_false') {
      const prompt = `Sinh ĐÚNG ${totalNeeded} câu hỏi TRẮC NGHIỆM ĐÚNG/SAI (Phần II chuẩn 2025) phân bổ chính xác theo từng nhóm dưới đây:\n${slotManifest}

Với mỗi câu trả về JSON object gồm:
- "slotIndex": số nguyên khớp đúng chỉ số NHÓM ở trên.
- "content": đề dẫn bài toán ngắn gọn, sát đúng nội dung của nhóm đó.
- "trueFalseItems": ĐÚNG 4 mệnh đề tương ứng a), b), c), d) (không ghi tiền tố a), b)...), mỗi mệnh đề có "text" và "isTrue" (boolean).
- "explanation": giải thích ngắn gọn vì sao từng ý a, b, c, d Đúng/Sai.
Mọi công thức toán bọc trong $...$ chuẩn LaTeX. Trả về đúng ${totalNeeded} phần tử JSON.`;

      const arr = await generateJsonResilient<
        Array<{
          slotIndex: number;
          content: string;
          trueFalseItems: Array<{ text: string; isTrue: boolean }>;
          explanation: string;
        }>
      >(
        ai,
        {
          contents: prompt,
          config: {
            systemInstruction: buildMasterSystemInstruction(
              `Biên soạn câu hỏi Trắc nghiệm Đúng/Sai (Phần II) Toán THPT chuẩn GDPT 2018 (Kết nối tri thức với cuộc sống). Phân bổ đúng số lượng câu cho từng slotIndex. Tự kiểm chứng phép tính chính xác 100%, công thức chuẩn LaTeX. Trả về JSON đúng schema.`,
              'teacher',
              { compactForJson: true }
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  slotIndex: { type: Type.INTEGER },
                  content: { type: Type.STRING },
                  trueFalseItems: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        text: { type: Type.STRING },
                        isTrue: { type: Type.BOOLEAN },
                      },
                      required: ['text', 'isTrue'],
                    },
                  },
                  explanation: { type: Type.STRING },
                },
                required: ['slotIndex', 'content', 'trueFalseItems', 'explanation'],
              },
            },
          },
        },
        { fallback: [], maxFieldLen: 6000, salvageArray: true, fastMode: options?.fastMode }
      );

      for (const q of arr) {
        if (!q || typeof q.content !== 'string' || !q.content.trim()) continue;
        const sIdx = Math.round(Number(q.slotIndex));
        const plan =
          sIdx >= 0 && sIdx < slotPlans.length && buckets[sIdx].length < slotPlans[sIdx].count
            ? slotPlans[sIdx]
            : slotPlans.find((p) => buckets[p.slotIndex].length < p.count);
        if (!plan) continue;
        const rawItems = Array.isArray(q.trueFalseItems) ? q.trueFalseItems : [];
        const tfItems: [
          TrueFalseStatement,
          TrueFalseStatement,
          TrueFalseStatement,
          TrueFalseStatement,
        ] = [
          { text: (rawItems[0]?.text || 'Mệnh đề a').trim(), isTrue: Boolean(rawItems[0]?.isTrue) },
          { text: (rawItems[1]?.text || 'Mệnh đề b').trim(), isTrue: Boolean(rawItems[1]?.isTrue) },
          { text: (rawItems[2]?.text || 'Mệnh đề c').trim(), isTrue: Boolean(rawItems[2]?.isTrue) },
          { text: (rawItems[3]?.text || 'Mệnh đề d').trim(), isTrue: Boolean(rawItems[3]?.isTrue) },
        ];
        buckets[plan.slotIndex].push({
          grade: plan.slot.grade,
          chapter: plan.chapterLabel,
          topic: plan.topicLabel,
          difficulty: plan.slot.difficulty,
          questionType: 'true_false',
          content: q.content.trim(),
          options: [tfItems[0].text, tfItems[1].text, tfItems[2].text, tfItems[3].text],
          correctIndex: 0,
          trueFalseItems: tfItems,
          points: plan.points,
          explanation: (q.explanation || 'Đáp án theo hướng dẫn giải chuẩn GDPT 2018.').trim(),
        });
      }
    } else if (qType === 'short_answer') {
      const prompt = `Sinh ĐÚNG ${totalNeeded} câu hỏi TRẢ LỜI NGẮN (Phần III chuẩn 2025) phân bổ chính xác theo từng nhóm dưới đây:\n${slotManifest}

Với mỗi câu trả về JSON object gồm:
- "slotIndex": số nguyên khớp đúng chỉ số NHÓM ở trên.
- "content": đề bài rõ ràng, có yêu cầu làm tròn nếu ra số thập phân.
- "shortAnswer": ĐÁP SỐ NGẮN GỌN là 1 con số duy nhất tối đa 4 ký tự tính cả dấu âm và dấu phẩy thập phân (ví dụ: "12", "-4", "2,5").
- "explanation": lời giải ngắn gọn, chính xác dẫn đến đáp số trên.
Mọi công thức toán bọc trong $...$ chuẩn LaTeX. Trả về đúng ${totalNeeded} phần tử JSON.`;

      const arr = await generateJsonResilient<
        Array<{
          slotIndex: number;
          content: string;
          shortAnswer: string;
          explanation: string;
        }>
      >(
        ai,
        {
          contents: prompt,
          config: {
            systemInstruction: buildMasterSystemInstruction(
              `Biên soạn câu hỏi Trả lời ngắn (Phần III) Toán THPT chuẩn GDPT 2018. Phân bổ đúng số lượng câu cho từng slotIndex. Tính toán chính xác 100%, công thức chuẩn LaTeX. Trả về JSON đúng schema.`,
              'teacher',
              { compactForJson: true }
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  slotIndex: { type: Type.INTEGER },
                  content: { type: Type.STRING },
                  shortAnswer: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                },
                required: ['slotIndex', 'content', 'shortAnswer', 'explanation'],
              },
            },
          },
        },
        { fallback: [], maxFieldLen: 6000, salvageArray: true, fastMode: options?.fastMode }
      );

      for (const q of arr) {
        if (!q || typeof q.content !== 'string' || !q.content.trim()) continue;
        const sIdx = Math.round(Number(q.slotIndex));
        const plan =
          sIdx >= 0 && sIdx < slotPlans.length && buckets[sIdx].length < slotPlans[sIdx].count
            ? slotPlans[sIdx]
            : slotPlans.find((p) => buckets[p.slotIndex].length < p.count);
        if (!plan) continue;
        buckets[plan.slotIndex].push({
          grade: plan.slot.grade,
          chapter: plan.chapterLabel,
          topic: plan.topicLabel,
          difficulty: plan.slot.difficulty,
          questionType: 'short_answer',
          content: q.content.trim(),
          options: ['', '', '', ''],
          correctIndex: 0,
          shortAnswer: String(q.shortAnswer ?? '').trim().slice(0, 60) || '0',
          points: plan.points,
          explanation: (q.explanation || 'Lời giải chi tiết theo chương trình Toán THPT.').trim(),
        });
      }
    } else {
      // mcq multi-slot batch
      const prompt = `Sinh ĐÚNG ${totalNeeded} câu hỏi TRẮC NGHIỆM 4 LỰA CHỌN (Phần I) phân bổ chính xác theo từng nhóm dưới đây:\n${slotManifest}

Với mỗi câu trả về JSON object gồm:
- "slotIndex": số nguyên khớp đúng chỉ số NHÓM ở trên.
- "content": đề bài khác nhau, không trùng lặp, sát đúng chủ đề & mức độ của nhóm đó.
- "options": ĐÚNG 4 phương án trả lời (KHÔNG ghi tiền tố A., B., C., D.).
- "correctIndex": số nguyên từ 0 đến 3.
- "explanation": lời giải chi tiết ngắn gọn, chính xác.
Mọi công thức toán bọc trong $...$ chuẩn LaTeX. Trả về đúng ${totalNeeded} phần tử JSON.`;

      const arr = await generateJsonResilient<
        Array<{
          slotIndex: number;
          content: string;
          options: string[];
          correctIndex: number;
          explanation: string;
        }>
      >(
        ai,
        {
          contents: prompt,
          config: {
            systemInstruction: buildMasterSystemInstruction(
              `Biên soạn câu hỏi trắc nghiệm Toán THPT chuẩn GDPT 2018 (Kết nối tri thức với cuộc sống). Phân bổ đúng số lượng câu cho từng slotIndex. Tự kiểm chứng phép tính và chỉ có đúng 1 đáp án chính xác, công thức chuẩn LaTeX. Trả về JSON đúng schema.`,
              'teacher',
              { compactForJson: true }
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  slotIndex: { type: Type.INTEGER },
                  content: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correctIndex: { type: Type.INTEGER },
                  explanation: { type: Type.STRING },
                },
                required: ['slotIndex', 'content', 'options', 'correctIndex', 'explanation'],
              },
            },
          },
        },
        { fallback: [], maxFieldLen: 6000, salvageArray: true, fastMode: options?.fastMode }
      );

      for (const q of arr) {
        if (!q || typeof q.content !== 'string' || !q.content.trim()) continue;
        const sIdx = Math.round(Number(q.slotIndex));
        const plan =
          sIdx >= 0 && sIdx < slotPlans.length && buckets[sIdx].length < slotPlans[sIdx].count
            ? slotPlans[sIdx]
            : slotPlans.find((p) => buckets[p.slotIndex].length < p.count);
        if (!plan) continue;
        const rawOpts = Array.isArray(q.options) ? q.options : [];
        const opts: [string, string, string, string] = [
          String(rawOpts[0] ?? 'Đáp án A'),
          String(rawOpts[1] ?? 'Đáp án B'),
          String(rawOpts[2] ?? 'Đáp án C'),
          String(rawOpts[3] ?? 'Đáp án D'),
        ];
        buckets[plan.slotIndex].push({
          grade: plan.slot.grade,
          chapter: plan.chapterLabel,
          topic: plan.topicLabel,
          difficulty: plan.slot.difficulty,
          questionType: 'mcq',
          content: q.content.trim(),
          options: opts,
          correctIndex: Math.min(Math.max(Number(q.correctIndex ?? 0) || 0, 0), 3),
          points: plan.points,
          explanation: (q.explanation || 'Đáp án chuẩn theo chương trình Toán THPT.').trim(),
        });
      }
    }

    // Surgical top-up only if AI returned fewer items than requested for any slot
    for (const plan of slotPlans) {
      const current = buckets[plan.slotIndex];
      const missing = plan.count - current.length;
      if (missing > 0) {
        const extra = await generateQuestionsAI({
          grade: plan.slot.grade,
          chapter: plan.chapterLabel,
          topic: plan.topicLabel,
          specification: plan.slot.specification,
          difficulty: plan.slot.difficulty,
          count: missing,
          questionType: qType,
          pointsPerQuestion: plan.points,
          subItems: plan.slot.subItems,
          includeVisuals: options?.includeVisuals !== false,
          fastMode: options?.fastMode,
        });
        current.push(...extra.slice(0, missing));
      }
      for (const q of current.slice(0, plan.count)) {
        finalResults.push({ rowIndex: Number(plan.slot.rowIndex) || 0, question: q });
      }
    }
  }

  return finalResults;
}

export type VisualStyleCategory =
  | 'auto'
  | 'geometry_2d'
  | 'geometry_3d'
  | 'coordinate_graph'
  | 'real_world_model';

const VISUAL_DESIGN_RULES_BLOCK = `QUY TẮC THIẾT KẾ HÌNH VẼ CẤP GIÁO SƯ TOÁN HỌC — CHUẨN SÁCH GIÁO KHOA THPT (GeoGebra 3D / TikZ):
1. Chọn "kind" phù hợp nhất với bản chất bài toán:
   - "geometry_3d": Hình học không gian (hình chóp S.ABCD, S.ABC, tứ diện, lăng trụ, lập phương, hình hộp, hình nón, hình trụ, mặt cầu, Oxyz, giao tuyến, thiết diện, góc và khoảng cách).
     + QUY TẮC BẤT DI BẤT DỊCH CHO MỌI KHỐI ĐA DIỆN (chóp, tứ diện, lăng trụ, hộp, lập phương, Oxyz):
       (a) BẮT BUỘC khai báo TỌA ĐỘ ĐỀ-CÁC 3D THẬT (x, y, z) cho TẤT CẢ mọi điểm (mặt đáy nằm trên z = 0, trục +x hướng ra trước, +y hướng sang phải, +z hướng thẳng lên trên). Kiểm tra kỹ quan hệ song song (vectơ cùng phương), vuông góc (tích vô hướng = 0), tỷ lệ độ dài đúng 100% theo giả thiết!
       (b) BẮT BUỘC LIỆT KÊ ĐẦY ĐỦ 100% CÁC CẠNH KHUNG ĐA DIỆN TRONG "segments" (chóp tam giác đủ 6 cạnh; chóp tứ giác S.ABCD đủ 8 cạnh SA,SB,SC,SD,AB,BC,CD,DA; lăng trụ tam giác đủ 9 cạnh; hình hộp/lập phương đủ 12 cạnh) CỘNG THÊM mọi đoạn phụ đề bài/lời giải nhắc tới (MN, PQ, SO, SH, AC, BD...). TUYỆT ĐỐI KHÔNG BAO GIỜ chỉ vẽ mỗi đoạn phụ mà bỏ thiếu cạnh khung đa diện!
       (c) BẮT BUỘC liệt kê ĐẦY ĐỦ tất cả các mặt ngoài khép kín trong "faces" theo đúng thứ tự đỉnh đi vòng quanh chu vi mặt (chóp tam giác: 4 mặt; chóp tứ giác: 5 mặt; lăng trụ tam giác: 5 mặt; hình hộp: 6 mặt). Bộ máy chiếu 3D toán học sẽ TỰ ĐỘNG chọn góc nhìn thoáng nhất không trùng cạnh và TÍNH CHÍNH XÁC 100% nét liền / nét đứt (ray-casting mặt trước/mặt sau) — không cần tự đoán hình chiếu 2D!
     + MẪU TỌA ĐỘ 3D CHUẨN GIÁO SƯ (tỷ lệ đẹp, không trùng cạnh, không suy biến):
       * Chóp S.ABCD đáy hình thang AB // CD (đáy lớn AB, đáy nhỏ CD): A(0,0,0), B(0,5.2,0), C(3.2,4.0,0), D(3.2,1.0,0), S(1.0,1.6,4.4); faces: [[A,B,C,D],[S,A,B],[S,B,C],[S,C,D],[S,D,A]]; segments bắt buộc có đủ 8 cạnh SA,SB,SC,SD,AB,BC,CD,DA + các đoạn phụ.
       * Chóp S.ABCD đáy hình bình hành / hình thoi: A(0,0,0), B(0,4.4,0), C(3.0,5.2,0), D(3.0,0.8,0), S(1.1,1.8,4.4).
       * Chóp S.ABCD có SA ⊥ (ABCD) (đáy HCN/vuông): A(0,0,0), B(0,4.2,0), C(3.2,4.2,0), D(3.2,0,0), S(0,0,4.2); thêm rightAngles tại A (S-A-B và S-A-D).
       * Chóp đều S.ABCD tâm O: A(0,0,0), B(0,4,0), C(4,4,0), D(4,0,0), O(2,2,0), S(2,2,4.6); thêm AC, BD, SO (SO màu "#DC2626") và rightAngles tại O (S-O-A).
       * Chóp tam giác / Tứ diện S.ABC: A(0,0,0), B(3.6,1.4,0), C(0.4,4.8,0), S(0.8,1.5,4.2); faces: [[A,B,C],[S,A,B],[S,B,C],[S,C,A]]; đủ 6 cạnh SA,SB,SC,AB,BC,CA.
       * Lăng trụ đứng ABC.A'B'C': A(0,0,0), B(3.4,1.3,0), C(0.3,4.5,0), A'(0,0,4.2), B'(3.4,1.3,4.2), C'(0.3,4.5,4.2); faces: 5 mặt khép kín; đủ 9 cạnh khung.
       * Hình hộp / lập phương ABCD.A'B'C'D': đáy A(0,0,0), B(0,4,0), C(3.2,4,0), D(3.2,0,0); trên A'(0,0,3.6), B'(0,4,3.6), C'(3.2,4,3.6), D'(3.2,0,3.6); faces: 6 mặt khép kín; đủ 12 cạnh khung.
     + QUY TẮC TỌA ĐỘ ĐIỂM PHỤ CHÍNH XÁC GIẢI TÍCH 100%:
       * Trung điểm M của XY: ((xX+xY)/2, (yX+yY)/2, (zX+zY)/2).
       * Điểm M chia đoạn XY theo tỉ số XM = k·XY: (xX + k*(xY-xX), yX + k*(yY-yX), zX + k*(zY-zX)).
       * Trọng tâm G của tam giác XYZ: ((xX+xY+xZ)/3, (yX+yY+yZ)/3, (zX+zY+zZ)/3).
       * Giao điểm hai đường thẳng (VD: O = AC ∩ BD, I = AD ∩ BC): tính đúng nghiệm hình học giao điểm trên mặt phẳng tương ứng!
     + MÀU SẮC & ĐỘ TRỰC QUAN CHUẨN SGK:
       * Cạnh khung đa diện KHÔNG gán màu sặc sỡ (để trống color để engine tự vẽ nét liền đen mực #0F172A / nét đứt xám đậm #475569).
       * Đường cao / khoảng cách dùng color: "#DC2626"; đường giao tuyến / đoạn nối trung điểm / thiết diện (MN, PQ...) dùng color: "#0D9488" hoặc "#2563EB".
       * TUYỆT ĐỐI KHÔNG tô đục các mặt bên gây che nét khuất! Chỉ dùng "polygons" để tô đáy thật nhạt (opacity: 0.12) hoặc tô thiết diện giải bài (fill: "#0D9488", opacity: 0.18).
     + Với khối tròn xoay (hình nón, hình trụ, mặt cầu): dùng "ellipses" với dashedTop:true cho mặt đáy tròn / đường xích đạo ở hệ tọa độ 2D (không ghi z).
     + Dùng "rightAngles" để ký hiệu góc vuông ⊥ (hệ thống tự dựng ký hiệu hình bình hành phối cảnh 3D chuẩn SGK!) và "angles" để vẽ cung góc (VD: ∠SCA = 60°).
   - "geometry_2d": Hình học phẳng, tọa độ Oxy, tam giác, tứ giác, đường tròn, tiếp tuyến, vectơ (arrow:true), elip/parabol hình học.
     + Đặt tọa độ (x, y) đúng tỷ lệ hình học, không để nhãn điểm đè lên nhau. Dùng "rightAngles", "angles", "circles", "polygons" khi thích hợp.
   - "coordinate_graph": Khảo sát hàm số, đồ thị parabol/bậc 3/phân thức/mũ-logarit/lượng giác, tương giao, diện tích hình phẳng tích phân.
     + Đặt xRange, yRange bao trọn cực trị/giao điểm; "curves" dùng biểu thức đại số thuần (VD: "x^3 - 3*x + 1", "(2*x - 1)/(x - 1)", "-0.02*x^2 + 8"); đánh dấu điểm đặc biệt trong "points", tiệm cận/tiếp tuyến trong "segments" (dashed:true cho tiệm cận), miền diện tích trong "polygons".
   - "real_world_model": Bài toán thực tế (cầu vòm parabol, cổng chào, tháp/cây đo góc nâng, thang tựa tường, bể chứa trụ/nón/hộp chữ nhật, bánh xe đu quay, quỹ đạo chuyển động, đo khoảng cách qua sông...).
     + Kết hợp "polygons" (tòa nhà, mặt đất, mặt nước, thân bể), "curves" (vòm cầu parabol, quỹ đạo), "ellipses" (bể tròn, bánh xe, mặt cắt trụ với dashedTop:true), "segments" (kích thước kèm label như "40 m", "h = 12 m"), "rightAngles", "angles" ("30°", "45°"), và "annotations" ghi rõ đối tượng thực tế ("Mặt đất", "Đỉnh tháp", "Mặt nước", "Vòm cầu").
   - "number_line": Trục xét dấu tam thức / đạo hàm / bất phương trình ("marks", "signs").
   - "flow_diagram": CHỈ dùng khi bài toán thuần đại số/xác suất/tổ hợp hoàn toàn không có hình học, đồ thị hay mô hình không gian.
2. "caption": chú thích ngắn gọn tiếng Việt chuẩn mực dưới hình vẽ.`;

/**
 * Generates mathematically accurate diagram(s) for Question stem (Đề bài),
 * Solution/Answer Key (Đáp án), or BOTH synchronized in a single AI call.
 * Optionally generates a structured solution guide for Essay prompts when missing.
 */
export async function generateQuestionVisualPairAI(params: {
  grade?: GradeLevel;
  chapter?: string;
  topic?: string;
  questionType?: QuestionType;
  content: string;
  explanation?: string;
  target: 'question' | 'solution' | 'both';
  styleCategory?: VisualStyleCategory;
  customHint?: string;
  maxPoints?: number;
  alsoGenerateSolutionText?: boolean;
}): Promise<{
  visualSpec?: SlideVisualSpec;
  solutionVisualSpec?: SlideVisualSpec;
  solutionGuide?: string;
}> {
  const ai = getClient();
  const categoryInstruction =
    params.styleCategory && params.styleCategory !== 'auto'
      ? `\nLOẠI HÌNH GIÁO VIÊN CHỌN BẮT BUỘC: kind = "${params.styleCategory}".`
      : '';
  const hintClause = params.customHint?.trim()
    ? `\nYêu cầu bổ sung của giáo viên về hình vẽ: "${params.customHint.trim()}"`
    : '';
  const explanationBlock = params.explanation?.trim()
    ? `\nLỜI GIẢI / ĐÁP ÁN HIỆN CÓ:\n${params.explanation.slice(0, 2600)}`
    : '\n(Chưa có lời giải sẵn — hãy tự giải bài toán chính xác 100% trước khi vẽ hình).';

  if (params.target === 'both') {
    const needGuide = Boolean(params.alsoGenerateSolutionText && !params.explanation?.trim());
    const prompt = `Hãy phân tích bài Toán THPT lớp ${params.grade || '12'} (chương "${params.chapter || 'Toán THPT'}", chủ đề "${params.topic || ''}") dưới đây và thiết kế ĐỒNG BỘ CẢ 2 HÌNH MINH HỌA chuẩn Sách giáo khoa:
1) "visualSpec" — HÌNH MINH HỌA ĐỀ BÀI:
   - Sạch đẹp, chính xác 100% theo giả thiết đề bài (đúng tên đỉnh, kích thước, góc, hàm số, bối cảnh thực tế).
   - TUYỆT ĐỐI KHÔNG vẽ thêm đường phụ giải bài, KHÔNG tô điểm/góc là đáp số để giữ tính khách quan cho đề thi/bài tập!
2) "solutionVisualSpec" — HÌNH MINH HỌA ĐÁP ÁN / HƯỚNG DẪN CHẤM:
   - Giữ nguyên hệ tọa độ, tỷ lệ và tên đỉnh của "visualSpec".
   - VẼ THÊM đầy đủ các nét phụ phục vụ lời giải (đường cao phụ SH, hình chiếu vuông góc HK, mặt phẳng/thiết diện tô màu trong "polygons", góc cần tính trong "angles", ký hiệu vuông góc trong "rightAngles", tọa độ cực trị/giao điểm/đáp số) bằng màu nổi bật "#DC2626" hoặc "#0D9488".${
     needGuide
       ? `\n3) "solutionGuide" — ĐÁP ÁN & HƯỚNG DẪN CHẤM CHI TIẾT (thang điểm ${params.maxPoints ?? 2} điểm, chia bước rõ ràng +0,25đ / +0,5đ, mọi công thức bọc trong $...$ chuẩn LaTeX).`
       : ''
   }

ĐỀ BÀI:
${params.content.slice(0, 2400)}${explanationBlock}${categoryInstruction}${hintClause}

${VISUAL_DESIGN_RULES_BLOCK}
Trả về ĐÚNG 1 đối tượng JSON theo schema.`;

    const raw = await generateJsonResilient<{
      visualSpec?: Partial<SlideVisualSpec>;
      solutionVisualSpec?: Partial<SlideVisualSpec>;
      solutionGuide?: string;
    } | null>(
      ai,
      {
        contents: prompt,
        config: {
          systemInstruction: buildMasterSystemInstruction(
            `Giáo sư Hình học Không gian & Chuyên gia đồ họa Toán học THPT chuẩn Sách giáo khoa Việt Nam (GeoGebra 3D / TikZ).
- Với đa diện không gian 3D ("geometry_3d"), BẮT BUỘC:
  1) Khai báo tọa độ Đề-các 3D thật (x, y, z) chính xác giải tích 100% theo giả thiết (song song, vuông góc, tỷ lệ, trung điểm, giao điểm; đáy z=0, chiều cao +z).
  2) Liệt kê ĐẦY ĐỦ 100% tất cả các cạnh khung của khối đa diện trong "segments" (VD chóp tứ giác đủ 8 cạnh khung + đoạn phụ) và ĐẦY ĐỦ tất cả các mặt ngoài khép kín trong "faces" theo đúng thứ tự vòng quanh mặt.
  3) Để trống color của cạnh khung đa diện để bộ máy chiếu 3D tự tính chính xác 100% nét liền / nét đứt; chỉ tô đáy thật nhạt hoặc thiết diện, KHÔNG tô đục mặt bên.
- Hình đề bài ("visualSpec") sạch, không lộ đáp án; Hình đáp án ("solutionVisualSpec") giữ nguyên toàn bộ đỉnh, tọa độ (x, y, z), đủ cạnh khung & "faces", đồng thời bổ sung nét phụ màu nổi bật ("#DC2626", "#0D9488").
- Trả về duy nhất 1 đối tượng JSON chuẩn schema.`,
            'teacher',
            { compactForJson: true }
          ),
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              visualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
              solutionVisualSpec: SLIDE_VISUAL_SPEC_SCHEMA,
              ...(needGuide ? { solutionGuide: { type: Type.STRING } } : {}),
            },
            required: ['visualSpec', 'solutionVisualSpec'],
          },
        },
      },
      { fallback: null, maxFieldLen: 8000 }
    );

    const visualSpec = normalizeVisualSpec(raw?.visualSpec);
    const solutionVisualSpec = normalizeVisualSpec(raw?.solutionVisualSpec);
    const solutionGuide =
      needGuide && typeof raw?.solutionGuide === 'string' && raw.solutionGuide.trim()
        ? normalizeRichMathString(raw.solutionGuide.trim())
        : undefined;

    if (!visualSpec && !solutionVisualSpec) {
      throw new Error(
        'AI chưa thể dựng hình vẽ phù hợp cho bài toán này. Thầy/cô thử mô tả thêm gợi ý hình vẽ nhé!'
      );
    }
    return {
      visualSpec: visualSpec || solutionVisualSpec,
      solutionVisualSpec: solutionVisualSpec || visualSpec,
      ...(solutionGuide ? { solutionGuide } : {}),
    };
  }

  const isQuestionOnly = params.target === 'question';
  const prompt = isQuestionOnly
    ? `Hãy phân tích bài Toán THPT lớp ${params.grade || '12'} (chương "${params.chapter || 'Toán THPT'}", chủ đề "${params.topic || ''}") dưới đây và thiết kế ĐÚNG 1 HÌNH MINH HỌA ĐỀ BÀI ("visualSpec") thật chuẩn xác, rõ nét như sách giáo khoa để chèn vào đề thi / bài tập cho học sinh.
CHÚ Ý: Đây là HÌNH ĐỀ BÀI — chỉ thể hiện đúng giả thiết đề bài cho (đỉnh, kích thước, góc, đồ thị hoặc mô hình thực tế), KHÔNG vẽ lộ nét phụ giải bài hay ghi đáp án!

ĐỀ BÀI:
${params.content.slice(0, 2400)}${categoryInstruction}${hintClause}

${VISUAL_DESIGN_RULES_BLOCK}
Trả về ĐÚNG 1 đối tượng JSON theo schema.`
    : `Hãy phân tích kỹ đề bài Toán THPT lớp ${params.grade || '12'} (chương "${params.chapter || 'Toán THPT'}", chủ đề "${params.topic || ''}") và lời giải chi tiết dưới đây, sau đó thiết kế ĐÚNG 1 HÌNH MINH HỌA ĐÁP ÁN / HƯỚNG DẪN CHẤM ("visualSpec") thật chuẩn xác, rõ nét như sách giáo khoa để chèn vào đáp án Word và hiển thị cho học sinh.
CHÚ Ý: Đây là HÌNH ĐÁP ÁN — hãy thể hiện đầy đủ cả hình gốc lẫn các nét phụ giải bài (đường cao phụ, hình chiếu vuông góc, góc cần tìm, thiết diện tô màu, điểm cực trị/giao điểm) bằng màu nổi bật "#DC2626" hoặc "#0D9488".

ĐỀ BÀI:
${params.content.slice(0, 2200)}${explanationBlock}${categoryInstruction}${hintClause}

${VISUAL_DESIGN_RULES_BLOCK}
Trả về ĐÚNG 1 đối tượng JSON theo schema.`;

  const raw = await generateJsonResilient<Partial<SlideVisualSpec> | null>(
    ai,
    {
      contents: prompt,
      config: {
        systemInstruction: buildMasterSystemInstruction(
          `Chuyên gia vẽ hình học 2D/3D, đồ thị và mô hình bài toán thực tế Toán THPT chuẩn Sách giáo khoa Việt Nam (GeoGebra 3D / TikZ style).
- Với đa diện không gian 3D ("geometry_3d"), BẮT BUỘC khai báo tọa độ Đề-các 3D thật (x, y, z) chính xác theo giả thiết hình học (đáy z=0, chiều cao +z) và danh sách mặt ngoài "faces" để bộ chiếu 3D tự tính nét liền/nét đứt chính xác 100%.
- Hình vẽ phải sạch, dễ quan sát, không tô đục mặt bên, rõ nét khi in lên giấy A4 Word (.docx).
- Trả về duy nhất 1 đối tượng JSON chuẩn schema.`,
          'teacher',
          { compactForJson: true }
        ),
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: SLIDE_VISUAL_SPEC_SCHEMA,
      },
    },
    { fallback: null, maxFieldLen: 6000 }
  );

  const normalized = normalizeVisualSpec(raw);
  if (!normalized) {
    throw new Error(
      'AI chưa thể dựng hình vẽ phù hợp cho câu hỏi này. Thầy/cô thử mô tả thêm gợi ý hình vẽ nhé!'
    );
  }

  return isQuestionOnly ? { visualSpec: normalized } : { solutionVisualSpec: normalized };
}

/**
 * Backward-compatible wrapper that generates a solution diagram for a math question.
 */
export async function generateSolutionVisualAI(params: {
  grade?: GradeLevel;
  chapter?: string;
  topic?: string;
  questionType?: QuestionType;
  content: string;
  explanation: string;
  customHint?: string;
  styleCategory?: VisualStyleCategory;
}): Promise<SlideVisualSpec> {
  const res = await generateQuestionVisualPairAI({
    ...params,
    target: 'solution',
  });
  if (!res.solutionVisualSpec) {
    throw new Error('AI chưa thể dựng hình vẽ phù hợp cho câu hỏi này.');
  }
  return res.solutionVisualSpec;
}

export interface ParsedMatrixResult {
  examTitle?: string;
  grade: GradeLevel;
  durationMinutes?: number;
  summaryNote?: string;
  matrix: MatrixRow[];
}

export async function parseMatrixDocumentWithAI(params: {
  structuredText?: string;
  multimodalFile?: { fileName: string; mimeType: string; dataBase64: string };
  defaultGrade: GradeLevel;
}): Promise<ParsedMatrixResult> {
  const ai = getClient();
  const promptText = `Bạn là Tổ trưởng Tổ Toán THPT chuyên thẩm định MA TRẬN và BẢN ĐẶC TẢ đề kiểm tra theo Công văn 7991 / GDPT 2018 (bộ sách Kết nối tri thức với cuộc sống).

NHIỆM VỤ: Đọc KỸ TỪNG HÀNG, TỪNG CỘT của bảng Ma trận đề kiểm tra (và Bảng đặc tả đề kiểm tra nếu có kèm trong cùng tài liệu) để chuyển đổi CHÍNH XÁC 100% thành JSON cấu trúc đề thi, KHÔNG bỏ sót bất kỳ chương, nội dung kiến thức, dạng câu hay mức độ nào!

QUY TẮC BẮT BUỘC KHI ĐỌC BẢNG MA TRẬN VIỆT NAM:
1. Đọc kỹ các dòng tiêu đề nhiều tầng (merged headers):
   - Nhóm cột 1: "Nhiều lựa chọn" / "Trắc nghiệm khách quan (TNKQ)" / "Phần I" → questionType = "mcq" (chia các cột con Biết / Hiểu / Vận dụng [VDC]).
   - Nhóm cột 2: "Đúng - Sai" / "Đúng/Sai" / "Phần II" → questionType = "true_false" (chia Biết / Hiểu / VD).
   - Nhóm cột 3: "Trả lời ngắn" / "TLN" / "Phần III" → questionType = "short_answer" (chia Biết / Hiểu / VD).
   - Nhóm cột 4: "Tự luận" / "TL" / "Phần IV" → questionType = "essay" (chia Biết / Hiểu / VD / VDC).
2. QUY TẮC CỰC KỲ QUAN TRỌNG CHO PHẦN II (TRẮC NGHIỆM ĐÚNG/SAI — "true_false") VÀ PHẦN IV (TỰ LUẬN — "essay"):
   - PHẦN II ("true_false"):
     * Trong nhiều ma trận theo CV 7991, bảng đếm theo **SỐ Ý (a, b, c, d)** ở từng mức độ (VD: cùng 1 bài/chủ đề có 2 ý Biết + 1 ý Hiểu + 1 ý VD = 4 ý = ĐÚNG 1 CÂU ĐÚNG/SAI = 1,0 điểm; hoặc toàn Phần II có 8 ý = ĐÚNG 2 CÂU ĐÚNG/SAI = 2,0 điểm; hoặc ghi dạng "1(2ý)", "0,5", "C1a, C1b", "C1c, C1d").
     * BẮT BUỘC đối chiếu với hàng "Tổng số câu" và "Tổng số điểm / Tỉ lệ %" của Phần II ở cuối bảng!
     * TÁCH MỖI CÂU ĐÚNG/SAI THÀNH 1 DÒNG RIÊNG (count = 1, pointsPerQuestion = 1.0 hoặc theo điểm của ma trận). Ví dụ: Phần II có 2 câu Đúng/Sai → tạo 2 dòng "true_false" riêng biệt (mỗi dòng count = 1). KHÔNG tách 4 ý thành 4 câu riêng!
     * VỚI MỖI DÒNG "true_false" (count = 1), BẮT BUỘC xuất mảng "subItems" gồm ĐÚNG 4 phần tử tương ứng 4 ý:
       + label: "Ý a", "Ý b", "Ý c", "Ý d"
       + content: yêu cầu cần đạt / nội dung cụ thể của đúng ý đó (trích từ Bảng đặc tả nếu có; nếu ma trận chỉ ghi số lượng ý ở cột Biết/Hiểu/VD thì diễn giải ngắn gọn, sát đúng đơn vị kiến thức và mức độ của ý đó).
       + difficulty: mức độ tư duy CHÍNH XÁC của riêng ý đó ("Nhận biết" | "Thông hiểu" | "Vận dụng" | "Vận dụng cao") khớp 100% số lượng ý ở từng cột Biết / Hiểu / VD của ma trận! (VD: nếu ma trận có 2 Biết, 1 Hiểu, 1 VD cho câu đó → 2 ý là "Nhận biết", 1 ý "Thông hiểu", 1 ý "Vận dụng").
     * Đồng thời ghi tóm tắt ngắn gọn vào "specification" (VD: "2 NB · 1 TH · 1 VD").
   - PHẦN IV ("essay"):
     * Ưu tiên tách MỖI CÂU / BÀI TỰ LUẬN thành 1 dòng riêng (count = 1) kèm đúng "pointsPerQuestion" của câu đó để giáo viên dễ kiểm tra từng bài! (Nếu ma trận gộp nhiều câu cùng một chuyên đề mà không tách được, giữ count = số câu).
     * VỚI MỖI DÒNG "essay", BẮT BUỘC xuất mảng "subItems" liệt kê đầy đủ từng ý con có trong câu tự luận đó (ví dụ: Câu tự luận có 2 ý a, b → subItems gồm 2 phần tử label "Ý a", "Ý b"; nếu câu chỉ có 1 yêu cầu duy nhất → 1 phần tử "Ý chính" hoặc "Câu 1"; nếu 1 dòng có nhiều câu tự luận con như Câu 1a, 1b, Câu 2 → liệt kê đầy đủ từng ý):
       + label: "Ý a", "Ý b", "Ý c"... (hoặc "Câu 1a", "Câu 1b"...)
       + content: nội dung / yêu cầu cần đạt chi tiết của đúng ý tự luận đó
       + difficulty: mức độ tư duy CHÍNH XÁC của riêng ý đó ("Nhận biết" | "Thông hiểu" | "Vận dụng" | "Vận dụng cao")
       + points: số điểm của riêng ý đó (VD: 0.5, 0.75, 1.0) sao cho tổng points các subItems khớp pointsPerQuestion * count!
3. BẢO TOÀN 100% "Chương/Chủ đề" VÀ "Nội dung/Đơn vị kiến thức":
   - Với MỌI ô có số câu > 0 (thuộc Phần I, II, III, IV và mức độ Biết / Hiểu / VD / VDC), tạo đúng 1 dòng trong mảng "matrix":
     * "chapter": tên Chương / Chủ đề lớn đầy đủ như trong cột "Chương/Chủ đề" (VD: "Chương VI. Hàm số mũ và hàm số lôgarit").
     * "topic": tên Nội dung / Đơn vị kiến thức cụ thể như trong cột "Nội dung/Đơn vị kiến thức" (VD: "Phương trình, bất phương trình mũ và lôgarit"). Nếu bảng chỉ có 1 cột chủ đề thì dùng tên đó cho cả chapter và topic.
     * "specification": Yêu cầu cần đạt / mô tả kỹ năng chi tiết trích từ **Bảng đặc tả** (nếu tài liệu có Bảng đặc tả tương ứng đúng nội dung & mức độ đó) hoặc ghi chú mã câu / phân bổ ý trong ô ma trận. Nếu không có mô tả chi tiết thì để chuỗi rỗng "".
     * "grade": "10" | "11" | "12" (nhận diện từ tiêu đề hoặc nội dung; nếu không rõ dùng "${params.defaultGrade}").
     * "difficulty": một trong đúng 4 giá trị ["Nhận biết", "Thông hiểu", "Vận dụng", "Vận dụng cao"] (ánh xạ: Biết/NB → "Nhận biết", Hiểu/TH → "Thông hiểu", VD → "Vận dụng", VDC → "Vận dụng cao").
     * "questionType": "mcq" | "true_false" | "short_answer" | "essay".
     * "count": số câu hỏi nguyên dương (>= 1).
     * "pointsPerQuestion": điểm chính xác của 1 câu ở dòng đó (tính chuẩn theo dòng "Tổng số điểm" / "Tỉ lệ %" trong bảng! VD: Phần I 12 câu = 3đ → 0.25; Phần II 2 câu = 2đ → 1.0; Phần III 4 câu = 2đ → 0.5 [hoặc 0.25 nếu bảng ghi 1đ cho 4 câu]; Phần IV lấy đúng điểm mỗi câu tự luận như 0.5, 1.0, 1.5, 2.0).
     * "subItems": BẮT BUỘC cho "true_false" (đúng 4 ý a, b, c, d kèm mức độ từng ý) và "essay" (đầy đủ các ý của câu tự luận kèm mức độ và điểm từng ý). Có thể để mảng rỗng [] cho "mcq" và "short_answer".
4. KIỂM TRA CHÉO BẮT BUỘC TRƯỚC KHI TRẢ KẾT QUẢ:
   - KHÔNG biến các hàng tổng cộng ("Tổng", "Tổng số câu", "Tổng số điểm", "Tỉ lệ %", "Tỉ lệ chung") thành dòng câu hỏi.
   - Cộng tổng số câu và tổng điểm của tất cả các dòng trong "matrix": PHẢI khớp chính xác với dòng "Tổng số câu" từng phần và "Tổng số điểm" (thường 10,0 điểm) trong tài liệu gốc!
   - Sắp xếp các dòng theo đúng thứ tự: Phần I (mcq) → Phần II (true_false) → Phần III (short_answer) → Phần IV (essay), trong mỗi phần giữ đúng thứ tự Chương / Nội dung như trong ma trận gốc.
5. Trích xuất thông tin chung của đề thi:
   - "examTitle": tên đề kiểm tra rút từ tiêu đề tài liệu (bỏ chữ "Ma trận", "Bản đặc tả", VD: "Đề kiểm tra cuối học kỳ II - Môn Toán 11").
   - "grade": "10" | "11" | "12".
   - "durationMinutes": thời gian làm bài bằng phút nếu có ghi trong tài liệu (mặc định 90).
   - "summaryNote": 1 câu ngắn tóm tắt cấu trúc nhận diện được (VD: "Nhận diện chuẩn 4 phần: 12 TN (3đ) + 2 Đ/S (2đ) + 4 TLN (2đ) + 3 Tự luận (3đ) = 10đ từ 4 chương, đã khớp Bảng đặc tả.").`;

  const trimmedStructuredText = (params.structuredText || '').trim();
  const compactDocText =
    trimmedStructuredText.length > 24000
      ? `${trimmedStructuredText.slice(0, 16000)}\n\n[...rút gọn phần giữa để tối ưu tốc độ...]\n\n${trimmedStructuredText.slice(-7000)}`
      : trimmedStructuredText;

  const textOnlyPrompt = `${promptText}\n\nNỘI DUNG TÀI LIỆU MA TRẬN (đã bảo toàn đầy đủ cấu trúc bảng, cột gộp và hàng gộp; giữ mỗi chuỗi content ngắn gọn <= 110 ký tự):\n${compactDocText}`;

  const contents = params.multimodalFile
    ? {
        parts: [
          { text: `Tài liệu Ma trận / Bản đặc tả "${params.multimodalFile.fileName}":` },
          {
            inlineData: {
              mimeType: params.multimodalFile.mimeType,
              data: params.multimodalFile.dataBase64,
            },
          },
          {
            text: `${promptText}${
              compactDocText
                ? `\n\nVĂN BẢN BỔ SUNG:\n${compactDocText.slice(0, 16000)}`
                : ''
            }`,
          },
        ],
      }
    : textOnlyPrompt;

  const matrixRequestConfig = {
    systemInstruction: buildMasterSystemInstruction(
      `Chuyên gia thẩm định Ma trận & Bản đặc tả đề kiểm tra Toán THPT theo Công văn 7991 và Chương trình GDPT 2018. Phân tích chính xác 100% bảng nhiều tầng cột, bảo toàn đầy đủ từng Chương/Chủ đề, từng Đơn vị kiến thức, từng Yêu cầu cần đạt, xuất chi tiết 4 ý (a, b, c, d) kèm mức độ cho mỗi câu Đúng/Sai và đầy đủ từng ý kèm mức độ, điểm cho mỗi câu Tự luận; giữ mô tả từng ý ngắn gọn súc tích (<= 100 ký tự); đối chiếu chặt chẽ tổng số câu & tổng điểm từng phần (I, II, III, IV). Trả về JSON đúng schema.`,
      'teacher',
      { compactForJson: true }
    ),
    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        examTitle: { type: Type.STRING },
        grade: { type: Type.STRING },
        durationMinutes: { type: Type.INTEGER },
        summaryNote: { type: Type.STRING },
        matrix: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              chapter: { type: Type.STRING },
              topic: { type: Type.STRING },
              specification: { type: Type.STRING },
              grade: { type: Type.STRING },
              difficulty: { type: Type.STRING },
              questionType: { type: Type.STRING },
              count: { type: Type.INTEGER },
              pointsPerQuestion: { type: Type.NUMBER },
              subItems: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    content: { type: Type.STRING },
                    difficulty: { type: Type.STRING },
                    points: { type: Type.NUMBER },
                  },
                  required: ['label', 'content', 'difficulty'],
                },
              },
            },
            required: ['topic', 'grade', 'difficulty', 'questionType', 'count'],
          },
        },
      },
      required: ['grade', 'matrix'],
    },
  };

  const hasTextFallbackForMultimodal = Boolean(
    params.multimodalFile && compactDocText.length >= 120
  );

  const parsed = await generateJsonResilient<{
    examTitle?: string;
    grade?: string;
    durationMinutes?: number;
    summaryNote?: string;
    matrix?: Array<{
      chapter?: string;
      topic?: string;
      specification?: string;
      grade?: string;
      difficulty?: string;
      questionType?: string;
      count?: number;
      pointsPerQuestion?: number;
      subItems?: Array<{
        label?: string;
        content?: string;
        difficulty?: string;
        points?: number;
      }>;
    }>;
  }>(
    ai,
    {
      contents,
      config: matrixRequestConfig,
    },
    {
      fallback: { grade: params.defaultGrade, matrix: [] },
      maxFieldLen: 3000,
      salvageObjectArrayKey: 'matrix',
      minSalvageCount: 1,
      fastMode: true,
      perAttemptTimeoutMs: Boolean(process.env.VERCEL) ? 20_000 : 34_000,
      overallTimeoutMs: Boolean(process.env.VERCEL) ? 46_000 : 90_000,
      ...(hasTextFallbackForMultimodal
        ? {
            textOnlyFallbackRequest: {
              contents: textOnlyPrompt,
              config: matrixRequestConfig,
            },
          }
        : {}),
    }
  );

  const validTypes: QuestionType[] = ['mcq', 'true_false', 'short_answer', 'essay'];
  const validGrades: GradeLevel[] = ['10', '11', '12'];
  const detectedGrade: GradeLevel = validGrades.includes(parsed.grade as GradeLevel)
    ? (parsed.grade as GradeLevel)
    : params.defaultGrade;

  const normalizeDifficulty = (raw?: string): DifficultyLevel => {
    const d = (raw || '').trim().toLowerCase();
    if (d.includes('nhận biết') || d === 'biết' || d === 'nb') return 'Nhận biết';
    if (d.includes('thông hiểu') || d === 'hiểu' || d === 'th') return 'Thông hiểu';
    if (d.includes('vận dụng cao') || d === 'vdc') return 'Vận dụng cao';
    if (d.includes('vận dụng') || d === 'vd') return 'Vận dụng';
    return 'Thông hiểu';
  };

  const diffShortTag = (d: DifficultyLevel): string => {
    if (d === 'Nhận biết') return 'NB';
    if (d === 'Thông hiểu') return 'TH';
    if (d === 'Vận dụng') return 'VD';
    return 'VDC';
  };

  const buildDefaultTfSubItems = (
    topic: string,
    rawSubItems: Array<{ label?: string; content?: string; difficulty?: string }>
  ): MatrixSubItem[] => {
    const defaultDiffs: DifficultyLevel[] = ['Nhận biết', 'Nhận biết', 'Thông hiểu', 'Vận dụng'];
    const labels = ['Ý a', 'Ý b', 'Ý c', 'Ý d'];
    return labels.map((lbl, idx) => {
      const src = rawSubItems[idx];
      return {
        label: src?.label?.trim() ? src.label.trim().slice(0, 32) : lbl,
        content: src?.content?.trim()
          ? src.content.trim().slice(0, 260)
          : `${lbl} — ${topic}`,
        difficulty: src?.difficulty ? normalizeDifficulty(src.difficulty) : defaultDiffs[idx],
      };
    });
  };

  const buildEssaySubItems = (
    topic: string,
    count: number,
    ptsPerQ: number,
    fallbackDiff: DifficultyLevel,
    rawSubItems: Array<{ label?: string; content?: string; difficulty?: string; points?: number }>
  ): MatrixSubItem[] => {
    const cleaned = rawSubItems
      .filter((si) => Boolean((si.content || si.label || '').trim()))
      .slice(0, 12)
      .map((si, idx) => {
        const sub: MatrixSubItem = {
          label: si.label?.trim()
            ? si.label.trim().slice(0, 32)
            : `Ý ${String.fromCharCode(97 + idx)}`,
          content: String(si.content || topic).trim().slice(0, 260),
          difficulty: si.difficulty ? normalizeDifficulty(si.difficulty) : fallbackDiff,
        };
        if (typeof si.points === 'number' && Number.isFinite(si.points) && si.points > 0) {
          sub.points = Number(si.points.toFixed(2));
        }
        return sub;
      });
    if (cleaned.length > 0) return cleaned;

    // Synthesize clean default sub-items so every essay row expands cleanly
    if (count > 1) {
      return Array.from({ length: Math.min(count, 6) }, (_, idx) => ({
        label: `Câu ${idx + 1}`,
        content: `${topic} (Câu ${idx + 1})`,
        difficulty: fallbackDiff,
        points: ptsPerQ,
      }));
    }
    if (ptsPerQ >= 1.5) {
      const p1 = Number((ptsPerQ * 0.4).toFixed(2));
      const p2 = Number((ptsPerQ - p1).toFixed(2));
      return [
        {
          label: 'Ý a',
          content: `Yêu cầu cơ bản — ${topic}`,
          difficulty: fallbackDiff === 'Vận dụng cao' ? 'Vận dụng' : 'Thông hiểu',
          points: p1,
        },
        {
          label: 'Ý b',
          content: `Yêu cầu mở rộng / vận dụng — ${topic}`,
          difficulty: fallbackDiff,
          points: p2,
        },
      ];
    }
    return [
      {
        label: 'Ý a',
        content: topic,
        difficulty: fallbackDiff,
        points: ptsPerQ,
      },
    ];
  };

  const partOrder: Record<QuestionType, number> = {
    mcq: 0,
    true_false: 1,
    short_answer: 2,
    essay: 3,
  };

  const rawRows = Array.isArray(parsed.matrix) ? parsed.matrix : [];
  const expandedRows: MatrixRow[] = [];

  for (const r of rawRows) {
    if (!(typeof r.count === 'number' && r.count > 0 && Boolean((r.topic || r.chapter || '').trim()))) {
      continue;
    }
    const qType: QuestionType = validTypes.includes(r.questionType as QuestionType)
      ? (r.questionType as QuestionType)
      : 'mcq';
    const pts =
      typeof r.pointsPerQuestion === 'number' && r.pointsPerQuestion > 0 && r.pointsPerQuestion <= 10
        ? Number(r.pointsPerQuestion.toFixed(2))
        : getDefaultPointsForQuestionType(qType);
    const cleanTopic = String(r.topic || r.chapter || 'Chuyên đề tổng hợp').trim().slice(0, 200);
    const cleanChapter = String(r.chapter || '').trim().slice(0, 200);
    const cleanSpec = String(r.specification || '').trim().slice(0, 400);
    const rowGrade: GradeLevel = validGrades.includes(r.grade as GradeLevel)
      ? (r.grade as GradeLevel)
      : detectedGrade;
    const rowDiff = normalizeDifficulty(r.difficulty);
    const rowCount = Math.min(Math.max(Math.round(r.count || 1), 1), 30);
    const rawSubs = Array.isArray(r.subItems) ? r.subItems : [];

    // Split multi-question True/False rows into 1 row per question so each drops down into 4 crisp sub-items (a, b, c, d)
    if (qType === 'true_false') {
      const splitCount = Math.min(rowCount, 8);
      for (let qIdx = 0; qIdx < splitCount; qIdx++) {
        const chunk = rawSubs.slice(qIdx * 4, qIdx * 4 + 4);
        const subItems = buildDefaultTfSubItems(cleanTopic, chunk);
        const autoSpec =
          cleanSpec ||
          subItems.map((si) => `${si.label} [${diffShortTag(si.difficulty)}]`).join(' · ');
        const row: MatrixRow = {
          topic: splitCount > 1 ? `${cleanTopic} (Câu ${qIdx + 1})` : cleanTopic,
          grade: rowGrade,
          difficulty: rowDiff,
          questionType: 'true_false',
          count: 1,
          pointsPerQuestion: pts,
          subItems,
        };
        if (cleanChapter) row.chapter = cleanChapter;
        if (autoSpec) row.specification = autoSpec.slice(0, 400);
        expandedRows.push(row);
      }
      continue;
    }

    if (qType === 'essay') {
      const subItems = buildEssaySubItems(cleanTopic, rowCount, pts, rowDiff, rawSubs);
      const autoSpec =
        cleanSpec ||
        subItems
          .map(
            (si) =>
              `${si.label} [${diffShortTag(si.difficulty)}${si.points ? ` · ${si.points}đ` : ''}]`
          )
          .join(' · ');
      const row: MatrixRow = {
        topic: cleanTopic,
        grade: rowGrade,
        difficulty: rowDiff,
        questionType: 'essay',
        count: rowCount,
        pointsPerQuestion: pts,
        subItems,
      };
      if (cleanChapter) row.chapter = cleanChapter;
      if (autoSpec) row.specification = autoSpec.slice(0, 400);
      expandedRows.push(row);
      continue;
    }

    const row: MatrixRow = {
      topic: cleanTopic,
      grade: rowGrade,
      difficulty: rowDiff,
      questionType: qType,
      count: rowCount,
      pointsPerQuestion: pts,
    };
    if (cleanChapter) row.chapter = cleanChapter;
    if (cleanSpec) row.specification = cleanSpec;
    expandedRows.push(row);
  }

  const normalizedRows: MatrixRow[] = expandedRows.sort(
    (a, b) => partOrder[a.questionType || 'mcq'] - partOrder[b.questionType || 'mcq']
  );

  const duration =
    typeof parsed.durationMinutes === 'number' &&
    parsed.durationMinutes >= 15 &&
    parsed.durationMinutes <= 180
      ? Math.round(parsed.durationMinutes)
      : undefined;

  return {
    examTitle: parsed.examTitle?.trim() ? parsed.examTitle.trim().slice(0, 200) : undefined,
    grade: detectedGrade,
    durationMinutes: duration,
    summaryNote: parsed.summaryNote?.trim() ? parsed.summaryNote.trim().slice(0, 300) : undefined,
    matrix: normalizedRows,
  };
}

export async function parseMatrixTextWithAI(rawText: string, defaultGrade: GradeLevel): Promise<MatrixRow[]> {
  const result = await parseMatrixDocumentWithAI({
    structuredText: rawText,
    defaultGrade,
  });
  return result.matrix;
}

export interface ExtractedQuestionDraft {
  grade: GradeLevel;
  chapter: string;
  topic: string;
  difficulty: DifficultyLevel;
  content: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
}

function normalizeExtractedQuestions(
  arr: Array<{
    grade?: string;
    chapter?: string;
    topic?: string;
    difficulty?: string;
    content?: string;
    options?: string[];
    correctIndex?: number;
    explanation?: string;
  }>,
  defaultGrade: GradeLevel,
  defaultChapter?: string,
  defaultTopic?: string
): ExtractedQuestionDraft[] {
  const validResults: ExtractedQuestionDraft[] = [];
  for (const q of arr) {
    const content = (q.content || '').trim();
    if (!content) continue;
    const opts = Array.isArray(q.options) ? q.options : [];
    validResults.push({
      grade: (['10', '11', '12'].includes(q.grade || '') ? q.grade : defaultGrade) as GradeLevel,
      chapter: (q.chapter || defaultChapter || 'Chuyên đề tổng hợp').trim(),
      topic: (q.topic || defaultTopic || 'Tổng hợp').trim(),
      difficulty: (['Nhận biết', 'Thông hiểu', 'Vận dụng', 'Vận dụng cao'].includes(q.difficulty || '')
        ? q.difficulty
        : 'Thông hiểu') as DifficultyLevel,
      content,
      options: [
        (opts[0] ?? 'A').trim() || 'A',
        (opts[1] ?? 'B').trim() || 'B',
        (opts[2] ?? 'C').trim() || 'C',
        (opts[3] ?? 'D').trim() || 'D',
      ],
      correctIndex: Math.min(Math.max(Number.isFinite(q.correctIndex) ? Number(q.correctIndex) : 0, 0), 3),
      explanation: (q.explanation || 'Theo đáp án và kiến thức chuẩn chương trình Toán THPT.').trim(),
    });
  }
  return validResults;
}

function splitExamTextIntoChunks(rawText: string, maxChunkSize = 11000): string[] {
  const cleaned = rawText.trim();
  if (cleaned.length <= maxChunkSize) return [cleaned];

  // Split near question boundaries ("Câu 1:", "Câu 1.", "Bài 1:") so questions are never cut in half
  const segments = cleaned.split(/(?=(?:^|\n)\s*(?:Câu|Bài)\s+\d+\s*[.:])/i);
  const chunks: string[] = [];
  let current = '';

  for (const seg of segments) {
    if (current.length + seg.length > maxChunkSize && current.trim().length > 0) {
      chunks.push(current.trim());
      current = seg;
    } else {
      current += seg;
    }
  }
  if (current.trim().length > 0) {
    chunks.push(current.trim());
  }

  // Fallback fixed-size slicing if document has no "Câu X" markers
  if (chunks.length === 1 && chunks[0].length > maxChunkSize + 3000) {
    const text = chunks[0];
    const fixed: string[] = [];
    for (let i = 0; i < text.length; i += maxChunkSize) {
      fixed.push(text.slice(i, i + maxChunkSize + 600));
    }
    return fixed;
  }

  return chunks;
}

function extractTrailingAnswerKeyHint(rawText: string): string {
  if (!rawText || rawText.length < 4000) return '';
  const tail = rawText.slice(-4500);
  if (/(?:BẢNG\s*ĐÁP\s*ÁN|ĐÁP\s*ÁN\s*THAM\s*KHẢO|\b1\s*[.:-]?\s*[ABCD]\b.*\b2\s*[.:-]?\s*[ABCD]\b)/is.test(tail)) {
    return tail;
  }
  return '';
}

const QUESTION_EXTRACT_SCHEMA = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      grade: { type: Type.STRING },
      chapter: { type: Type.STRING },
      topic: { type: Type.STRING },
      difficulty: { type: Type.STRING },
      content: { type: Type.STRING },
      options: { type: Type.ARRAY, items: { type: Type.STRING } },
      correctIndex: { type: Type.INTEGER },
      explanation: { type: Type.STRING },
    },
    required: ['content', 'options', 'correctIndex'],
  },
};

export async function parseExamDocumentsWithAI(params: {
  rawText?: string;
  referenceFiles?: Array<{ fileName: string; mimeType: string; dataBase64: string }>;
  answerKeyText?: string;
  defaultGrade: GradeLevel;
  defaultChapter?: string;
  defaultTopic?: string;
  sourceLabel?: string;
}): Promise<ExtractedQuestionDraft[]> {
  const ai = getClient();
  const answerHint = [
    params.answerKeyText?.trim(),
    params.rawText ? extractTrailingAnswerKeyHint(params.rawText) : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const baseInstructions = `Bạn là giáo viên Toán THPT giàu kinh nghiệm số hóa đề thi THPT Quốc gia & tài liệu Toán Việt Nam.
Nhiệm vụ: Trích xuất TẤT CẢ các câu hỏi trắc nghiệm Toán học (4 lựa chọn A, B, C, D) từ tài liệu đính kèm/văn bản dưới đây.

QUY TẮC BẮT BUỘC:
1. Bảo toàn chính xác nội dung câu hỏi và 4 phương án A, B, C, D (bỏ tiền tố "A.", "B.", "C.", "D." ở đầu mỗi option nếu có).
2. MỌI công thức toán, phân số, tích phân, giới hạn, căn thức, lũy thừa, tập hợp, tọa độ... PHẢI bọc chuẩn LaTeX trong $...$ (ví dụ: $\\int_0^1 x^2\\,dx$, $\\frac{x-1}{x+2}$).
3. Nếu có bảng đáp án kèm theo, đối chiếu ĐÚNG số thứ tự câu hỏi để gán "correctIndex" (0=A, 1=B, 2=C, 3=D). Nếu không có bảng đáp án, tự giải chính xác rồi gán "correctIndex".
4. Phân loại đúng:
   - "grade": "10", "11", hoặc "12" (nếu không rõ đặt "${params.defaultGrade}").
   - "chapter": tên chương sát CTGDPT 2018 (hoặc "${params.defaultChapter || 'Chuyên đề tổng hợp'}").
   - "topic": dạng toán cụ thể (hoặc "${params.defaultTopic || 'Tổng hợp'}").
   - "difficulty": một trong ["Nhận biết", "Thông hiểu", "Vận dụng", "Vận dụng cao"].
   - "explanation": hướng dẫn giải ngắn gọn, rõ bước, có LaTeX chuẩn.
5. Không bỏ sót câu nào; không trích xuất dòng tiêu đề bảng đáp án thành câu hỏi.
${params.sourceLabel ? `Nguồn đề: "${params.sourceLabel}"` : ''}
${answerHint ? `\nBẢNG ĐÁP ÁN / HƯỚNG DẪN ĐỐI CHIẾU KÈM THEO:\n${answerHint.slice(0, 6000)}` : ''}`;

  const collected: ExtractedQuestionDraft[] = [];

  // 1. Process multimodal files (PDF / Image scans)
  if (params.referenceFiles && params.referenceFiles.length > 0) {
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    for (const file of params.referenceFiles) {
      parts.push({
        text: `Tài liệu đề thi / đáp án "${file.fileName}":`,
      });
      parts.push({
        inlineData: {
          mimeType: file.mimeType,
          data: file.dataBase64,
        },
      });
    }
    parts.push({
      text: `${baseInstructions}${params.rawText?.trim() ? `\n\nVĂN BẢN BỔ SUNG:\n${params.rawText.trim().slice(0, 12000)}` : ''}`,
    });

    const parsed = await generateJsonResilient<Array<Record<string, unknown>>>(
      ai,
      {
        contents: { parts },
        config: {
          systemInstruction: buildMasterSystemInstruction(
            `Số hóa đề thi THPT & tài liệu Toán học với độ chính xác 100% về công thức toán MathType/LaTeX, bảo toàn đầy đủ nội dung câu hỏi, đối chiếu chính xác bảng đáp án (hoặc tự giải kiểm chứng bằng tư duy Giáo sư Toán học) và phân loại chuẩn theo Chương trình Toán 2018. Trả về JSON đúng schema.`,
            'teacher',
            { compactForJson: true }
          ),
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: QUESTION_EXTRACT_SCHEMA,
        },
      },
      { fallback: [], maxFieldLen: 6000, salvageArray: true }
    );
    collected.push(
      ...normalizeExtractedQuestions(
        parsed as never,
        params.defaultGrade,
        params.defaultChapter,
        params.defaultTopic
      )
    );
  } else if (params.rawText?.trim()) {
    // 2. Process text/docx in controlled-concurrency chunks so full 40-50 question exams are never truncated
    const chunks = splitExamTextIntoChunks(params.rawText, 11000).slice(0, 6);
    const chunkResults = await mapWithConcurrency(chunks, 2, async (chunk, idx) => {
      const prompt = `${baseInstructions}

Phần văn bản ${idx + 1}/${chunks.length}:
${chunk}`;
      const parsed = await generateJsonResilient<Array<Record<string, unknown>>>(
        ai,
        {
          contents: prompt,
          config: {
            systemInstruction: buildMasterSystemInstruction(
              `Số hóa đề thi THPT & tài liệu Toán học với độ chính xác 100% về công thức toán MathType/LaTeX, đối chiếu chuẩn bảng đáp án hoặc tự giải kiểm chứng chính xác 100%, phân loại theo Chương trình Toán THPT 2018. Trả về JSON đúng schema.`,
              'teacher',
              { compactForJson: true }
            ),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: QUESTION_EXTRACT_SCHEMA,
          },
        },
        { fallback: [], maxFieldLen: 6000, salvageArray: true }
      );
      return normalizeExtractedQuestions(
        parsed as never,
        params.defaultGrade,
        params.defaultChapter,
        params.defaultTopic
      );
    });
    for (const list of chunkResults) {
      collected.push(...list);
    }
  }

  // Deduplicate by normalized question content
  const seen = new Set<string>();
  const deduped: ExtractedQuestionDraft[] = [];
  for (const item of collected) {
    const key = item.content.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 140);
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(item);
    }
  }
  return deduped;
}

export async function parseQuestionsTextWithAI(
  rawText: string,
  defaultGrade: GradeLevel
): Promise<ExtractedQuestionDraft[]> {
  return parseExamDocumentsWithAI({
    rawText,
    defaultGrade,
  });
}

export interface IndexedMatrixSlot extends MatrixRow {
  rowIndex: number;
}

export interface MatchedBankQuestion {
  question: Question;
  rowIndex: number;
}

function normalizeVietnameseTopic(text: string): string {
  return text
    .toLowerCase()
    .replace(/^(chương|bài|chủ đề|phần)\s*[ivxlcdm0-9]+[.:,\-\s]*/i, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function topicsStronglyMatch(rowTopic: string, qTopic: string, qChapter: string): boolean {
  const rt = normalizeVietnameseTopic(rowTopic);
  const qt = normalizeVietnameseTopic(qTopic);
  const qc = normalizeVietnameseTopic(qChapter);
  if (!rt || rt.length < 3) return false;
  if (qt === rt || qc === rt) return true;
  if (rt.length >= 6 && (qt.includes(rt) || rt.includes(qt))) {
    const shorter = Math.min(rt.length, qt.length);
    const longer = Math.max(rt.length, qt.length);
    if (shorter >= 6 && shorter / longer >= 0.45) return true;
  }
  const rtTokens = new Set(rt.split(' ').filter((w) => w.length >= 2));
  const qtTokens = new Set(qt.split(' ').filter((w) => w.length >= 2));
  if (rtTokens.size === 0 || qtTokens.size === 0) return false;
  let overlap = 0;
  for (const w of rtTokens) {
    if (qtTokens.has(w)) overlap++;
  }
  return overlap / Math.max(rtTokens.size, qtTokens.size) >= 0.6;
}

export function matchQuestionsFromBank(
  bank: Question[],
  matrix: MatrixRow[],
  options?: { strictMatrixMode?: boolean }
): {
  matched: Question[];
  matchedWithIndex: MatchedBankQuestion[];
  missingSlots: IndexedMatrixSlot[];
} {
  const usedIds = new Set<string>();
  const matched: Question[] = [];
  const matchedWithIndex: MatchedBankQuestion[] = [];
  const missingSlots: IndexedMatrixSlot[] = [];

  matrix.forEach((row, rowIndex) => {
    const rowType: QuestionType = row.questionType || 'mcq';
    const rowPoints =
      typeof row.pointsPerQuestion === 'number' && row.pointsPerQuestion > 0
        ? row.pointsPerQuestion
        : getDefaultPointsForQuestionType(rowType);
    const hasDetailedSpec = Boolean(row.specification && row.specification.trim().length > 0);
    const hasSubItems = Array.isArray(row.subItems) && row.subItems.length > 0;

    // In strictMatrixMode or when the matrix row carries a detailed Bản đặc tả / subItems breakdown,
    // skip generic bank reuse so AI crafts questions 100% faithful to the uploaded matrix!
    if (options?.strictMatrixMode || hasDetailedSpec || hasSubItems) {
      missingSlots.push({
        ...row,
        questionType: rowType,
        pointsPerQuestion: rowPoints,
        count: Math.max(1, Math.round(row.count || 1)),
        rowIndex,
      });
      return;
    }

    const candidates = bank.filter(
      (q) =>
        !usedIds.has(q.id) &&
        (q.questionType || 'mcq') === rowType &&
        q.grade === row.grade &&
        q.difficulty === row.difficulty &&
        topicsStronglyMatch(row.topic, q.topic, q.chapter)
    );

    const take = candidates.slice(0, row.count);
    for (const q of take) {
      usedIds.add(q.id);
      const enriched: Question = {
        ...q,
        questionType: rowType,
        points: rowPoints,
      };
      matched.push(enriched);
      matchedWithIndex.push({ question: enriched, rowIndex });
    }

    const remaining = row.count - take.length;
    if (remaining > 0) {
      missingSlots.push({
        ...row,
        questionType: rowType,
        pointsPerQuestion: rowPoints,
        count: remaining,
        rowIndex,
      });
    }
  });

  return { matched, matchedWithIndex, missingSlots };
}

export async function formatMaterialFromUploadAI(params: {
  titleHint?: string;
  grade?: GradeLevel;
  category?: MaterialCategory;
  referenceText?: string;
  referenceFiles?: Array<{ fileName: string; mimeType: string; dataBase64: string }>;
}): Promise<{
  title: string;
  grade: GradeLevel;
  chapter: string;
  category: MaterialCategory;
  description: string;
  durationMinutes: number;
  contentMarkdown: string;
  slides: SlideItem[];
}> {
  const ai = getClient();
  const defaultGrade = params.grade || '12';
  const defaultCat = params.category || 'Bài giảng số';

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (params.referenceFiles && params.referenceFiles.length > 0) {
    for (const file of params.referenceFiles) {
      parts.push({
        text: `Tài liệu bài giảng "${file.fileName}" — hãy đọc kỹ toàn bộ nội dung, công thức, ví dụ và bài tập bên trong:`,
      });
      parts.push({
        inlineData: {
          mimeType: file.mimeType,
          data: file.dataBase64,
        },
      });
    }
  }

  const prompt = `Hãy phân tích tài liệu bài giảng/học liệu Toán THPT mà giáo viên vừa tải lên và biên tập thành một BÀI GIẢNG SỐ HOÀN CHỈNH, ĐẸP MẮT, CHUẨN KIẾN THỨC để đăng lên Kho Bài Giảng Số cho học sinh tự học.
${params.titleHint?.trim() ? `Gợi ý tiêu đề từ giáo viên: "${params.titleHint.trim()}"` : ''}
Khối lớp mặc định nếu tài liệu không ghi rõ: Lớp ${defaultGrade}
Phân loại mặc định: ${defaultCat}
${params.referenceText?.trim() ? `\nNỘI DUNG TÀI LIỆU TẢI LÊN:\n${params.referenceText.trim().slice(0, 35000)}` : ''}

YÊU CẦU BIÊN TẬP:
1. Trích xuất & đặt tên bài giảng chuẩn xác (title), chương/chuyên đề (chapter), khối lớp ("10"|"11"|"12"), phân loại ("Bài giảng số"|"Học liệu số"|"Bài giảng tự học"), mô tả ngắn hấp dẫn (description) và thời lượng tự học ước tính (durationMinutes: 15-90).
2. Trường contentMarkdown trình bày mạch lạc bằng Markdown tiếng Việt gồm đủ các phần:
   - ### I. Mục tiêu bài học
   - ### II. Kiến thức trọng tâm & Công thức cần nhớ
   - ### III. Ví dụ minh họa có lời giải chi tiết
   - ### IV. Bài tập tự luyện (kèm đáp án gợi ý)
   MỌI công thức toán học phải chuẩn LaTeX đặt trong $...$ (inline) hoặc $$...$$ (display), tuyệt đối không lỗi ký hiệu.
3. Tạo thêm 4–6 slide tóm tắt cô đọng trong mảng slides (có thể kèm 1–2 câu hỏi tương tác nhanh để học sinh tự kiểm tra).`;

  parts.push({ text: prompt });

  const parsed = await generateJsonResilient<{
    title?: string;
    grade?: string;
    chapter?: string;
    category?: string;
    description?: string;
    durationMinutes?: number;
    contentMarkdown?: string;
    slides?: Array<Partial<SlideItem>>;
  }>(
    ai,
    {
      contents: { parts },
      config: {
        systemInstruction: buildMasterSystemInstruction(
          `Biên tập tài liệu tải lên thành bài giảng E-learning / học liệu số Toán THPT sinh động, cô đọng, trực quan, tương tác 2 chiều cao (có câu hỏi tương tác nhanh trong slide tóm tắt), bám sát bộ sách Kết nối tri thức với cuộc sống (GDPT 2018) và chuẩn xác 100% công thức toán MathType/LaTeX. Trả về JSON thuần đúng schema.`,
          'teacher',
          { compactForJson: true }
        ),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            grade: { type: Type.STRING },
            chapter: { type: Type.STRING },
            category: { type: Type.STRING },
            description: { type: Type.STRING },
            durationMinutes: { type: Type.INTEGER },
            contentMarkdown: { type: Type.STRING },
            slides: {
              type: Type.ARRAY,
              items: SLIDE_ITEM_SCHEMA,
            },
          },
          required: [
            'title',
            'grade',
            'chapter',
            'category',
            'description',
            'durationMinutes',
            'contentMarkdown',
            'slides',
          ],
        },
      },
    },
    { fallback: {}, maxFieldLen: 25000 }
  );

  const validGrades: GradeLevel[] = ['10', '11', '12'];
  const validCats: MaterialCategory[] = ['Bài giảng số', 'Học liệu số', 'Bài giảng tự học'];

  return {
    title: normalizeRichMathString(parsed.title?.trim() || params.titleHint?.trim() || 'Bài giảng Toán THPT'),
    grade: validGrades.includes(parsed.grade as GradeLevel) ? (parsed.grade as GradeLevel) : defaultGrade,
    chapter: parsed.chapter?.trim() || 'Chuyên đề Toán THPT',
    category: validCats.includes(parsed.category as MaterialCategory)
      ? (parsed.category as MaterialCategory)
      : defaultCat,
    description: normalizeRichMathString(
      parsed.description?.trim() || 'Bài giảng số chuẩn hóa từ tài liệu chuyên môn THPT Bình Long.'
    ),
    durationMinutes: Math.max(10, Math.min(180, Number(parsed.durationMinutes || 35))),
    contentMarkdown: normalizeRichMathString(
      parsed.contentMarkdown?.trim() || 'Nội dung bài giảng đang được cập nhật.'
    ),
    slides: (parsed.slides || []).slice(0, 12).map((s, idx) => normalizeSlideItem(s, idx + 1)),
  };
}

export interface GradebookCommentInputStudent {
  id: string;
  fullName: string;
  txScores: number[];
  gk: number | null;
  ck: number | null;
  hk1Avg: number | null;
  finalAvg: number;
  rating: string;
}

export async function generateGradebookCommentsAI(params: {
  className: string;
  subjectName: string;
  term: 'HK1' | 'HK2' | 'CN';
  style: 'concise_vnedu' | 'detailed_encouraging' | 'competency_2018';
  students: GradebookCommentInputStudent[];
  existingCommentsSample?: string[];
}): Promise<Record<string, string>> {
  const ai = getClient();
  const termLabel =
    params.term === 'HK1'
      ? 'Học kỳ I'
      : params.term === 'HK2'
      ? 'Học kỳ II'
      : 'Cả năm học';

  const styleGuide =
    params.style === 'concise_vnedu'
      ? 'Mỗi nhận xét dài 14–22 TIẾNG (tối đa TUYỆT ĐỐI 25 tiếng, 1 tiếng = 1 chữ cách nhau bởi dấu cách), 1–2 câu chuẩn vnEdu/Học bạ GDPT 2018; khen ngợi, động viên, khích lệ.'
      : params.style === 'detailed_encouraging'
      ? 'Mỗi nhận xét dài 15–23 TIẾNG (tối đa TUYỆT ĐỐI 25 tiếng, 1 tiếng = 1 chữ cách nhau bởi dấu cách), 1–2 câu ấm áp: khen điểm sáng hoặc sự tiến bộ theo điểm TX–GK–CK và động viên em.'
      : 'Mỗi nhận xét dài 15–23 TIẾNG (tối đa TUYỆT ĐỐI 25 tiếng, 1 tiếng = 1 chữ cách nhau bởi dấu cách), 1–2 câu theo chuẩn GDPT 2018: khen năng lực tư duy/tự học và khích lệ phát huy.';

  const systemInstruction = buildMasterSystemInstruction(
    `Bạn là Giáo viên Bộ môn ${params.subjectName} tận tâm tại Trường THPT Bình Long. Hãy viết nhận xét cuối ${termLabel} chuẩn GDPT 2018 & Thông tư 22/2021/TT-BGDĐT dựa trên điểm thành phần (TX, GK, CK, ĐTB HK1 nếu Cả năm).

QUY ĐỊNH ĐỘ DÀI CỨNG (BẮT BUỘC 100%):
- ${styleGuide}
- **KHÔNG QUÁ 25 TIẾNG** (đếm từng chữ cách nhau bởi dấu cách — lý tưởng 14 đến 22 tiếng). Nếu dài hơn 25 tiếng là SAI!
- Đúng 1–2 câu ngắn, không xuống dòng, không nhắc tên học sinh, không ghi con số điểm, không markdown hay ngoặc kép thừa.
- Ví dụ đúng độ dài (15–21 tiếng):
  + "Em học tốt, tư duy nhanh nhạy. Hãy tiếp tục phát huy nhé!" (13 tiếng)
  + "Em tiến bộ rõ rệt cuối kỳ, rất đáng khen. Chúc em luôn giữ vững phong độ." (17 tiếng)
  + "Em chăm chỉ và nắm vững kiến thức cơ bản. Tự tin rèn thêm bài vận dụng nhé!" (18 tiếng)

TINH THẦN CHỦ ĐẠO — KHEN NGỢI, ĐỘNG VIÊN & KHÍCH LỆ (GDPT 2018):
- Điểm cao ổn định (≥ 8.5): khen nền tảng vững, tư duy tốt, khích lệ tỏa sáng.
- Điểm CK tăng so với TX/GK: khen tiến bộ rõ rệt, nỗ lực đáng ghi nhận.
- TX tốt nhưng GK/CK giảm: khen chăm chỉ, động viên bình tĩnh tự tin kỳ tới.
- Khá (6.5–7.9): khen nắm chắc cơ bản, khích lệ bứt phá lên mức Tốt.
- Đạt (5.0–6.4): ghi nhận cố gắng, động viên ôn đều từng bước để tiến bộ.
- Chưa đạt (< 5.0): ấm áp, không chê bai; động viên em tự tin hỏi thầy cô để cải thiện.
- Mỗi học sinh có cách diễn đạt khác nhau, không lặp cùng mở đầu.
- Trả về đúng JSON hợp lệ chứa mảng "items" với "id" (đúng id đầu vào) và "comment".`,
    'teacher',
    { compactForJson: true }
  );

  const results: Record<string, string> = {};
  const BATCH_SIZE = 12;
  const avoidSamples: string[] = (params.existingCommentsSample || [])
    .map((s) => String(s || '').trim().slice(0, 140))
    .filter(Boolean)
    .slice(0, 16);

  for (let i = 0; i < params.students.length; i += BATCH_SIZE) {
    const batch = params.students.slice(i, i + BATCH_SIZE);
    const lines = batch
      .map((s, idx) => {
        const txStr = s.txScores.length > 0 ? s.txScores.join(', ') : 'chưa có';
        const hk1Part = s.hk1Avg !== null ? ` | ĐTB HK1: ${s.hk1Avg}` : '';
        return `${idx + 1}. [id=${s.id}] ${s.fullName} — TX: [${txStr}] | GK: ${s.gk ?? '-'} | CK: ${s.ck ?? '-'}${hk1Part} | ĐTB ${termLabel}: ${s.finalAvg} | Mức: ${s.rating}`;
      })
      .join('\n');

    const recentUsed = [...avoidSamples, ...Object.values(results)].slice(-14);
    const avoidBlock =
      recentUsed.length > 0
        ? `\nKhông lặp lại cấu trúc câu / từ mở đầu của các nhận xét đã dùng sau:\n${recentUsed
            .map((c) => `- "${c.slice(0, 120)}"`)
            .join('\n')}\n`
        : '';

    const prompt = `Lớp: ${params.className} | Môn: ${params.subjectName} | Kỳ đánh giá: ${termLabel}${avoidBlock}
Hãy viết nhận xét 1–2 câu, TUYỆT ĐỐI KHÔNG QUÁ 25 TIẾNG (lý tưởng 14–22 tiếng), khen ngợi & động viên, khác biệt nhau cho từng học sinh sau:

${lines}`;

    const parsed = await generateJsonResilient<{
      items?: Array<{ id?: string; comment?: string }>;
    }>(
      ai,
      {
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    comment: { type: Type.STRING },
                  },
                  required: ['id', 'comment'],
                },
              },
            },
            required: ['items'],
          },
        },
      },
      {
        fallback: {},
        maxFieldLen: 1200,
        salvageObjectArrayKey: 'items',
        fastMode: true,
      }
    );

    for (const item of parsed.items ?? []) {
      const cleaned = cleanSingleLineComment(item.comment);
      if (item.id && cleaned) {
        results[item.id] = cleaned;
      }
    }
  }

  // Targeted dedupe rewrite pass (only small colliding sets so Vercel never hits 504 timeout)
  const collidingIds = findDuplicateOrNearDuplicateIds(results);
  const maxRewriteCount = process.env.VERCEL ? 4 : 10;
  if (collidingIds.length > 0 && collidingIds.length <= maxRewriteCount) {
    try {
      const rewriteTargets = params.students.filter((s) => collidingIds.includes(s.id));
      const usedSample = [...avoidSamples, ...Object.values(results)].slice(-14);
      const rewritePrompt = `Các nhận xét sau của lớp ${params.className} (môn ${params.subjectName}, ${termLabel}) bị gần giống nhau. Hãy viết lại hoàn toàn mới, 1–2 câu, KHÔNG QUÁ 25 TIẾNG (lý tưởng 14–22 tiếng), không lặp từ mở đầu của:
${usedSample.map((c) => `- "${c.slice(0, 110)}"`).join('\n')}

Danh sách cần viết lại:
${rewriteTargets
  .map((s, idx) => {
    const txStr = s.txScores.length > 0 ? s.txScores.join(', ') : 'chưa có';
    return `${idx + 1}. [id=${s.id}] ${s.fullName} — TX: [${txStr}] | GK: ${s.gk ?? '-'} | CK: ${s.ck ?? '-'} | ĐTB: ${s.finalAvg} | Mức: ${s.rating}`;
  })
  .join('\n')}`;

      const rewritten = await generateJsonResilient<{
        items?: Array<{ id?: string; comment?: string }>;
      }>(
        ai,
        {
          contents: rewritePrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      comment: { type: Type.STRING },
                    },
                    required: ['id', 'comment'],
                  },
                },
              },
              required: ['items'],
            },
          },
        },
        { fallback: {}, maxFieldLen: 1200, salvageObjectArrayKey: 'items', fastMode: true }
      );

      for (const item of rewritten.items ?? []) {
        const cleaned = cleanSingleLineComment(item.comment);
        if (item.id && cleaned) {
          results[item.id] = cleaned;
        }
      }
    } catch {
      // Never discard already-generated comments if optional dedupe pass hits a blip
    }
  }

  return results;
}

function normalizeCommentForCompare(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function commentWordSet(norm: string): Set<string> {
  return new Set(norm.split(' ').filter((w) => w.length >= 2));
}

function commentJaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) {
    if (b.has(w)) inter++;
  }
  return inter / (a.size + b.size - inter);
}

function findDuplicateOrNearDuplicateIds(commentMap: Record<string, string>): string[] {
  const entries = Object.entries(commentMap).filter(([, txt]) => txt.trim().length > 0);
  const seenExact = new Set<string>();
  const openingStemCounts = new Map<string, number>();
  const acceptedSets: Array<{ id: string; words: Set<string> }> = [];
  const colliding: string[] = [];

  for (const [id, text] of entries) {
    const norm = normalizeCommentForCompare(text);
    const words = commentWordSet(norm);
    const stem = norm.split(' ').slice(0, 5).join(' ');
    const stemCount = openingStemCounts.get(stem) || 0;

    let isTooSimilar = seenExact.has(norm) || (stem.length > 0 && stemCount >= 2);
    if (!isTooSimilar) {
      for (const prev of acceptedSets) {
        if (commentJaccardSimilarity(words, prev.words) >= 0.72) {
          isTooSimilar = true;
          break;
        }
      }
    }

    if (isTooSimilar) {
      colliding.push(id);
    } else {
      seenExact.add(norm);
      if (stem) openingStemCounts.set(stem, stemCount + 1);
      acceptedSets.push({ id, words });
    }
  }

  return colliding;
}

export interface HomeroomCommentInputStudent {
  id: string;
  studentCode: string;
  fullName: string;
  gender: 'Nam' | 'Nữ';
  academicLevel: MoetRating;
  conductLevel: MoetRating;
  mathAvgScore: number;
  attendanceExcused: number;
  attendanceUnexcused: number;
  merits: string;
  violations: string;
}

export interface HomeroomGeneratedComments {
  contactBookComment?: string;
  comprehensiveConductComment?: string;
  transcriptComment?: string;
  gradebookTt22Comment?: string;
}

const HOMEROOM_DOC_META: Record<
  HomeroomCommentType,
  {
    field: keyof HomeroomGeneratedComments;
    title: string;
    guide: string;
  }
> = {
  contact_book: {
    field: 'contactBookComment',
    title: 'Sổ liên lạc (gửi phụ huynh)',
    guide:
      'Viết 1–2 câu ấm áp gửi phụ huynh (14–22 TIẾNG, TUYỆT ĐỐI KHÔNG QUÁ 25 tiếng): khen ngợi điểm đáng quý, sự cố gắng của em và động viên gia đình đồng hành. VD: "Em ngoan, học chăm và hòa đồng với bạn. Gia đình tiếp tục động viên em nhé!" (17 tiếng).',
  },
  comprehensive_conduct: {
    field: 'comprehensiveConductComment',
    title: 'Kết quả rèn luyện toàn diện (GVCN - Thông tư 22)',
    guide:
      'Viết 1–2 câu tích cực (14–22 TIẾNG, TUYỆT ĐỐI KHÔNG QUÁ 25 tiếng): khen ngợi phẩm chất, nề nếp, tinh thần trách nhiệm theo GDPT 2018 & TT22. VD: "Em chấp hành tốt nội quy, sống chan hòa. Mong em tiếp tục phát huy tích cực." (17 tiếng).',
  },
  transcript: {
    field: 'transcriptComment',
    title: 'Học bạ (chuẩn lưu hồ sơ GDPT 2018 - Thông tư 22)',
    guide:
      'Viết 1–2 câu trang trọng lưu Học bạ (14–22 TIẾNG, TUYỆT ĐỐI KHÔNG QUÁ 25 tiếng): khen năng lực học tập, phẩm chất tốt đẹp theo GDPT 2018 và khích lệ em vươn xa. VD: "Em hoàn thành tốt nhiệm vụ học tập, phẩm chất tốt. Chúc em tiếp tục tỏa sáng." (17 tiếng).',
  },
  gradebook_tt22: {
    field: 'gradebookTt22Comment',
    title: 'Sổ điểm theo Thông tư 22 (vnEdu)',
    guide:
      'Viết 1–2 câu cô đọng chuẩn vnEdu (12–21 TIẾNG, TUYỆT ĐỐI KHÔNG QUÁ 25 tiếng): khen tinh thần học tập, điểm sáng của em và khích lệ nhẹ nhàng. VD: "Em chăm học, tiếp thu bài tốt và tích cực. Cố gắng phát huy nhé!" (15 tiếng).',
  },
};

const PEDAGOGICAL_ANGLES = [
  'nhấn mạnh tinh thần tự chủ và chủ động học tập',
  'nhấn mạnh thái độ cầu thị, lễ phép và hợp tác tốt',
  'nhấn mạnh sự cẩn trọng, nề nếp và bền bỉ',
  'nhấn mạnh tư duy mạch lạc và khả năng tiếp thu nhanh',
  'nhấn mạnh sự hòa đồng, tích cực đóng góp tập thể',
  'nhấn mạnh ý thức kỷ luật, chuyên cần và trách nhiệm',
  'nhấn mạnh sự tiến bộ đều đặn và phương pháp học rõ ràng',
  'nhấn mạnh sự khiêm tốn, biết lắng nghe và sẵn sàng giúp bạn',
  'nhấn mạnh tinh thần vượt khó và kiên trì hoàn thiện bản thân',
  'nhấn mạnh sự tự tin, nghiêm túc trong học tập và sinh hoạt lớp',
  'nhấn mạnh sự chỉn chu trong rèn luyện tác phong và bài vở',
  'nhấn mạnh năng lực tự học và khả năng vận dụng kiến thức linh hoạt',
];

const MAX_COMMENT_SYLLABLES = 25;

const TRAILING_DANGLING_WORDS = new Set([
  'và', 'với', 'của', 'nhưng', 'để', 'tuy', 'rất', 'là', 'có', 'cho',
  'trong', 'được', 'về', 'đến', 'hay', 'hoặc', 'như', 'vì', 'nếu', 'mà',
  'bằng', 'theo', 'từ', 'cùng', 'khi', 'cũng', 'đã', 'đang', 'sẽ', 'còn',
  'nên', 'thật', 'luôn', 'càng', 'sự', 'ý', 'tính', 'ở', 'tại', 'qua',
  'các', 'những', 'một', 'này', 'vào', 'do', 'mỗi', 'rồi', 'thì',
]);

function countSyllables(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

function finalizeCommentPunctuation(text: string): string {
  const cleaned = text.trim().replace(/[,;:–—\-]+$/g, '').trim();
  if (!cleaned) return '';
  return /[.!?…]$/.test(cleaned) ? cleaned : `${cleaned}.`;
}

function cleanSingleLineComment(raw?: string): string {
  const cleaned = String(raw || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '');
  if (!cleaned) return '';

  // Keep strictly at most 2 concise sentences (avoid splitting on decimal numbers like 8.5)
  const sentences = cleaned
    .split(/(?<=[.!?…])\s+(?=[A-ZÀ-ỸĐ])/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const upToTwo = sentences.length > 2 ? sentences.slice(0, 2).join(' ') : cleaned;

  if (countSyllables(upToTwo) <= MAX_COMMENT_SYLLABLES) {
    return finalizeCommentPunctuation(upToTwo);
  }

  // Prefer keeping the first complete sentence if it already reads naturally inside 25 tiếng
  if (sentences.length >= 2) {
    const firstCount = countSyllables(sentences[0]);
    if (firstCount >= 8 && firstCount <= MAX_COMMENT_SYLLABLES) {
      return finalizeCommentPunctuation(sentences[0]);
    }
  }

  // Otherwise trim at the last clause boundary (, ; :) inside 25 tiếng
  const base =
    sentences.length >= 1 && countSyllables(sentences[0]) > MAX_COMMENT_SYLLABLES
      ? sentences[0]
      : upToTwo;
  const clauses = base
    .split(/(?<=[,;:])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length > 1) {
    let acc = '';
    for (const c of clauses) {
      const candidate = acc ? `${acc} ${c}` : c;
      if (countSyllables(candidate) <= MAX_COMMENT_SYLLABLES) {
        acc = candidate;
      } else {
        break;
      }
    }
    if (acc && countSyllables(acc) >= 8) {
      return finalizeCommentPunctuation(acc);
    }
  }

  // Hard cap: max 25 space-separated tiếng, dropping trailing dangling function words
  const tokens = base.split(/\s+/).slice(0, MAX_COMMENT_SYLLABLES);
  while (tokens.length > 8) {
    const lastBare = tokens[tokens.length - 1]
      .toLowerCase()
      .replace(/[^a-zà-ỹđ]/giu, '');
    if (TRAILING_DANGLING_WORDS.has(lastBare)) {
      tokens.pop();
    } else {
      break;
    }
  }
  return finalizeCommentPunctuation(tokens.join(' '));
}

async function generateSingleDocTypeHomeroomComments(
  ai: GoogleGenAI,
  params: {
    className: string;
    term: string;
    docType: HomeroomCommentType;
    students: HomeroomCommentInputStudent[];
    existingCommentsSample?: string[];
  }
): Promise<Record<string, string>> {
  const meta = HOMEROOM_DOC_META[params.docType];
  const systemInstruction = buildMasterSystemInstruction(
    `Bạn là Giáo viên Chủ nhiệm giàu tình thương và chuẩn mực tại Trường THPT Bình Long.
Hãy viết nhận xét "${meta.title}" cho lớp ${params.className} (${params.term}) theo Chương trình GDPT 2018 & Thông tư 22/2021/TT-BGDĐT.

QUY ĐỊNH ĐỘ DÀI CỨNG (BẮT BUỘC 100%):
1. ${meta.guide}
2. **KHÔNG QUÁ 25 TIẾNG** (1 tiếng = 1 chữ cách nhau bởi dấu cách; lý tưởng 14 đến 22 tiếng). Nếu dài hơn 25 tiếng là SAI!
3. Chỉ đúng 1–2 câu ngắn, trực diện, đủ ý, không xuống dòng, không nhắc tên học sinh, không ghi con số điểm, không markdown.
4. CHỦ YẾU KHEN NGỢI, ĐỘNG VIÊN & KHÍCH LỆ (GDPT 2018):
   - Ngôn từ ấm áp, tích cực, ghi nhận phẩm chất và năng lực nổi bật.
   - Với học sinh còn hạn chế (Đạt / Chưa đạt, nghỉ không phép hoặc vi phạm), vẫn ghi nhận tôn trọng rồi khích lệ nhẹ nhàng hướng khắc phục — tuyệt đối không chê bai.
   - Bám sát hồ sơ từng em (Học lực, Rèn luyện, TB Toán, Nghỉ CP/KP, Khen thưởng, Vi phạm).
5. MỖI HỌC SINH KHÁC NHAU: mở câu, từ vựng riêng biệt theo [Góc nhìn sư phạm] được gán.
6. Trả về JSON hợp lệ gồm mảng "items", mỗi phần tử có "id" (đúng id đầu vào) và "comment".`,
    'teacher',
    { compactForJson: true }
  );

  const results: Record<string, string> = {};
  const avoidSamples: string[] = (params.existingCommentsSample || [])
    .map((s) => String(s || '').trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 16);
  const usedOpenings: string[] = [];
  const BATCH_SIZE = 12;

  for (let i = 0; i < params.students.length; i += BATCH_SIZE) {
    const batch = params.students.slice(i, i + BATCH_SIZE);
    const lines = batch
      .map((s, idx) => {
        const globalIdx = i + idx;
        const angle = PEDAGOGICAL_ANGLES[globalIdx % PEDAGOGICAL_ANGLES.length];
        const meritsText = s.merits && s.merits !== 'Không' ? s.merits : 'Không';
        const violText = s.violations && s.violations !== 'Không' ? s.violations : 'Không';
        return `${globalIdx + 1}. [id=${s.id}] ${s.fullName} (${s.gender}) | Học lực: ${s.academicLevel} | Rèn luyện: ${s.conductLevel} | TB Toán: ${s.mathAvgScore.toFixed(1)} | Nghỉ CP/KP: ${s.attendanceExcused}/${s.attendanceUnexcused} | Khen thưởng: ${meritsText} | Vi phạm: ${violText} | [Góc nhìn sư phạm: ${angle}]`;
      })
      .join('\n');

    const combinedAvoid = [...avoidSamples, ...usedOpenings].slice(-16);
    const avoidClause =
      combinedAvoid.length > 0
        ? `\nTRÁNH TUYỆT ĐỐI lặp lại cấu trúc câu / cụm mở đầu đã dùng:\n${combinedAvoid
            .map((o) => `- "${o}"`)
            .join('\n')}\n`
        : '';

    const prompt = `Lớp chủ nhiệm: ${params.className} | Kỳ: ${params.term} | Loại hồ sơ: ${meta.title}${avoidClause}
Hãy viết nhận xét 1–2 câu, TUYỆT ĐỐI KHÔNG QUÁ 25 TIẾNG (lý tưởng 14–22 tiếng), khen ngợi – động viên chuẩn GDPT 2018 và khác biệt nhau cho từng học sinh sau:

${lines}`;

    const parsed = await generateJsonResilient<{
      items?: Array<{ id?: string; comment?: string }>;
    }>(
      ai,
      {
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    comment: { type: Type.STRING },
                  },
                  required: ['id', 'comment'],
                },
              },
            },
            required: ['items'],
          },
        },
      },
      { fallback: {}, maxFieldLen: 1200, salvageObjectArrayKey: 'items', fastMode: true }
    );

    for (const item of parsed.items ?? []) {
      const cleaned = cleanSingleLineComment(item.comment);
      if (item.id && cleaned) {
        results[item.id] = cleaned;
        const opening = cleaned.split(' ').slice(0, 6).join(' ');
        if (opening) usedOpenings.push(opening);
      }
    }
  }

  // Targeted dedupe rewrite pass (bounded & safe so Vercel never hits 504 timeout)
  const collidingIds = findDuplicateOrNearDuplicateIds(results);
  const maxRewriteCount = process.env.VERCEL ? 4 : 8;
  if (collidingIds.length > 0 && collidingIds.length <= maxRewriteCount) {
    try {
      const rewriteTargets = params.students.filter((s) => collidingIds.includes(s.id));
      const existingSamples = [
        ...avoidSamples,
        ...Object.entries(results)
          .filter(([id]) => !collidingIds.includes(id))
          .map(([, c]) => c),
      ].slice(-14);

      const rewritePrompt = `Cần viết lại nhận xét "${meta.title}" cho ${rewriteTargets.length} học sinh dưới đây vì câu văn trước bị trùng hoặc quá gần với bạn khác trong lớp ${params.className}.
YÊU CẦU NGHIÊM NGẶT:
- Viết lại HOÀN TOÀN MỚI, đổi hẳn cách mở câu, từ vựng và cấu trúc câu so với danh sách đã dùng dưới đây.
- CHỈ 1–2 câu, TUYỆT ĐỐI KHÔNG QUÁ 25 TIẾNG (lý tưởng 14–22 tiếng), khen ngợi & động viên chuẩn GDPT 2018.

Các câu đã dùng trong lớp (KHÔNG được lặp lại cấu trúc hay cụm mở đầu):
${existingSamples.map((c, idx) => `- ${idx + 1}. "${c}"`).join('\n')}

Học sinh cần viết lại:
${rewriteTargets
  .map((s, idx) => {
    const angle = PEDAGOGICAL_ANGLES[(idx * 3 + 5) % PEDAGOGICAL_ANGLES.length];
    return `${idx + 1}. [id=${s.id}] ${s.fullName} | HL: ${s.academicLevel} | RL: ${s.conductLevel} | TB Toán: ${s.mathAvgScore.toFixed(1)} | Nghỉ CP/KP: ${s.attendanceExcused}/${s.attendanceUnexcused} | KT: ${s.merits || 'Không'} | VP: ${s.violations || 'Không'} | [Góc nhìn mới: ${angle}]`;
  })
  .join('\n')}`;

      const rewritten = await generateJsonResilient<{
        items?: Array<{ id?: string; comment?: string }>;
      }>(
        ai,
        {
          contents: rewritePrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      comment: { type: Type.STRING },
                    },
                    required: ['id', 'comment'],
                  },
                },
              },
              required: ['items'],
            },
          },
        },
        { fallback: {}, maxFieldLen: 1200, salvageObjectArrayKey: 'items', fastMode: true }
      );

      for (const item of rewritten.items ?? []) {
        const cleaned = cleanSingleLineComment(item.comment);
        if (item.id && cleaned) {
          results[item.id] = cleaned;
        }
      }
    } catch {
      // Never discard already-generated comments if optional dedupe pass hits a blip
    }
  }

  return results;
}

export async function generateHomeroomCommentsAI(params: {
  className: string;
  term: string;
  target: HomeroomCommentType | 'all';
  students: HomeroomCommentInputStudent[];
  existingCommentsSample?: string[];
}): Promise<Record<string, HomeroomGeneratedComments>> {
  const ai = getClient();
  const docTypes: HomeroomCommentType[] =
    params.target === 'all'
      ? ['contact_book', 'comprehensive_conduct', 'transcript', 'gradebook_tt22']
      : [params.target];

  const output: Record<string, HomeroomGeneratedComments> = {};
  for (const s of params.students) {
    output[s.id] = {};
  }

  // Generate up to 2 document types concurrently so "all 4" finishes fast without hitting rate limits
  const typeMaps = await mapWithConcurrency(docTypes, 2, async (docType) => {
    const map = await generateSingleDocTypeHomeroomComments(ai, {
      className: params.className,
      term: params.term,
      docType,
      students: params.students,
      existingCommentsSample: params.existingCommentsSample,
    });
    return { docType, map };
  });

  for (const { docType, map } of typeMaps) {
    const field = HOMEROOM_DOC_META[docType].field;
    for (const [studentId, comment] of Object.entries(map)) {
      if (!output[studentId]) output[studentId] = {};
      output[studentId][field] = comment;
    }
  }

  return output;
}


