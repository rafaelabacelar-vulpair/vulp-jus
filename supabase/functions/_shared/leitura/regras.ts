// Leitura por regras: reserva para quando não houver chave de IA ou a API falhar,
// e conferência do prazo expresso no texto (para sinalizar divergência com a IA).
import type { Leitura, TipoAto } from './modelo.ts';

const NUM: Record<string, number> = { um: 1, dois: 2, tres: 3, três: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, doze: 12, quinze: 15, vinte: 20, trinta: 30, sessenta: 60, noventa: 90 };

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Prazo expresso no texto: "prazo de 15 (quinze) dias", "no prazo de cinco dias úteis", "em 10 dias". */
export function prazoExpresso(texto: string): { dias: number; contagem: 'uteis' | 'corridos' } | null {
  const t = norm(texto);
  const m = t.match(/(?:prazo\s+(?:legal\s+)?de|no\s+prazo\s+de|em|dentro\s+de)\s+(\d{1,3}|[a-z]+)(?:\s*\([^)]*\))?\s+dias(\s+uteis|\s+corridos)?/);
  if (!m) return null;
  const dias = /^\d+$/.test(m[1]) ? +m[1] : NUM[m[1]];
  if (!dias) return null;
  return { dias, contagem: m[2]?.includes('corridos') ? 'corridos' : 'uteis' };
}

const TIPOS: [RegExp, TipoAto][] = [
  [/\bpauta\b|sessao (virtual|de julgamento)/, 'pauta de julgamento'],
  [/\bacordao\b|\bementa\b/, 'acórdão'],
  [/\bsentenca\b|julgo (im)?procedente|extingo o processo/, 'sentença'],
  [/ato ordinatorio/, 'ato ordinatório'],
  [/\bedital\b/, 'edital'],
  [/\bdecisao\b|\bdefiro\b|\bindefiro\b/, 'decisão'],
  [/\bdespacho\b|intime-se|cite-se|cumpra-se/, 'despacho'],
  [/\bcitacao\b|fica citad/, 'citação'],
  [/\bintimacao\b|fica .* intimad/, 'intimação'],
];

export function lerPorRegras(texto: string, ctx: { justica?: 'trabalho' | 'comum' | null } = {}): Leitura {
  const t = norm(texto);
  const tipo = TIPOS.find(([re]) => re.test(t))?.[1] ?? 'outro';
  const exp = prazoExpresso(texto);
  const trab = ctx.justica === 'trabalho';
  let providencia = 'Ciência, sem providência', dias = 0;

  if (/embargos de declaracao/.test(t) && /opo|interpo|apresent/.test(t) === false) { providencia = 'Prazo para embargos de declaração'; dias = 5; }
  if (/contrarraz/.test(t)) { providencia = `Prazo para contrarrazões${/recurso ordinario/.test(t) ? ' ao recurso ordinário' : /apelacao/.test(t) ? ' à apelação' : ''}`; dias = trab ? 8 : 15; }
  else if (tipo === 'sentença') { providencia = trab ? 'Prazo para embargos de declaração ou recurso ordinário' : 'Prazo para embargos de declaração ou apelação'; dias = trab ? 8 : 15; }
  else if (tipo === 'acórdão') { providencia = 'Prazo para embargos de declaração ou recurso'; dias = trab ? 8 : 15; }
  else if (/recolh|custas|guia|preparo/.test(t)) { providencia = 'Prazo para recolher custas'; dias = 5; }
  else if (/laudo/.test(t) && /manifest/.test(t)) { providencia = 'Prazo para manifestação sobre o laudo'; dias = 15; }
  else if (/contestacao|contestar|apresentar defesa/.test(t)) { providencia = 'Prazo para contestação'; dias = 15; }
  else if (/impugna/.test(t)) { providencia = 'Prazo para impugnação'; dias = 15; }
  else if (/manifest|diga|digam|falar sobre|se pronunciar/.test(t)) { providencia = 'Prazo para manifestação'; dias = 15; }
  else if (/indique|informe|junte|comprove|apresente/.test(t)) { providencia = 'Prazo para cumprir determinação'; dias = 15; }

  if (exp) dias = exp.dias;
  if (dias === 0 && /pauta|sessao/.test(t)) providencia = 'Ciência, sem providência';
  const urgente = (dias > 0 && dias <= 5) || /sisbajud|renajud|bacenjud|bloqueio|penhora|audiencia|sob pena de (arquivamento|extincao|preclusao|multa)/.test(t);
  return {
    tipo_ato: tipo, providencia, prazo_dias: dias, contagem: exp?.contagem ?? 'uteis', urgente,
    resumo: texto.replace(/\s+/g, ' ').trim().slice(0, 180),
  };
}
