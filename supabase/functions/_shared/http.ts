/** fetch com timeout e novas tentativas para APIs públicas instáveis (DJEN, DataJud, BCB). */
export async function getJson<T = any>(url: string, init: RequestInit = {}, tentativas = 3, timeoutMs = 25_000): Promise<T> {
  let ultimo: unknown;
  for (let i = 0; i < tentativas; i++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', ...(init.headers ?? {}) } });
      if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`), { definitivo: true });
      return (await r.json()) as T;
    } catch (e: any) {
      ultimo = e;
      if (e?.definitivo) break;
      await pausa(1000 * 2 ** i);
    }
  }
  throw ultimo;
}

export const pausa = (ms: number) => new Promise(r => setTimeout(r, ms));
