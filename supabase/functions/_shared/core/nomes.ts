// Reconhecimento das empresas do grupo pelo nome, à prova de grafia (testado em test/nomes.test.ts).
//
// Motivo: o processo 3276384-53.2026.8.19.0001 não foi capturado. A busca por nome dependia da grafia exata
// cadastrada, e o tribunal grava a parte do jeito que quiser ("S A", "S/A", "S.A.", com ou sem acento, com erro).
//
// Regra: o robô busca também pela RAIZ do nome (ex.: "COLORTEL") e decide aqui de quem é a publicação:
//   "cnpj" -> o CNPJ aparece no texto
//   "nome" -> o nome bate depois de padronizado (sem acento e pontuação, S A = S/A = S.A. = SA,
//             ordem livre, tolera 1 letra errada em palavras de 5+ letras)
//   "raiz" -> só a raiz bateu (nome incompleto ou abreviado): é do grupo, mas sem certeza de qual CNPJ

export interface EmpresaNome { cnpj: string; razao_social: string; nomes?: string[]; raiz?: string }
export interface CasamentoEmpresa { cnpj: string; confianca: 'cnpj' | 'nome' | 'raiz' }

// Formas societárias e palavras de ligação não identificam a empresa
const SUFIXOS = new Set(['SA', 'LTDA', 'ME', 'EPP', 'EIRELI', 'MEI', 'CIA', 'COMPANHIA', 'SOCIEDADE', 'ANONIMA']);
const LIGACAO = new Set(['E', 'DE', 'DA', 'DO', 'DAS', 'DOS', 'EM']);
const digitos = (s: string) => String(s ?? '').replace(/\D/g, '');

/** Maiúsculas, sem acento, sem pontuação, espaços únicos; "S A", "S/A", "S.A." e "SA" viram "SA". */
export function normalizarNome(s: string): string {
  let t = String(s ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/&/g, ' E ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  t = t.replace(/(^| )S A( |$)/g, '$1SA$2');
  return t;
}

/** Palavras que identificam a empresa: sem forma societária e sem "de/da/e". */
export function palavrasNome(s: string): string[] {
  return normalizarNome(s).split(' ').filter(w => w && !SUFIXOS.has(w) && !LIGACAO.has(w));
}

/** Raiz da busca: o campo `raiz`, ou a 1ª palavra significativa (as duas primeiras, se a 1ª for curta). */
export function raizEmpresa(e: EmpresaNome): string {
  if (e.raiz?.trim()) return normalizarNome(e.raiz);
  const p = palavrasNome(e.razao_social);
  if (!p.length) return '';
  return p[0].length >= 5 || p.length === 1 ? p[0] : `${p[0]} ${p[1]}`;
}

/** Raízes a buscar no DJEN, sem repetir. */
export function raizesBusca(empresas: EmpresaNome[]): string[] {
  return [...new Set(empresas.map(raizEmpresa).filter(r => r.length >= 4))];
}

function quaseIgual(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= 1;
}

const contemTodas = (texto: string[], alvo: string[]) => alvo.every(w => texto.some(p => quaseIgual(p, w)));

/** De qual empresa é o texto (nome de parte ou texto da publicação). Ordem: CNPJ > nome > raiz. */
export function casarEmpresa(texto: string, empresas: EmpresaNome[]): CasamentoEmpresa | null {
  const d = digitos(texto);
  for (const e of empresas) {
    const c = digitos(e.cnpj);
    if (c.length === 14 && d.includes(c)) return { cnpj: c, confianca: 'cnpj' };
  }
  const palavras = palavrasNome(texto);
  if (!palavras.length) return null;
  for (const e of empresas) {
    const nomes = [e.razao_social, ...(e.nomes ?? [])].map(palavrasNome).filter(p => p.length >= 2);
    if (nomes.some(n => contemTodas(palavras, n))) return { cnpj: digitos(e.cnpj), confianca: 'nome' };
  }
  for (const e of empresas) {
    const r = raizEmpresa(e).split(' ').filter(Boolean);
    if (r.length && contemTodas(palavras, r)) return { cnpj: digitos(e.cnpj), confianca: 'raiz' };
  }
  return null;
}
