-- Testes de segurança (perfis, MFA, convites, escritórios, auditoria).
-- Rodam numa transação desfeita no final: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/seguranca.sql
begin;

create or replace function pg_temp.como(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'aal', aal, 'role', 'authenticated')::text, true);
$$;
create or replace function pg_temp.checar(cond boolean, nome text) returns void language plpgsql as $$
begin if not cond then raise exception 'FALHOU: %', nome; end if; raise notice 'ok: %', nome; end $$;

-- ---------- fixtures (como postgres, sem RLS) ----------
insert into escritorios (id, nome, emails) values ('e0000000-0000-0000-0000-000000000001', 'Escritório A', '{a@esc.com}'), ('e0000000-0000-0000-0000-000000000002', 'Escritório B', '{b@esc.com}');
insert into processos (id, numero_cnj, polo, escritorio_id, valor_atualizado, prognostico, nota) values
  ('b0000000-0000-0000-0000-000000000001', '0000001-00.2024.8.19.0001', 'passivo', 'e0000000-0000-0000-0000-000000000001', 1000, 'provavel', 'estratégia interna'),
  ('b0000000-0000-0000-0000-000000000002', '0000002-00.2024.8.19.0001', 'ativo',   'e0000000-0000-0000-0000-000000000002', 2000, null, null);
insert into processos (id, numero_cnj, polo, principal_id, vinculo) values
  ('b0000000-0000-0000-0000-000000000003', '0000003-00.2025.8.19.0001', 'passivo', 'b0000000-0000-0000-0000-000000000001', 'execucao_provisoria');
insert into demandas (id, processo_id, escritorio_id, assunto, mensagem) values
  ('d0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'Contestar', 'Prazo de 15 dias');

-- Convite para o escritório A; usuários entram pelo auth.users (o trigger cria o perfil)
insert into convites (email, papel, escritorio_id) values ('a@esc.com', 'escritorio', 'e0000000-0000-0000-0000-000000000001');
select pg_temp.checar(hook_antes_criar_usuario('{"user":{"email":"fulano@gmail.com"}}') ? 'error', 'hook recusa e-mail de fora sem convite');
select pg_temp.checar(not (hook_antes_criar_usuario('{"user":{"email":"a@esc.com"}}') ? 'error'), 'hook aceita e-mail de fora com convite');
select pg_temp.checar(hook_antes_criar_usuario('{"user":{"email":"A@esc.com"}}') = '{}'::jsonb, 'hook aceita convidado (sem diferenciar maiúsculas)');
select pg_temp.checar(hook_antes_criar_usuario('{"user":{"email":"nova@vulpair.com.br"}}') ? 'error', 'hook recusa e-mail da própria Vulp Air sem convite');
insert into convites (email, papel) values ('admin@vulpair.com.br', 'admin'), ('fernanda@vulpair.com.br', 'juridico'), ('consulta@vulpair.com.br', 'leitura');

insert into auth.users (id, email, raw_user_meta_data) values
  ('a0000000-0000-0000-0000-000000000001', 'admin@vulpair.com.br', '{"full_name":"Admin"}'),
  ('a0000000-0000-0000-0000-000000000002', 'fernanda@vulpair.com.br', '{"full_name":"Fernanda"}'),
  ('a0000000-0000-0000-0000-000000000003', 'consulta@vulpair.com.br', '{}'),
  ('a0000000-0000-0000-0000-000000000004', 'a@esc.com', '{}');
insert into convites (email, papel, escritorio_id) values ('b@esc.com', 'escritorio', 'e0000000-0000-0000-0000-000000000002');
insert into auth.users (id, email) values ('a0000000-0000-0000-0000-000000000005', 'b@esc.com');
select pg_temp.checar((select papel from perfis where email = 'admin@vulpair.com.br') = 'admin', 'primeiro admin entra pelo convite criado no SQL Editor');
select pg_temp.checar((select papel from perfis where email = 'consulta@vulpair.com.br') = 'leitura', 'e-mail da Vulp Air entra com o papel do convite');
select pg_temp.checar((select papel from perfis where email = 'a@esc.com') = 'escritorio', 'convidado entra com o papel do convite');
select pg_temp.checar((select usado_em is not null from convites where email = 'a@esc.com'), 'convite fica marcado como usado');

set local role authenticated;

-- ---------- MFA ----------
select pg_temp.como('a0000000-0000-0000-0000-000000000002', 'aal1');
select pg_temp.checar((select count(*) from processos where numero_cnj like '000000_-00.2024.8.19.0001') = 0, 'sem segundo fator (aal1) não vê processos');
select pg_temp.como('a0000000-0000-0000-0000-000000000002', 'aal2');
select pg_temp.checar((select count(*) from processos where numero_cnj like '000000_-00.2024.8.19.0001') = 2, 'jurídico com MFA vê todos os processos');
update processos set prognostico = 'possivel' where numero_cnj = '0000001-00.2024.8.19.0001';
select pg_temp.checar((select prognostico::text from processos where numero_cnj = '0000001-00.2024.8.19.0001') = 'possivel', 'jurídico altera prognóstico');

-- ---------- consulta ----------
select pg_temp.como('a0000000-0000-0000-0000-000000000003', 'aal2');
select pg_temp.checar((select count(*) from processos where numero_cnj like '000000_-00.2024.8.19.0001') = 2, 'consulta lê processos');
update processos set prognostico = 'remoto';
select pg_temp.checar((select count(*) from processos where prognostico = 'remoto' and numero_cnj like '000000_-00.2024.8.19.0001') = 0, 'consulta não consegue alterar');
select pg_temp.checar((select count(*) from auditoria) > 0, 'visualizador acompanha a auditoria');
do $$ begin
  insert into mensagens (processo_id, texto) values ('b0000000-0000-0000-0000-000000000001', 'oi');
  raise exception 'FALHOU: visualizador escreveu na conversa';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: visualizador não escreve na conversa';
end $$;
update perfis set papel = 'admin' where id = auth.uid();
select pg_temp.checar((select papel from perfis where id = auth.uid()) = 'leitura', 'ninguém altera o próprio papel');

-- ---------- escritório ----------
select pg_temp.como('a0000000-0000-0000-0000-000000000004', 'aal2');
select pg_temp.checar((select count(*) from processos where numero_cnj like '000000_-00.2024.8.19.0001') = 1, 'escritório vê só o processo atribuído a ele');
select pg_temp.checar((select valor_atualizado from processos where id = 'b0000000-0000-0000-0000-000000000001') = 1000, 'escritório vê valores do processo dele');
select pg_temp.checar((select count(*) from processos where id = 'b0000000-0000-0000-0000-000000000003') = 1, 'escritório vê o processo vinculado ao principal dele');
update processos set prognostico = 'remoto' where id = 'b0000000-0000-0000-0000-000000000001';
select pg_temp.checar((select prognostico::text from processos where id = 'b0000000-0000-0000-0000-000000000001') = 'remoto', 'escritório altera o prognóstico do processo dele');
update processos set prognostico = 'remoto' where id = 'b0000000-0000-0000-0000-000000000002';
do $$ begin
  update processos set escritorio_id = null where id = 'b0000000-0000-0000-0000-000000000001';
  raise exception 'FALHOU: escritório soltou o processo';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: escritório não troca o escritório responsável (%)', sqlerrm;
end $$;
select pg_temp.checar((select count(*) from demandas) = 1, 'escritório vê só suas demandas');
update demandas set resposta = 'Contestação protocolada' where id = 'd0000000-0000-0000-0000-000000000001';
select pg_temp.checar((select status::text from demandas where id = 'd0000000-0000-0000-0000-000000000001') = 'respondida', 'escritório responde a demanda');
do $$ begin
  insert into custas (escritorio_id, descricao, valor, status) values ('e0000000-0000-0000-0000-000000000002', 'x', 1, 'solicitada');
  raise exception 'FALHOU: escritório lançou custa em nome de outro';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: escritório não lança custa de outro escritório';
end $$;
insert into custas (processo_id, escritorio_id, descricao, valor, status) values ('b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'Citação', 50, 'paga');
select pg_temp.checar((select count(*) from custas where descricao = 'Citação') = 1, 'escritório lança custa no processo dele');
do $$ begin
  insert into acordos (processo_id, faixa, valor_base, desconto_pct, valor_total, fora_da_alcada, status, aprovado_por)
  values ('b0000000-0000-0000-0000-000000000001', 5, 100, 50, 50, true, 'aceita', auth.uid());
  raise exception 'FALHOU: escritório aprovou acordo fora da alçada';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: escritório não aprova acordo fora da alçada (%)', sqlerrm;
end $$;
select pg_temp.checar((select count(*) from perfis where papel <> 'escritorio') >= 2 and (select count(*) from perfis where email = 'b@esc.com') = 0, 'escritório vê o jurídico, mas não as pessoas de outro escritório');
select pg_temp.checar((select count(*) from auditoria) = 0, 'escritório não lê a auditoria');
select pg_temp.checar((select count(*) from convites) = 0, 'escritório não vê convites');

-- ---------- conversa do processo ----------
insert into mensagens (demanda_id, texto) values ('d0000000-0000-0000-0000-000000000001', 'Segue o protocolo.');
select pg_temp.checar((select processo_id from mensagens where texto = 'Segue o protocolo.') = 'b0000000-0000-0000-0000-000000000001', 'mensagem de demanda antiga cai na conversa do processo');
insert into mensagens (processo_id, texto, autor_id) values ('b0000000-0000-0000-0000-000000000001', 'Contestação protocolada hoje.', 'a0000000-0000-0000-0000-000000000002');
select pg_temp.checar((select autor_id from mensagens where texto = 'Contestação protocolada hoje.') = 'a0000000-0000-0000-0000-000000000004', 'ninguém escreve em nome de outro');
select pg_temp.checar((select autor_org from mensagens where texto = 'Contestação protocolada hoje.') = 'Escritório A', 'mensagem leva o nome do escritório');
do $$ begin
  insert into mensagens (processo_id, texto) values ('b0000000-0000-0000-0000-000000000002', 'intrometido');
  raise exception 'FALHOU: escritório escreveu em processo de outro';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: escritório não escreve na conversa de processo de outro';
end $$;
insert into conversas_lidas (processo_id, lido_em) values ('b0000000-0000-0000-0000-000000000001', now() - interval '1 minute');  -- no teste tudo roda no mesmo instante

select pg_temp.como('a0000000-0000-0000-0000-000000000002', 'aal2');
insert into mensagens (processo_id, texto, tipo, ref_titulo, retorno_ate) values ('b0000000-0000-0000-0000-000000000001', 'Viu esta intimação? Já providenciou?', 'publicacao', 'Intimação de 10/12', current_date + 3);
select pg_temp.checar((select novas from v_conversas where processo_id = 'b0000000-0000-0000-0000-000000000001') >= 1, 'jurídico vê mensagens novas do escritório');
select pg_temp.checar((select count(*) from mensagens where processo_id = 'b0000000-0000-0000-0000-000000000002') = 0 and (select count(*) from v_conversas) = 1, 'resumo das conversas só com o que tem mensagem');

select pg_temp.como('a0000000-0000-0000-0000-000000000004', 'aal2');
select pg_temp.checar((select novas from v_conversas where processo_id = 'b0000000-0000-0000-0000-000000000001') = 1, 'escritório recebe aviso da mensagem nova do jurídico');
select pg_temp.checar((select cobrancas_abertas from v_conversas where processo_id = 'b0000000-0000-0000-0000-000000000001') = 1, 'cobrança fica em aberto');
update mensagens set resolvida_em = now() where ref_titulo = 'Intimação de 10/12';
select pg_temp.checar((select resolvida_por from mensagens where ref_titulo = 'Intimação de 10/12') = 'a0000000-0000-0000-0000-000000000004', 'escritório marca a cobrança como resolvida');
do $$ begin
  update mensagens set texto = 'outro texto' where ref_titulo = 'Intimação de 10/12';
  raise exception 'FALHOU: escritório mudou mensagem do jurídico';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: só quem escreveu corrige a mensagem';
end $$;
select pg_temp.checar((select count(*) from conversas_lidas) = 1, 'cada um só vê as próprias leituras');

-- ---------- desativação ----------
select pg_temp.como('a0000000-0000-0000-0000-000000000001', 'aal2');
update perfis set ativo = false where email = 'fernanda@vulpair.com.br';
select pg_temp.como('a0000000-0000-0000-0000-000000000002', 'aal2');
select pg_temp.checar((select count(*) from processos where numero_cnj like '000000_-00.2024.8.19.0001') = 0, 'usuário desativado perde o acesso na hora');

-- ---------- auditoria ----------
select pg_temp.como('a0000000-0000-0000-0000-000000000001', 'aal2');
select pg_temp.checar((select count(*) from auditoria where tabela = 'processos' and acao = 'update' and usuario_id = 'a0000000-0000-0000-0000-000000000002') = 1, 'auditoria registra quem alterou');
do $$ begin
  delete from auditoria;
  raise exception 'FALHOU: auditoria apagada';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: ninguém apaga a auditoria';
end $$;
do $$ begin
  update perfis set papel = 'juridico' where email = 'admin@vulpair.com.br';
  raise exception 'FALHOU: removeu o último admin';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: sempre sobra um admin';
end $$;

-- ---------- acordos da planilha de recuperação de crédito ----------
select pg_temp.como('a0000000-0000-0000-0000-000000000001', 'aal2');
select importar_acordos('[
  {"chave":"CLIENTE QUITADO","processo_id":"b0000000-0000-0000-0000-000000000002","devedor":"Cliente Quitado","forma":"parcelado","dia_vencimento":"10","ultimo_vencimento":"2026-03-10","status":"cumprida",
   "parcelas":[{"numero":1,"vencimento":"2026-02-10","valor":100,"pago_em":"2026-02-10"},{"numero":2,"vencimento":"2026-03-10","valor":100,"pago_em":"2026-03-10"}]}]');
select pg_temp.checar((select count(*) from recebimentos where processo_id = 'b0000000-0000-0000-0000-000000000002' and origem = 'acordo') = 2, 'parcela paga vira recebimento');
select pg_temp.checar((select encerrado from processos where id = 'b0000000-0000-0000-0000-000000000002'), 'acordo cumprido encerra o processo');
select pg_temp.checar((select resultado from processos where id = 'b0000000-0000-0000-0000-000000000002') = 'Acordo cumprido', 'processo encerrado fica com o resultado do acordo');
select importar_acordos('[
  {"chave":"CLIENTE QUITADO","processo_id":"b0000000-0000-0000-0000-000000000002","devedor":"Cliente Quitado","forma":"parcelado","status":"cumprida",
   "parcelas":[{"numero":1,"vencimento":"2026-02-10","valor":100,"pago_em":"2026-02-10"},{"numero":2,"vencimento":"2026-03-10","valor":100,"pago_em":"2026-03-10"}]}]');
select pg_temp.checar((select count(*) from acordos where chave = 'CLIENTE QUITADO') = 1 and (select count(*) from recebimentos where origem = 'acordo') = 2, 'reimportar a planilha não duplica acordo nem recebimento');

update processos set encerrado = false, resultado = null where id = 'b0000000-0000-0000-0000-000000000002';
select importar_acordos('[
  {"chave":"CLIENTE EM DIA","processo_id":"b0000000-0000-0000-0000-000000000002","devedor":"Cliente em Dia","forma":"parcelado","status":"aceita",
   "parcelas":[{"numero":1,"vencimento":"2026-11-05","valor":50,"pago_em":"2026-11-05"},{"numero":2,"vencimento":"2027-01-05","valor":50}]}]');
select pg_temp.checar(not (select encerrado from processos where id = 'b0000000-0000-0000-0000-000000000002'), 'acordo em andamento não encerra o processo');
update acordo_parcelas set pago_em = '2027-01-06' where numero = 2 and acordo_id = (select id from acordos where chave = 'CLIENTE EM DIA');
select pg_temp.checar((select status from acordos where chave = 'CLIENTE EM DIA') = 'cumprida', 'última parcela paga na tela cumpre o acordo');
select pg_temp.checar((select encerrado from processos where id = 'b0000000-0000-0000-0000-000000000002'), 'e o processo é encerrado');
select pg_temp.checar((select count(*) from recebimentos where origem = 'acordo') = 4, 'parcela marcada como paga entra no valor recuperado');
update acordo_parcelas set pago_em = null where numero = 2 and acordo_id = (select id from acordos where chave = 'CLIENTE EM DIA');
select pg_temp.checar((select count(*) from recebimentos where origem = 'acordo') = 3, 'desmarcar a parcela tira o recebimento');

select pg_temp.como('a0000000-0000-0000-0000-000000000003', 'aal2');
do $$ begin
  perform importar_acordos('[{"chave":"X","processo_id":"b0000000-0000-0000-0000-000000000002","devedor":"X","forma":"a_vista","status":"aceita","parcelas":[{"numero":1,"vencimento":"2026-01-01","valor":1}]}]');
  raise exception 'FALHOU: visualizador importou acordo';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: visualizador não importa acordos';
end $$;

-- ---------- reunião de 16/12: ciência do escritório ----------
reset role;
insert into publicacoes (id, fonte, hash, numero_cnj, processo_id, disponibilizada_em, texto, status)
values ('c0000000-0000-0000-0000-000000000001', 'manual', 'teste-ciencia', '0000001-00.2024.8.19.0001', 'b0000000-0000-0000-0000-000000000001', '2026-12-16', 'Intimação', 'revisar');
set local role authenticated;
select pg_temp.como('a0000000-0000-0000-0000-000000000004', 'aal2');
update publicacoes set ciencia_em = '2000-01-01' where id = 'c0000000-0000-0000-0000-000000000001';
select pg_temp.checar((select ciencia_por = 'a0000000-0000-0000-0000-000000000004' and ciencia_em > now() - interval '1 minute' from publicacoes where id = 'c0000000-0000-0000-0000-000000000001'),
  'escritório dá ciência na publicação (quem e quando vêm da sessão)');
do $$ begin
  update publicacoes set status = 'descartada' where id = 'c0000000-0000-0000-0000-000000000001';
  raise exception 'FALHOU: escritório descartou publicação';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: escritório não descarta nem confirma publicação';
end $$;
select pg_temp.como('a0000000-0000-0000-0000-000000000001', 'aal2');   -- administrador (a Fernanda foi desativada acima)
do $$ begin
  update publicacoes set ciencia_em = null where id = 'c0000000-0000-0000-0000-000000000001';
  raise exception 'FALHOU: jurídico/admin mexeu na ciência do escritório';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: jurídico (e o admin) não apaga nem forja a ciência do escritório';
end $$;
update publicacoes set status = 'sem_prazo' where id = 'c0000000-0000-0000-0000-000000000001';
select pg_temp.checar((select status::text from publicacoes where id = 'c0000000-0000-0000-0000-000000000001') = 'sem_prazo', 'jurídico continua tratando a publicação');

-- ---------- reunião de 16/12: acordos ----------
select pg_temp.como('a0000000-0000-0000-0000-000000000001', 'aal2');
reset role;
insert into processos (id, numero_cnj, polo, titular) values
  ('b0000000-0000-0000-0000-000000000010', '0000010-00.2023.8.19.0001', 'ativo', 'cristina'),
  ('b0000000-0000-0000-0000-000000000011', '0000011-00.2024.8.19.0001', 'revisar', 'vulp'),
  ('b0000000-0000-0000-0000-000000000012', '0000012-00.2024.8.19.0001', 'revisar', 'vulp');
set local role authenticated;
select importar_acordos('[
  {"chave":"SEM PROCESSO","processo_id":null,"devedor":"Sem Processo Ltda","forma":"parcelado","status":"aceita",
   "parcelas":[{"numero":1,"vencimento":"2026-10-05","valor":300,"pago_em":"2026-10-05"},{"numero":2,"vencimento":"2027-01-05","valor":300}]},
  {"chave":"CASO COM EMBARGOS","processo_id":"b0000000-0000-0000-0000-000000000011","outros":["b0000000-0000-0000-0000-000000000012"],"devedor":"Caso Ltda","forma":"a_vista","status":"cumprida",
   "parcelas":[{"numero":1,"vencimento":"2026-09-10","valor":800,"pago_em":"2026-09-10"}]}
]'::jsonb);
select pg_temp.checar((select processo_id is null from acordos where chave = 'SEM PROCESSO')
  and (select count(*) from recebimentos where processo_id is null and valor = 300) = 1, 'acordo sem processo entra, e a parcela paga conta como recebida');
select pg_temp.checar((select principal_id from processos where id = 'b0000000-0000-0000-0000-000000000012') = 'b0000000-0000-0000-0000-000000000011',
  'outro processo do mesmo caso (embargos) fica vinculado ao processo do acordo');
update acordos set processo_id = 'b0000000-0000-0000-0000-000000000010' where chave = 'SEM PROCESSO';
select pg_temp.checar((select count(*) from recebimentos where processo_id = 'b0000000-0000-0000-0000-000000000010' and valor = 300) = 1, 'ligar o processo depois leva os recebimentos junto');
select pg_temp.checar((select titular::text from acordos where chave = 'CASO COM EMBARGOS') = 'vulp', 'acordo herda a titularidade do processo');
update acordos set titular = 'cristina' where chave = 'SEM PROCESSO';
select pg_temp.checar((select titular::text from recebimentos where processo_id = 'b0000000-0000-0000-0000-000000000010' and valor = 300) = 'cristina',
  'marcar o acordo como da Cristina tira os recebimentos do balanço da Vulp');
insert into recebimentos (processo_id, recebido_em, valor, origem) values ('b0000000-0000-0000-0000-000000000010', '2026-12-01', 50, 'alvara');
select pg_temp.checar((select titular::text from recebimentos where processo_id = 'b0000000-0000-0000-0000-000000000010' and origem = 'alvara') = 'cristina', 'recebimento lançado à mão herda a titularidade do processo');
-- entrada + parcelas
insert into acordos (id, processo_id, parcelas, valor_total, status, forma_pagamento, valor_entrada, entrada_vencimento)
values ('ac000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000011', 2, 1000, 'aceita', 'entrada_parcelado', 400, '2026-12-10');
insert into acordo_parcelas (acordo_id, numero, vencimento, valor) values
  ('ac000000-0000-0000-0000-000000000001', 0, '2026-12-10', 400), ('ac000000-0000-0000-0000-000000000001', 1, '2027-01-10', 300), ('ac000000-0000-0000-0000-000000000001', 2, '2027-02-10', 300);
update acordo_parcelas set pago_em = '2026-12-10' where acordo_id = 'ac000000-0000-0000-0000-000000000001' and numero = 0;
select pg_temp.checar((select nota from recebimentos r join acordo_parcelas q on q.id = r.parcela_id where q.acordo_id = 'ac000000-0000-0000-0000-000000000001' and q.numero = 0) = 'Acordo · entrada', 'entrada paga vira recebimento');
update acordo_parcelas set pago_em = '2027-01-10' where acordo_id = 'ac000000-0000-0000-0000-000000000001' and numero = 1;
select pg_temp.checar((select status from acordos where id = 'ac000000-0000-0000-0000-000000000001') = 'aceita', 'acordo com saldo em aberto não fica cumprido');
update acordo_parcelas set pago_em = '2027-02-10' where acordo_id = 'ac000000-0000-0000-0000-000000000001' and numero = 2;
select pg_temp.checar((select status from acordos where id = 'ac000000-0000-0000-0000-000000000001') = 'cumprida', 'entrada e todas as parcelas pagas cumprem o acordo');
select pg_temp.como('a0000000-0000-0000-0000-000000000005', 'aal2');
select pg_temp.checar((select count(*) from acordos where processo_id is null) = 0 and (select count(*) from recebimentos where processo_id is null) = 0,
  'escritório não vê acordos nem recebimentos sem processo');

-- ---------- reunião de 16/12: planilha de custas ----------
reset role;
select pg_temp.checar(valor_planilha('1.200') = 1200 and valor_planilha('R$ 1.218,96.') = 1218.96 and valor_planilha('R$ 348.77') = 348.77, 'valores da planilha com ponto de milhar, ponto decimal e ponto no fim');
select pg_temp.checar(status_planilha('Pago', 'ERRO SOLIC.' || chr(10) || 'CUSTA JÁ PAGA') = 'cancelada' and status_planilha('Pago', '') = 'paga', 'pedido duplicado na Gestão de Custas conta como cancelado');
set local role authenticated;

reset role;
rollback;
