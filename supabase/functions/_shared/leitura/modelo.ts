// Modelo pronto para a leitura de publicações: instruções, formato da resposta e exemplos.
// É o mesmo para qualquer provedor (Gemini, Claude). Para ajustar o comportamento, edite aqui e rode `npm test`.

export interface Leitura {
  tipo_ato: TipoAto;
  providencia: string;
  prazo_dias: number;          // 0 = sem prazo
  contagem: 'uteis' | 'corridos';
  urgente: boolean;
  resumo: string;
}

export const TIPOS_ATO = ['despacho', 'decisão', 'sentença', 'acórdão', 'intimação', 'citação', 'edital', 'ato ordinatório', 'pauta de julgamento', 'outro'] as const;
export type TipoAto = typeof TIPOS_ATO[number];

/** JSON Schema da resposta (usado como responseJsonSchema no Gemini e descrito no prompt do Claude). */
export const SCHEMA = {
  type: 'object',
  properties: {
    tipo_ato: { type: 'string', enum: [...TIPOS_ATO], description: 'Natureza do ato publicado' },
    providencia: { type: 'string', description: 'O que o advogado da parte precisa fazer, em uma frase curta começando por "Prazo para..." ou "Ciência, sem providência"' },
    prazo_dias: { type: 'integer', minimum: 0, maximum: 120, description: 'Prazo em dias; 0 se não houver prazo' },
    contagem: { type: 'string', enum: ['uteis', 'corridos'] },
    urgente: { type: 'boolean', description: 'true se prazo de até 5 dias, bloqueio, penhora, audiência marcada ou pena de arquivamento/extinção' },
    resumo: { type: 'string', description: 'Uma frase em português sobre o que foi decidido ou determinado' },
  },
  required: ['tipo_ato', 'providencia', 'prazo_dias', 'contagem', 'urgente', 'resumo'],
  propertyOrdering: ['tipo_ato', 'providencia', 'prazo_dias', 'contagem', 'urgente', 'resumo'],
} as const;

export const INSTRUCOES = `Você apoia o controle de prazos do jurídico interno de uma empresa brasileira.
Recebe o texto de UMA publicação do Diário de Justiça Eletrônico Nacional (DJEN) e devolve um JSON com:
- tipo_ato: a natureza do ato.
- providencia: o que o advogado da parte intimada precisa fazer, em uma frase curta. Use o padrão "Prazo para <ato>" (ex.: "Prazo para manifestação sobre o laudo", "Prazo para embargos de declaração", "Prazo para contrarrazões ao recurso de apelação", "Prazo para recolher custas da diligência"). Se não houver nada a fazer, use "Ciência, sem providência".
- prazo_dias: o prazo EXPRESSO no texto. Se o texto não disser, use o prazo legal do ato:
  - CPC: embargos de declaração 5; apelação, contrarrazões, contestação, agravo de instrumento, agravo interno, recurso especial/extraordinário e manifestação genérica 15; impugnação ao cumprimento de sentença 15; pagamento voluntário no cumprimento de sentença 15.
  - CLT (Justiça do Trabalho): recurso ordinário, recurso de revista, agravo de petição e contrarrazões 8; embargos de declaração 5.
  - Despacho de mero expediente sem determinação à parte, pauta ou ciência: 0.
  Não invente prazo para quem não foi intimado a agir.
- contagem: "uteis" para prazos processuais (regra geral do CPC e da CLT); "corridos" só se o texto disser expressamente.
- urgente: true se o prazo for de até 5 dias, se houver bloqueio (SISBAJUD/RENAJUD), penhora, audiência marcada, ou "sob pena de" arquivamento, extinção, preclusão ou multa.
- resumo: uma frase objetiva, sem repetir o número do processo.
Responda somente com o JSON, sem comentários.`;

/** Exemplos usados no prompt (few-shot) e nos testes das regras de reserva. */
export const EXEMPLOS: { texto: string; segmento?: number; esperado: Leitura }[] = [
  {
    texto: 'Intimação. Fica a parte autora intimada para, no prazo de 15 (quinze) dias, manifestar-se sobre o laudo pericial juntado aos autos.',
    esperado: { tipo_ato: 'intimação', providencia: 'Prazo para manifestação sobre o laudo pericial', prazo_dias: 15, contagem: 'uteis', urgente: false, resumo: 'Parte autora intimada a se manifestar sobre o laudo pericial.' },
  },
  {
    texto: 'SENTENÇA. Ante o exposto, JULGO PROCEDENTE o pedido para condenar a ré ao pagamento de R$ 45.000,00, corrigidos pelo IPCA. Condeno a ré em custas e honorários de 10% sobre o valor da condenação. P.R.I.',
    esperado: { tipo_ato: 'sentença', providencia: 'Prazo para embargos de declaração ou apelação', prazo_dias: 15, contagem: 'uteis', urgente: false, resumo: 'Pedido julgado procedente, com condenação da ré em R$ 45.000,00 mais custas e honorários de 10%.' },
  },
  {
    texto: 'Ato Ordinatório. Intime-se o exequente para recolher as custas da diligência do Oficial de Justiça, no prazo de 5 dias, sob pena de arquivamento.',
    esperado: { tipo_ato: 'ato ordinatório', providencia: 'Prazo para recolher custas da diligência do oficial de justiça', prazo_dias: 5, contagem: 'uteis', urgente: true, resumo: 'Exequente intimado a recolher custas da diligência, sob pena de arquivamento.' },
  },
  {
    texto: 'DESPACHO. Interposto recurso ordinário pela reclamada, intime-se o reclamante para, querendo, apresentar contrarrazões no prazo legal.',
    segmento: 5,
    esperado: { tipo_ato: 'despacho', providencia: 'Prazo para contrarrazões ao recurso ordinário', prazo_dias: 8, contagem: 'uteis', urgente: false, resumo: 'Reclamante intimado para contrarrazões ao recurso ordinário da reclamada.' },
  },
  {
    texto: 'Decisão. Defiro o pedido de bloqueio via SISBAJUD de valores em nome da executada até o limite do débito. Cumpra-se.',
    esperado: { tipo_ato: 'decisão', providencia: 'Ciência, sem providência', prazo_dias: 0, contagem: 'uteis', urgente: true, resumo: 'Deferido bloqueio de valores da executada via SISBAJUD até o limite do débito.' },
  },
  {
    texto: 'Pauta de julgamento. Processo incluído na sessão virtual de 10/02/2027, às 14h.',
    esperado: { tipo_ato: 'pauta de julgamento', providencia: 'Ciência, sem providência', prazo_dias: 0, contagem: 'uteis', urgente: false, resumo: 'Processo pautado para sessão virtual de julgamento em 10/02/2027.' },
  },
];

/** Monta a mensagem do usuário com o contexto do processo. */
export function mensagem(texto: string, ctx: { numero?: string | null; justica?: 'trabalho' | 'comum' | null } = {}): string {
  return [
    ctx.numero ? `Processo: ${ctx.numero}` : null,
    ctx.justica === 'trabalho' ? 'Justiça do Trabalho (aplica prazos da CLT).' : null,
    'Publicação:',
    texto.slice(0, 20000),
  ].filter(Boolean).join('\n');
}
