// Atualização de valores: correção monetária por índice mensal, juros simples e multa.

export type SerieMensal = Map<string, number>; // 'AAAA-MM' -> variação %

export interface EntradaValor {
  valorBase: number;
  dataBase: string;          // AAAA-MM-DD: valor já corrigido até esta data
  indice?: string | null;
  jurosAm?: number;          // % ao mês, simples
  multaPct?: number;
  ate: string;               // AAAA-MM-DD
}

export interface MemoriaCalculo {
  valorBase: number;
  dataBase: string;
  indice: string | null;
  meses: { mes: string; variacao: number | null }[];
  fator: number;
  corrigido: number;
  juros: number;
  multa: number;
  total: number;
  mesesSemIndice: string[];
}

/** Meses cheios após a data-base e antes do mês de `ate` (o mês corrente ainda não tem índice). */
export function mesesEntre(dataBase: string, ate: string): string[] {
  let y = +dataBase.slice(0, 4), m = +dataBase.slice(5, 7);
  const Y = +ate.slice(0, 4), M = +ate.slice(5, 7);
  const out: string[] = [];
  for (;;) {
    m++; if (m > 12) { m = 1; y++; }
    if (y > Y || (y === Y && m >= M)) break;
    out.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return out;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function atualizarValor(e: EntradaValor, series: Record<string, SerieMensal>): MemoriaCalculo {
  const serie = e.indice ? series[e.indice] : undefined;
  const ms = e.indice ? mesesEntre(e.dataBase, e.ate) : [];
  let fator = 1;
  const meses = ms.map(mes => {
    const v = serie?.get(mes);
    if (v != null) fator *= 1 + v / 100;
    return { mes, variacao: v ?? null };
  });
  const corrigido = e.valorBase * fator;
  const juros = corrigido * (e.jurosAm ?? 0) / 100 * ms.length;
  const multa = corrigido * (e.multaPct ?? 0) / 100;
  return {
    valorBase: e.valorBase, dataBase: e.dataBase, indice: e.indice ?? null, meses,
    fator: Math.round(fator * 1e8) / 1e8, corrigido: r2(corrigido), juros: r2(juros), multa: r2(multa),
    total: r2(corrigido + juros + multa),
    mesesSemIndice: meses.filter(x => x.variacao == null).map(x => x.mes),
  };
}

/** Escolhe a base: condenação quando houver; senão valor da causa corrigido do Astrea; senão valor da causa. */
export function baseDoProcesso(p: {
  valor_condenacao?: number | null; data_base_condenacao?: string | null;
  valor_causa_corrigido?: number | null; valor_causa?: number | null; valor_envolvido?: number | null; data_base?: string | null;
}, hoje: string): { valor: number; data: string; origem: string } {
  if (p.valor_condenacao && p.valor_condenacao > 0)
    return { valor: +p.valor_condenacao, data: p.data_base_condenacao ?? p.data_base ?? hoje, origem: 'condenação' };
  if (p.valor_causa_corrigido && p.valor_causa_corrigido > 0)
    return { valor: +p.valor_causa_corrigido, data: p.data_base ?? hoje, origem: 'valor da causa corrigido (Astrea)' };
  return { valor: +(p.valor_causa || p.valor_envolvido || 0), data: p.data_base ?? hoje, origem: 'valor da causa' };
}
