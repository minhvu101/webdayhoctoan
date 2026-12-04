let memoryAuthToken: string | null = null;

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

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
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
    const errMsg =
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : effectiveStatus === 413
          ? 'Tệp tải lên vượt quá dung lượng cho phép của máy chủ. Thầy/cô vui lòng nén nhỏ tệp (< 15 MB) hoặc dán trực tiếp nội dung ma trận nhé!'
          : effectiveStatus === 504 || effectiveStatus === 502 || effectiveStatus === 503
            ? `Máy chủ xử lý quá thời gian chờ (${effectiveStatus}). Thầy/cô vui lòng thử lại nhé!`
            : `Lỗi máy chủ (${effectiveStatus})`;
    throw new Error(errMsg);
  }

  if (data === null) {
    throw new Error('Phản hồi từ máy chủ bị gián đoạn giữa chừng. Thầy/cô vui lòng thử lại!');
  }

  return data as T;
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
