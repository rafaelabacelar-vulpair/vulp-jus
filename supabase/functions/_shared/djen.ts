// Regras puras da captura no DJEN (testadas em test/djen.test.ts).
export interface Empresa { cnpj: string; razao_social: string; nomes?: string[] }
export interface Oab { numero: string; uf: string; variantes?: string[]; nome?: string }

export interface Comunicacao {
  id?: number | string; hash?: string;
  numero_processo?: string; numeroprocessocommascara?: string; numeroProcesso?: string;
  data_disponibilizacao?: string; datadisponibilizacao?: string; dataDisponibilizacao?: string;
  siglaTribunal?: string; nomeOrgao?: string; nomeClasse?: string;
  texto?: string; tipoComunicacao?: string; tipoDocumento?: string; meio?: string; link?: string;
  destinatarios?: { nome?: string; polo?: string }[];
  destinatarioadvogados?: { advogado?: { nome?: string; numero_oab?: string; uf_oab?: string } }[];
  [k: string]: unknown;
}

const so = (s: string) => String(s ?? '').replace(/\D/g, '');

/** Variações de grafia da OAB que os tribunais usam. */
export function variantesOab(o: Oab): string[] {
  const n = so(o.numero);
  return [...new Set([o.numero, n, `${n}-O`, `${n}O`, ...(o.variantes ?? [])].filter(Boolean))];
}

/** Nomes a buscar para cada CNPJ: razão social, variações cadastradas e a forma sem pontuação. */
export function nomesEmpresa(e: Empresa): string[] {
  const base = [e.razao_social, ...(e.nomes ?? [])].filter(Boolean);
  const semPontuacao = base.map(n => n.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[./-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase());
  return [...new Set([...base, ...semPontuacao])];
}

/** Qual CNPJ do grupo aparece na publicação (pelo número no texto ou pelo nome do destinatário). */
export function empresaDaPublicacao(c: Comunicacao, empresas: Empresa[]): string | null {
  const texto = so(String(c.texto ?? ''));
  for (const e of empresas) if (so(e.cnpj).length === 14 && texto.includes(so(e.cnpj))) return so(e.cnpj);
  const dest = (c.destinatarios ?? []).map(d => (d.nome ?? '').toUpperCase());
  for (const e of empresas) if (nomesEmpresa(e).some(n => dest.some(d => d.includes(n.toUpperCase().slice(0, 18))))) return so(e.cnpj);
  return null;
}

