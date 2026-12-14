// Relatório por e-mail de CADA consulta dos robôs (pedido do jurídico: toda consulta manda e-mail).
// Vai para EMAIL_ADMIN (ou EMAIL_JURIDICO). Para desligar sem mexer no código: segredo RELATORIO_CONSULTAS=nao.
// Robôs que já mandam e-mail próprio (alertas, demandas, convites) e o recálculo interno não entram.
import { env } from './env.ts';
import { log } from './db.ts';
import { enviarEmail } from './email.ts';
import { layout, tabela, paragrafo, destaque, esc } from './email-layout.ts';
import { NOMES } from './falhas.ts';

const CONSULTAS = new Set(['djen', 'djen_carteira', 'datajud', 'ler', 'indices', 'domicilio']);
const ROTULOS: Record<string, string> = {
  periodo: 'Período', filtros: 'Buscas feitas', encontradas: 'Publicações encontradas', novas: 'Publicações novas',
  processosNovos: 'Processos novos', processos: 'Processos consultados', falhas: 'Falhas', lote: 'Processos na rodada',
  consultados: 'Consultados com sucesso', andamentosNovos: 'Andamentos novos', naoEncontrados: 'Não encontrados no DataJud',
  semEndpoint: 'Sem cobertura no DataJud', adiados: 'Ficaram para a próxima rodada', segundos: 'Duração (segundos)',
  pendentes: 'Pendentes', credenciais: 'CNPJs consultados', citacoesNovas: 'Citações novas', lidas: 'Lidas', paraConferir: 'Para conferir', lidasPorRegras: 'Lidas por regras (sem IA)', erro: 'Erro',
};

function manchete(job: string, st: string, r: Record<string, any>): string {
  if (st === 'erro') return 'falhou';
  if (job === 'djen' || job === 'djen_carteira') return r.novas ? `${r.novas} publicação(ões) nova(s)` : 'nenhuma publicação nova';
  if (job === 'datajud') return `${r.consultados ?? 0} processo(s), ${r.andamentosNovos ?? 0} andamento(s) novo(s)`;
  if (job === 'ler') return r.lidas ? `${r.lidas} publicação(ões) lida(s)` : 'nada para ler';
  if (job === 'indices') return 'índices atualizados';
  if (job === 'domicilio') return r.novas ? `${r.novas} comunicação(ões) nova(s)` : 'nenhuma comunicação nova';
  return 'concluída';
}

export async function relatorio(job: string, st: 'ok' | 'erro', resumo: Record<string, unknown>, inicio: number) {
  try {
    if (!CONSULTAS.has(job) || /^n(a|ã)o$/i.test(env('RELATORIO_CONSULTAS', 'sim') ?? '')) return;
    const para = (env('EMAIL_ADMIN') || env('EMAIL_JURIDICO') || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!para.length) return;
    const nome = NOMES[job] ?? job;
    const r = resumo as Record<string, any>;
    const hora = new Date(inicio).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    const linhas = Object.entries(r).filter(([k, v]) => k !== 'alertado' && v !== null && v !== undefined && typeof v !== 'object')
      .map(([k, v]) => [esc(ROTULOS[k] ?? k), `<b>${esc(v)}</b>`]);
    const series = job === 'indices' && st === 'ok' ? Object.entries(r).map(([k, v]) => [esc(k), `<b>${esc(v)} meses</b>`]) : null;
    const app = env('APP_URL');
    await enviarEmail({
      para,
      assunto: `Vulp Jus · ${nome}: ${manchete(job, st, r)}`,
      html: layout({
        etiqueta: 'Consulta', tom: st === 'erro' ? 'alerta' : 'normal', titulo: `${nome}: ${manchete(job, st, r)}`,
        previa: `Rodada de ${hora}`,
        corpo: paragrafo(`Rodada de <b>${esc(hora)}</b>.`)
          + (st === 'erro' ? destaque(esc(String(r.erro ?? '')), 'alerta') : '')
          + tabela([], series ?? linhas),
        botao: app ? { texto: 'Abrir o Vulp Jus', url: app } : undefined,
        rodape: 'Relatório automático de cada consulta dos robôs do Vulp Jus.',
      }),
    });
  } catch (e) { log('relatorio', job, String(e)); }
}
