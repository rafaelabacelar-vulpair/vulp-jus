import { env } from '../../_shared/env.ts';
// Recalcula o valor atualizado de cada processo e aplica a regra de remoto por idade.
import { atualizarValor, baseDoProcesso, remotoPorIdade, type SerieMensal } from '../../_shared/core/index.ts';
import { q, parametro, execucao } from '../../_shared/db.ts';
import { hojeSP } from '../../_shared/calendario.ts';

export async function recalcularValores() {
  return execucao('valores', async () => {
    const hoje = hojeSP();
    const series: Record<string, SerieMensal> = {};
    for (const r of await q<{ indice: string; mes: string; variacao_pct: number }>('select indice, mes::text, variacao_pct::float8 as variacao_pct from indices_mensais')) {
      (series[r.indice] ??= new Map()).set(r.mes.slice(0, 7), r.variacao_pct);
    }
    const anos = Number(await parametro('remoto_anos', 5));
    const limiteEntra = Boolean(await parametro('remoto_ano_limite_entra', false));
    const anoAtual = +hoje.slice(0, 4);

    const ps = await q<any>(`select id, polo, prognostico, prognostico_por_regra, ano_distribuicao, indice, juros_am::float8 juros_am, multa_pct::float8 multa_pct,
      valor_condenacao::float8 valor_condenacao, data_base_condenacao::text data_base_condenacao, valor_causa_corrigido::float8 valor_causa_corrigido,
      valor_causa::float8 valor_causa, valor_envolvido::float8 valor_envolvido, data_base::text data_base, honorarios_sucumbencia_pct::float8 honor_pct from processos where not encerrado`);
    let atualizados = 0, remotos = 0, comPendencia = 0;
    for (const p of ps) {
      const b = baseDoProcesso(p, hoje);
      const m = atualizarValor({ valorBase: b.valor, dataBase: b.data, indice: p.indice, jurosAm: p.juros_am, multaPct: p.multa_pct, ate: hoje }, series);
      if (m.mesesSemIndice.length) comPendencia++;
      // Honorários de sucumbência (% informado na ficha) somam na exposição de quem é ré.
      const honorarios = p.polo === 'passivo' && p.honor_pct > 0 ? Math.round(m.total * p.honor_pct) / 100 : 0;
      // Prognóstico manual sempre prevalece; a regra só preenche quem está sem prognóstico.
      const porRegra = p.polo === 'passivo' && (p.prognostico == null || p.prognostico_por_regra)
        && remotoPorIdade(p.ano_distribuicao, anoAtual, { anos, anoLimiteEntra: limiteEntra });
      if (porRegra) remotos++;
      await q(`update processos set valor_atualizado = $2, memoria_calculo = $3::text::jsonb, valor_atualizado_em = now(),
                 prognostico = case when $4::boolean then 'remoto'::prognostico when prognostico_por_regra then null else prognostico end,
                 prognostico_por_regra = case when $4::boolean then true when prognostico_por_regra then false else prognostico_por_regra end
               where id = $1`, [p.id, Math.round((m.total + honorarios) * 100) / 100, JSON.stringify({ ...m, origem: b.origem, honorarios, honorariosPct: p.honor_pct || 0 }), porRegra]);
      atualizados++;
    }
    // Dívidas dos clientes: mesma correção, pela regra do contrato ou da sentença
    const ds = await q<any>(`select id, valor_original::float8 valor_original, data_base::text data_base, indice, regra_origem,
      juros_am::float8 juros_am, multa_pct::float8 multa_pct from dividas where situacao in ('em_aberto','em_acordo') and itens is null`); // as da planilha de débitos já vêm calculadas pelo financeiro
    let dividas = 0, dividasSemRegra = 0;
    for (const d of ds) {
      if (d.regra_origem === 'a_definir') { dividasSemRegra++; continue; }
      const m = atualizarValor({ valorBase: d.valor_original, dataBase: d.data_base, indice: d.indice, jurosAm: d.juros_am, multaPct: d.multa_pct, ate: hoje }, series);
      await q('update dividas set valor_atualizado = $2, memoria_calculo = $3::text::jsonb, valor_atualizado_em = now() where id = $1', [d.id, m.total, JSON.stringify(m)]);
      dividas++;
    }
    return { atualizados, remotosPorRegra: remotos, comMesesSemIndice: comPendencia, dividas, dividasSemRegra };
  });
}
