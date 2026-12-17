/**
 * Vulp Jus · sincronização da planilha "Controle de Custas" com o sistema.
 *
 * Onde fica: na própria planilha, em Extensões > Apps Script, num ARQUIVO SEPARADO chamado "VulpJus"
 * (passo a passo em docs/CUSTAS-PLANILHA.md). Não substitui nem mexe na automação que a planilha já tem
 * (automatizarCustas: copia o formulário para a Gestão, acha o comprovante no Drive, marca Pago e manda e-mail).
 *
 * O que faz:
 *   - manda para o Vulp Jus as linhas das abas "Respostas ao formulário 2" e "Gestão de Custas";
 *   - roda quando o formulário é enviado, quando alguém edita a planilha e, por garantia, a cada 15 minutos
 *     (pega também o "Pago" que a automação da planilha marca sozinha);
 *   - cria a coluna "ID Vulp Jus" (escondida) em cada aba, DEPOIS das colunas que a automação usa
 *     (na Gestão, depois da M: L é o e-mail do solicitante e M, o aviso de e-mail enviado).
 * O que NÃO faz: não muda nada que o financeiro ou a automação preencheram. A planilha continua sendo a dona do status.
 *
 * Convivência com outros scripts do mesmo projeto: tudo aqui começa com "vj" ou fica dentro de VJ_,
 * não há onOpen (o menu é um gatilho próprio) e só os gatilhos do Vulp Jus são trocados.
 */

const VJ_ = (() => {
  const ABAS = { formulario: 'Respostas ao formulário 2', gestao: 'Gestão de Custas' };
  const COL_ID = 'ID Vulp Jus';
  // Colunas que a automação da planilha já usa (o ID fica depois delas): formulário até J, Gestão até M.
  const ULTIMA_COL_USADA = { formulario: 10, gestao: 13 };
  // Gatilhos deste script (só estes são trocados no Configurar).
  const GATILHOS = ['vjMenu', 'vjAoEnviarFormulario', 'vjAoEditar', 'vjSincronizarTudo'];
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

  function normalizar(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[º°ª]/g, 'o').toLowerCase().replace(/\s+/g, ' ').trim(); }
  function data(v) {
    if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, 'America/Sao_Paulo', 'yyyy-MM-dd');
    const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
  }
  function texto(v) { return v instanceof Date ? data(v) : String(v == null ? '' : v).trim(); }
  function valor(v) { return typeof v === 'number' ? String(v) : String(v || '').trim(); }

  function lerAba(sh, aba) {
    const ultCol = sh.getLastColumn(), ultLin = sh.getLastRow();
    if (ultLin < 2) return [];
    const cab = sh.getRange(1, 1, 1, ultCol).getValues()[0].map(normalizar);
    // coluna do ID: acha pelo nome ou cria depois de tudo o que já é usado, escondida
    let colId = cab.indexOf(normalizar(COL_ID)) + 1;
    if (!colId) {
      colId = Math.max(ultCol, ULTIMA_COL_USADA[aba]) + 1;
      if (colId > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), colId - sh.getMaxColumns());
      sh.getRange(1, colId).setValue(COL_ID).setNote('Código do Vulp Jus. Não apague nem edite: é o que liga esta linha ao sistema.');
      sh.hideColumns(colId);
    }
    const larg = Math.max(ultCol, colId);
    const dados = sh.getRange(2, 1, ultLin - 1, larg).getValues();
    const idx = {};
    for (const [campo, nomes] of Object.entries(CAMPOS[aba])) {
      idx[campo] = cab.findIndex((h, i) => i + 1 !== colId && nomes.some(n => h.startsWith(n)));
    }
    const prefixo = aba === 'formulario' ? 'F-' : 'G-';
    const vistos = new Set();
    const ids = []; let mudouId = false;
    const out = [];
    dados.forEach(row => {
      const pega = c => (idx[c] >= 0 ? row[idx[c]] : '');
      const vazia = !texto(pega('valor')) && !texto(pega('numero')) && !texto(pega('parte'));
      let id = texto(row[colId - 1]);
      // ID só no formato do Vulp Jus; qualquer outra coisa na coluna (linha nova, copiada, texto colado) ganha um novo
      if (!vazia && (!/^[FG]-[0-9a-f-]{8,}$/i.test(id) || vistos.has(id))) { id = prefixo + Utilities.getUuid().slice(0, 13); mudouId = true; }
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
    const url = p.getProperty('VJ_SUPABASE_URL'), chave = p.getProperty('VJ_SUPABASE_KEY'), segredo = p.getProperty('VJ_SEGREDO');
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

  function sincronizar() {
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
      PropertiesService.getScriptProperties().setProperty('VJ_ULTIMA', JSON.stringify(r).slice(0, 8000));
      return r;
    } finally {
      lock.releaseLock();
    }
  }

  function resumo(r) {
    if (!r || r.pulou) return 'Outra sincronização estava rodando. Tente de novo em instantes.';
    const sem = r.sem_processo || [];
    let t = `${r.linhas} linhas lidas · ${r.criadas} custas novas · ${r.atualizadas} atualizadas.`;
    if (sem.length) t += `\n\n${sem.length} linha(s) sem processo no sistema (corrija o número na planilha ou ligue o processo no Vulp Jus):\n` +
      sem.slice(0, 12).map(s => `• ${s.numero || 'sem número'} · ${s.parte || ''} · R$ ${s.valor} (${s.motivo})`).join('\n') + (sem.length > 12 ? '\n…' : '');
    return t;
  }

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
    perguntar('Endereço do Supabase', 'Ex.: https://abcdefgh.supabase.co', 'VJ_SUPABASE_URL');
    perguntar('Chave publicável do Supabase', 'Começa com sb_publishable_ (a mesma do app/config.js).', 'VJ_SUPABASE_KEY');
    perguntar('Segredo da planilha', 'O valor guardado no cofre do Supabase como planilha_custas_segredo.', 'VJ_SEGREDO');

    // Troca só os gatilhos do Vulp Jus. Os da automação da planilha (automatizarCustas etc.) ficam como estão.
    const ss = SpreadsheetApp.getActive();
    ScriptApp.getProjectTriggers().filter(t => GATILHOS.includes(t.getHandlerFunction())).forEach(t => ScriptApp.deleteTrigger(t));
    ScriptApp.newTrigger('vjMenu').forSpreadsheet(ss).onOpen().create();
    ScriptApp.newTrigger('vjAoEnviarFormulario').forSpreadsheet(ss).onFormSubmit().create();
    ScriptApp.newTrigger('vjAoEditar').forSpreadsheet(ss).onEdit().create();
    ScriptApp.newTrigger('vjSincronizarTudo').timeBased().everyMinutes(15).create();
    vjMenu();

    const r = sincronizar();
    ui.alert('Vulp Jus', 'Pronto. A planilha agora atualiza o sistema sozinha.\n\n' + resumo(r), ui.ButtonSet.OK);
  }

  return { ABAS, sincronizar, resumo, configurar, lerAba };
})();

// ---------- funções chamadas pelo menu e pelos gatilhos ----------
function vjMenu() {
  SpreadsheetApp.getUi().createMenu('Vulp Jus')
    .addItem('Sincronizar agora', 'vjSincronizarAgora')
    .addItem('Ver última sincronização', 'vjVerUltima')
    .addSeparator()
    .addItem('Configurar (uma vez)', 'vjConfigurar')
    .addToUi();
}
function vjConfigurar() { VJ_.configurar(); }
function vjSincronizarTudo() { return VJ_.sincronizar(); }
// O formulário é enviado antes de a automação copiar a linha para a Gestão: espera um pouco para pegar as duas.
function vjAoEnviarFormulario() { Utilities.sleep(15000); VJ_.sincronizar(); }
function vjAoEditar(e) {
  const aba = e && e.range && e.range.getSheet().getName();
  if (aba === VJ_.ABAS.gestao || aba === VJ_.ABAS.formulario) VJ_.sincronizar();
}
function vjSincronizarAgora() {
  const r = VJ_.sincronizar();
  SpreadsheetApp.getUi().alert('Vulp Jus', VJ_.resumo(r), SpreadsheetApp.getUi().ButtonSet.OK);
}
function vjVerUltima() {
  const u = PropertiesService.getScriptProperties().getProperty('VJ_ULTIMA');
  SpreadsheetApp.getUi().alert('Vulp Jus', u ? VJ_.resumo(JSON.parse(u)) : 'Ainda não sincronizou.', SpreadsheetApp.getUi().ButtonSet.OK);
}
