// Vulp Jus: app web ligado ao Supabase.
// Login por código no e-mail + autenticador (TOTP). Quem decide o que cada um vê é o banco (RLS), não esta tela:
// a tela só esconde botões que o papel não pode usar.
'use strict';
(() => {
const CFG = window.VULP_JUS || {};
const root = document.getElementById('root');
if (!window.supabase || !CFG.supabaseUrl || !CFG.supabaseKey || CFG.supabaseKey.startsWith('COLE_')) {
  root.innerHTML = '<div class="load">Configuração incompleta: preencha <b>app/config.js</b> com o endereço do Supabase e a chave publicável.</div>';
  return;
}
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });

// ---------- utilidades ----------
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const br = d => { if (!d) return ''; const s = String(d).slice(0, 10).split('-'); return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : esc(d); };
const brh = d => d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '';
const brl = v => v == null ? '' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const num = v => Number(v || 0).toLocaleString('pt-BR');
const hojeISO = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })).toISOString().slice(0, 10);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
let toastT;
function toast(msg, erro = false) { const t = $('#toast'); t.textContent = msg; t.className = 'on' + (erro ? ' er' : ''); clearTimeout(toastT); toastT = setTimeout(() => (t.className = ''), 3500); }
const falha = (e, onde = '') => { console.error(onde, e); toast((onde ? onde + ': ' : '') + (e?.message || 'algo deu errado'), true); };
const vazio = (t, s = '') => `<div class="vazio"><b>${esc(t)}</b>${esc(s)}</div>`;
const LOGO = `<svg width="38" height="38" viewBox="0 0 38 38" aria-hidden="true"><defs><clipPath id="lg"><rect width="38" height="38" rx="11"/></clipPath></defs><rect width="38" height="38" rx="11" fill="#07384d"/><g clip-path="url(#lg)" fill="none" stroke="#0e4d68" stroke-width="3"><path d="M0 26a12 12 0 0 1 12 12"/><path d="M0 18a20 20 0 0 1 20 20"/></g><rect x="17.6" y="8" width="2.8" height="20" rx="1.4" fill="#5adce8"/><rect x="8" y="11" width="22" height="2.6" rx="1.3" fill="#5adce8"/><circle cx="19" cy="8.6" r="2.4" fill="#5adce8"/><path d="M6.4 21.5h8.2a4.1 4.1 0 0 1-8.2 0z" fill="#5adce8"/><path d="M23.4 21.5h8.2a4.1 4.1 0 0 1-8.2 0z" fill="#5adce8"/><path d="M10.5 13.4 6.9 21.3M10.5 13.4l3.6 7.9M27.5 13.4l-3.6 7.9M27.5 13.4l3.6 7.9" stroke="#5adce8" stroke-width="1.1"/><rect x="12" y="28" width="14" height="3.6" rx="1.8" fill="#dceb15"/></svg>`;
const POLO = { ativo: 'Vulp autora', passivo: 'Vulp ré', revisar: 'Revisar polo' };
const PROG = { provavel: 'Provável', possivel: 'Possível', remoto: 'Remoto' };
const PAPEL = { admin: 'Administrador', juridico: 'Jurídico', diretoria: 'Diretoria', financeiro: 'Financeiro', leitura: 'Consulta', escritorio: 'Escritório' };

// ---------- calendário (prazos em dias úteis, CPC) ----------
let FERIADOS = null;
async function feriados() {
  if (FERIADOS) return FERIADOS;
  const { data } = await sb.from('feriados').select('data').eq('abrangencia', 'nacional');
  FERIADOS = new Set((data || []).map(f => f.data));
  return FERIADOS;
}
const addDia = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const recesso = iso => { const md = iso.slice(5); return md >= '12-20' || md <= '01-20'; };
function util(iso, fer) { const w = new Date(iso + 'T12:00:00Z').getUTCDay(); return w !== 0 && w !== 6 && !fer.has(iso) && !recesso(iso); }
function proxUtil(iso, fer) { let d = addDia(iso, 1); while (!util(d, fer)) d = addDia(d, 1); return d; }
/** disponibilização → publicação (próximo dia útil) → contagem a partir do dia útil seguinte */
function vencimento(disponibilizada, dias, contagem, fer) {
  const publicada = proxUtil(disponibilizada, fer);
  if (contagem === 'corridos') { let v = addDia(publicada, dias); while (!util(v, fer)) v = addDia(v, 1); return v; }
  let d = publicada; for (let i = 0; i < dias; i++) d = proxUtil(d, fer);
  return d;
}
function diasUteisAte(alvo, fer) {
  const hoje = hojeISO(); if (alvo === hoje) return 0;
  let n = 0, d = hoje;
  if (alvo > hoje) { while (d < alvo) { d = addDia(d, 1); if (util(d, fer)) n++; } return n; }
  while (d > alvo) { d = addDia(d, -1); if (util(d, fer)) n--; } return n;
}

// ---------- estado ----------
const S = { perfil: null, papel: null, view: 'painel', esc: [], escMap: {}, pubTab: 'revisar', procTab: 'todos', procQ: '', procEsc: '', procPag: 0 };
const interno = () => S.papel && S.papel !== 'escritorio';
const escreve = () => ['admin', 'juridico'].includes(S.papel);
const admin = () => S.papel === 'admin';

// ---------- login ----------
const L = { etapa: 'email', email: '', erro: '', fator: null, qr: '', segredo: '' };
function telaLogin() {
  const corpo = {
    email: `<h2>Entrar</h2><p>Informe o seu e-mail. Enviaremos um código de acesso.</p>
      <form id="fl"><label class="f"><span>E-mail</span><input class="in" type="email" name="email" autocomplete="email" required value="${esc(L.email)}" autofocus></label>
      <button class="btn w" type="submit">Enviar código</button></form>`,
    codigo: `<h2>Digite o código</h2><p>Enviamos um código de 8 dígitos para <b>${esc(L.email)}</b>. Ele vale por 10 minutos.</p>
      <form id="fl"><label class="f"><span>Código</span><input class="in code" name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required autofocus></label>
      <button class="btn w" type="submit">Entrar</button></form><p style="margin-top:14px"><button class="lnk" data-a="voltar">Usar outro e-mail</button></p>`,
    cadastrar: `<h2>Cadastre o autenticador</h2><p>Primeiro acesso: abra o Google Authenticator, o Microsoft Authenticator ou similar, toque em <b>adicionar</b> e leia o QR code.</p>
      <div class="qr"><img alt="QR code do autenticador" src="${esc(L.qr)}"></div>
      <p style="margin:10px 0 4px;font-size:12px">Sem câmera? Digite este código no aplicativo:</p><code class="secret">${esc(L.segredo)}</code>
      <form id="fl" style="margin-top:16px"><label class="f"><span>Código de 6 dígitos que aparece no aplicativo</span><input class="in code" name="totp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
      <button class="btn w" type="submit">Confirmar</button></form>`,
    verificar: `<h2>Código do autenticador</h2><p>Abra o aplicativo autenticador e digite o código de 6 dígitos do Vulp Jus.</p>
      <form id="fl"><label class="f"><span>Código</span><input class="in code" name="totp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required autofocus></label>
      <button class="btn w" type="submit">Confirmar</button></form><p style="margin-top:14px"><button class="lnk" data-a="sair">Sair</button></p>`,
  }[L.etapa];
  root.innerHTML = `<div class="login"><div class="art"><div class="q1"></div><div class="q2"></div><div class="arc"></div><div class="arc2"></div>
    <h1>O contencioso da Vulp Air num lugar só.</h1><p>Publicações, prazos, processos e escritórios, atualizados todo dia.</p></div>
    <div class="form"><div class="box"><a class="logo" style="margin:0">${LOGO}<div><b>Vulp Jus</b><small>Jurídico Vulp Air</small></div></a>
    ${L.erro ? `<div class="err" role="alert">${esc(L.erro)}</div>` : ''}${corpo}</div></div></div>`;
  const f = $('#fl');
  f?.addEventListener('submit', async ev => {
    ev.preventDefault(); const b = $('button[type=submit]', f); b.disabled = true; L.erro = '';
    try { await passoLogin(Object.fromEntries(new FormData(f))); } catch (e) { L.erro = traduz(e); telaLogin(); }
  });
  $('[data-a=voltar]')?.addEventListener('click', () => { L.etapa = 'email'; L.erro = ''; telaLogin(); });
  $('[data-a=sair]')?.addEventListener('click', sair);
}
function traduz(e) {
  const m = e?.message || String(e);
  if (/restrito|convite/i.test(m)) return 'Este e-mail não tem acesso. Peça um convite ao jurídico da Vulp Air.';
  if (/expired|invalid.*otp|token/i.test(m)) return 'Código inválido ou expirado. Confira ou peça um novo.';
  if (/rate|seconds/i.test(m)) return 'Muitas tentativas em pouco tempo. Espere um minuto e tente de novo.';
  if (/Invalid TOTP|code/i.test(m)) return 'Código do autenticador incorreto. Confira o horário do celular e tente de novo.';
  return m;
}
async function passoLogin(v) {
  if (L.etapa === 'email') {
    L.email = String(v.email || '').trim().toLowerCase();
    const { error } = await sb.auth.signInWithOtp({ email: L.email, options: { shouldCreateUser: true } });
    if (error) throw error;
    L.etapa = 'codigo'; return telaLogin();
  }
  if (L.etapa === 'codigo') {
    const { error } = await sb.auth.verifyOtp({ email: L.email, token: String(v.codigo).trim(), type: 'email' });
    if (error) throw error;
    return segundoFator();
  }
  if (L.etapa === 'cadastrar' || L.etapa === 'verificar') {
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: L.fator, code: String(v.totp).trim() });
    if (error) throw error;
    return entrar();
  }
}
async function segundoFator() {
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === 'aal2') return entrar();
  const { data: fs, error } = await sb.auth.mfa.listFactors();
  if (error) throw error;
  const ok = (fs?.totp || []).find(f => f.status === 'verified');
  if (ok) { L.fator = ok.id; L.etapa = 'verificar'; L.erro = ''; return telaLogin(); }
  // limpa tentativas de cadastro anteriores que não foram concluídas
  for (const f of (fs?.all || []).filter(f => f.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id });
  const { data, error: e2 } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Vulp Jus', issuer: 'Vulp Jus' });
  if (e2) throw e2;
  L.fator = data.id; L.qr = data.totp.qr_code; L.segredo = data.totp.secret; L.etapa = 'cadastrar'; L.erro = '';
  telaLogin();
}
async function sair() { await sb.auth.signOut(); Object.assign(L, { etapa: 'email', erro: '', fator: null }); S.perfil = null; telaLogin(); }

async function entrar() {
  const { data: { user } } = await sb.auth.getUser();
  const { data: p, error } = await sb.from('perfis').select('*').eq('id', user.id).maybeSingle();
  if (error) throw error;
  if (!p) { L.erro = 'Seu acesso ainda não foi liberado. Fale com o jurídico da Vulp Air.'; await sb.auth.signOut(); L.etapa = 'email'; return telaLogin(); }
  if (!p.ativo) { L.erro = 'Seu acesso está desativado. Fale com o jurídico da Vulp Air.'; await sb.auth.signOut(); L.etapa = 'email'; return telaLogin(); }
  S.perfil = p; S.papel = p.papel;
  sb.rpc('registrar_acesso').then(() => {}, () => {});
  const { data: es } = await sb.from('escritorios').select('id,nome,tipo,contato,emails,telefones,atuacao,local,ativo').order('nome');
  S.esc = es || []; S.escMap = Object.fromEntries(S.esc.map(e => [e.id, e]));
  S.view = (location.hash.slice(1) || (interno() ? 'painel' : 'processos'));
  shell();
}

// ---------- casca ----------
function menu() {
  const itens = interno()
    ? [['Dia a dia'], ['painel', 'Painel'], ['publicacoes', 'Publicações', 'pubCt'], ['prazos', 'Prazos', 'przCt'], ['processos', 'Processos'], ['escritorios', 'Escritórios'],
       ...(admin() ? [['Gestão'], ['acessos', 'Acessos'], ['robos', 'Robôs']] : [])]
    : [['Escritório'], ['processos', 'Meus processos'], ['prazos', 'Prazos']];
  return itens.map(i => i.length === 1 ? `<small>${esc(i[0])}</small>` : `<a href="#${i[0]}" class="${S.view === i[0] ? 'on' : ''}">${esc(i[1])}${i[2] ? `<span class="ct hide" id="${i[2]}"></span>` : ''}</a>`).join('');
}
function shell() {
  root.innerHTML = `<div class="app"><aside class="side"><a class="logo" href="#painel">${LOGO}<div><b>Vulp Jus</b><small>Jurídico Vulp Air</small></div></a>
    <nav class="nav">${menu()}</nav>
    <div class="me"><b>${esc(S.perfil.nome)}</b>${esc(PAPEL[S.papel] || S.papel)}${S.papel === 'escritorio' && S.escMap[S.perfil.escritorio_id] ? ' · ' + esc(S.escMap[S.perfil.escritorio_id].nome) : ''}<br><button class="lnk" id="sair">Sair</button></div></aside>
    <main id="main"></main></div>`;
  $('#sair').addEventListener('click', sair);
  contadores(); render();
}
async function contadores() {
  if (!interno()) return;
  const [{ count: p }, { count: z }] = await Promise.all([
    sb.from('publicacoes').select('id', { count: 'exact', head: true }).eq('status', 'revisar'),
    sb.from('prazos').select('id', { count: 'exact', head: true }).eq('status', 'aberto').lte('vencimento', addDia(hojeISO(), 7)),
  ]);
  const set = (id, n) => { const el = $('#' + id); if (el) { el.textContent = n; el.classList.toggle('hide', !n); } };
  set('pubCt', p || 0); set('przCt', z || 0);
}
window.addEventListener('hashchange', () => { if (!S.perfil) return; S.view = location.hash.slice(1) || 'painel'; $$('.nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + S.view)); render(); });
const VIEWS = {};
async function render() {
  const m = $('#main'); if (!m) return;
  const v = VIEWS[S.view] ? S.view : (interno() ? 'painel' : 'processos');
  m.innerHTML = '<div class="load">Carregando…</div>';
  try { await VIEWS[v](m); } catch (e) { m.innerHTML = vazio('Não foi possível carregar esta tela.', ' ' + (e?.message || '')); console.error(e); }
}
const topo = (t, s = '', dir = '') => `<div class="top"><div><h1>${esc(t)}</h1>${s ? `<p>${s}</p>` : ''}</div><div>${dir}</div></div>`;
const tagPolo = p => `<span class="tag ${p === 'passivo' ? 'dk' : p === 'revisar' ? 'wa' : ''}">${esc(POLO[p] || p)}</span>`;
function tagPrazo(venc, fer) { const d = diasUteisAte(venc, fer); return d < 0 ? '<span class="tag er">Vencido</span>' : d === 0 ? '<span class="tag er">Hoje</span>' : d <= 2 ? `<span class="tag wa">${d} d.u.</span>` : `<span class="tag">${d} d.u.</span>`; }

// ---------- painel ----------
VIEWS.painel = async m => {
  const fer = await feriados();
  const [pa, prz, pubs, { count: nProc }, rob] = await Promise.all([
    sb.from('v_painel').select('*').maybeSingle(),
    sb.from('prazos').select('id,descricao,vencimento,processo_id,processos(numero_cnj,parte_contraria)').eq('status', 'aberto').order('vencimento').limit(12),
    sb.from('publicacoes').select('id,disponibilizada_em,numero_cnj,tribunal_sigla,providencia,urgente,status').order('disponibilizada_em', { ascending: false }).limit(8),
    sb.from('processos').select('id', { count: 'exact', head: true }).eq('encerrado', false),
    admin() ? sb.from('v_robos').select('*') : Promise.resolve({ data: [] }),
  ]);
  const p = pa.data || {}, zs = prz.data || [];
  const venc = zs.filter(z => diasUteisAte(z.vencimento, fer) <= 0).length;
  const semana = zs.filter(z => diasUteisAte(z.vencimento, fer) <= 5).length;
  const { count: rev } = await sb.from('publicacoes').select('id', { count: 'exact', head: true }).eq('status', 'revisar');
  const robErro = (rob.data || []).filter(r => r.status === 'erro');
  m.innerHTML = `<div class="hero"><div class="q"></div><div class="b"></div><h1>Olá, ${esc(S.perfil.nome.split(' ')[0])}.</h1>
    <p>${venc ? `<b>${venc}</b> prazo(s) vencido(s) ou para hoje. ` : ''}${semana} prazo(s) nos próximos 5 dias úteis · ${rev || 0} publicação(ões) para revisar.</p></div>
    <div class="kpis">
      <div class="kpi ${venc ? 'al' : ''}"><small>Prazos até 5 dias úteis</small><b>${semana}</b><span>${venc} vencido(s) ou hoje</span></div>
      <div class="kpi ${rev ? 'al' : ''}"><small>Publicações a revisar</small><b>${num(rev)}</b><span><a href="#publicacoes">abrir caixa</a></span></div>
      <div class="kpi"><small>Processos ativos</small><b>${num(nProc)}</b><span>${num(p.qtd_polo_revisar)} com polo a revisar</span></div>
      <div class="kpi"><small>Contingência provável</small><b>${brl(p.provavel)}</b><span>possível ${brl(p.possivel)}</span></div>
      <div class="kpi"><small>Remoto</small><b>${brl(p.remoto)}</b><span>${num(p.qtd_sem_prognostico)} sem prognóstico</span></div>
      <div class="kpi"><small>A recuperar</small><b>${brl(p.a_recuperar_vulp)}</b><span>cessão: ${brl(p.a_recuperar_cristina)}</span></div>
    </div>
    ${robErro.length ? `<div class="err">Robô com falha: ${robErro.map(r => esc(r.job)).join(', ')}. <a href="#robos">Ver detalhes</a></div>` : ''}
    <div class="grid2">
      <div class="card"><h2>Próximos prazos</h2>${zs.length ? `<table><tbody>${zs.map(z => `<tr><td style="width:96px"><b>${br(z.vencimento)}</b><br>${tagPrazo(z.vencimento, fer)}</td>
        <td><button class="lnk cnj" data-proc="${esc(z.processo_id)}">${esc(z.processos?.numero_cnj)}</button><span class="sub ell">${esc(z.processos?.parte_contraria)}</span></td><td>${esc(z.descricao)}</td></tr>`).join('')}</tbody></table>` : vazio('Nenhum prazo aberto.')}</div>
      <div class="card"><h2>Últimas publicações</h2>${(pubs.data || []).length ? `<table><tbody>${pubs.data.map(x => `<tr><td style="width:96px">${br(x.disponibilizada_em)}</td>
        <td><span class="cnj">${esc(x.numero_cnj)}</span><span class="sub">${esc(x.tribunal_sigla)}</span></td><td>${esc(x.providencia || '')} ${x.urgente ? '<span class="tag er">Urgente</span>' : ''} ${x.status === 'revisar' ? '<span class="tag lm">Revisar</span>' : ''}</td></tr>`).join('')}</tbody></table>` : vazio('Nenhuma publicação capturada ainda.', ' O robô do DJEN roda nos dias úteis às 6h e às 13h.')}</div>
    </div>`;
  ligarProc(m);
};

// ---------- publicações ----------
VIEWS.publicacoes = async m => {
  const tabs = [['revisar', 'A revisar'], ['confirmada', 'Com prazo'], ['sem_prazo', 'Sem prazo'], ['descartada', 'Descartadas']];
  const { data, error } = await sb.from('publicacoes').select('*, processos(id,numero_cnj,parte_contraria)').eq('status', S.pubTab).order('disponibilizada_em', { ascending: false }).limit(100);
  if (error) throw error;
  m.innerHTML = topo('Publicações', 'Capturadas do DJEN e lidas pela IA. Confira, crie o prazo ou descarte.')
    + `<div class="bar"><div class="tabs">${tabs.map(([k, t]) => `<button data-tab="${k}" class="${S.pubTab === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>`
    + ((data || []).length ? data.map(x => `<div class="pub ${x.urgente ? 'ur' : ''}" data-id="${esc(x.id)}"><div class="h"><div>
        <button class="lnk cnj" data-proc="${esc(x.processo_id || '')}">${esc(x.numero_cnj || 'Sem número')}</button> <span class="sub" style="display:inline">${esc(x.tribunal_sigla || '')} · ${esc(x.orgao || '')}</span>
        <span class="sub">Disponibilizada em ${br(x.disponibilizada_em)} · ${esc(x.tipo_comunicacao || '')}${x.processos?.parte_contraria ? ' · ' + esc(x.processos.parte_contraria) : ''}</span></div>
        <div>${x.urgente ? '<span class="tag er">Urgente</span> ' : ''}${x.conferir ? `<span class="tag wa" title="${esc(x.motivo_conferir || '')}">Conferir</span>` : ''}</div></div>
        ${x.resumo || x.providencia ? `<div class="ia"><b>Leitura:</b> ${esc(x.resumo || '')}${x.providencia ? `<br><b>Providência:</b> ${esc(x.providencia)}` : ''}${x.prazo_dias ? ` · <b>${x.prazo_dias} dias ${x.contagem === 'corridos' ? 'corridos' : 'úteis'}</b>` : ''}</div>` : ''}
        <div class="tx">${esc(x.texto)}</div><div class="ac"><button class="btn t sm" data-a="ler">Ver texto inteiro</button>${x.link ? `<a class="btn t sm" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">Abrir no DJEN</a>` : ''}
        ${escreve() && x.status === 'revisar' ? `<span style="flex:1"></span><button class="btn sm" data-a="prazo">Criar prazo</button><button class="btn s sm" data-a="sem">Sem prazo</button><button class="btn t sm" data-a="desc">Descartar</button>` : ''}</div></div>`).join('')
      : vazio(S.pubTab === 'revisar' ? 'Nada para revisar.' : 'Nenhuma publicação aqui.'));
  $$('[data-tab]', m).forEach(b => b.addEventListener('click', () => { S.pubTab = b.dataset.tab; render(); }));
  ligarProc(m);
  $$('.pub', m).forEach(el => {
    const x = data.find(d => d.id === el.dataset.id);
    $('[data-a=ler]', el).addEventListener('click', e => { const t = $('.tx', el); t.classList.toggle('open'); e.target.textContent = t.classList.contains('open') ? 'Recolher' : 'Ver texto inteiro'; });
    $('[data-a=prazo]', el)?.addEventListener('click', () => criarPrazoDaPub(x));
    $('[data-a=sem]', el)?.addEventListener('click', () => mudaPub(x.id, 'sem_prazo'));
    $('[data-a=desc]', el)?.addEventListener('click', () => mudaPub(x.id, 'descartada'));
  });
};
async function mudaPub(id, status) {
  const { error } = await sb.from('publicacoes').update({ status, revisada_por: S.perfil.id, revisada_em: new Date().toISOString() }).eq('id', id);
  if (error) return falha(error, 'Não salvou');
  toast(status === 'sem_prazo' ? 'Marcada como sem prazo' : 'Descartada'); contadores(); render();
}
async function criarPrazoDaPub(x) {
  if (!x.processo_id) return toast('Esta publicação não está ligada a um processo.', true);
  const fer = await feriados();
  const sug = x.prazo_dias ? vencimento(x.disponibilizada_em, x.prazo_dias, x.contagem || 'uteis', fer) : '';
  modal(`<h2>Criar prazo</h2>
    <p class="sub" style="margin:-6px 0 12px">${esc(x.numero_cnj)} · disponibilizada em ${br(x.disponibilizada_em)}${x.prazo_dias ? ` · ${x.prazo_dias} dias ${x.contagem === 'corridos' ? 'corridos' : 'úteis'}` : ''}</p>
    <label class="f"><span>Providência</span><input class="in" name="descricao" required value="${esc(x.providencia || '')}"></label>
    <label class="f"><span>Vencimento</span><input class="in" type="date" name="vencimento" required value="${esc(sug)}"></label>
    ${sug ? '<p class="sub" style="margin:-8px 0 12px">Sugestão calculada: publicação no dia útil seguinte à disponibilização, contagem a partir do próximo dia útil, sem fins de semana, feriados nacionais e recesso. Confira feriados locais.</p>' : ''}
    <label class="f"><span>Responsável</span><select class="in" name="escritorio_id"><option value="">Jurídico interno</option>${S.esc.map(e => `<option value="${esc(e.id)}">${esc(e.nome)}</option>`).join('')}</select></label>`,
    async v => {
      const { error } = await sb.from('prazos').insert({ processo_id: x.processo_id, publicacao_id: x.id, descricao: v.descricao, vencimento: v.vencimento,
        disponibilizada_em: x.disponibilizada_em, dias: x.prazo_dias, contagem: x.contagem || 'uteis', escritorio_id: v.escritorio_id || null, criado_por: S.perfil.id });
      if (error) throw error;
      const { error: e2 } = await sb.from('publicacoes').update({ status: 'confirmada', revisada_por: S.perfil.id, revisada_em: new Date().toISOString() }).eq('id', x.id);
      if (e2) throw e2;
      toast('Prazo criado'); contadores(); render();
    }, 'Criar prazo');
}

// ---------- prazos ----------
VIEWS.prazos = async m => {
  const fer = await feriados();
  const { data, error } = await sb.from('prazos').select('id,descricao,vencimento,status,escritorio_id,processo_id,processos(numero_cnj,parte_contraria)').eq('status', 'aberto').order('vencimento').limit(300);
  if (error) throw error;
  m.innerHTML = topo('Prazos', 'Prazos abertos, do mais urgente para o mais distante.')
    + `<div class="card" style="padding:4px 8px">${(data || []).length ? `<table><thead><tr><th>Vencimento</th><th>Processo</th><th>Providência</th><th>Responsável</th><th></th></tr></thead><tbody>
      ${data.map(z => `<tr><td><b>${br(z.vencimento)}</b><br>${tagPrazo(z.vencimento, fer)}</td>
        <td><button class="lnk cnj" data-proc="${esc(z.processo_id)}">${esc(z.processos?.numero_cnj)}</button><span class="sub ell">${esc(z.processos?.parte_contraria)}</span></td>
        <td>${esc(z.descricao)}</td><td>${esc(S.escMap[z.escritorio_id]?.nome || 'Jurídico interno')}</td>
        <td class="n">${escreve() ? `<button class="btn s sm" data-cumprir="${esc(z.id)}">Cumprido</button>` : ''}</td></tr>`).join('')}</tbody></table>` : vazio('Nenhum prazo aberto.', ' Os prazos nascem das publicações confirmadas ou são criados na ficha do processo.')}</div>`;
  ligarProc(m);
  $$('[data-cumprir]', m).forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    const { error } = await sb.from('prazos').update({ status: 'cumprido', cumprido_em: new Date().toISOString(), cumprido_por: S.perfil.id }).eq('id', b.dataset.cumprir);
    if (error) { b.disabled = false; return falha(error, 'Não salvou'); }
    toast('Prazo cumprido'); contadores(); render();
  }));
};

// ---------- processos ----------
VIEWS.processos = async m => {
  const POR = 50;
  const tabs = [['todos', 'Todos'], ['passivo', 'Vulp ré'], ['ativo', 'Vulp autora'], ['revisar', 'Polo a revisar']];
  let qy;
  if (interno()) {
    qy = sb.from('processos').select('id,numero_cnj,incidente,parte_contraria,acao,polo,titular,tribunal_sigla,valor_atualizado,prognostico,ultimo_andamento_em,ultimo_andamento,escritorio_id', { count: 'exact' }).eq('encerrado', false);
    if (S.procTab !== 'todos') qy = qy.eq('polo', S.procTab);
    if (S.procEsc) qy = S.procEsc === 'interno' ? qy.is('escritorio_id', null) : qy.eq('escritorio_id', S.procEsc);
  } else {
    qy = sb.from('v_escritorio_processos').select('*', { count: 'exact' });
  }
  const q = S.procQ.replace(/[,()%*\\]/g, ' ').trim();
  if (q) qy = qy.or(`numero_cnj.ilike.*${q}*,parte_contraria.ilike.*${q}*`);
  const { data, count, error } = await qy.order('ultimo_andamento_em', { ascending: false, nullsFirst: false }).range(S.procPag * POR, S.procPag * POR + POR - 1);
  if (error) throw error;
  const ult = Math.max(0, Math.ceil((count || 0) / POR) - 1);
  m.innerHTML = topo(interno() ? 'Processos' : 'Meus processos', `${num(count)} processo(s)`)
    + `<div class="bar"><input class="in" id="pq" type="search" placeholder="Buscar por número ou parte contrária" value="${esc(S.procQ)}">
      ${interno() ? `<div class="tabs">${tabs.map(([k, t]) => `<button data-tab="${k}" class="${S.procTab === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      <select class="in" id="pe" style="max-width:260px;min-width:0"><option value="">Todos os responsáveis</option>${S.esc.map(e => `<option value="${esc(e.id)}" ${S.procEsc === e.id ? 'selected' : ''}>${esc(e.nome)}</option>`).join('')}</select>` : ''}</div>
    <div class="card" style="padding:4px 8px">${(data || []).length ? `<table><thead><tr><th>Processo</th><th>Ação</th>${interno() ? '<th>Polo</th><th class="n">Valor atualizado</th><th>Responsável</th>' : ''}<th>Último andamento</th></tr></thead><tbody>
      ${data.map(p => `<tr><td><button class="lnk cnj" data-proc="${esc(p.id)}">${esc(p.numero_cnj)}</button>${p.incidente ? ` <span class="tag">${esc(p.incidente)}</span>` : ''}<span class="sub ell">${esc(p.parte_contraria)}</span></td>
        <td><span class="ell" style="display:block;max-width:220px">${esc(p.acao || p.classe || '')}</span><span class="sub">${esc(p.tribunal_sigla || '')}</span></td>
        ${interno() ? `<td>${tagPolo(p.polo)}${p.titular === 'cristina' ? ' <span class="tag lm">Cessão</span>' : ''}${p.prognostico ? `<span class="sub">${esc(PROG[p.prognostico])}</span>` : ''}</td>
        <td class="n">${brl(p.valor_atualizado)}</td><td><span class="ell" style="display:block;max-width:180px">${esc(S.escMap[p.escritorio_id]?.nome || '')}</span></td>` : ''}
        <td>${p.ultimo_andamento_em ? `${br(p.ultimo_andamento_em)}<span class="sub ell" style="max-width:240px">${esc(p.ultimo_andamento)}</span>` : '<span class="sub">Ainda sem andamentos</span>'}</td></tr>`).join('')}</tbody></table>` : vazio('Nenhum processo encontrado.')}
      <div class="pag">Página ${S.procPag + 1} de ${ult + 1} <button class="btn s sm" id="pa" ${S.procPag ? '' : 'disabled'}>Anterior</button><button class="btn s sm" id="pp" ${S.procPag < ult ? '' : 'disabled'}>Próxima</button></div></div>`;
  let t; $('#pq', m).addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { S.procQ = e.target.value; S.procPag = 0; render().then(() => { const i = $('#pq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 350); });
  $$('[data-tab]', m).forEach(b => b.addEventListener('click', () => { S.procTab = b.dataset.tab; S.procPag = 0; render(); }));
  $('#pe', m)?.addEventListener('change', e => { S.procEsc = e.target.value; S.procPag = 0; render(); });
  $('#pa', m).addEventListener('click', () => { S.procPag--; render(); });
  $('#pp', m).addEventListener('click', () => { S.procPag++; render(); });
  ligarProc(m);
};

// ---------- ficha do processo ----------
function ligarProc(m) { $$('[data-proc]', m).forEach(b => b.addEventListener('click', () => b.dataset.proc && ficha(b.dataset.proc))); }
async function ficha(id) {
  fechar();
  const vel = document.createElement('div'); vel.className = 'vel'; const d = document.createElement('div'); d.className = 'drw'; d.setAttribute('role', 'dialog');
  d.innerHTML = '<div class="load">Carregando…</div>'; document.body.append(vel, d); vel.addEventListener('click', fechar);
  try {
    const fer = await feriados();
    const fonte = interno() ? 'processos' : 'v_escritorio_processos';
    const [{ data: p, error }, { data: ands }, { data: pubs }, { data: przs }] = await Promise.all([
      sb.from(fonte).select('*').eq('id', id).maybeSingle(),
      sb.from('andamentos').select('ocorrido_em,nome,complemento').eq('processo_id', id).order('ocorrido_em', { ascending: false }).limit(150),
      interno() ? sb.from('publicacoes').select('id,disponibilizada_em,providencia,resumo,status').eq('processo_id', id).order('disponibilizada_em', { ascending: false }).limit(30) : Promise.resolve({ data: [] }),
      sb.from('prazos').select('id,descricao,vencimento,status').eq('processo_id', id).order('vencimento', { ascending: false }).limit(30),
    ]);
    if (error) throw error;
    if (!p) { d.innerHTML = vazio('Processo não encontrado ou sem acesso.'); return; }
    const ed = escreve();
    const sel = (nome, atual, ops) => `<select class="in" name="${nome}" ${ed ? '' : 'disabled'}>${ops.map(([v, t]) => `<option value="${esc(v)}" ${String(atual ?? '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    d.innerHTML = `<div class="hd"><button class="btn t x" aria-label="Fechar">✕</button><span class="sub" style="color:#bfe9ef">${esc(p.tribunal_sigla || '')}${p.vara ? ' · ' + esc(p.vara) : ''}</span>
      <h2 style="font-size:20px;margin-top:2px">${esc(p.numero_cnj)}${p.incidente ? ' · ' + esc(p.incidente) : ''}</h2><div style="color:#bfe9ef">${esc(p.parte_contraria || '')}</div>
      ${p.url_tribunal ? `<a class="btn sm" style="margin-top:10px" href="${esc(p.url_tribunal)}" target="_blank" rel="noopener noreferrer">Abrir no tribunal</a>` : ''}</div>
      <div class="bd">
      ${interno() ? `<div class="card sec"><h2>Classificação</h2><form id="fc">
        <div class="grid2"><label class="f"><span>Polo</span>${sel('polo', p.polo, [['ativo', 'Vulp autora'], ['passivo', 'Vulp ré'], ['revisar', 'Revisar']])}</label>
        <label class="f"><span>Responsável</span>${sel('escritorio_id', p.escritorio_id, [['', 'Sem responsável'], ...S.esc.map(e => [e.id, e.nome])])}</label>
        <label class="f"><span>Prognóstico de perda (Vulp ré)</span>${sel('prognostico', p.prognostico, [['', 'Sem prognóstico'], ['provavel', 'Provável'], ['possivel', 'Possível'], ['remoto', 'Remoto']])}</label>
        <label class="f"><span>Chance de recuperação (Vulp autora)</span>${sel('chance_recuperacao', p.chance_recuperacao, [['', 'Sem classificação'], ['provavel', 'Provável'], ['possivel', 'Possível'], ['remoto', 'Remota']])}</label></div>
        <label class="f"><span>Anotação interna</span><textarea class="in" name="nota" ${ed ? '' : 'disabled'}>${esc(p.nota || '')}</textarea></label>
        ${ed ? '<button class="btn" type="submit">Salvar</button>' : ''}${p.prognostico_por_regra ? ' <span class="sub" style="display:inline">Prognóstico "remoto" definido pela regra de idade.</span>' : ''}</form></div>
      <div class="card sec"><h2>Valores</h2><dl class="dl">
        <dt>Titular do crédito</dt><dd>${p.titular === 'cristina' ? 'Cristina (cessão). O risco de condenação continua com a Vulp Air.' : 'Vulp Air'}</dd>
        <dt>Valor da causa</dt><dd>${brl(p.valor_causa)}</dd><dt>Valor envolvido</dt><dd>${brl(p.valor_envolvido)}</dd>
        <dt>Condenação</dt><dd>${brl(p.valor_condenacao)}</dd><dt>Valor atualizado</dt><dd><b>${brl(p.valor_atualizado)}</b> ${p.indice ? `<span class="sub" style="display:inline">(${esc(p.indice)}${p.data_base ? ' desde ' + br(p.data_base) : ''})</span>` : ''}</dd>
        <dt>Ação</dt><dd>${esc(p.acao || '')}</dd><dt>Distribuído em</dt><dd>${br(p.distribuido_em)}</dd></dl></div>` : ''}
      <div class="card sec"><div style="display:flex;justify-content:space-between;align-items:center"><h2>Prazos</h2>${ed ? '<button class="btn s sm" id="np">Novo prazo</button>' : ''}</div>
        ${(przs || []).length ? `<table><tbody>${przs.map(z => `<tr><td style="width:110px">${br(z.vencimento)}</td><td>${esc(z.descricao)}</td><td>${z.status === 'aberto' ? tagPrazo(z.vencimento, fer) : `<span class="tag ok">${esc(z.status)}</span>`}</td></tr>`).join('')}</tbody></table>` : vazio('Nenhum prazo.')}</div>
      ${interno() ? `<div class="card sec"><h2>Publicações</h2>${(pubs || []).length ? `<table><tbody>${pubs.map(x => `<tr><td style="width:110px">${br(x.disponibilizada_em)}</td><td>${esc(x.providencia || x.resumo || '')}</td><td><span class="tag">${esc(x.status)}</span></td></tr>`).join('')}</tbody></table>` : vazio('Nenhuma publicação capturada.')}</div>` : ''}
      <div class="card sec"><h2>Andamentos <span class="sub" style="display:inline;font-weight:400">(DataJud)</span></h2>${(ands || []).length ? `<ul class="tl">${ands.map(a => `<li><small>${brh(a.ocorrido_em)}</small>${esc(a.nome)}${a.complemento ? ` <span class="sub" style="display:inline">· ${esc(a.complemento)}</span>` : ''}</li>`).join('')}</ul>` : vazio('Ainda sem andamentos.', ' O robô do DataJud passa por todos os processos ao longo do dia.')}</div>
      </div>`;
    $('.x', d).addEventListener('click', fechar);
    $('#fc', d)?.addEventListener('submit', async ev => {
      ev.preventDefault(); const v = Object.fromEntries(new FormData(ev.target));
      const patch = { polo: v.polo, escritorio_id: v.escritorio_id || null, prognostico: v.prognostico || null, chance_recuperacao: v.chance_recuperacao || null, nota: v.nota || null };
      if (patch.prognostico !== (p.prognostico || null)) patch.prognostico_por_regra = false;
      const { error: e } = await sb.from('processos').update(patch).eq('id', id);
      if (e) return falha(e, 'Não salvou'); toast('Salvo'); Object.assign(p, patch); if (S.view === 'processos') render();
    });
    $('#np', d)?.addEventListener('click', () => modal(`<h2>Novo prazo</h2><label class="f"><span>Providência</span><input class="in" name="descricao" required></label>
      <label class="f"><span>Vencimento</span><input class="in" type="date" name="vencimento" required></label>
      <label class="f"><span>Responsável</span><select class="in" name="escritorio_id"><option value="">Jurídico interno</option>${S.esc.map(e => `<option value="${esc(e.id)}" ${p.escritorio_id === e.id ? 'selected' : ''}>${esc(e.nome)}</option>`).join('')}</select></label>`,
      async v => { const { error: e } = await sb.from('prazos').insert({ processo_id: id, descricao: v.descricao, vencimento: v.vencimento, escritorio_id: v.escritorio_id || null, criado_por: S.perfil.id }); if (e) throw e; toast('Prazo criado'); contadores(); ficha(id); }, 'Criar prazo'));
  } catch (e) { d.innerHTML = vazio('Não foi possível abrir o processo.', ' ' + (e?.message || '')); }
}
function fechar() { $$('.vel:not(.m),.drw').forEach(e => e.remove()); }
function modal(html, salvar, rotulo = 'Salvar') {
  const vel = document.createElement('div'); vel.className = 'vel m'; const md = document.createElement('form'); md.className = 'mdl'; md.setAttribute('role', 'dialog');
  md.innerHTML = html + `<div class="ac"><button type="button" class="btn s" data-x>Cancelar</button><button class="btn" type="submit">${esc(rotulo)}</button></div>`;
  document.body.append(vel, md); const sai = () => { vel.remove(); md.remove(); };
  vel.addEventListener('click', sai); $('[data-x]', md).addEventListener('click', sai);
  md.addEventListener('submit', async ev => { ev.preventDefault(); const b = $('button[type=submit]', md); b.disabled = true;
    try { await salvar(Object.fromEntries(new FormData(md))); sai(); } catch (e) { b.disabled = false; falha(e, 'Não salvou'); } });
  $('input,select,textarea', md)?.focus();
}

// ---------- escritórios ----------
VIEWS.escritorios = async m => {
  const [{ data: ps }, { data: pessoas }] = await Promise.all([
    sb.from('processos').select('escritorio_id').eq('encerrado', false),
    sb.from('perfis').select('id,nome,email,escritorio_id,ativo,ultimo_acesso').not('escritorio_id', 'is', null),
  ]);
  const cont = {}; (ps || []).forEach(p => { const k = p.escritorio_id || ''; cont[k] = (cont[k] || 0) + 1; });
  m.innerHTML = topo('Escritórios', 'Jurídico interno e escritórios parceiros. Quem é convidado por um escritório vê só os processos dele.', admin() ? '<button class="btn" id="conv">Convidar advogado</button>' : '')
    + `<div class="card" style="padding:4px 8px"><table><thead><tr><th>Nome</th><th>Atuação</th><th class="n">Processos</th><th>Pessoas com acesso</th></tr></thead><tbody>
      ${S.esc.map(e => { const pp = (pessoas || []).filter(x => x.escritorio_id === e.id); return `<tr><td><b>${esc(e.nome)}</b><span class="sub">${esc(e.tipo || '')}${e.local ? ' · ' + esc(e.local) : ''}</span></td>
        <td><span class="ell" style="display:block;max-width:220px">${esc(e.atuacao || '')}</span><span class="sub">${esc((e.emails || []).join(', '))}</span></td>
        <td class="n">${cont[e.id] ? `<button class="lnk" data-esc="${esc(e.id)}">${num(cont[e.id])}</button>` : '0'}</td>
        <td>${pp.length ? pp.map(x => `${esc(x.nome)} <span class="sub" style="display:inline">${x.ultimo_acesso ? 'último acesso ' + brh(x.ultimo_acesso) : 'ainda não entrou'}</span>`).join('<br>') : '<span class="sub">ninguém</span>'}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  $$('[data-esc]', m).forEach(b => b.addEventListener('click', () => { S.procEsc = b.dataset.esc; S.procTab = 'todos'; S.procPag = 0; location.hash = 'processos'; }));
  $('#conv', m)?.addEventListener('click', () => convidar('escritorio'));
};
function convidar(papelInicial = 'juridico') {
  modal(`<h2>Convidar pessoa</h2><p class="sub" style="margin:-6px 0 12px">Vale qualquer e-mail. A pessoa recebe o convite em até 10 minutos e entra com código + autenticador.</p>
    <label class="f"><span>Nome</span><input class="in" name="nome" required></label>
    <label class="f"><span>E-mail</span><input class="in" type="email" name="email" required></label>
    <label class="f"><span>Papel</span><select class="in" name="papel" id="cp">${Object.entries(PAPEL).map(([k, t]) => `<option value="${k}" ${k === papelInicial ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label class="f" id="ce"><span>Escritório (só para o papel Escritório)</span><select class="in" name="escritorio_id"><option value="">—</option>${S.esc.map(e => `<option value="${esc(e.id)}">${esc(e.nome)}</option>`).join('')}</select></label>`,
    async v => {
      if (v.papel === 'escritorio' && !v.escritorio_id) throw new Error('Escolha o escritório da pessoa.');
      const { error } = await sb.from('convites').upsert({ email: v.email.trim().toLowerCase(), nome: v.nome, papel: v.papel, escritorio_id: v.papel === 'escritorio' ? v.escritorio_id : null,
        expira_em: new Date(Date.now() + 7 * 864e5).toISOString(), usado_em: null, enviado_em: null, criado_por: S.perfil.id });
      if (error) throw error; toast('Convite criado. O e-mail sai em até 10 minutos.'); render();
    }, 'Convidar');
}

// ---------- acessos ----------
VIEWS.acessos = async m => {
  const [{ data: ps, error }, { data: cs }] = await Promise.all([
    sb.from('perfis').select('*').order('nome'),
    sb.from('convites').select('*').is('usado_em', null).order('criado_em', { ascending: false }),
  ]);
  if (error) throw error;
  m.innerHTML = topo('Acessos', 'Quem entra no sistema e com qual papel. Ninguém entra sem convite.', '<button class="btn" id="conv">Convidar pessoa</button>')
    + `<div class="card sec" style="padding:4px 8px;margin-bottom:14px"><table><thead><tr><th>Pessoa</th><th>Papel</th><th>Último acesso</th><th>Situação</th></tr></thead><tbody>
      ${(ps || []).map(p => `<tr><td><b>${esc(p.nome)}</b><span class="sub">${esc(p.email)}${p.escritorio_id ? ' · ' + esc(S.escMap[p.escritorio_id]?.nome || '') : ''}</span></td>
        <td>${p.id === S.perfil.id ? esc(PAPEL[p.papel]) : `<select class="in" data-papel="${esc(p.id)}" style="width:auto">${Object.entries(PAPEL).filter(([k]) => k !== 'escritorio' || p.escritorio_id).map(([k, t]) => `<option value="${k}" ${p.papel === k ? 'selected' : ''}>${t}</option>`).join('')}</select>`}</td>
        <td>${p.ultimo_acesso ? brh(p.ultimo_acesso) : '<span class="sub">nunca</span>'}</td>
        <td>${p.id === S.perfil.id ? '<span class="tag ok">Você</span>' : `<button class="btn ${p.ativo ? 's' : ''} sm" data-ativo="${esc(p.id)}" data-v="${p.ativo ? '0' : '1'}">${p.ativo ? 'Desativar' : 'Reativar'}</button>`}</td></tr>`).join('')}</tbody></table></div>
      <div class="card"><h2>Convites pendentes</h2>${(cs || []).length ? `<table><tbody>${cs.map(c => `<tr><td><b>${esc(c.nome || c.email)}</b><span class="sub">${esc(c.email)}</span></td><td>${esc(PAPEL[c.papel])}${c.escritorio_id ? ' · ' + esc(S.escMap[c.escritorio_id]?.nome || '') : ''}</td>
        <td>${c.enviado_em ? 'enviado ' + brh(c.enviado_em) : '<span class="tag wa">na fila</span>'}<span class="sub">vale até ${brh(c.expira_em)}</span></td><td class="n"><button class="btn t sm" data-cancel="${esc(c.email)}">Cancelar</button></td></tr>`).join('')}</tbody></table>` : vazio('Nenhum convite pendente.')}</div>`;
  $('#conv', m).addEventListener('click', () => convidar());
  $$('[data-papel]', m).forEach(s => s.addEventListener('change', async () => { const { error } = await sb.from('perfis').update({ papel: s.value }).eq('id', s.dataset.papel); if (error) return falha(error, 'Não salvou'); toast('Papel alterado'); }));
  $$('[data-ativo]', m).forEach(b => b.addEventListener('click', async () => { const { error } = await sb.from('perfis').update({ ativo: b.dataset.v === '1' }).eq('id', b.dataset.ativo); if (error) return falha(error, 'Não salvou'); toast('Acesso atualizado'); render(); }));
  $$('[data-cancel]', m).forEach(b => b.addEventListener('click', async () => { const { error } = await sb.from('convites').delete().eq('email', b.dataset.cancel); if (error) return falha(error, 'Não cancelou'); toast('Convite cancelado'); render(); }));
};

// ---------- robôs ----------
VIEWS.robos = async m => {
  const { data, error } = await sb.from('v_robos').select('*').order('job');
  if (error) throw error;
  const NOMES = { djen: 'Publicações (DJEN)', djen_carteira: 'Varredura da carteira', ler: 'Leitura por IA', datajud: 'Andamentos (DataJud)', indices: 'Índices (Banco Central)', valores: 'Recálculo de valores', alertas: 'Resumo de prazos', demandas: 'Demandas aos escritórios', convites: 'Convites', diagnostico: 'Diagnóstico' };
  m.innerHTML = topo('Robôs', 'Última execução de cada robô. Falhas também chegam por e-mail para o administrador.')
    + `<div class="card" style="padding:4px 8px"><table><thead><tr><th>Robô</th><th>Última execução</th><th>Situação</th><th>Resumo</th></tr></thead><tbody>
      ${(data || []).map(r => `<tr><td><b>${esc(NOMES[r.job] || r.job)}</b></td><td>${brh(r.iniciado_em)}</td>
        <td><span class="tag ${r.status === 'ok' ? 'ok' : r.status === 'erro' ? 'er' : 'wa'}">${esc(r.status)}</span></td>
        <td><span class="sub" style="max-width:460px;white-space:normal;word-break:break-word">${esc(r.resumo ? JSON.stringify(r.resumo).replace(/[{}"]/g, ' ').slice(0, 300) : '')}</span></td></tr>`).join('')}</tbody></table></div>`;
};

// ---------- início ----------
(async () => {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return telaLogin();
    await segundoFator();
  } catch (e) { L.erro = traduz(e); L.etapa = 'email'; telaLogin(); }
})();
})();
