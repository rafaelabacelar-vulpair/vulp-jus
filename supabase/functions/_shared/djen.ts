// Regras puras da captura no DJEN (testadas em test/djen.test.ts e test/nomes.test.ts).
import { casarEmpresa, raizEmpresa, raizesBusca } from './core/nomes.ts';

export interface Empresa { cnpj: string; razao_social: string; nomes?: string[]; raiz?: string }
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
  const semPontuacao = base.map(n => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[./-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase());
  return [...new Set([...base, ...semPontuacao])];
}

/**
 * Termos de busca no DJEN (nomeParte). Começa pela RAIZ de cada empresa ("COLORTEL"), que pega qualquer grafia
 * que o tribunal tenha usado; os nomes completos vêm depois, como reforço.
 */
export function termosBuscaEmpresas(empresas: Empresa[]): string[] {
  return [...new Set([...raizesBusca(empresas), ...empresas.flatMap(nomesEmpresa)])];
}

/**
 * Qual CNPJ do grupo aparece na publicação: pelo número no texto, pelo nome dos destinatários
 * (padronizado, à prova de grafia) ou pelo nome no texto. Se só a raiz bater e ela for comum
 * a mais de um CNPJ, devolve null (é do grupo, mas o jurídico escolhe o CNPJ).
 */
export function empresaDaPublicacao(c: Comunicacao, empresas: Empresa[]): string | null {
  const texto = String(c.texto ?? '');
  const dest = (c.destinatarios ?? []).map(d => d.nome ?? '').filter(Boolean);
  const candidatos = [...dest.map(d => casarEmpresa(d, empresas)), casarEmpresa(texto, empresas)];
  const achados = candidatos.filter(Boolean) as NonNullable<ReturnType<typeof casarEmpresa>>[];
  const ordem = { cnpj: 0, nome: 1, raiz: 2 } as const;
  const melhor = achados.sort((a, b) => ordem[a.confianca] - ordem[b.confianca])[0];
  if (!melhor) return null;
  if (melhor.confianca === 'raiz') {
    const e = empresas.find(x => so(x.cnpj) === melhor.cnpj)!;
    if (empresas.filter(x => raizEmpresa(x) === raizEmpresa(e)).length > 1) return null;
  }
  return melhor.cnpj;
}

/**
 * Parte contrária e polo da Vulp a partir dos destinatários da publicação (o DJEN informa o polo de cada um: A ou P).
 * Quem não é empresa do grupo é a parte contrária; o polo do grupo vira o polo do processo.
 */
export function partesDaPublicacao(c: Comunicacao, empresas: Empresa[]): { parte: string | null; polo: 'ativo' | 'passivo' | null } {
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[./-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  const chaves = empresas.flatMap(e => nomesEmpresa(e)).map(n => norm(n).slice(0, 18)).filter(n => n.length >= 6);
  const ehGrupo = (nome: string) => { const n = norm(nome); return /\b(COLORTEL|VULP AIR)\b/.test(n) || chaves.some(k => n.includes(k)) || casarEmpresa(nome, empresas) !== null; };
  const poloDe = (p?: string) => { const x = String(p ?? '').trim().toUpperCase(); return x.startsWith('A') ? 'A' : x.startsWith('P') ? 'P' : ''; };
  const dest = (c.destinatarios ?? []).filter(d => d.nome && String(d.nome).trim()).map(d => ({ nome: String(d.nome).trim(), polo: poloDe(d.polo) }));
  const grupo = dest.find(d => ehGrupo(d.nome));
  const outros = dest.filter(d => !ehGrupo(d.nome));
  const contra = grupo?.polo ? outros.filter(d => d.polo && d.polo !== grupo.polo) : outros;
  const nomes = [...new Set((contra.length ? contra : outros).map(d => d.nome))];
  const parte = nomes.length ? (nomes.length > 3 ? `${nomes.slice(0, 3).join('; ')} e outros` : nomes.join('; ')) : null;
  const polo = grupo?.polo === 'A' ? 'ativo' : grupo?.polo === 'P' ? 'passivo' : null;
  return { parte: grupo ? parte : null, polo };
}
