// Contingência (CPC 25 / IAS 37) e regra de cessão.

export type Polo = 'ativo' | 'passivo' | 'revisar';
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
    } else t.qtdPoloRevisar++;
  }
  return t;
}
