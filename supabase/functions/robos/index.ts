// Edge Function única dos robôs. Chamada pelo pg_cron (ver migração de agendamentos) com x-region: sa-east-1,
// para sair com IP de São Paulo (o DJEN recusa acessos de fora do Brasil).
//
// POST /functions/v1/robos   { "jobs": ["djen", "ler"] }   header: x-robo-segredo: <ROBO_SEGREDO>
import { env } from '../_shared/env.ts';
import { capturarDjen, varrerCarteira, completarPartes } from './jobs/djen.ts';
import { lerPublicacoes } from './jobs/ler.ts';
import { atualizarDatajud } from './jobs/datajud.ts';
import { atualizarIndices } from './jobs/indices.ts';
import { recalcularValores } from './jobs/valores.ts';
import { enviarResumoPrazos, enviarDemandas, lembretePrazosChat } from './jobs/alertas.ts';
import { enviarConvites } from './jobs/convites.ts';
import { consultarDomicilio, testarDomicilio } from './jobs/domicilio.ts';

// Primeiro teste depois do deploy: confirma a região e se cada fonte aceita o acesso.
async function diagnostico() {
  const hoje = new Date().toISOString().slice(0, 10);
  const testar = async (url: string, init: RequestInit = {}) => {
    try { const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }); return r.status; }
    catch (e) { return e instanceof Error ? e.message : String(e); }
  };
  return {
    regiao: Deno.env.get('SB_REGION') ?? 'desconhecida',
    djen: await testar(`https://comunicaapi.pje.jus.br/api/v1/comunicacao?nomeParte=COLORTEL&dataDisponibilizacaoInicio=${hoje}&dataDisponibilizacaoFim=${hoje}&itensPorPagina=5&pagina=1`),
    datajud: await testar('https://api-publica.datajud.cnj.jus.br/api_publica_tjrj/_search', {
      method: 'POST', headers: { Authorization: `APIKey ${env('DATAJUD_API_KEY') ?? ''}`, 'content-type': 'application/json' },
      body: JSON.stringify({ size: 0, query: { match_all: {} } }) }),
    bcb: await testar('https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados/ultimos/1?formato=json'),
    gemini: env('GEMINI_API_KEY') ? 'chave definida' : 'sem chave (lendo por regras)',
  };
}

const JOBS: Record<string, () => Promise<unknown>> = {
  diagnostico,
  djen: () => capturarDjen(),
  djen_carteira: () => varrerCarteira(),
  ler: () => lerPublicacoes(),
  datajud: () => atualizarDatajud(),
  indices: () => atualizarIndices(),
  valores: () => recalcularValores(),
  alertas: () => enviarResumoPrazos(),
  demandas: () => enviarDemandas(),
  chat_prazos: () => lembretePrazosChat(),
  convites: () => enviarConvites(),
  domicilio: () => consultarDomicilio(),
  djen_partes: () => completarPartes(),
  domicilio_teste: () => testarDomicilio(),
};

Deno.serve(async req => {
  if (req.method !== 'POST') return new Response('use POST', { status: 405 });
  const segredo = env('ROBO_SEGREDO');
  if (!segredo || req.headers.get('x-robo-segredo') !== segredo) return new Response('não autorizado', { status: 401 });

  const { jobs = [] } = await req.json().catch(() => ({})) as { jobs?: string[] };
  const resultado: Record<string, unknown> = { regiao: Deno.env.get('SB_REGION') ?? null };
  for (const j of jobs) {
    const fn = JOBS[j];
    if (!fn) { resultado[j] = { erro: 'job desconhecido' }; continue; }
    try { resultado[j] = await fn(); }
    catch (e) { resultado[j] = { erro: e instanceof Error ? e.message : String(e) }; } // já registrado em `execucoes`
  }
  return Response.json(resultado);
});
