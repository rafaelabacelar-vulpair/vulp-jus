import postgres from 'npm:postgres@3.4.11';
import { env } from './env.ts';

// SUPABASE_DB_URL é injetada automaticamente nas Edge Functions (acesso com permissão total, ignora RLS).
const url = env('SUPABASE_DB_URL');
if (!url) throw new Error('SUPABASE_DB_URL não definida');

export const sql = postgres(url, { max: 3, prepare: false, idle_timeout: 20, ssl: env('PGSSL') === 'off' ? false : 'prefer' });

export const q = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> =>
  (await sql.unsafe(texto, params as any[])) as unknown as T[];

export async function parametro<T>(chave: string, padrao: T): Promise<T> {
  const r = await q<{ valor: T }>('select valor from parametros where chave = $1', [chave]);
  return r[0]?.valor ?? padrao;
}

/** Registra cada execução em `execucoes` (início, fim, status, resumo) para o painel de saúde dos robôs. */
export async function execucao<R extends Record<string, unknown>>(job: string, fn: () => Promise<R>): Promise<R> {
  // Execução anterior que ficou "rodando" há mais de 10 minutos foi cortada pelo limite de tempo da Edge Function
  // (no plano gratuito, poucos minutos). Ela não chega a registrar o erro sozinha: marca aqui e alerta.
  const presas = await q<{ id: number }>(`update execucoes set status = 'erro', terminado_em = now(),
      resumo = '{"erro":"Interrompido pelo limite de tempo da Edge Function: a execução não terminou"}'::jsonb
    where job = $1 and status = 'rodando' and iniciado_em < now() - interval '10 minutes' returning id`, [job]);
  for (const p of presas) await (await import('./falhas.ts')).avisarFalha(job, p.id, 'Interrompido pelo limite de tempo da Edge Function: a execução não terminou');
  const inicio = Date.now();
  const [{ id }] = await q<{ id: number }>('insert into execucoes (job) values ($1) returning id', [job]);
  try {
    const resumo = await fn();
    await q("update execucoes set status = 'ok', terminado_em = now(), resumo = $2::text::jsonb where id = $1", [id, JSON.stringify(resumo)]);
    log(job, 'ok', resumo);
    await (await import('./falhas.ts')).avisarRecuperacao(job, id);
    await (await import('./relatorio.ts')).relatorio(job, 'ok', resumo, inicio);
    return resumo;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await q("update execucoes set status = 'erro', terminado_em = now(), resumo = $2::text::jsonb where id = $1", [id, JSON.stringify({ erro: msg })]);
    log(job, 'erro', msg);
    const alertou = await (await import('./falhas.ts')).avisarFalha(job, id, msg);
    if (!alertou) await (await import('./relatorio.ts')).relatorio(job, 'erro', { erro: msg }, inicio);
    throw e;
  }
}

export const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))));
