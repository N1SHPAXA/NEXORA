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

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'NEXUS',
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

  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    throw new Error(
      err instanceof Error && err.message
        ? `Network error: ${err.message}`
        : 'Network error: unable to reach the NEXUS server.'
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
    throw new Error(`Request failed (${res.status})`);
  }

  return (parsed ?? {}) as T;
}
