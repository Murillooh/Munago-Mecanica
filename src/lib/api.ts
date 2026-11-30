import { getIdToken } from './auth';

export class ApiRequestError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

const WORKSPACE_KEY = 'activeWorkspaceId';

/** Oficina escolhida pelo admin geral (null = a própria). O servidor ignora para os demais usuários. */
export function getActiveWorkspace(): string | null {
  try { return localStorage.getItem(WORKSPACE_KEY); } catch { return null; }
}

export function setActiveWorkspace(id: string | null) {
  try {
    if (id) localStorage.setItem(WORKSPACE_KEY, id);
    else localStorage.removeItem(WORKSPACE_KEY);
  } catch { /* sem storage: fica na própria oficina */ }
}

/** fetch com o token do login (Firebase). Use para qualquer rota /api do próprio servidor. */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = await getIdToken();
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const workspace = getActiveWorkspace();
  if (workspace) headers.set('X-Workspace-Id', workspace);
  return fetch(input, { ...init, headers });
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authFetch(`/api/v1${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  // Oficina escolhida foi excluída: volta para a própria.
  if (body.code === 'WORKSPACE_NOT_FOUND' && getActiveWorkspace()) {
    setActiveWorkspace(null);
    window.location.reload();
  }
  if (!res.ok) throw new ApiRequestError(res.status, body.code ?? 'HTTP_ERROR', body.error ?? `Erro ${res.status}`);
  return body as T;
}

const inFlightGets = new Map<string, Promise<unknown>>();

export const apiGet = <T>(p: string): Promise<T> => {
  const key = `${getActiveWorkspace() ?? ''}:${p}`;
  const existing = inFlightGets.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const req = api<T>(p).finally(() => {
    if (inFlightGets.get(key) === req) inFlightGets.delete(key);
  });
  inFlightGets.set(key, req);
  return req;
};
export const apiPost = <T>(p: string, body?: unknown, init?: RequestInit) =>
  api<T>(p, { ...init, method: 'POST', body: JSON.stringify(body ?? {}) });
export const apiPatch = <T>(p: string, body: unknown) => api<T>(p, { method: 'PATCH', body: JSON.stringify(body) });
export const apiPut = <T>(p: string, body: unknown) => api<T>(p, { method: 'PUT', body: JSON.stringify(body) });
export const apiDelete = (p: string, body?: unknown) =>
  api<void>(p, { method: 'DELETE', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/**
 * Datas chegam como ISO string. As telas foram escritas para o Timestamp do Firestore
 * (toDate/toMillis/seconds), então embrulhamos para manter compatibilidade.
 */
export class AppTimestamp {
  private cachedDate?: Date;
  constructor(private readonly iso: string) {}
  toDate() { return (this.cachedDate ??= new Date(this.iso)); }
  toMillis() { return this.toDate().getTime(); }
  get seconds() { return Math.floor(this.toMillis() / 1000); }
  toJSON() { return this.iso; }
  toString() { return this.iso; }
}

const DATE_FIELDS = ['createdAt', 'updatedAt', 'timestamp'] as const;

export function hydrateDates<T>(row: T): T {
  const out = { ...row } as Record<string, unknown>;
  for (const f of DATE_FIELDS) {
    if (typeof out[f] === 'string') out[f] = new AppTimestamp(out[f] as string);
  }
  return out as T;
}

/**
 * Escuta /events (SSE) e chama onChange(recurso). Reconecta com token novo se cair.
 * fetch em vez de EventSource: o token vai no header, não na URL (que fica em log de proxy e servidor).
 */
export function subscribeChanges(onChange: (resource: string) => void): () => void {
  let closed = false;
  let ctrl: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const connect = async () => {
    if (closed) return;
    ctrl = new AbortController();
    try {
      const res = await authFetch('/api/v1/events', { headers: { Accept: 'text/event-stream' }, signal: ctrl.signal });
      if (!res.ok || !res.body) throw new Error(`SSE ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const lines = block.split('\n');
          if (!lines.includes('event: change')) continue;
          const data = lines.find((l) => l.startsWith('data: '));
          if (data) onChange(data.slice(6));
        }
      }
    } catch {
      // Abortado no unsubscribe, rede caiu ou token venceu: tenta de novo abaixo.
    }
    if (!closed) retry = setTimeout(connect, 3000);
  };
  connect();

  return () => {
    closed = true;
    clearTimeout(retry);
    ctrl?.abort();
  };
}
