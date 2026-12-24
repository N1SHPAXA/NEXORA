let memoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function onUnauthorizedResponse(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

function normalizeBaseUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return '';
}

export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const winCfg = (window as Window & { __NEXUS_API_BASE__?: unknown }).__NEXUS_API_BASE__;
    if (typeof winCfg === 'string') {
      const normalized = normalizeBaseUrl(winCfg);
      if (normalized) return normalized;
    }
    if (typeof document !== 'undefined') {
      const meta = document.querySelector('meta[name="nexus-api-base"]')?.getAttribute('content');
      const normalized = normalizeBaseUrl(meta);
      if (normalized) return normalized;
    }
  }
  return normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL as string | undefined);
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'NEXORA',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (options.body !== undefined && typeof FormData !== 'undefined' && !(options.body instanceof FormData)) {
    if (!headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] = 'application/json';
    }
  } else if (options.body !== undefined && !headers['Content-Type'] && !headers['content-type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (memoryToken) {
    headers['Authorization'] = `Bearer ${memoryToken}`;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You appear to be offline. Reconnect to the internet and retry.');
  }

  const targetUrl = resolveApiUrl(path);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Connection lost while contacting the NEXORA server.');
    }
    throw new Error(
      err instanceof Error && err.message
        ? `Network error: ${err.message}`
        : 'Network error: unable to reach the NEXORA server.'
    );
  }

  const rawText = await res.text();
  let parsed: Record<string, unknown> | null = null;

  if (rawText.trim().length > 0) {
    try {
      const json: unknown = JSON.parse(rawText);
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      } else {
        parsed = { data: json };
      }
    } catch {
      if (res.ok) {
        const trimmedOk = rawText.trim();
        if (trimmedOk.startsWith('<')) {
          throw new Error(
            `Unexpected HTML response from server for ${path}. Ensure the NEXORA backend server is serving /api routes.`
          );
        }
        throw new Error(`Invalid JSON response from server (${res.status}).`);
      }
    }
  }

  if (!res.ok) {
    if (res.status === 401 && memoryToken) {
      memoryToken = null;
      unauthorizedHandler?.();
    }
    const serverMsg =
      parsed && typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error
        : parsed && typeof parsed.message === 'string' && parsed.message.trim()
          ? parsed.message
          : null;
    if (serverMsg) {
      throw new Error(serverMsg);
    }
    const trimmed = rawText.trim();
    if (trimmed && !trimmed.startsWith('<')) {
      throw new Error(`Request failed (${res.status}): ${trimmed.slice(0, 140)}`);
    }
    if (res.status === 404) {
      throw new Error(`API route not found (${path} returned 404). Ensure the NEXORA backend server is running.`);
    }
    throw new Error(`Request failed (${res.status})`);
  }

  return (parsed ?? {}) as T;
}
