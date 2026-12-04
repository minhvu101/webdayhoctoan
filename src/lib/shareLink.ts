import type { DeepLinkTarget } from '../types.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidDeepLinkId(id: string | null | undefined): id is string {
  return typeof id === 'string' && SAFE_ID_RE.test(id);
}

export function buildShareLink(
  kind: DeepLinkTarget['kind'],
  id: string
): string {
  if (!isValidDeepLinkId(id)) return window.location.origin + window.location.pathname;
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set(kind, id);
  return url.toString();
}

export function parseDeepLinkFromSearch(search: string): DeepLinkTarget | null {
  try {
    const params = new URLSearchParams(search);
    const classExam = params.get('classExam');
    if (isValidDeepLinkId(classExam)) {
      return { kind: 'classExam', id: classExam };
    }
    const assignment = params.get('assignment');
    if (isValidDeepLinkId(assignment)) {
      return { kind: 'assignment', id: assignment };
    }
    const exam = params.get('exam');
    if (isValidDeepLinkId(exam)) {
      return { kind: 'exam', id: exam };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearDeepLinkFromUrl(): void {
  try {
    const url = new URL(window.location.href);
    if (
      url.searchParams.has('assignment') ||
      url.searchParams.has('exam') ||
      url.searchParams.has('classExam')
    ) {
      url.searchParams.delete('assignment');
      url.searchParams.delete('exam');
      url.searchParams.delete('classExam');
      window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
    }
  } catch {
    // ignore history errors inside sandboxed iframes
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below when Clipboard API is restricted inside an iframe
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
