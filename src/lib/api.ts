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
const GEMINI_DIRECT_CHUNK_BYTES = 8 * 1024 * 1024; // Exact 8 MiB (8,388,608 bytes) required by Google UploadServer for intermediate chunks

function isValidDirectGeminiUploadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'generativelanguage.googleapis.com' &&
      parsed.pathname.startsWith('/upload/') &&
      !parsed.searchParams.has('key')
    );
  } catch {
    return false;
  }
}

export async function uploadFileInChunksToGemini(
  blob: Blob,
  fileName: string,
  mimeType: string,
  onProgress?: (percent: number, phase?: 'uploading' | 'processing' | 'active') => void
): Promise<{ fileUri: string; mimeType: string }> {
  const totalBytes = blob.size;
  if (totalBytes <= 0) {
    throw new Error(`Tệp "${fileName}" bị rỗng.`);
  }

  const { uploadSession, directUploadUrl } = await apiFetch<{
    uploadSession: string;
    directUploadUrl?: string;
  }>('/api/uploads/gemini/start', {
    method: 'POST',
    body: JSON.stringify({
      fileName,
      mimeType,
      totalBytes,
    }),
  });

  onProgress?.(1, 'uploading');

  let finalResult: { status: string; fileName?: string; fileUri?: string; mimeType?: string } | null =
    null;

  const canDirectUpload =
    typeof directUploadUrl === 'string' && isValidDirectGeminiUploadUrl(directUploadUrl);

  if (totalBytes > GEMINI_PROXY_SINGLE_CHUNK_MAX && canDirectUpload) {
    // Large files (> 3.5 MiB, up to 250 MB): upload directly to Google's ephemeral session URL
    // in exact 8 MiB (8,388,608 bytes) chunks — satisfies Google's 8 MiB granularity AND bypasses Vercel's 4.5 MB limit!
    let offset = 0;
    while (offset < totalBytes) {
      const end = Math.min(offset + GEMINI_DIRECT_CHUNK_BYTES, totalBytes);
      const slice = blob.slice(offset, end);
      const isFinal = end >= totalBytes;

      let chunkSucceeded = false;
      let lastDirectErr: unknown = null;

      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const res = await fetch(directUploadUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Goog-Upload-Offset': String(offset),
              'X-Goog-Upload-Command': isFinal ? 'upload, finalize' : 'upload',
            },
            body: slice,
          });

          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            const isTransient = res.status === 502 || res.status === 503 || res.status === 504 || res.status === 429;
            if (isTransient && attempt < 3) {
              await new Promise((r) => setTimeout(r, attempt * 1500));
              continue;
            }
            throw new Error(`Lỗi đẩy mảnh dữ liệu lên AI (${res.status}): ${errText.slice(0, 180)}`);
          }

          if (isFinal) {
            const payload = (await res.json().catch(() => ({}))) as {
              file?: {
                name?: string;
                uri?: string;
                mimeType?: string;
                state?: string;
              };
            };
            const fileMeta = payload.file;
            if (!fileMeta?.uri) {
              throw new Error('Máy chủ AI chưa trả về định danh tệp sau khi tải xong.');
            }
            const stateLower = (fileMeta.state || 'ACTIVE').toLowerCase();
            finalResult = {
              status: stateLower === 'processing' ? 'processing' : 'active',
              fileName: fileMeta.name,
              fileUri: fileMeta.uri,
              mimeType: fileMeta.mimeType || mimeType,
            };
          }

          chunkSucceeded = true;
          lastDirectErr = null;
          break;
        } catch (err) {
          lastDirectErr = err;
          if (isNetworkFetchError(err) && attempt < 3) {
            await new Promise((r) => setTimeout(r, attempt * 1500));
            continue;
          }
          break;
        }
      }

      if (!chunkSucceeded) {
        if (isNetworkFetchError(lastDirectErr)) {
          throw new Error(
            'Kết nối tới máy chủ lưu trữ AI bị gián đoạn khi đang tải tệp lớn. Thầy/cô vui lòng kiểm tra mạng và bấm thử lại nhé!'
          );
        }
        throw lastDirectErr instanceof Error
          ? lastDirectErr
          : new Error('Lỗi tải mảnh dữ liệu lớn lên máy chủ AI.');
      }

      offset = end;
      onProgress?.(Math.min(99, Math.round((offset / totalBytes) * 100)), 'uploading');
    }
  } else {
    // Compact files (<= 3.5 MiB) upload in 1 single finalize request through backend proxy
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
          body: blob,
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
            throw new Error('Mảnh tải lên vượt quá giới hạn máy chủ. Vui lòng thử lại.');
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
    finalResult = {
      status: chunkResData.status || 'active',
      fileName: chunkResData.fileName,
      fileUri: chunkResData.fileUri,
      mimeType: chunkResData.mimeType,
    };
  }

  if (!finalResult?.fileUri) {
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
    mimeType: finalResult.mimeType || mimeType,
  };
}

export async function downloadBinaryFile(
  url: string,
  filename: string,
  options: RequestInit = {}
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

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Không thể tải tệp xuống.');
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
