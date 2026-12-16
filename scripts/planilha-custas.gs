/**
 * Vulp Jus · sincronização da planilha "Controle de Custas" com o sistema.
 *
 * Onde fica: na própria planilha, em Extensões > Apps Script (passo a passo em docs/CUSTAS-PLANILHA.md).
 * O que faz:
 *   - manda para o Vulp Jus as linhas das abas "Respostas ao formulário 2" e "Gestão de Custas";
 *   - roda quando o formulário é enviado, quando alguém edita a planilha e, por garantia, a cada 15 minutos;
 *   - cria a coluna "ID Vulp Jus" (escondida) em cada aba: é o código que amarra a linha à custa do sistema.
 * O que NÃO faz: não muda nada que o financeiro preencheu. A planilha continua sendo a dona do status.
 */

const ABAS = { formulario: 'Respostas ao formulário 2', gestao: 'Gestão de Custas' };
const COL_ID = 'ID Vulp Jus';
// Cabeçalhos de cada aba (o começo do texto basta; maiúsculas e acentos não importam).
const CAMPOS = {
  formulario: {
    data: ['data da solicitacao', 'carimbo de data/hora'], numero: ['no do processo', 'n do processo'], parte: ['nome da parte'],
    descricao: ['descricao da custa'], valor: ['valor da guia'], prazo: ['prazo fatal'], guia: ['anexo da guia'],
  },
  gestao: {
    data: ['data'], numero: ['no do pocesso', 'no do processo', 'n do processo'], parte: ['parte'], descricao: ['descricao'], valor: ['valor'],
    prazo: ['prazo fatal'], status: ['status'], guia: ['link da guia'], comprovante: ['comprovante'], obs: ['observac'], pago_em: ['data de pagamento'],
  },
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Vulp Jus')
    .addItem('Sincronizar agora', 'sincronizarAgora')
    .addItem('Ver última sincronização', 'verUltima')
    .addSeparator()
    .addItem('Configurar (uma vez)', 'configurar')
    .addToUi();
}

/** Pede o endereço do Supabase, a chave publicável e o segredo da planilha, e liga os gatilhos. */
function configurar() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const perguntar = (titulo, texto, chave) => {
    const r = ui.prompt(titulo, texto + (props.getProperty(chave) ? '\n\n(Deixe em branco para manter o atual.)' : ''), ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) throw new Error('Configuração cancelada.');
    const v = r.getResponseText().trim();
    if (v) props.setProperty(chave, v);
    if (!props.getProperty(chave)) throw new Error('Faltou: ' + titulo);
  };
  perguntar('Endereço do Supabase', 'Ex.: https://abcdefgh.supabase.co', 'SUPABASE_URL');
  perguntar('Chave publicável do Supabase', 'Começa com sb_publishable_ (a mesma do app/config.js).', 'SUPABASE_KEY');
  perguntar('Segredo da planilha', 'O valor guardado no cofre do Supabase como planilha_custas_segredo.', 'SEGREDO');

  const ss = SpreadsheetApp.getActive();
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('aoEnviarFormulario').forSpreadsheet(ss).onFormSubmit().create();
  ScriptApp.newTrigger('aoEditar').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('sincronizarTudo').timeBased().everyMinutes(15).create();

  const r = sincronizarTudo();
  ui.alert('Vulp Jus', 'Pronto. A planilha agora atualiza o sistema sozinha.\n\n' + resumo(r), ui.ButtonSet.OK);
}

function aoEnviarFormulario() { sincronizarTudo(); }
function aoEditar(e) {
  const aba = e && e.range && e.range.getSheet().getName();
  if (aba === ABAS.gestao || aba === ABAS.formulario) sincronizarTudo();
}
function sincronizarAgora() {
  const r = sincronizarTudo();
  SpreadsheetApp.getUi().alert('Vulp Jus', resumo(r), SpreadsheetApp.getUi().ButtonSet.OK);
}
function verUltima() {
  const u = PropertiesService.getScriptProperties().getProperty('ULTIMA');
  SpreadsheetApp.getUi().alert('Vulp Jus', u ? resumo(JSON.parse(u)) : 'Ainda não sincronizou.', SpreadsheetApp.getUi().ButtonSet.OK);
}

/** Lê as duas abas e manda tudo. É seguro rodar quantas vezes quiser: o sistema só muda o que mudou. */
function sincronizarTudo() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { pulou: true };   // outra sincronização está rodando; a próxima pega tudo
  try {
    const ss = SpreadsheetApp.getActive();
    const linhas = [];
    for (const aba of Object.keys(ABAS)) {
      const sh = ss.getSheetByName(ABAS[aba]);
      if (sh) linhas.push(...lerAba(sh, aba));
    }
    const r = enviar(linhas);
    r.em = new Date().toISOString();
    PropertiesService.getScriptProperties().setProperty('ULTIMA', JSON.stringify(r).slice(0, 8000));
    return r;
  } finally {
    lock.releaseLock();
  }
}

function lerAba(sh, aba) {
  const ultCol = sh.getLastColumn(), ultLin = sh.getLastRow();
  if (ultLin < 2) return [];
  const cab = sh.getRange(1, 1, 1, ultCol).getValues()[0].map(normalizar);
  // coluna do ID: acha ou cria no fim, escondida
  let colId = cab.indexOf(normalizar(COL_ID)) + 1;
  if (!colId) {
    colId = cab.reduce((u, h, i) => (h ? i + 1 : u), 0) + 1;
    sh.getRange(1, colId).setValue(COL_ID).setNote('Código do Vulp Jus. Não apague nem edite: é o que liga esta linha ao sistema.');
    sh.hideColumns(colId);
  }
  const larg = Math.max(ultCol, colId);
  const dados = sh.getRange(2, 1, ultLin - 1, larg).getValues();
  const idx = {};
  for (const [campo, nomes] of Object.entries(CAMPOS[aba])) {
    idx[campo] = cab.findIndex(h => nomes.some(n => h.startsWith(n)));
  }
  const prefixo = aba === 'formulario' ? 'F-' : 'G-';
  const vistos = new Set();
  const ids = []; let mudouId = false;
  const out = [];
  dados.forEach(row => {
    const pega = c => (idx[c] >= 0 ? row[idx[c]] : '');
    const vazia = !texto(pega('valor')) && !texto(pega('numero')) && !texto(pega('parte'));
    let id = texto(row[colId - 1]);
    if (!vazia && (!id || vistos.has(id))) { id = prefixo + Utilities.getUuid().slice(0, 13); mudouId = true; }   // nova ou linha copiada
    if (id) vistos.add(id);
    ids.push([vazia ? row[colId - 1] : id]);
    if (vazia) return;
    out.push({
      aba, id, data: data(pega('data')), numero: texto(pega('numero')), parte: texto(pega('parte')), descricao: texto(pega('descricao')),
      valor: valor(pega('valor')), prazo: data(pega('prazo')), status: texto(pega('status')), guia: texto(pega('guia')),
      comprovante: texto(pega('comprovante')), obs: texto(pega('obs')), pago_em: data(pega('pago_em')),
    });
  });
  if (mudouId) sh.getRange(2, colId, ids.length, 1).setValues(ids);
  return out;
}

function enviar(linhas) {
  const p = PropertiesService.getScriptProperties();
  const url = p.getProperty('SUPABASE_URL'), chave = p.getProperty('SUPABASE_KEY'), segredo = p.getProperty('SEGREDO');
  if (!url || !chave || !segredo) throw new Error('Falta configurar: menu Vulp Jus > Configurar.');
  const resp = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/custas_planilha', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: chave },
    payload: JSON.stringify({ segredo, linhas }),
  });
  const corpo = resp.getContentText();
  if (resp.getResponseCode() >= 300) throw new Error('O Vulp Jus recusou a sincronização (' + resp.getResponseCode() + '): ' + corpo.slice(0, 300));
  return JSON.parse(corpo);
}

function resumo(r) {
  if (!r || r.pulou) return 'Outra sincronização estava rodando. Tente de novo em instantes.';
  const sem = r.sem_processo || [];
  let t = `${r.linhas} linhas lidas · ${r.criadas} custas novas · ${r.atualizadas} atualizadas.`;
  if (sem.length) t += `\n\n${sem.length} linha(s) sem processo no sistema (corrija o número na planilha ou ligue o processo no Vulp Jus):\n` +
    sem.slice(0, 12).map(s => `• ${s.numero || 'sem número'} · ${s.parte || ''} · R$ ${s.valor} (${s.motivo})`).join('\n') + (sem.length > 12 ? '\n…' : '');
  return t;
}

// ---------- utilidades ----------
function normalizar(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[º°ª]/g, 'o').toLowerCase().replace(/\s+/g, ' ').trim(); }
function texto(v) { return v instanceof Date ? data(v) : String(v == null ? '' : v).trim(); }
function valor(v) { return typeof v === 'number' ? String(v) : String(v || '').trim(); }
function data(v) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, 'America/Sao_Paulo', 'yyyy-MM-dd');
  const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
}
