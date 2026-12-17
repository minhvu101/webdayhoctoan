let memoryAuthToken: string | null = null;
let authRefreshHandler: (() => Promise<string | null>) | null = null;
let refreshInFlight: Promise<string | null> | null = null;

// Clean up any legacy token previously persisted in localStorage
try {
  localStorage.removeItem('bl_math_token');
} catch {
  // Ignore storage restrictions
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function registerAuthRefreshHandler(handler: (() => Promise<string | null>) | null): void {
  authRefreshHandler = handler;
}

async function refreshSessionToken(): Promise<string | null> {
  if (!authRefreshHandler) return null;
  if (!refreshInFlight) {
    refreshInFlight = authRefreshHandler()
      .catch(() => null)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

function isNetworkFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    err.name === 'TypeError' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('network request failed') ||
    msg.includes('err_connection')
  );
}

function formatNetworkFetchError(url: string): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Thiết bị đang mất kết nối mạng Internet. Thầy/cô vui lòng kiểm tra lại Wi-Fi/mạng rồi thử lại nhé.';
  }
  if (url.includes('parse-matrix') || url.includes('extract-from-document')) {
    return 'Kết nối tới máy chủ bị gián đoạn khi tải tệp lên (có thể do tệp quá nặng hoặc máy chủ vừa khởi động lại). Thầy/cô vui lòng đợi 3–5 giây rồi tải lại tệp hoặc dùng nút "Dán bảng ma trận" nhé!';
  }
  if (url.includes('generate-from-matrix')) {
    return 'Kết nối tới máy chủ bị gián đoạn trong lúc AI đang soạn đề. Thầy/cô vui lòng bấm "Sinh Đề Thi" lại (hệ thống đã bật cơ chế giữ kết nối tự động).';
  }
  return 'Kết nối tới máy chủ tạm thời bị gián đoạn (do mạng không ổn định hoặc máy chủ vừa cập nhật). Thầy/cô vui lòng đợi 3 giây rồi thử lại nhé!';
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
  allowAuthRetry = true
): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const method = (options.method || 'GET').toUpperCase();
  const isRetryableOnDrop =
    method === 'GET' ||
    url.includes('/api/exams/parse-matrix') ||
    url.includes('/api/health');
  const maxAttempts = isRetryableOnDrop ? 2 : 1;

  let res: Response | null = null;
  let lastFetchErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      res = await fetch(url, {
        ...options,
        headers,
        credentials: 'include',
      });
      lastFetchErr = null;
      break;
    } catch (err) {
      lastFetchErr = err;
      if (attempt < maxAttempts && isNetworkFetchError(err)) {
        await new Promise((r) => setTimeout(r, 1400));
        continue;
      }
      break;
    }
  }

  if (!res) {
    if (isNetworkFetchError(lastFetchErr)) {
      throw new Error(formatNetworkFetchError(url));
    }
    throw lastFetchErr instanceof Error
      ? lastFetchErr
      : new Error(formatNetworkFetchError(url));
  }

  let rawText = '';
  try {
    rawText = await res.text();
  } catch (err) {
    if (isNetworkFetchError(err)) {
      throw new Error(formatNetworkFetchError(url));
    }
    throw new Error('Phản hồi từ máy chủ bị ngắt giữa chừng. Thầy/cô vui lòng thử lại nhé!');
  }

  let data: unknown = null;
  const trimmedText = rawText.trim();
  if (trimmedText) {
    try {
      data = JSON.parse(trimmedText);
    } catch {
      data = null;
    }
  }

  const streamStatus =
    data &&
    typeof data === 'object' &&
    '__httpStatus' in data &&
    typeof (data as { __httpStatus?: unknown }).__httpStatus === 'number'
      ? (data as { __httpStatus: number }).__httpStatus
      : null;

  if (!res.ok || (streamStatus !== null && streamStatus >= 400)) {
    const effectiveStatus = streamStatus ?? res.status;
    if (effectiveStatus === 401 && allowAuthRetry && !url.includes('/api/auth/')) {
      const refreshedToken = await refreshSessionToken();
      if (refreshedToken) {
        return apiFetch<T>(url, options, false);
      }
    }
    const errMsg =
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : effectiveStatus === 413
          ? url.includes('matrix') || url.includes('exam')
            ? 'Tệp tải lên vượt quá dung lượng cho phép của máy chủ. Thầy/cô vui lòng nén nhỏ tệp (< 15 MB) hoặc dán trực tiếp nội dung ma trận nhé!'
            : 'Dữ liệu gửi lên vượt quá giới hạn dung lượng truyền tải của máy chủ. Thầy/cô vui lòng giảm bớt tệp hoặc thử tải từng tệp nhé!'
          : effectiveStatus === 504 || effectiveStatus === 502 || effectiveStatus === 503
            ? `Máy chủ xử lý quá thời gian chờ (${effectiveStatus}). Thầy/cô vui lòng thử lại nhé!`
            : `Lỗi máy chủ (${effectiveStatus})`;
    const apiErr = new Error(errMsg) as Error & { status?: number };
    apiErr.status = effectiveStatus;
    throw apiErr;
  }

  if (data === null) {
    if (trimmedText.startsWith('<')) {
      throw new Error(
        `Máy chủ trả về trang lỗi thay vì dữ liệu JSON (HTTP ${res.status}). Thầy/cô vui lòng thử lại sau giây lát!`
      );
    }
    throw new Error(
      `Phản hồi từ máy chủ bị gián đoạn giữa chừng (HTTP ${res.status}${
        trimmedText.length === 0 ? ', dữ liệu trống' : ', dữ liệu chưa hoàn tất'
      }). Thầy/cô vui lòng thử lại!`
    );
  }

  return data as T;
}

const GEMINI_PROXY_SINGLE_CHUNK_MAX = Math.floor(3.5 * 1024 * 1024); // <= 3.5 MiB fits comfortably in Vercel's 4.5 MB limit as a single finalize chunk

export async function uploadFileInChunksToGemini(
  blob: Blob,
  fileName: string,
  mimeType: string,
  onProgress?: (percent: number, phase?: 'uploading' | 'processing' | 'active') => void,
  topicHint?: string
): Promise<{ fileUri: string; mimeType: string; extractedText?: string }> {
  if (blob.size <= 0) {
    throw new Error(`Tệp "${fileName}" bị rỗng.`);
  }

  let uploadBlob: Blob = blob;
  let effectiveMime = mimeType;
  let extractedText = '';

  if (uploadBlob.size > GEMINI_PROXY_SINGLE_CHUNK_MAX) {
    const lowerName = fileName.toLowerCase();
    const isPdf = effectiveMime === 'application/pdf' || lowerName.endsWith('.pdf');
    const isImage = effectiveMime.startsWith('image/');

    if (isPdf) {
      const { prepareLargePdfForGemini } = await import('./clientDocExtractor.ts');
      const pdfFile =
        blob instanceof File
          ? blob
          : new File([blob], fileName, { type: 'application/pdf' });
      const prepared = await prepareLargePdfForGemini(pdfFile, topicHint);
      uploadBlob = prepared.uploadBlob;
      effectiveMime = prepared.uploadMimeType;
      extractedText = prepared.extractedText;
    } else if (isImage) {
      const { compressImageBlobToMaxBytes } = await import('./clientDocExtractor.ts');
      const compressed = await compressImageBlobToMaxBytes(uploadBlob, 3 * 1024 * 1024);
      uploadBlob = compressed.blob;
      effectiveMime = compressed.mimeType;
    }
  }

  if (uploadBlob.size > GEMINI_PROXY_SINGLE_CHUNK_MAX) {
    throw new Error(
      `Tệp "${fileName}" sau khi tối ưu vẫn vượt quá giới hạn 3,5 MB mỗi lượt gửi. Thầy/cô vui lòng tách bớt trang hoặc chọn tệp nhỏ hơn nhé!`
    );
  }

  const totalBytes = uploadBlob.size;

  const { uploadSession } = await apiFetch<{
    uploadSession: string;
  }>('/api/uploads/gemini/start', {
    method: 'POST',
    body: JSON.stringify({
      fileName,
      mimeType: effectiveMime,
      totalBytes,
    }),
  });

  onProgress?.(10, 'uploading');

  let chunkResData: {
    status?: string;
    fileName?: string;
    fileUri?: string;
    mimeType?: string;
  } | null = null;
  let lastChunkErr: unknown = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const token = getAuthToken();
    const headers = new Headers({
      'Content-Type': 'application/octet-stream',
      'X-Requested-With': 'XMLHttpRequest',
      'x-upload-session': uploadSession,
      'x-upload-offset': '0',
      'x-upload-final': '1',
    });
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    try {
      const res = await fetch('/api/uploads/gemini/chunk', {
        method: 'POST',
        headers,
        body: uploadBlob,
        credentials: 'include',
      });

      const rawText = await res.text();
      let parsed: {
        error?: string;
        status?: string;
        fileName?: string;
        fileUri?: string;
        mimeType?: string;
      } = {};
      try {
        parsed = JSON.parse(rawText) as typeof parsed;
      } catch {
        parsed = {};
      }

      if (!res.ok) {
        if (res.status === 401 && attempt === 1) {
          const refreshedToken = await refreshSessionToken();
          if (refreshedToken) {
            continue;
          }
        }
        const isTransientStatus = res.status === 502 || res.status === 503 || res.status === 504;
        if (isTransientStatus && attempt < 3) {
          await new Promise((r) => setTimeout(r, attempt * 1200));
          continue;
        }
        if (res.status === 413) {
          throw new Error('Dữ liệu tải lên vượt quá giới hạn máy chủ. Vui lòng thử lại.');
        }
        throw new Error(parsed.error || `Lỗi tải tệp lên AI (${res.status}).`);
      }

      chunkResData = parsed;
      lastChunkErr = null;
      break;
    } catch (err) {
      lastChunkErr = err;
      if (isNetworkFetchError(err) && attempt < 3) {
        await new Promise((r) => setTimeout(r, attempt * 1200));
        continue;
      }
      break;
    }
  }

  if (!chunkResData) {
    if (isNetworkFetchError(lastChunkErr)) {
      throw new Error(formatNetworkFetchError('/api/uploads/gemini/chunk'));
    }
    throw lastChunkErr instanceof Error
      ? lastChunkErr
      : new Error('Lỗi tải tệp lên AI.');
  }

  onProgress?.(99, 'uploading');
  const finalResult = {
    status: chunkResData.status || 'active',
    fileName: chunkResData.fileName,
    fileUri: chunkResData.fileUri,
    mimeType: chunkResData.mimeType,
  };

  if (!finalResult.fileUri) {
    throw new Error('Không nhận được định danh tệp từ máy chủ AI sau khi tải xong.');
  }

  if (finalResult.status === 'processing' && finalResult.fileName) {
    onProgress?.(99, 'processing');
    for (let poll = 0; poll < 45; poll += 1) {
      await new Promise((r) => setTimeout(r, 1500));
      const statusRes = await apiFetch<{
        status: 'active' | 'processing' | 'failed';
        fileUri?: string;
        mimeType?: string;
        error?: string;
      }>(`/api/uploads/gemini/status?name=${encodeURIComponent(finalResult.fileName)}`);

      if (statusRes.status === 'failed') {
        throw new Error(statusRes.error || 'AI không thể xử lý tệp tải lên.');
      }
      if (statusRes.status === 'active') {
        finalResult.fileUri = statusRes.fileUri || finalResult.fileUri;
        finalResult.mimeType = statusRes.mimeType || finalResult.mimeType;
        break;
      }
    }
  }

  onProgress?.(100, 'active');
  return {
    fileUri: finalResult.fileUri,
    mimeType: finalResult.mimeType || effectiveMime,
    ...(extractedText ? { extractedText } : {}),
  };
}

export async function downloadBinaryFile(
  url: string,
  filename: string,
  options: RequestInit = {},
  allowAuthRetry = true
): Promise<void> {
  const token = getAuthToken();
  const headers = new Headers(options.headers);
  if (options.method === 'POST' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    if (isNetworkFetchError(err)) {
      throw new Error(formatNetworkFetchError(url));
    }
    throw err;
  }

  if (res.status === 401 && allowAuthRetry) {
    const refreshed = await refreshSessionToken();
    if (refreshed) {
      return downloadBinaryFile(url, filename, options, false);
    }
  }

  if (!res.ok) {
    const rawText = await res.text().catch(() => '');
    let parsedError = '';
    if (rawText.trim()) {
      try {
        const errObj = JSON.parse(rawText) as { error?: string; message?: string };
        parsedError = errObj.error || errObj.message || '';
      } catch {
        // Non-JSON response (e.g., Vercel 413 / 502 / 504 gateway page)
      }
    }
    if (parsedError) {
      throw new Error(parsedError);
    }
    if (res.status === 413) {
      throw new Error('Dữ liệu xuất tệp quá lớn so với giới hạn máy chủ (HTTP 413). Vui lòng thử lại.');
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error('Phiên đăng nhập giáo viên đã hết hạn. Thầy/cô vui lòng tải lại trang hoặc đăng nhập lại rồi thử xuất tệp.');
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(`Máy chủ tạm bận khi tạo tệp (HTTP ${res.status}). Thầy/cô vui lòng bấm thử lại sau 3 giây.`);
    }
    throw new Error(`Không thể tải tệp xuống (HTTP ${res.status}).`);
  }

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(objectUrl);
  }, 30000);
}
