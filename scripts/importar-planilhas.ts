// Carga inicial a partir das planilhas do jurídico (Astrea, controle de custas, escritórios parceiros).
// Uso: node --import tsx scripts/importar-planilhas.ts --processos Processo_2.xlsx --custas Controle_de_Custas.xlsx --escritorios Escritorios_Parceiros.xlsx [--seco]
// --seco só lê e mostra o que seria importado, sem gravar.
import ExcelJS from 'exceljs';
import pg from 'pg';
import { parseCnj, siglaTribunal, poloDoPapel } from '../supabase/functions/_shared/core/index.ts';

const arg = (k: string) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : undefined; };
const SECO = process.argv.includes('--seco');
// Quem cuida de cada processo: --trabalhista "<nome do escritório>" atribui os trabalhistas a ele;
// os demais ficam com o jurídico interno (cível com a Stéfani). Exceções (ex.: os do Fernando Lucena) se ajustam na tela.
const TRABALHISTA = arg('trabalhista');
const INTERNO = 'Jurídico interno Vulp Air';

const txt = (v: any): string => {
  if (v == null) return '';
  if (typeof v === 'object') { if (v.richText) return v.richText.map((r: any) => r.text).join(''); if (v.text) return String(v.text); if (v.result != null) return String(v.result); if (v.hyperlink) return String(v.hyperlink); }
  return String(v).trim();
};
const dinheiro = (v: any): number | null => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const n = Number(txt(v).replace(/R\$|\s/g, '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const dataIso = (v: any): string | null => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const m = txt(v).match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const indiceDe = (s: string): string | null => {
  const u = s.toUpperCase().replace(/\s/g, '');
  for (const [k, v] of [['IGP-DI', 'IGP-DI'], ['IGPDI', 'IGP-DI'], ['IGP-M', 'IGP-M'], ['IPCA-E', 'IPCA-E'], ['IPCA', 'IPCA'], ['INPC', 'INPC'], ['TJSP', 'Tabela TJSP'], ['SELIC', 'SELIC']])
    if (u.includes(k)) return v;
  return null;
};
const PROG: Record<string, string> = { 'Provável': 'provavel', 'Possível': 'possivel', 'Remota': 'remoto' };
// Linhas pintadas no Astrea: vermelho = cessão à Cristina, amarelo = superveniência ativa
const COR_CRISTINA = 'FF85200C';

async function lerProcessos(arquivo: string) {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(arquivo);
  const valores = new Map<string, any[]>();
  wb.getWorksheet('Valores do Processo')?.eachRow((r, i) => { if (i > 1) valores.set(txt(r.getCell(2).value), (r.values as any[])); });
  const out: any[] = []; const numeros = new Set<string>();
  wb.getWorksheet('Processos')!.eachRow((r, i) => {
    if (i === 1) return;
    const c = (n: number) => r.getCell(n).value;
    const bruto = txt(c(4));
    if (!bruto) return;
    // Números fora do padrão CNJ (processos antigos ou administrativos) entram como estão, para revisão.
    const cnj = parseCnj(bruto) ?? { formatado: bruto, segmento: null as any, tribunal: null as any, ano: null as any, digitos: '', origem: '' };
    const v = valores.get(cnj.formatado);
    const classif = v ? txt(v[3]) : '';
    const prog = PROG[classif.split('\n')[0].trim()] ?? null;
    const polo = poloDoPapel(txt(c(5)));
    const cor = (r.getCell(2).fill as any)?.fgColor?.argb;
    let url = txt(c(20)), vara = txt(c(21)), foro = txt(c(22));
    if (url && !/^https?:/.test(url)) { foro = vara; vara = url; url = ''; }
    const fase = txt(c(8));
    const incidente = numeros.has(cnj.formatado) ? (txt(c(6)) || 'Incidente') : '';
    numeros.add(cnj.formatado);
    out.push({
      numero_cnj: cnj.formatado, incidente, segmento: cnj.segmento, tribunal: cnj.tribunal, tribunal_sigla: cnj.segmento != null ? siglaTribunal(cnj.segmento, cnj.tribunal) : null,
      ano_distribuicao: cnj.ano, parte_contraria: txt(c(3)), papel_origem: txt(c(5)), polo,
      titular: cor === COR_CRISTINA ? 'cristina' : 'vulp', acao: txt(c(6)), distribuido_em: dataIso(c(7)), fase,
      indice: indiceDe(txt(c(9))), valor_original: dinheiro(c(10)), valor_envolvido: dinheiro(c(11)), valor_debito_multa: dinheiro(c(12)),
      valor_causa: dinheiro(c(13)), valor_condenacao: dinheiro(c(14)) || null, resultado: txt(c(15)) || null,
      ultimo_andamento_em: dataIso(c(16)), ultimo_andamento: txt(c(17)).slice(0, 2000) || null,
      url_tribunal: url || null, vara: vara || null, foro: foro || null,
      valor_causa_corrigido: v ? dinheiro(v[6]) : null, data_base: '2026-04-30',
      // No Astrea a classificação das cobranças é chance de recuperação, não prognóstico de perda
      prognostico: polo === 'passivo' ? prog : null, chance_recuperacao: polo === 'ativo' ? prog : null,
      classificacao_origem: classif || null, a_revisar: polo === 'revisar' || cnj.segmento == null,
      nota: cor === 'FFFFFF00' ? 'Superveniência ativa (marcado em amarelo no Astrea)' : null,
    });
  });
  return out;
}

async function lerCustas(arquivo: string) {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(arquivo);
  const out: any[] = []; const vistos = new Set<string>();
  wb.getWorksheet('Gestão de Custas')?.eachRow((r, i) => {
    if (i === 1) return; const c = (n: number) => r.getCell(n).value; const valor = dinheiro(c(5)); if (valor == null) return;
    const numero = parseCnj(txt(c(2)))?.formatado ?? (txt(c(2)) || null);
    vistos.add(`${numero}|${valor}`);
    out.push({ numero_cnj: numero, parte: txt(c(3)), descricao: txt(c(4)) || 'Custa', valor, prazo_fatal: dataIso(c(6)),
      status: /pago/i.test(txt(c(7))) ? 'paga' : 'a_pagar', guia_path: txt(c(8)) || null, comprovante_path: txt(c(9)) || null,
      pago_em: dataIso(c(11)), origem: 'gestao_planilha' });
  });
  wb.getWorksheet('Respostas ao formulário 2')?.eachRow((r, i) => {
    if (i === 1) return; const c = (n: number) => r.getCell(n).value; const valor = dinheiro(c(6)); if (valor == null) return;
    const numero = parseCnj(txt(c(3)))?.formatado ?? (txt(c(3)) || null);
    if (vistos.has(`${numero}|${valor}`)) return;
    out.push({ numero_cnj: numero, parte: txt(c(4)), descricao: txt(c(5)) || 'Custa', valor, prazo_fatal: dataIso(c(7)),
      status: 'solicitada', guia_path: txt(c(8)) || null, origem: 'formulario' });
  });
  return out;
}

async function lerEscritorios(arquivo: string) {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(arquivo);
  const out: any[] = [];
  for (const [aba, tipoFixo] of [['Página1', ''], ['Contatos Edital', 'Editais']] as const) {
    wb.getWorksheet(aba)?.eachRow((r, i) => {
      if (i === 1) return; const c = (n: number) => r.getCell(n).value; const nome = txt(c(1)); if (!nome) return;
      const atuacao = txt(c(5));
      out.push({ nome, tipo: tipoFixo || (/contab/i.test(atuacao) ? 'Contabilidade/Auditoria' : 'Escritório de advocacia'),
        contato: txt(c(2)), telefones: txt(c(3)), emails: txt(c(4)).split(/\s+/).filter(e => e.includes('@')), atuacao,
        local: txt(c(6)), site: /^https?:/.test(txt(c(7))) ? txt(c(7)) : null, inicio_parceria: dataIso(c(8)),
        possui_nda: c(9) === true, ativo: c(10) !== false, pasta_drive: txt(c(11)) || null });
    });
  }
  return out;
}

async function inserir(cli: pg.PoolClient, tabela: string, linhas: any[], conflito: string) {
  let n = 0;
  for (const l of linhas) {
    const cols = Object.keys(l);
    const sql = `insert into ${tabela} (${cols.join(',')}) values (${cols.map((_, i) => '$' + (i + 1)).join(',')}) ${conflito}`;
    const r = await cli.query(sql, cols.map(k => l[k])); n += r.rowCount ?? 0;
  }
  return n;
}

const [ps, cs, es] = await Promise.all([
  arg('processos') ? lerProcessos(arg('processos')!) : [],
  arg('custas') ? lerCustas(arg('custas')!) : [],
  arg('escritorios') ? lerEscritorios(arg('escritorios')!) : [],
]);
const cont = (a: any[], k: string) => a.reduce((m: any, x) => ((m[x[k]] = (m[x[k]] ?? 0) + 1), m), {});
console.log({ processos: ps.length, porPolo: cont(ps, 'polo'), porTitular: cont(ps, 'titular'), custas: cs.length, escritorios: es.length });
if (SECO) process.exit(0);

const pool = new pg.Pool({ connectionString: process.env.SUPABASE_DB_URL, ssl: process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false } });
const cli = await pool.connect();
try {
  await cli.query('begin');
  (es as any[]).push({ nome: INTERNO, tipo: 'Interno', atuacao: 'Cível (Stéfani)', local: 'Rio de Janeiro/RJ', emails: [], possui_nda: true, ativo: true });
  const ne = await inserir(cli, 'escritorios', es, 'on conflict (nome) do nothing');
  const np = await inserir(cli, 'processos', ps, 'on conflict (numero_cnj, incidente) do nothing');
  const nc = await inserir(cli, 'custas', cs, '');
  await cli.query(`update processos set escritorio_id = (select id from escritorios where nome = $1)
                   where escritorio_id is null and coalesce(segmento, 0) <> 5`, [INTERNO]);
  if (TRABALHISTA) await cli.query(`update processos set escritorio_id = (select id from escritorios where nome = $1)
                   where escritorio_id is null and segmento = 5`, [TRABALHISTA]);
  await cli.query("update custas c set processo_id = p.id from processos p where c.processo_id is null and c.numero_cnj = p.numero_cnj and p.incidente = ''");
  await cli.query('commit');
  console.log({ inseridos: { escritorios: ne, processos: np, custas: nc } });
} catch (e) { await cli.query('rollback'); throw e; } finally { cli.release(); await pool.end(); }
