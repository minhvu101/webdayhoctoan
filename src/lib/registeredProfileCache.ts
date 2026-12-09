import type { UserRole } from '../types.ts';

export interface RegisteredProfileHint {
  name: string;
  role: UserRole;
  className?: string;
  updatedAt: number;
}

const STORAGE_KEY = 'math_bl_registered_profiles_v1';

function normalizeEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

export function saveRegisteredProfileHint(params: {
  email: string;
  name: string;
  role: UserRole;
  className?: string;
}): void {
  if (typeof window === 'undefined') return;
  const emailKey = normalizeEmailKey(params.email);
  const cleanName = params.name.trim().slice(0, 120);
  if (!emailKey || cleanName.length < 2) return;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: Record<string, RegisteredProfileHint> = raw ? JSON.parse(raw) : {};
    parsed[emailKey] = {
      name: cleanName,
      role: params.role === 'teacher' ? 'teacher' : 'student',
      className: params.role === 'student' ? params.className?.trim().toUpperCase().slice(0, 32) : undefined,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore localStorage quota/privacy mode failures
  }
}

export function getRegisteredProfileHint(email?: string | null): RegisteredProfileHint | null {
  if (typeof window === 'undefined' || !email) return null;
  const emailKey = normalizeEmailKey(email);
  if (!emailKey) return null;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, RegisteredProfileHint>;
    const hit = parsed?.[emailKey];
    if (!hit || typeof hit.name !== 'string' || hit.name.trim().length < 2) return null;
    if (hit.role === 'student' && (!hit.className || hit.className.trim().length < 2)) return null;
    return {
      name: hit.name.trim(),
      role: hit.role === 'teacher' ? 'teacher' : 'student',
      className: hit.role === 'student' ? hit.className?.trim().toUpperCase() : undefined,
      updatedAt: Number(hit.updatedAt || Date.now()),
    };
  } catch {
    return null;
  }
}
