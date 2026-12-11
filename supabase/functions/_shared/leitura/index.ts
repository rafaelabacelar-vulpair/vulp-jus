// Leitor de publicações. Provedor escolhido por LEITOR_PROVEDOR: gemini (padrão), anthropic ou regras.
// Se a IA falhar, cai para as regras. Se a IA divergir do prazo expresso no texto, marca para conferência.
import { env } from '../env.ts';
import { INSTRUCOES, SCHEMA, EXEMPLOS, TIPOS_ATO, mensagem, type Leitura } from './modelo.ts';
import { lerPorRegras, prazoExpresso } from './regras.ts';

export interface ResultadoLeitura extends Leitura { modelo: string; conferir: boolean; motivo?: string }

const exemplosTexto = () => EXEMPLOS.map((e, i) =>
  `Exemplo ${i + 1}${e.segmento === 5 ? ' (Justiça do Trabalho)' : ''}:\n${e.texto}\nResposta: ${JSON.stringify(e.esperado)}`).join('\n\n');

async function gemini(texto: string, ctx: Ctx): Promise<{ l: Leitura; modelo: string }> {
  const chave = env('GEMINI_API_KEY');
  if (!chave) throw new Error('GEMINI_API_KEY não definida');
  const modelo = env('GEMINI_MODEL', 'gemini-flash-lite-latest')!;
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: { 'x-goog-api-key': chave, 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: `${INSTRUCOES}\n\n${exemplosTexto()}` }] },
      contents: [{ role: 'user', parts: [{ text: mensagem(texto, ctx) }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', responseJsonSchema: SCHEMA, maxOutputTokens: 800 },
    }),
  });
  if (!r.ok) throw new Error(`Gemini HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  const txt = (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
  return { l: JSON.parse(txt), modelo };
}

async function anthropic(texto: string, ctx: Ctx): Promise<{ l: Leitura; modelo: string }> {
  const chave = env('ANTHROPIC_API_KEY');
  if (!chave) throw new Error('ANTHROPIC_API_KEY não definida');
  const modelo = env('ANTHROPIC_MODEL', 'claude-haiku-5-5')!;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: modelo, max_tokens: 800, temperature: 0,
      system: `${INSTRUCOES}\n\nFormato (JSON Schema): ${JSON.stringify(SCHEMA)}\n\n${exemplosTexto()}`,
      messages: [{ role: 'user', content: mensagem(texto, ctx) }],
    }),
  });
  if (!r.ok) throw new Error(`Anthropic HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  const txt = (j?.content ?? []).map((b: any) => b.text ?? '').join('');
  return { l: JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1)), modelo };
}

type Ctx = { numero?: string | null; justica?: 'trabalho' | 'comum' | null };

/** Garante tipos e limites, qualquer que seja o provedor. */
export function sanear(l: Partial<Leitura>): Leitura {
  const dias = Math.max(0, Math.min(120, Math.round(Number(l.prazo_dias) || 0)));
  return {
    tipo_ato: (TIPOS_ATO as readonly string[]).includes(String(l.tipo_ato)) ? l.tipo_ato as Leitura['tipo_ato'] : 'outro',
    providencia: String(l.providencia ?? '').slice(0, 200) || (dias ? 'Prazo para manifestação' : 'Ciência, sem providência'),
    prazo_dias: dias,
    contagem: l.contagem === 'corridos' ? 'corridos' : 'uteis',
    urgente: Boolean(l.urgente) || (dias > 0 && dias <= 5),
    resumo: String(l.resumo ?? '').slice(0, 400),
  };
}

export async function lerPublicacao(texto: string, ctx: Ctx = {}): Promise<ResultadoLeitura> {
  const provedor = env('LEITOR_PROVEDOR', 'gemini');
  const exp = prazoExpresso(texto);
  if (provedor !== 'regras') {
    try {
      const { l, modelo } = provedor === 'anthropic' ? await anthropic(texto, ctx) : await gemini(texto, ctx);
      const s = sanear(l);
      const diverge = !!exp && s.prazo_dias !== exp.dias;
      return { ...s, modelo, conferir: diverge, motivo: diverge ? `Texto fala em ${exp!.dias} dias; leitura sugeriu ${s.prazo_dias}` : undefined };
    } catch (e) {
      const r = lerPorRegras(texto, ctx);
      return { ...r, modelo: 'regras', conferir: true, motivo: `IA indisponível (${e instanceof Error ? e.message.slice(0, 80) : e}); lido por regras` };
    }
  }
  return { ...lerPorRegras(texto, ctx), modelo: 'regras', conferir: !exp };
}
