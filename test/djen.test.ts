import { describe, it, expect } from 'vitest';
import { variantesOab, nomesEmpresa, empresaDaPublicacao } from '../supabase/functions/_shared/djen.ts';

const empresas = [
  { cnpj: '12.345.678/0001-90', razao_social: 'COLORTEL S/A SISTEMAS ELETRÔNICOS', nomes: ['VULP AIR'] },
  { cnpj: '98.765.432/0001-10', razao_social: 'VULP AIR LOCAÇÃO LTDA' },
];

describe('captura no DJEN', () => {
  it('gera as grafias de OAB que os tribunais usam', () => {
    expect(variantesOab({ numero: '123.456', uf: 'RJ' })).toEqual(['123.456', '123456', '123456-O', '123456O']);
  });
  it('busca cada CNPJ pela razão social, variações e forma sem pontuação', () => {
    const n = nomesEmpresa(empresas[0]);
    expect(n).toContain('COLORTEL S/A SISTEMAS ELETRÔNICOS');
    expect(n).toContain('COLORTEL S A SISTEMAS ELETRONICOS');
    expect(n).toContain('VULP AIR');
  });
  it('identifica o CNPJ pelo número no texto', () => {
    expect(empresaDaPublicacao({ texto: 'Ré: VULP AIR LOCAÇÃO LTDA, CNPJ 98.765.432/0001-10' }, empresas)).toBe('98765432000110');
  });
  it('identifica o CNPJ pelo destinatário quando o número não aparece', () => {
    expect(empresaDaPublicacao({ texto: 'Intimação', destinatarios: [{ nome: 'COLORTEL S/A SISTEMAS ELETRÔNICOS', polo: 'P' }] }, empresas)).toBe('12345678000190');
  });
});
