// Contingência (CPC 25 / IAS 37) e regra de cessão.

/** interessado = terceira interessada (recuperação judicial ou falência de cliente): só acompanha, não provisiona. */
export type Polo = 'ativo' | 'passivo' | 'interessado' | 'revisar';
export type Prognostico = 'provavel' | 'possivel' | 'remoto';

const ATIVO = new Set(['autor', 'autora', 'exequente', 'requerente', 'reclamante', 'impetrante', 'executante', 'credor', 'suscitante', 'embargado', 'embargada']);
const PASSIVO = new Set(['réu', 'reu', 'ré', 're', 'reclamado', 'reclamada', 'executado', 'executada', 'requerido', 'requerida', 'embargante', 'devedor']);

/** Normaliza o "papel do cliente" do Astrea. Recursos (agravante, apelante...) ficam para revisão humana. */
export function poloDoPapel(papel: string | null | undefined): Polo {
  const p = String(papel ?? '').trim().toLowerCase();
  if (ATIVO.has(p)) return 'ativo';
  if (PASSIVO.has(p)) return 'passivo';
  return 'revisar';
}

export interface RegraRemoto { anos: number; anoLimiteEntra: boolean }

/** Processo em que a Vulp Air é ré e foi distribuído há mais de N anos entra como remoto (regra da casa). */
export function remotoPorIdade(anoDistribuicao: number | null | undefined, anoAtual: number, r: RegraRemoto): boolean {
  if (!anoDistribuicao) return false;
  const limite = anoAtual - r.anos;
  return r.anoLimiteEntra ? anoDistribuicao <= limite : anoDistribuicao < limite;
}

export interface ProcessoContingencia {
  polo: Polo;
  titular: 'vulp' | 'cristina';
  prognostico: Prognostico | null;
  valor: number;
  valorCausa: number;
  encerrado?: boolean;
}

export interface Totais {
  provavel: number; possivel: number; remoto: number; semPrognostico: number; qtdSemPrognostico: number;
  aRecuperarVulp: number; aRecuperarCristina: number; riscoSucumbencia: number; qtdPoloRevisar: number;
}

/**
 * Cessão: o crédito pode ser da Cristina (sai do "a recuperar" da Vulp Air),
 * mas o risco é sempre da Vulp Air: passivos entram na exposição e a sucumbência das ações ativas também é da Vulp.
 */
export function totalizar(ps: ProcessoContingencia[], honorariosPct: number): Totais {
  const t: Totais = { provavel: 0, possivel: 0, remoto: 0, semPrognostico: 0, qtdSemPrognostico: 0, aRecuperarVulp: 0, aRecuperarCristina: 0, riscoSucumbencia: 0, qtdPoloRevisar: 0 };
  for (const p of ps) {
    if (p.encerrado) continue;
    if (p.polo === 'passivo') {
      if (p.prognostico === 'provavel') t.provavel += p.valor;
      else if (p.prognostico === 'possivel') t.possivel += p.valor;
      else if (p.prognostico === 'remoto') t.remoto += p.valor;
      else { t.semPrognostico += p.valor; t.qtdSemPrognostico++; }
    } else if (p.polo === 'ativo') {
      if (p.titular === 'cristina') t.aRecuperarCristina += p.valor; else t.aRecuperarVulp += p.valor;
      t.riscoSucumbencia += p.valorCausa * honorariosPct / 100;
    } else if (p.polo === 'revisar') t.qtdPoloRevisar++;
  }
  return t;
}

export interface ProcessoProvisao {
  polo: Polo;
  prognostico?: string | null;          // Vulp ré: chance de perder
  chance_recuperacao?: string | null;   // Vulp autora: chance de receber
  valor?: number | null;
  titular?: string | null;              // 'cristina' = crédito cedido, fora do balanço
  encerrado?: boolean;
  /** processo vinculado: os dados acima são os do principal, onde ficam o risco e a provisão */
  noPrincipal?: boolean;
}

const reais = (v: number) => 'R$\u00a0' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Classificação e efeito na provisão, no quadro de risco por posição: só ré com perda provável provisiona. */
export function resumoProvisao(p: ProcessoProvisao): { titulo: string; detalhe: string } {
  const v = Number(p.valor) || 0;
  const fim = p.noPrincipal ? ' (no processo principal)' : '';
  if (p.encerrado) return { titulo: 'Encerrado', detalhe: 'fora da provisão' + fim };
  if (p.polo === 'passivo') {
    if (p.prognostico === 'provavel') return { titulo: 'Perda provável', detalhe: (v ? `provisão de ${reais(v)}` : 'provisiona, sem valor informado') + fim };
    if (p.prognostico === 'possivel') return { titulo: 'Perda possível', detalhe: `sem provisão${v ? `; divulga ${reais(v)}` : ''}` + fim };
    if (p.prognostico === 'remoto') return { titulo: 'Perda remota', detalhe: 'sem provisão' + fim };
    return { titulo: 'Sem prognóstico', detalhe: 'fora da provisão até classificar' + fim };
  }
  if (p.polo === 'ativo') {
    const t = ({ provavel: 'Recuperação provável', possivel: 'Recuperação possível', remoto: 'Recuperação remota', perda: 'Perda' } as Record<string, string>)[p.chance_recuperacao ?? ''];
    const det = p.titular === 'cristina' ? 'crédito cedido, fora do balanço' : ({
      provavel: `integral; provisionamento ativo${v ? ` de ${reais(v)}` : ''}`, possivel: 'parcial', remoto: 'pequena chance', perda: 'chance nula de recuperação',
    } as Record<string, string>)[p.chance_recuperacao ?? ''] ?? 'a classificar';
    return { titulo: t ?? 'Sem classificação', detalhe: 'Vulp autora: ' + det + fim };
  }
  if (p.polo === 'interessado') return { titulo: 'Não provisiona', detalhe: 'Vulp terceira interessada: só acompanhamento' + fim };
  return { titulo: 'Polo a revisar', detalhe: 'fora da provisão até classificar' + fim };
}
