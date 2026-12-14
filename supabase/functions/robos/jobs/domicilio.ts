// Domicílio Judicial Eletrônico (CNJ): citações e intimações pessoais destinadas aos CNPJs do grupo.
//
// REGRA QUE NÃO PODE FALHAR: o robô só LÊ a lista de comunicações. Ele nunca abre o inteiro teor,
// porque isso registra ciência e começa a correr o prazo. Na API do CNJ:
//   GET  /api/v1/eu            -> dados do usuário e tenantId                      (permitido)
//   GET  /api/v1/comunicacoes  -> lista com metadados (statusCiente=A)             (permitido)
//   PUT  /api/v1/processos/{p}/comunicacoes/{c}  -> inteiro teor = REGISTRA CIÊNCIA (proibido)
//   linksDocumentos (links do inteiro teor)                                         (nunca acessados nem gravados)
// O acesso passa por `lerApi`, que recusa qualquer coisa fora das duas leituras permitidas.
//
// Credenciais (Edge Functions > Secrets): DOMICILIO_CLIENT_ID / DOMICILIO_CLIENT_SECRET (1º CNPJ)
// e, se houver, DOMICILIO_CLIENT_ID_2 / DOMICILIO_CLIENT_SECRET_2 (2º CNPJ).
import { createHash } from 'node:crypto';
import { parseCnj, siglaTribunal } from '../../_shared/core/index.ts';
import { env } from '../../_shared/env.ts';
import { q, execucao, log } from '../../_shared/db.ts';
import { hojeSP } from '../../_shared/calendario.ts';
import { enviarEmail } from '../../_shared/email.ts';
import { layout, tabela, destaque, paragrafo, esc } from '../../_shared/email-layout.ts';
import { enviarChat, chatAtivo, linkApp } from '../../_shared/chat.ts';

const CANDIDATOS_API = ['https://gateway.cloud.pje.jus.br/domicilio-eletronico', 'https://domicilio-eletronico.pdpj.jus.br'];
let apiBoa: string | null = null;
const API = () => (env('DOMICILIO_API_URL') ?? apiBoa ?? CANDIDATOS_API[0]).replace(/\/$/, '');
const USER_AGENT = 'VulpJus/1.0/VulpAir'; // o CNJ recusa (403) User-Agent fora do formato aplicação/versão/organização
const PERMITIDOS = [/^\/api\/v1\/eu$/, /^\/api\/v1\/comunicacoes$/];

interface Credencial { rotulo: string; id: string; secret: string }
function credenciais(): Credencial[] {
  return ['', '_2', '_3'].map(s => ({ rotulo: s ? `credencial${s}` : 'credencial_1', id: env(`DOMICILIO_CLIENT_ID${s}`) ?? '', secret: env(`DOMICILIO_CLIENT_SECRET${s}`) ?? '' }))
    .filter(c => c.id && c.secret);
}

// Endereços possíveis do SSO do CNJ (a documentação pública diverge entre realm "pje" e "pdpj").
// Com DOMICILIO_TOKEN_URL definido, só ele é usado. Sem ele, tenta cada um e guarda o que aceitar.
const CANDIDATOS_TOKEN = [
  'https://sso.cloud.pje.jus.br/auth/realms/pje/protocol/openid-connect/token',
  'https://sso.cloud.pje.jus.br/auth/realms/pdpj/protocol/openid-connect/token',
  'https://sso.cnj.jus.br/auth/realms/pdpj/protocol/openid-connect/token',
  'https://sso.cnj.jus.br/auth/realms/pje/protocol/openid-connect/token',
];
let tokenUrlBoa: string | null = null;
const tentativasToken: Record<string, string> = {};

async function pedirToken(url: string, c: Credencial) {
  const corpo = new URLSearchParams({ grant_type: 'client_credentials', client_id: c.id.trim(), client_secret: c.secret.trim() });
  const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': USER_AGENT }, body: corpo });
  const txt = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${txt.slice(0, 160)}`);
  const j = JSON.parse(txt);
  if (!j.access_token) throw new Error('resposta sem access_token');
  return j.access_token as string;
}

async function token(c: Credencial): Promise<string> {
  const fixo = env('DOMICILIO_TOKEN_URL');
  const lista = fixo ? [fixo] : tokenUrlBoa ? [tokenUrlBoa] : CANDIDATOS_TOKEN;
  for (const url of lista) {
    try { const tk = await pedirToken(url, c); tokenUrlBoa = url; tentativasToken[url] = 'aceitou'; return tk; }
    catch (e) { tentativasToken[url] = e instanceof Error ? e.message : String(e); }
  }
  throw new Error(`Domicílio: token recusado em todos os endereços: ${JSON.stringify(tentativasToken)}`);
}

/** Única porta de saída para a API do Domicílio: só GET, só as duas leituras permitidas. */
async function lerApi<T = any>(caminho: string, tk: string, params: Record<string, string> = {}, tenantId?: string): Promise<T> {
  if (!PERMITIDOS.some(p => p.test(caminho))) throw new Error(`Bloqueado: ${caminho} não é uma leitura permitida (risco de registrar ciência)`);
  const u = new URL(API() + caminho);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const headers: Record<string, string> = { authorization: `Bearer ${tk}`, accept: 'application/json', 'user-agent': USER_AGENT };
  if (tenantId) headers.tenantId = tenantId;
  const r = await fetch(u, { method: 'GET', headers, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Domicílio: GET ${caminho} respondeu HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return await r.json() as T;
}

async function quemSou(tk: string) {
  let eu: any = null; const falhas: string[] = [];
  const bases = env('DOMICILIO_API_URL') || apiBoa ? [null] : CANDIDATOS_API;
  for (const b of bases) {
    if (b) apiBoa = b;
    try { eu = await lerApi<any>('/api/v1/eu', tk); break; }
    catch (e) { falhas.push(`${API()}: ${e instanceof Error ? e.message : String(e)}`); if (b) apiBoa = null; }
  }
  if (!eu) throw new Error(`Domicílio: /eu falhou: ${falhas.join(' | ')}`);
  const perfil = (eu?.perfis ?? []).find((p: any) => p?.tenantId) ?? {};
  return { tenantId: perfil.tenantId as string | undefined, empresa: perfil.tenantName ?? eu?.pessoa?.nome ?? null,
    cnpj: eu?.pessoa?.cpfCnpj ?? perfil.documento ?? null, cadastro: eu?.pessoa?.statusCadastro ?? null,
    termoPendente: eu?.termo?.termoAindaNaoAceito ?? null };
}

const iso = (d: Date) => d.toISOString().slice(0, 19) + 'Z';
const br = (s?: string | null) => s ? s.slice(0, 10).split('-').reverse().join('/') : '';
const TIPO: Record<string, string> = { CITACAO: 'Citação', INTIMACAO: 'Intimação', NOTIFICACAO: 'Notificação', VISTA: 'Vista', IPTA: 'IPTA' };

async function listar(tk: string, tenantId: string, dias: number) {
  const fim = new Date(), inicio = new Date(Date.now() - dias * 86_400_000);
  const out: any[] = [];
  for (let page = 0; page < 20; page++) {
    const r = await lerApi<any>('/api/v1/comunicacoes', tk,
      { statusCiente: 'A', dataInicio: iso(inicio), dataFim: iso(fim), page: String(page), size: '100' }, tenantId);
    const itens = r?.data ?? [];
    out.push(...itens);
    if (itens.length < 100 || page + 1 >= (r?.page?.totalPages ?? 1)) break;
  }
  return out;
}

function textoDe(c: any): string {
  // Só metadados da lista. O inteiro teor fica no Domicílio e só deve ser aberto por quem vai registrar a ciência.
  return [
    `${TIPO[c.tipoComunicacao] ?? c.tipoComunicacao ?? 'Comunicação'} pelo Domicílio Judicial Eletrônico${c.tipoIntimacao ? ` (${String(c.tipoIntimacao).toLowerCase().replace(/_/g, ' ')})` : ''}.`,
    c.dataFinalCiencia ? `Prazo para registrar ciência no Domicílio: até ${br(c.dataFinalCiencia)}.` : '',
    c.prazo ? `Prazo informado pelo tribunal: ${c.prazo} ${String(c.tipoPrazo ?? 'DIAS').toLowerCase()}.` : '',
    c.assunto ? `Assunto: ${c.assunto}.` : '', c.classe ? `Classe: ${c.classe}.` : '', c.orgaoLegal ? `Juízo: ${c.orgaoLegal}.` : '',
    c.motivoIntimacao ? `Motivo: ${c.motivoIntimacao}.` : '',
    c.ciente ? `Ciência já registrada em ${br(c.dataCiente)}${c.nomeUsuarioCiente ? ` por ${c.nomeUsuarioCiente}` : ''}.` : 'Ciência ainda não registrada.',
    'Atenção: abrir o inteiro teor no Domicílio registra a ciência e inicia o prazo.',
  ].filter(Boolean).join(' ');
}

async function gravar(lista: any[], cnpjPadrao: string | null) {
  const novas: any[] = [];
  for (const c of lista) {
    if (!c?.numeroComunicacao) continue;
    const cnj = parseCnj(String(c.numeroProcesso ?? ''));
    const numero = cnj?.formatado ?? null;
    const disp = String(c.dataComunicacao ?? hojeSP()).slice(0, 10);
    const empresa = String(c.documentoDestinatario ?? cnpjPadrao ?? '').replace(/\D/g, '') || null;
    const texto = textoDe(c);
    // parte contrária e polo da Vulp, pelo papel do destinatário na comunicação
    const nomes = (l: any[]) => [...new Set((l ?? []).map((x: any) => String(x?.nome ?? '').trim()).filter(Boolean))];
    const polo = c.parteInteressada === 'REU' ? 'passivo' : c.parteInteressada === 'RECLAMANTE' ? 'ativo' : null;
    const outros = polo === 'passivo' ? nomes(c.autoresReclamantes) : polo === 'ativo' ? nomes(c.reus) : [];
    const parte = outros.length ? (outros.length > 3 ? `${outros.slice(0, 3).join('; ')} e outros` : outros.join('; ')) : null;
    let processoId = numero ? (await q<{ id: string }>('select id from processos where numero_cnj = $1 order by incidente limit 1', [numero]))[0]?.id ?? null : null;
    if (numero && !processoId) {
      const [novo] = await q<{ id: string }>(
        `insert into processos (numero_cnj, segmento, tribunal, tribunal_sigla, ano_distribuicao, polo, classe, vara, origem, a_revisar, empresa_cnpj, ultimo_andamento_em, ultimo_andamento, parte_contraria)
         values ($1,$2,$3,$4,$5,coalesce($11::polo,'revisar'),$6,$7,'publicacao',true,$8,$9,$10,$12)
         on conflict (numero_cnj, incidente) do update set atualizado_em = now() returning id`,
        [numero, cnj!.segmento, cnj!.tribunal, siglaTribunal(cnj!.segmento, cnj!.tribunal), cnj!.ano, c.classe ?? null, c.orgaoLegal ?? null, empresa, disp, texto.slice(0, 500), polo, parte]);
      processoId = novo.id;
    } else if (processoId && (parte || polo)) {
      await q(`update processos set parte_contraria = coalesce(nullif(trim(parte_contraria), ''), $2),
                 polo = case when polo = 'revisar' and $3::polo is not null then $3::polo else polo end
               where id = $1 and (coalesce(trim(parte_contraria), '') = '' or polo = 'revisar')`, [processoId, parte, polo]);
    }
    const h = createHash('sha256').update('domicilio|' + c.numeroComunicacao).digest('hex');
    const r = await q<{ id: string }>(
      `insert into publicacoes (fonte, id_externo, hash, processo_id, numero_cnj, tribunal_sigla, orgao, disponibilizada_em, meio, tipo_comunicacao, destinatarios, empresa_cnpj, capturada_por, link, texto, urgente)
       values ('domicilio',$1,$2,$3,$4,$5,$6,$7,'Domicílio Judicial Eletrônico',$8,$9,$10,'domicilio',null,$11,$12) on conflict (hash) do nothing returning id`,
      [String(c.numeroComunicacao), h, processoId, numero, cnj ? siglaTribunal(cnj.segmento, cnj.tribunal) : null, c.orgaoLegal ?? null, disp,
       TIPO[c.tipoComunicacao] ?? c.tipoComunicacao ?? null, c.nomeDestinatario ?? null, empresa, texto, c.tipoComunicacao === 'CITACAO']);
    if (r.length) novas.push({ ...c, numero });
  }
  return novas;
}

async function avisar(novas: any[]) {
  if (!novas.length) return;
  const cit = novas.filter(c => c.tipoComunicacao === 'CITACAO').length;
  const titulo = `${novas.length} comunicação(ões) nova(s) no Domicílio${cit ? `, ${cit} citação(ões)` : ''}`;
  const linhas = novas.map(c => [esc(TIPO[c.tipoComunicacao] ?? c.tipoComunicacao ?? ''), `<b>${esc(c.numero ?? c.numeroProcesso ?? '')}</b><br>${esc(c.orgaoLegal ?? '')}`,
    c.dataFinalCiencia ? `<b>${br(c.dataFinalCiencia)}</b>` : '', c.ciente ? 'Já registrada' : 'Não registrada']);
  const para = (env('EMAIL_JURIDICO', '') ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const link = env('APP_URL');
  if (para.length) await enviarEmail({ para, assunto: `Vulp Jus: ${titulo}`, html: layout({
    etiqueta: 'Domicílio Judicial Eletrônico', tom: cit ? 'alerta' : 'normal', titulo, previa: 'Confira e registre a ciência no Domicílio dentro do prazo',
    corpo: destaque('<b>Abrir o inteiro teor no Domicílio registra a ciência e começa a correr o prazo.</b> Abra quando for tratar a comunicação.', 'alerta')
      + tabela(['Tipo', 'Processo', 'Ciência até', 'Ciência'], linhas)
      + paragrafo('As comunicações também estão na caixa de Publicações do Vulp Jus, marcadas como Domicílio.'),
    botao: link ? { texto: 'Abrir o Vulp Jus', url: link } : undefined }) });
  if (chatAtivo()) await enviarChat([`*Vulp Jus · ${titulo}*`,
    ...novas.slice(0, 15).map(c => `• ${TIPO[c.tipoComunicacao] ?? ''} · ${c.numero ?? c.numeroProcesso ?? ''}${c.dataFinalCiencia ? ` · ciência até ${br(c.dataFinalCiencia)}` : ''}${c.ciente ? ' · ciência já registrada' : ''}`),
    'Abrir o inteiro teor no Domicílio registra a ciência e inicia o prazo.', linkApp()].filter(Boolean).join('\n'));
}

/** Consulta periódica: lista as comunicações dos últimos dias de cada credencial, grava as novas e avisa. */
export async function consultarDomicilio(dias = Number(env('DOMICILIO_DIAS', '15'))) {
  return execucao('domicilio', async () => {
    const creds = credenciais();
    if (!creds.length) return { consultado: false, motivo: 'DOMICILIO_CLIENT_ID / DOMICILIO_CLIENT_SECRET não definidos' };
    const todas: any[] = []; let encontradas = 0;
    for (const c of creds) {
      const tk = await token(c);
      const eu = await quemSou(tk);
      if (!eu.tenantId) throw new Error(`Domicílio (${c.rotulo}): /eu não trouxe tenantId`);
      const lista = await listar(tk, eu.tenantId, dias);
      encontradas += lista.length;
      todas.push(...await gravar(lista, eu.cnpj));
    }
    try { await avisar(todas); } catch (e) { log('domicilio', 'aviso falhou', String(e)); }
    return { credenciais: creds.length, encontradas, novas: todas.length, citacoesNovas: todas.filter(c => c.tipoComunicacao === 'CITACAO').length };
  });
}

/** Teste manual seguro: só obtém o token e lê /eu e a contagem da lista. Não grava nada. */
export async function testarDomicilio() {
  const creds = credenciais();
  if (!creds.length) return { ok: false, motivo: 'DOMICILIO_CLIENT_ID / DOMICILIO_CLIENT_SECRET não definidos' };
  const out: Record<string, unknown> = {};
  for (const c of creds) {
    try {
      const tk = await token(c);
      const eu = await quemSou(tk);
      let total: unknown = 'sem tenantId';
      if (eu.tenantId) {
        const r = await lerApi<any>('/api/v1/comunicacoes', tk, { statusCiente: 'A', page: '0', size: '1',
          dataInicio: iso(new Date(Date.now() - 30 * 86_400_000)), dataFim: iso(new Date()) }, eu.tenantId);
        total = r?.page?.count ?? (r?.data ?? []).length;
      }
      out[c.rotulo] = { ok: true, tokenUrl: tokenUrlBoa, api: API(), empresa: eu.empresa, cnpj: eu.cnpj, cadastro: eu.cadastro, termoPendente: eu.termoPendente, comunicacoes30dias: total };
    } catch (e) {
      // Ajuda a achar erro de cópia sem expor o segredo: tamanho e espaços nas pontas.
      const conferir = (v: string) => ({ tamanho: v.length, espacosNasPontas: v !== v.trim() });
      out[c.rotulo] = { ok: false, erro: e instanceof Error ? e.message : String(e), tokenUrl: tokenUrlBoa,
        clientIdInicio: c.id.trim().slice(0, 6), clientId: conferir(c.id), clientSecret: conferir(c.secret) };
    }
  }
  return out;
}
