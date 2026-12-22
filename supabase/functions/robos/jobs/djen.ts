import { env } from '../../_shared/env.ts';
// Captura de publicações no DJEN (Diário de Justiça Eletrônico Nacional).
//
// API pública do CNJ, sem login: GET https://comunicaapi.pje.jus.br/api/v1/comunicacao
//   filtros: nomeParte, numeroOab + ufOab, numeroProcesso (20 dígitos), nomeAdvogado, siglaTribunal,
//            dataDisponibilizacaoInicio / dataDisponibilizacaoFim (AAAA-MM-DD), pagina, itensPorPagina
//   resposta: { count, items: [...] }
// Cuidados conhecidos:
//   - recusa IPs de fora do Brasil (por isso a função roda com x-region: sa-east-1);
//   - itensPorPagina acima de 50 pode voltar vazio sem erro;
//   - rajadas geram HTTP 500: ~500 ms entre chamadas e novas tentativas;
//   - numeroOab é comparado como texto exato: tribunais gravam 123456, 123456-O, 123456-A...
//   - não existe filtro por CNPJ: a empresa é buscada pela razão social de cada CNPJ (nomeParte),
//     e o CNPJ só serve para conferir quando aparece no texto.
//
// Três buscas, que se completam:
//   1. empresas: RAIZ do nome ("COLORTEL") + razão social e variações -> pega processos novos em que a Vulp é parte,
//      com qualquer grafia (caso 3276384-53.2026.8.19.0001: o tribunal gravou "S A" e a busca exata não achou)
//   2. oabs: advogados internos e dos escritórios parceiros       -> pega o que sai só em nome do advogado
//   3. carteira: número de cada processo, em rodízio               -> rede de segurança para nome grafado diferente
import { createHash } from 'node:crypto';
import { extrairCnjs, parseCnj, siglaTribunal, raizesBusca } from '../../_shared/core/index.ts';
import { q, parametro, execucao, log } from '../../_shared/db.ts';
import { getJson, pausa } from '../../_shared/http.ts';
import { hojeSP } from '../../_shared/calendario.ts';
import { variantesOab, partesDaPublicacao, termosBuscaEmpresas, empresaDaPublicacao, type Empresa, type Oab, type Comunicacao } from '../../_shared/djen.ts';

const API = env('DJEN_API_URL', 'https://comunicaapi.pje.jus.br/api/v1/comunicacao')!;
const POR_PAGINA = 50;
const INTERVALO_MS = 600;

const dia = (d: Date) => d.toISOString().slice(0, 10);
const so = (s: string) => String(s ?? '').replace(/\D/g, '');

async function buscar(filtro: Record<string, string>, inicio: string, fim: string): Promise<Comunicacao[]> {
  const out: Comunicacao[] = [];
  for (let pagina = 1; pagina <= 40; pagina++) {
    const u = new URL(API);
    Object.entries(filtro).forEach(([k, v]) => u.searchParams.set(k, v));
    u.searchParams.set('dataDisponibilizacaoInicio', inicio);
    u.searchParams.set('dataDisponibilizacaoFim', fim);
    u.searchParams.set('pagina', String(pagina));
    u.searchParams.set('itensPorPagina', String(POR_PAGINA));
    const r = await getJson<{ items?: Comunicacao[]; count?: number }>(u.toString());
    const items = r.items ?? [];
    out.push(...items);
    await pausa(INTERVALO_MS);
    if (items.length < POR_PAGINA || out.length >= (r.count ?? 0)) break;
  }
  return out;
}

function hash(c: Comunicacao) {
  return createHash('sha256').update(String(c.id ?? c.hash ?? '') + '|' + so(String(c.numero_processo ?? c.numeroProcesso ?? '')) + '|' +
    String(c.data_disponibilizacao ?? c.datadisponibilizacao ?? c.dataDisponibilizacao ?? '') + '|' + String(c.texto ?? '').slice(0, 2000)).digest('hex');
}

/** Grava as comunicações; cria processo novo (a revisar) quando o número não está na carteira. */
async function gravar(lista: Comunicacao[], empresas: Empresa[], origem: string) {
  let novas = 0, processosNovos = 0;
  const hoje = hojeSP();
  for (const c of lista) {
    const texto = String(c.texto ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const numero = parseCnj(String(c.numeroprocessocommascara ?? c.numero_processo ?? c.numeroProcesso ?? ''))?.formatado ?? extrairCnjs(texto)[0] ?? null;
    const disp = String(c.data_disponibilizacao ?? c.datadisponibilizacao ?? c.dataDisponibilizacao ?? hoje).slice(0, 10);
    const empresa = empresaDaPublicacao(c, empresas);
    const { parte, polo } = partesDaPublicacao(c, empresas);
    let processoId = numero ? (await q<{ id: string }>('select id from processos where numero_cnj = $1 order by incidente limit 1', [numero]))[0]?.id ?? null : null;

    if (numero && !processoId) {
      const cnj = parseCnj(numero)!;
      const [novo] = await q<{ id: string }>(
        `insert into processos (numero_cnj, segmento, tribunal, tribunal_sigla, ano_distribuicao, polo, classe, vara, origem, a_revisar, empresa_cnpj, ultimo_andamento_em, ultimo_andamento, parte_contraria)
         values ($1,$2,$3,$4,$5,coalesce($11::polo,'revisar'),$6,$7,'publicacao',true,$8,$9,$10,$12)
         on conflict (numero_cnj, incidente) do update set atualizado_em = now() returning id`,
        [numero, cnj.segmento, cnj.tribunal, c.siglaTribunal ?? siglaTribunal(cnj.segmento, cnj.tribunal), cnj.ano,
         c.nomeClasse ?? null, c.nomeOrgao ?? null, empresa, disp, texto.slice(0, 500), polo, parte]);
      processoId = novo.id;
      processosNovos++;
    } else if (processoId && (parte || polo)) {
      // completa o que faltar: parte contrária vazia e polo ainda a revisar (nunca troca o que o jurídico já definiu)
      await q(`update processos set parte_contraria = coalesce(nullif(trim(parte_contraria), ''), $2),
                 polo = case when polo = 'revisar' and $3::polo is not null then $3::polo else polo end
               where id = $1 and (coalesce(trim(parte_contraria), '') = '' or polo = 'revisar')`, [processoId, parte, polo]);
    }

    // a classe vem junto com a publicação: completa quando está vazia
    if (processoId && c.nomeClasse) await q(`update processos set classe = $2 where id = $1 and coalesce(trim(classe), '') = ''`, [processoId, c.nomeClasse]);

    const r = await q(
      `insert into publicacoes (fonte, id_externo, hash, processo_id, numero_cnj, tribunal_sigla, orgao, disponibilizada_em, meio, tipo_comunicacao, destinatarios, empresa_cnpj, capturada_por, link, texto)
       values ('djen',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) on conflict (hash) do nothing returning id`,
      [c.id != null ? String(c.id) : null, hash(c), processoId, numero, c.siglaTribunal ?? null, c.nomeOrgao ?? null, disp,
       c.meio ?? null, c.tipoComunicacao ?? c.tipoDocumento ?? null,
       (c.destinatarios ?? []).map(d => d.nome).filter(Boolean).join('; '), empresa, origem,
       typeof c.link === 'string' && /^https:\/\//.test(c.link) ? c.link : null, texto]);
    if (r.length) novas++;
  }
  return { novas, processosNovos };
}

/**
 * Início da janela: o menor entre "diasAtras" e o dia anterior à última execução que deu certo
 * (até 30 dias). Assim, se o robô ficou dias sem rodar ou falhando, a próxima execução cobre o buraco.
 */
async function inicioJanela(job: string, diasAtras: number, limite = Math.max(30, diasAtras)): Promise<string> {
  const [u] = await q<{ ultimo: string | null }>(
    `select max(iniciado_em)::text ultimo from execucoes where job = $1 and status = 'ok'`, [job]);
  const padrao = Date.now() - diasAtras * 86_400_000;
  const desdeUltimo = u?.ultimo ? new Date(u.ultimo).getTime() - 86_400_000 : padrao;
  const piso = Date.now() - limite * 86_400_000;
  return dia(new Date(Math.max(piso, Math.min(padrao, desdeUltimo))));
}

/** Busca por empresas (raiz e razão social de cada CNPJ) e por OAB, desde a última execução boa. */
export async function capturarDjen(diasAtras = Number(env('DJEN_DIAS', '3'))) {
  return execucao('djen', async () => {
    const fim = hojeSP();
    const inicio = await inicioJanela('djen', diasAtras);
    const empresas = await parametro<Empresa[]>('monitorar_empresas', []);
    const oabs = await parametro<Oab[]>('monitorar_oabs', []);

    const filtros: Record<string, string>[] = [
      ...termosBuscaEmpresas(empresas).map(n => ({ nomeParte: n })),
      ...oabs.flatMap(o => variantesOab(o).map(v => ({ numeroOab: v, ufOab: o.uf.toUpperCase() }))),
    ];
    const raizes = new Set(raizesBusca(empresas));
    const vistos = new Map<string, Comunicacao>();
    let falhas = 0;
    const raizesFalharam: string[] = [];
    for (const f of filtros) {
      try { for (const c of await buscar(f, inicio, fim)) vistos.set(hash(c), c); }
      catch (e) {
        falhas++; log('djen', 'falha no filtro', f, String(e));
        if (f.nomeParte && raizes.has(f.nomeParte)) raizesFalharam.push(f.nomeParte);
      }
    }
    if (filtros.length && falhas === filtros.length) throw new Error('DJEN não respondeu a nenhum filtro (bloqueio de IP ou API fora do ar)');
    const g = await gravar([...vistos.values()], empresas, 'nome/oab');
    // A busca pela raiz é a que garante a captura: se ela falhou, a execução vai como erro (gera alerta)
    // e a próxima cobre o período de novo, porque a janela começa na última execução boa.
    if (raizesFalharam.length) throw new Error(`Busca pela raiz falhou (${raizesFalharam.join(', ')}); ${g.novas} publicações gravadas pelos outros filtros`);
    const semOab = oabs.length ? {} : { aviso: 'monitorar_oabs vazio: nada é buscado pela OAB dos advogados' };
    return { periodo: `${inicio} a ${fim}`, filtros: filtros.length, falhas, encontradas: vistos.size, ...g, ...semOab };
  });
}

/** Rede de segurança: consulta processo a processo da carteira, em rodízio (os mais antigos primeiro). */
export async function varrerCarteira(lote = Number(env('DJEN_CARTEIRA_LOTE', '40')), diasAtras = Number(env('DJEN_CARTEIRA_DIAS', '7'))) {
  return execucao('djen_carteira', async () => {
    const fim = hojeSP();
    const inicio = dia(new Date(Date.now() - diasAtras * 86_400_000));
    const empresas = await parametro<Empresa[]>('monitorar_empresas', []);
    const ps = await q<{ id: string; numero_cnj: string }>(
      `select id, numero_cnj from processos where not encerrado and segmento is not null
       order by djen_consultado_em nulls first limit $1`, [lote]);
    const achadas: Comunicacao[] = [];
    let falhas = 0;
    for (const p of ps) {
      try { achadas.push(...await buscar({ numeroProcesso: so(p.numero_cnj) }, inicio, fim)); }
      catch (e) { falhas++; log('djen_carteira', p.numero_cnj, String(e)); }
      await q('update processos set djen_consultado_em = now() where id = $1', [p.id]);
    }
    if (ps.length && falhas === ps.length) throw new Error('DJEN não respondeu a nenhuma consulta de processo');
    const g = await gravar(achadas, empresas, 'carteira');
    return { periodo: `${inicio} a ${fim}`, processos: ps.length, falhas, encontradas: achadas.length, ...g };
  });
}

/**
 * Passada única nos processos sem parte contrária ou com polo a revisar: consulta o DJEN pelo número
 * (último ano), lê os destinatários e completa parte e polo. Não grava as publicações antigas
 * (não enchem a caixa de revisão) e nunca troca o que o jurídico já definiu.
 */
export async function completarPartes(lote = 25, diasAtras = 365) {
  return execucao('djen_partes', async () => {
    const fim = hojeSP();
    const inicio = dia(new Date(Date.now() - diasAtras * 86_400_000));
    const empresas = await parametro<Empresa[]>('monitorar_empresas', []);
    const ps = await q<{ id: string; numero_cnj: string }>(
      `select id, numero_cnj from processos
        where segmento is not null and partes_consultado_em is null and (coalesce(trim(parte_contraria), '') = '' or polo = 'revisar')
        order by criado_em desc limit $1`, [lote]);
    let completados = 0, falhas = 0;
    for (const p of ps) {
      try {
        const lista = await buscar({ numeroProcesso: so(p.numero_cnj) }, inicio, fim);
        const achado = lista.map(c => partesDaPublicacao(c, empresas)).find(x => x.parte || x.polo);
        if (achado) {
          const r = await q(`update processos set parte_contraria = coalesce(nullif(trim(parte_contraria), ''), $2),
                       polo = case when polo = 'revisar' and $3::polo is not null then $3::polo else polo end
                     where id = $1 and (coalesce(trim(parte_contraria), '') = '' or polo = 'revisar') returning id`, [p.id, achado.parte, achado.polo]);
          if (r.length) completados++;
        }
      } catch (e) { falhas++; log('djen_partes', p.numero_cnj, String(e)); continue; }
      await q('update processos set partes_consultado_em = now() where id = $1', [p.id]);
    }
    if (ps.length && falhas === ps.length) throw new Error('DJEN não respondeu a nenhuma consulta de processo');
    const [{ faltam }] = await q<{ faltam: number }>(`select count(*)::int faltam from processos where segmento is not null and partes_consultado_em is null
      and (coalesce(trim(parte_contraria), '') = '' or polo = 'revisar')`);
    return { consultados: ps.length, completados, falhas, faltam };
  });
}
