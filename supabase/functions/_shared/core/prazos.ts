// Contagem de prazos processuais.
// - Disponibilização no DJEN: considera-se publicada no 1º dia útil seguinte (Lei 11.419/2006, art. 4º, §3º).
// - O prazo começa no 1º dia útil após a publicação (CPC, art. 224, §3º).
// - Prazos em dias úteis (CPC, art. 219; CLT, art. 775).
// - Suspensão de 20/12 a 20/01 (CPC, art. 220).

export type Contagem = 'uteis' | 'corridos';

export interface Calendario {
  /** datas ISO (AAAA-MM-DD) sem expediente forense */
  feriados: Set<string>;
  /** aplica a suspensão de 20/12 a 20/01 (padrão: sim) */
  recesso?: boolean;
}

export const iso = (d: Date): string =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
export const data = (s: string): Date => {
  const [a, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d));
};
const soma = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export function emRecesso(d: Date): boolean {
  const m = d.getUTCMonth(), x = d.getUTCDate();
  return (m === 11 && x >= 20) || (m === 0 && x <= 20);
}

export function diaUtil(d: Date, cal: Calendario): boolean {
  const w = d.getUTCDay();
  if (w === 0 || w === 6) return false;
  if (cal.recesso !== false && emRecesso(d)) return false;
  return !cal.feriados.has(iso(d));
}

export function proximoDiaUtil(d: Date, cal: Calendario): Date {
  let r = soma(d, 1);
  while (!diaUtil(r, cal)) r = soma(r, 1);
  return r;
}

export interface ResultadoPrazo {
  publicacao: string;
  inicio: string;
  vencimento: string;
}

export function calcularVencimento(disponibilizacao: string, dias: number, contagem: Contagem, cal: Calendario): ResultadoPrazo {
  if (!Number.isInteger(dias) || dias < 1) throw new Error('Prazo deve ser um inteiro positivo');
  const pub = proximoDiaUtil(data(disponibilizacao), cal);
  const inicio = proximoDiaUtil(pub, cal);
  let d = pub;
  if (contagem === 'uteis') {
    for (let i = 0; i < dias; i++) d = proximoDiaUtil(d, cal);
  } else {
    let i = 0;
    while (i < dias) {
      d = soma(d, 1);
      if (!(cal.recesso !== false && emRecesso(d))) i++;
    }
    while (!diaUtil(d, cal)) d = soma(d, 1);
  }
  return { publicacao: iso(pub), inicio: iso(inicio), vencimento: iso(d) };
}

/**
 * Dias úteis de hoje até o vencimento (negativo se vencido).
 * Data que já passou é sempre no mínimo -1: sem isso, o prazo vencido na sexta antes do recesso ficava com 0
 * ("hoje") até 20/01, porque não há dia útil no meio.
 */
export function diasUteisAte(hoje: string, vencimento: string, cal: Calendario): number {
  const a = data(hoje), b = data(vencimento);
  let n = 0;
  if (b >= a) { for (let d = a; d < b; ) { d = soma(d, 1); if (diaUtil(d, cal)) n++; } return n; }
  for (let d = b; d < a; ) { d = soma(d, 1); if (diaUtil(d, cal)) n--; }
  return Math.min(n, -1);
}

/**
 * Véspera do prazo: o último dia de semana, fora de feriado, antes do vencimento. O recesso não conta aqui
 * (a véspera de 21/01 é 20/01, não 18/12).
 */
export function vesperaDoPrazo(vencimento: string, cal: Calendario): string {
  const semRecesso: Calendario = { ...cal, recesso: false };
  let d = soma(data(vencimento), -1);
  while (!diaUtil(d, semRecesso)) d = soma(d, -1);
  return iso(d);
}

/**
 * Aviso único, na véspera (Micaelly, 23/12/2026). Se o da véspera não saiu (prazo criado depois ou envio com falha),
 * sai na primeira rodada seguinte, até o dia do vencimento. Vencido não avisa: aparece em vermelho na Agenda.
 * `ultimoAviso` = dia (AAAA-MM-DD) do último aviso enviado deste prazo.
 */
export function deveAvisar(hoje: string, vencimento: string, ultimoAviso: string | null, cal: Calendario): boolean {
  const vespera = vesperaDoPrazo(vencimento, cal);
  return hoje >= vespera && hoje <= vencimento && (!ultimoAviso || ultimoAviso < vespera);
}

/** Texto do prazo: "vencido", "hoje", "amanhã" (só se for mesmo o dia seguinte) ou "N dias úteis". */
export function quandoVence(hoje: string, vencimento: string, cal: Calendario): string {
  if (vencimento < hoje) return 'vencido';
  if (vencimento === hoje) return 'hoje';
  if (vencimento === iso(soma(data(hoje), 1))) return 'amanhã';
  const n = diasUteisAte(hoje, vencimento, cal);
  const volta = cal.recesso !== false && emRecesso(data(hoje)) && !emRecesso(data(vencimento)) ? ' após o recesso' : '';
  return n > 0 ? `${n} ${n === 1 ? 'dia útil' : 'dias úteis'}${volta}` : 'antes do próximo dia útil';
}

/** Feriados nacionais e forenses de abrangência nacional. Feriados locais vêm da tabela `feriados`. */
export function feriadosNacionais(ano: number): string[] {
  const pascoa = domingoDePascoa(ano);
  const rel = (n: number) => iso(soma(pascoa, n));
  return [
    `${ano}-01-01`, rel(-48), rel(-47), rel(-4), rel(-3), rel(-2), `${ano}-04-21`, `${ano}-05-01`, rel(60),
    `${ano}-09-07`, `${ano}-10-12`, `${ano}-11-02`, `${ano}-11-15`, `${ano}-11-20`, `${ano}-12-08`, `${ano}-12-25`,
  ];
}

/** Algoritmo de Meeus/Jones/Butcher. */
export function domingoDePascoa(ano: number): Date {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(ano, mes - 1, dia));
}
