import { describe, it, expect } from 'vitest';
import { casarEmpresa, normalizarNome, raizesBusca } from '../supabase/functions/_shared/core/nomes.ts';
import { empresaDaPublicacao, termosBuscaEmpresas, partesDaPublicacao } from '../supabase/functions/_shared/djen.ts';

// Configuração real (parametros.monitorar_empresas)
const EMPRESAS = [
  { cnpj: '42.183.442/0001-60', razao_social: 'COLORTEL S A SISTEMAS ELETRONICOS' },
  { cnpj: '42.287.193/0001-53', razao_social: 'COLORTEL LOCACAO E ADMINISTRACAO DE BENS PROPRIOS LTDA' },
];
const SA = '42183442000160', LOC = '42287193000153';

describe('nomes à prova de grafia', () => {
  it('padroniza as formas de S.A.', () => {
    for (const s of ['COLORTEL S A SISTEMAS', 'Colortel S/A Sistemas', 'COLORTEL S.A. SISTEMAS', 'COLORTEL SA SISTEMAS', 'COLORTEL S.A SISTEMAS'])
      expect(normalizarNome(s)).toBe('COLORTEL SA SISTEMAS');
  });

  it('busca primeiro pela raiz', () => {
    expect(raizesBusca(EMPRESAS)).toEqual(['COLORTEL']);
    expect(termosBuscaEmpresas(EMPRESAS)[0]).toBe('COLORTEL');
    expect(raizesBusca([{ cnpj: '1', razao_social: 'VULP AIR LOCAÇÃO LTDA' }])).toEqual(['VULP AIR']);
    expect(raizesBusca([{ cnpj: '1', razao_social: 'X', raiz: 'Colortel' }])).toEqual(['COLORTEL']);
  });

  it('caso 3276384-53.2026.8.19.0001 (Hotel Vitória × Colortel)', () => {
    const c = {
      numero_processo: '32763845320268190001', texto: 'Intimação',
      destinatarios: [{ nome: 'HOTEL VITORIA LTDA', polo: 'A' }, { nome: 'COLORTEL S A SISTEMAS ELETRONICOS', polo: 'P' }],
    };
    expect(empresaDaPublicacao(c, EMPRESAS)).toBe(SA);
    expect(partesDaPublicacao(c, EMPRESAS)).toEqual({ parte: 'HOTEL VITORIA LTDA', polo: 'passivo' });
  });

  for (const v of ['COLORTEL S/A SISTEMAS ELETRÔNICOS', 'Colortel S.A. - Sistemas Eletrônicos', 'COLORTEL SISTEMAS ELETRONICOS S.A.',
    'COLORTEL SISTEMAS ELETRONICOS', 'COLORTEL S A SISTEMAS ELETRONIOS'])
    it(`S.A. pelo nome: ${v}`, () => expect(casarEmpresa(v, EMPRESAS)).toEqual({ cnpj: SA, confianca: 'nome' }));

  it('Locação com acento e sem LTDA', () => {
    expect(casarEmpresa('Colortel Locação e Administração de Bens Próprios', EMPRESAS)).toEqual({ cnpj: LOC, confianca: 'nome' });
  });

  it('CNPJ no texto vale mais que o nome', () => {
    expect(empresaDaPublicacao({ texto: 'Ré: COLORTEL S/A, CNPJ 42.287.193/0001-53', destinatarios: [{ nome: 'COLORTEL S/A' }] }, EMPRESAS)).toBe(LOC);
  });

  it('só a raiz: é do grupo, mas sem chutar o CNPJ', () => {
    for (const v of ['COLORTEL', 'Colortel Ltda', 'COLORTEL SIST. ELETR.', 'COLORTEK S/A'])
      expect(casarEmpresa(v, EMPRESAS)?.confianca).toBe('raiz');
    const c = { texto: 'Intimação', destinatarios: [{ nome: 'FULANO', polo: 'A' }, { nome: 'COLORTEL', polo: 'P' }] };
    expect(empresaDaPublicacao(c, EMPRESAS)).toBeNull();
    expect(partesDaPublicacao(c, EMPRESAS)).toEqual({ parte: 'FULANO', polo: 'passivo' });
  });

  it('não confunde com outras partes', () => {
    expect(casarEmpresa('HOTEL VITORIA LTDA', EMPRESAS)).toBeNull();
    expect(casarEmpresa('COLOR TELEVISAO LTDA', EMPRESAS)).toBeNull();
    expect(casarEmpresa('', EMPRESAS)).toBeNull();
  });
});
