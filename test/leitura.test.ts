import { describe, it, expect, vi, afterEach } from 'vitest';
import { EXEMPLOS, SCHEMA } from '../supabase/functions/_shared/leitura/modelo.ts';
import { lerPorRegras, prazoExpresso } from '../supabase/functions/_shared/leitura/regras.ts';
import { lerPublicacao, sanear } from '../supabase/functions/_shared/leitura/index.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('prazo expresso no texto', () => {
  it('lê número e extenso', () => {
    expect(prazoExpresso('no prazo de 15 (quinze) dias')).toEqual({ dias: 15, contagem: 'uteis' });
    expect(prazoExpresso('em cinco dias úteis')).toEqual({ dias: 5, contagem: 'uteis' });
    expect(prazoExpresso('prazo de 30 dias corridos')).toEqual({ dias: 30, contagem: 'corridos' });
    expect(prazoExpresso('Cumpra-se.')).toBeNull();
  });
});

describe('leitura por regras (reserva)', () => {
  for (const e of EXEMPLOS) {
    it(`${e.esperado.tipo_ato}: ${e.esperado.providencia}`, () => {
      const r = lerPorRegras(e.texto, { justica: e.segmento === 5 ? 'trabalho' : 'comum' });
      expect(r.tipo_ato).toBe(e.esperado.tipo_ato);
      expect(r.prazo_dias).toBe(e.esperado.prazo_dias);
      expect(r.urgente).toBe(e.esperado.urgente);
    });
  }
});

describe('saneamento', () => {
  it('corrige tipos e limites vindos da IA', () => {
    const s = sanear({ tipo_ato: 'xyz' as any, prazo_dias: 500 as any, contagem: 'qualquer' as any, urgente: false });
    expect(s.tipo_ato).toBe('outro');
    expect(s.prazo_dias).toBe(120);
    expect(s.contagem).toBe('uteis');
  });
  it('prazo curto é sempre urgente', () => {
    expect(sanear({ prazo_dias: 5, urgente: false }).urgente).toBe(true);
  });
});

describe('Gemini', () => {
  const texto = EXEMPLOS[0].texto;
  it('envia instruções, schema e lê a resposta estruturada', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'chave-teste');
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.generationConfig.responseMimeType).toBe('application/json');
      expect(body.generationConfig.responseJsonSchema).toEqual(JSON.parse(JSON.stringify(SCHEMA)));
      expect(body.systemInstruction.parts[0].text).toContain('Exemplo 1');
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(EXEMPLOS[0].esperado) }] } }] }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const r = await lerPublicacao(texto, { numero: '0011320-04.2017.8.19.0210' });
    expect(fetchMock.mock.calls[0][0]).toContain('gemini-flash-lite-latest:generateContent');
    expect(r.prazo_dias).toBe(15);
    expect(r.modelo).toBe('gemini-flash-lite-latest');
    expect(r.conferir).toBe(false);
  });
  it('marca para conferência quando diverge do prazo escrito no texto', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'chave-teste');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ...EXEMPLOS[0].esperado, prazo_dias: 5 }) }] } }] }))));
    const r = await lerPublicacao(texto);
    expect(r.conferir).toBe(true);
    expect(r.motivo).toContain('15 dias');
  });
  it('cai para as regras se a API falhar', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'chave-teste');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('erro', { status: 503 })));
    const r = await lerPublicacao(texto);
    expect(r.modelo).toBe('regras');
    expect(r.prazo_dias).toBe(15);
    expect(r.conferir).toBe(true);
  });
});
