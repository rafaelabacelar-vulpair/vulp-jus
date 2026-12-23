import { describe, it, expect } from 'vitest';
import {
  parseCnj, dvValido, extrairCnjs, siglaTribunal, aliasDatajud,
  calcularVencimento, diasUteisAte, deveAvisar, vesperaDoPrazo, quandoVence, resumoProvisao, feriadosNacionais, domingoDePascoa, iso,
  mesesEntre, atualizarValor, baseDoProcesso,
  poloDoPapel, remotoPorIdade, totalizar, simularAcordo,
} from '../supabase/functions/_shared/core/index.ts';

const cal = { feriados: new Set([...feriadosNacionais(2026), ...feriadosNacionais(2027)]) };

describe('número CNJ', () => {
  it('lê e formata', () => {
    const c = parseCnj('00113200420178190210')!;
    expect(c.formatado).toBe('0011320-04.2017.8.19.0210');
    expect(c.ano).toBe(2017);
    expect(siglaTribunal(c.segmento, c.tribunal)).toBe('TJRJ');
    expect(aliasDatajud(c.segmento, c.tribunal)).toBe('tjrj');
    expect(siglaTribunal(5, 1)).toBe('TRT1');
    expect(aliasDatajud(8, 26)).toBe('tjsp');
  });
  it('confere o dígito verificador', () => {
    expect(dvValido('0011320-04.2017.8.19.0210')).toBe(true);
    expect(dvValido('0011320-05.2017.8.19.0210')).toBe(false);
  });
  it('extrai números de uma publicação', () => {
    expect(extrairCnjs('Processo 0101501-91.2026.5.01.0079 e 5034841-80.2026.8.24.0033.')).toEqual(['0101501-91.2026.5.01.0079', '5034841-80.2026.8.24.0033']);
  });
});

describe('prazos', () => {
  it('calcula a Páscoa', () => {
    expect(iso(domingoDePascoa(2026))).toBe('2026-04-05');
    expect(iso(domingoDePascoa(2027))).toBe('2027-03-28');
  });
  it('pula feriado de 08/12 e o recesso de 20/12 a 20/01', () => {
    const r = calcularVencimento('2026-12-02', 15, 'uteis', cal);
    expect(r.publicacao).toBe('2026-12-03');
    expect(r.inicio).toBe('2026-12-04');
    expect(r.vencimento).toBe('2027-01-27');
  });
  it('embargos de 5 dias disponibilizados numa sexta antes do recesso', () => {
    expect(calcularVencimento('2026-12-11', 5, 'uteis', cal).vencimento).toBe('2027-01-21');
  });
  it('prazo comum em março', () => {
    // disp. qui 04/03/2027 -> publ. sex 05/03; 24, 25 e 26/03 (Semana Santa) não contam
    expect(calcularVencimento('2027-03-04', 15, 'uteis', cal).vencimento).toBe('2027-03-31');
  });
  it('conta dias úteis até o vencimento', () => {
    expect(diasUteisAte('2026-12-14', '2026-12-18', cal)).toBe(4);
    expect(diasUteisAte('2026-12-18', '2026-12-14', cal)).toBe(-4);
  });
});

describe('valores', () => {
  it('lista os meses cheios após a data-base', () => {
    expect(mesesEntre('2026-04-30', '2026-08-15')).toEqual(['2026-05', '2026-06', '2026-07']);
  });
  it('corrige, aplica juros e multa e aponta meses sem índice', () => {
    const serie = new Map([['2026-05', 1], ['2026-06', 2]]);
    const m = atualizarValor({ valorBase: 1000, dataBase: '2026-04-30', indice: 'IPCA', jurosAm: 1, multaPct: 2, ate: '2026-08-10' }, { IPCA: serie });
    expect(m.fator).toBeCloseTo(1.0302, 6);
    expect(m.corrigido).toBe(1030.2);
    expect(m.juros).toBe(30.91);
    expect(m.multa).toBe(20.6);
    expect(m.mesesSemIndice).toEqual(['2026-07']);
  });
  it('prefere a condenação como base', () => {
    expect(baseDoProcesso({ valor_condenacao: 5000, data_base_condenacao: '2026-06-01', valor_causa_corrigido: 9000 }, '2026-12-11').origem).toBe('condenação');
  });
});

describe('contingência e cessão', () => {
  it('normaliza o papel do Astrea', () => {
    expect(poloDoPapel('Exequente')).toBe('ativo');
    expect(poloDoPapel('reclamada')).toBe('passivo');
    expect(poloDoPapel('Agravante')).toBe('revisar');
  });
  it('aplica a regra de remoto por idade', () => {
    expect(remotoPorIdade(2020, 2026, { anos: 5, anoLimiteEntra: false })).toBe(true);
    expect(remotoPorIdade(2021, 2026, { anos: 5, anoLimiteEntra: false })).toBe(false);
    expect(remotoPorIdade(2021, 2026, { anos: 5, anoLimiteEntra: true })).toBe(true);
  });
  it('separa crédito da Cristina mas mantém o risco com a Vulp Air', () => {
    const t = totalizar([
      { polo: 'ativo', titular: 'cristina', prognostico: null, valor: 100, valorCausa: 100 },
      { polo: 'passivo', titular: 'cristina', prognostico: 'provavel', valor: 50, valorCausa: 50 },
      { polo: 'ativo', titular: 'vulp', prognostico: null, valor: 10, valorCausa: 10 },
    ], 10);
    expect(t.aRecuperarCristina).toBe(100);
    expect(t.aRecuperarVulp).toBe(10);
    expect(t.provavel).toBe(50);
    expect(t.riscoSucumbencia).toBeCloseTo(11);
  });
});

describe('POL-142', () => {
  it('à vista na faixa 2', () => {
    const s = simularAcordo(10000, 2);
    expect(s.descontoMaximo).toBe(60);
    expect(s.total).toBe(4000);
    expect(s.foraDaAlcada).toBe(false);
  });
  it('parcelado com juros simples de 2% a.m.', () => {
    const s = simularAcordo(10000, 1, 10);
    expect(s.valorComDesconto).toBe(7000);
    expect(s.total).toBe(8400);
    expect(s.parcela).toBe(840);
  });
  it('acusa desconto acima da alçada', () => {
    expect(simularAcordo(10000, 5, 1, 85).foraDaAlcada).toBe(true);
  });
});

describe('texto do prazo no recesso (e-mail de 22/12/2026)', () => {
  const hoje = '2026-12-22';
  it('não chama de amanhã o primeiro dia útil depois do recesso', () => {
    expect(quandoVence(hoje, '2027-01-21', cal)).toBe('1 dia útil após o recesso');
    expect(quandoVence(hoje, '2027-01-25', cal)).toBe('3 dias úteis após o recesso');
    expect(quandoVence('2026-12-14', '2026-12-15', cal)).toBe('amanhã');
    expect(quandoVence('2026-12-18', '2027-01-21', cal)).toBe('1 dia útil');
  });
  it('prazo vencido na véspera do recesso continua vencido, não vira hoje', () => {
    expect(diasUteisAte(hoje, '2026-12-18', cal)).toBe(-1);
    expect(quandoVence(hoje, '2026-12-18', cal)).toBe('vencido');
    expect(quandoVence(hoje, hoje, cal)).toBe('hoje');
  });
});

describe('aviso único na véspera (23/12/2026)', () => {
  const m = (hoje: string, venc: string, ultimo: string | null = null) => deveAvisar(hoje, venc, ultimo, cal);
  it('véspera pula fim de semana e feriado, mas não o recesso', () => {
    expect(vesperaDoPrazo('2026-10-09', cal)).toBe('2026-10-08');
    expect(vesperaDoPrazo('2026-10-05', cal)).toBe('2026-10-02');
    expect(vesperaDoPrazo('2026-10-13', cal)).toBe('2026-10-09'); // 12/10 é feriado na segunda
    expect(vesperaDoPrazo('2027-01-21', cal)).toBe('2027-01-20');
  });
  it('avisa uma vez só', () => {
    expect(m('2026-10-07', '2026-10-09')).toBe(false);
    expect(m('2026-10-08', '2026-10-09', '2026-10-05')).toBe(true);
    expect(m('2026-10-09', '2026-10-09', '2026-10-08')).toBe(false);
    expect(m('2026-10-05', '2026-10-05', '2026-10-02')).toBe(false);
  });
  it('se o da véspera não saiu, avisa no dia', () => { expect(m('2026-10-09', '2026-10-09')).toBe(true); });
  it('vencido não avisa', () => { expect(m('2026-12-23', '2026-12-18')).toBe(false); });
  it('no recesso, só a véspera de 21/01', () => {
    expect(m('2026-12-23', '2027-01-21', '2026-12-22')).toBe(false);
    expect(m('2027-01-20', '2027-01-21', '2026-12-22')).toBe(true);
  });
});

describe('provisionamento no e-mail de prazos', () => {
  const t = (p: any) => { const r = resumoProvisao(p); return `${r.titulo} | ${r.detalhe}`.replace(/\u00a0/g, ' '); };
  it('só ré com perda provável provisiona', () => {
    expect(t({ polo: 'passivo', prognostico: 'provavel', valor: 12345.6 })).toBe('Perda provável | provisão de R$ 12.345,60');
    expect(t({ polo: 'passivo', prognostico: 'possivel', valor: 100 })).toBe('Perda possível | sem provisão; divulga R$ 100,00');
    expect(t({ polo: 'passivo', prognostico: 'remoto', valor: 100 })).toBe('Perda remota | sem provisão');
    expect(t({ polo: 'passivo', prognostico: null })).toBe('Sem prognóstico | fora da provisão até classificar');
  });
  it('autora: chance de recuperação, sem provisão', () => {
    expect(t({ polo: 'ativo', chance_recuperacao: 'perda', valor: 100 })).toBe('Perda | Vulp autora: chance nula de recuperação');
    expect(t({ polo: 'ativo', chance_recuperacao: 'remoto', noPrincipal: true })).toBe('Recuperação remota | Vulp autora: pequena chance (no processo principal)');
    expect(t({ polo: 'ativo', chance_recuperacao: 'provavel', valor: 100 })).toBe('Recuperação provável | Vulp autora: integral; provisionamento ativo de R$ 100,00');
    expect(t({ polo: 'ativo', chance_recuperacao: 'provavel', valor: 100, titular: 'cristina' })).toBe('Recuperação provável | Vulp autora: crédito cedido, fora do balanço');
    expect(t({ polo: 'interessado', prognostico: 'provavel', valor: 100 })).toBe('Não provisiona | Vulp terceira interessada: só acompanhamento');
    expect(t({ polo: 'revisar' })).toBe('Polo a revisar | fora da provisão até classificar');
  });
});
