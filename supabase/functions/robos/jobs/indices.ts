import { env } from '../../_shared/env.ts';
// Índices mensais pela API SGS do Banco Central.
import { q, execucao, log } from '../../_shared/db.ts';
import { getJson } from '../../_shared/http.ts';

// Códigos das séries no SGS (variação % mensal). Confira em https://www3.bcb.gov.br/sgspub
export const SERIES: Record<string, number> = {
  'IPCA': 433,
  'IGP-M': 189,
  'IGP-DI': 190,
  'INPC': 188,
  'IPCA-E': 10764,
  'SELIC': 4390,
};
// "Tabela TJSP" não está no SGS: é cadastrada pelo jurídico (tela de parâmetros) ou importada da tabela prática do TJSP.

export async function atualizarIndices(desde = env('INDICES_DESDE', '01/01/2015')!) {
  return execucao('indices', async () => {
    const res: Record<string, number> = {};
    for (const [nome, cod] of Object.entries(SERIES)) {
      try {
        const rows = await getJson<{ data: string; valor: string }[]>(
          `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${cod}/dados?formato=json&dataInicial=${encodeURIComponent(desde)}`);
        for (const r of rows) {
          const [, m, a] = r.data.split('/');
          await q(`insert into indices_mensais (indice, mes, variacao_pct, fonte) values ($1, $2, $3, 'bcb_sgs')
                   on conflict (indice, mes) do update set variacao_pct = excluded.variacao_pct, atualizado_em = now()
                   where indices_mensais.variacao_pct <> excluded.variacao_pct`,
            [nome, `${a}-${m}-01`, Number(r.valor.replace(',', '.'))]);
        }
        res[nome] = rows.length;
      } catch (e) { log('indices', nome, String(e)); res[nome] = -1; }
    }
    if (Object.values(res).every(v => v < 0)) throw new Error('Nenhuma série do Banco Central respondeu');
    return res;
  });
}
