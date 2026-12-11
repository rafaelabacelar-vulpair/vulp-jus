// Número único CNJ (Res. 65/2008): NNNNNNN-DD.AAAA.J.TR.OOOO

export interface NumeroCnj {
  formatado: string;
  digitos: string;
  ano: number;
  segmento: number; // J
  tribunal: number; // TR
  origem: string;   // OOOO
}

const RE = /(\d{7})-?(\d{2})\.?(\d{4})\.?(\d)\.?(\d{2})\.?(\d{4})/;

export function parseCnj(texto: string): NumeroCnj | null {
  const m = String(texto ?? '').match(RE);
  if (!m) return null;
  const [, n, dv, ano, j, tr, o] = m;
  return {
    formatado: `${n}-${dv}.${ano}.${j}.${tr}.${o}`,
    digitos: `${n}${dv}${ano}${j}${tr}${o}`,
    ano: +ano, segmento: +j, tribunal: +tr, origem: o,
  };
}

/** Dígito verificador pelo módulo 97 (ISO 7064), como define a Res. CNJ 65/2008. */
export function dvValido(texto: string): boolean {
  const c = parseCnj(texto);
  if (!c) return false;
  const d = c.digitos;
  const base = d.slice(0, 7) + d.slice(9, 20) + '00';
  let resto = 0;
  for (const ch of base) resto = (resto * 10 + +ch) % 97;
  const dv = 98 - resto;
  return dv === +d.slice(7, 9);
}

/** Extrai todos os números CNJ de um texto (ex.: publicação). */
export function extrairCnjs(texto: string): string[] {
  const out = new Set<string>();
  for (const m of String(texto ?? '').matchAll(new RegExp(RE, 'g'))) {
    const c = parseCnj(m[0]);
    if (c) out.add(c.formatado);
  }
  return [...out];
}

const UF_TJ = ['', 'ac', 'al', 'ap', 'am', 'ba', 'ce', 'dft', 'es', 'go', 'ma', 'mt', 'ms', 'mg', 'pa', 'pb', 'pr', 'pe', 'pi', 'rj', 'rn', 'rs', 'ro', 'rr', 'sc', 'se', 'sp', 'to'];

/** Sigla legível do tribunal (TJRJ, TRT1, TRF2...). */
export function siglaTribunal(segmento: number, tribunal: number): string {
  if (segmento === 8) return 'TJ' + (UF_TJ[tribunal] ?? String(tribunal)).toUpperCase();
  if (segmento === 5) return tribunal === 0 ? 'TST' : 'TRT' + tribunal;
  if (segmento === 4) return 'TRF' + tribunal;
  if (segmento === 3) return 'STJ';
  if (segmento === 1) return 'STF';
  return `J${segmento}.${tribunal}`;
}

/** Alias do endpoint da API pública do DataJud (api_publica_<alias>). */
export function aliasDatajud(segmento: number, tribunal: number): string | null {
  if (segmento === 8) return UF_TJ[tribunal] ? 'tj' + UF_TJ[tribunal] : null;
  if (segmento === 5) return tribunal === 0 ? 'tst' : 'trt' + tribunal;
  if (segmento === 4) return 'trf' + tribunal;
  if (segmento === 3) return 'stj';
  return null;
}
