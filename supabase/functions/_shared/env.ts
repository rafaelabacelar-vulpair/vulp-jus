// Lê variáveis de ambiente tanto no Deno (Edge Functions) quanto no Node (scripts e testes).
declare const Deno: { env: { get(k: string): string | undefined } } | undefined;

export function env(k: string, padrao?: string): string | undefined {
  const v = typeof Deno !== 'undefined' ? Deno.env.get(k) : (globalThis as any).process?.env?.[k];
  return v === undefined || v === '' ? padrao : v;
}
