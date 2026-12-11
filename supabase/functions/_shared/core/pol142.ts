// POL-142 v2.1: Política de Alçada para Acordos (Carteira Ajuizada)

export const FAIXAS = [
  { faixa: 1, situacao: 'Dívida recente + devedor localizado + capacidade econômica identificada', vista: 50, parcelado: 30 },
  { faixa: 2, situacao: 'Dívida entre 1 e 3 anos + capacidade econômica incerta', vista: 60, parcelado: 40 },
  { faixa: 3, situacao: 'Dívida entre 1 e 3 anos + dificuldade de localização ou patrimônio incerto', vista: 65, parcelado: 50 },
  { faixa: 4, situacao: 'Dívida superior a 3 anos + dificuldade de localização ou baixa capacidade econômica', vista: 70, parcelado: 60 },
  { faixa: 5, situacao: 'Dívida superior a 3 anos + citação negativa ou ausência de bens identificados', vista: 80, parcelado: 70 },
] as const;

export const JUROS_PARCELADO_AM = 2; // % a.m., juros simples

export interface Simulacao {
  faixa: number; parcelas: number; descontoPct: number; descontoMaximo: number;
  valorComDesconto: number; juros: number; total: number; parcela: number; foraDaAlcada: boolean;
}

export function simularAcordo(valorDebito: number, faixa: number, parcelas = 1, descontoPct?: number): Simulacao {
  const f = FAIXAS.find(x => x.faixa === faixa);
  if (!f) throw new Error('Faixa inválida (1 a 5)');
  if (!Number.isInteger(parcelas) || parcelas < 1) throw new Error('Parcelas deve ser inteiro >= 1');
  const max = parcelas === 1 ? f.vista : f.parcelado;
  const d = descontoPct ?? max;
  const comDesc = valorDebito * (1 - d / 100);
  const juros = parcelas === 1 ? 0 : comDesc * JUROS_PARCELADO_AM / 100 * parcelas;
  const total = Math.round((comDesc + juros) * 100) / 100;
  return {
    faixa, parcelas, descontoPct: d, descontoMaximo: max,
    valorComDesconto: Math.round(comDesc * 100) / 100, juros: Math.round(juros * 100) / 100,
    total, parcela: Math.round(total / parcelas * 100) / 100, foraDaAlcada: d > max,
  };
}
