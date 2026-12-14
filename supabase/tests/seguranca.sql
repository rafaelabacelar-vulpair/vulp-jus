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
select pg_temp.checar((select count(*) from auditoria) = 0, 'consulta não lê auditoria');
update perfis set papel = 'admin' where id = auth.uid();
select pg_temp.checar((select papel from perfis where id = auth.uid()) = 'leitura', 'ninguém altera o próprio papel');

-- ---------- escritório ----------
select pg_temp.como('a0000000-0000-0000-0000-000000000004', 'aal2');
select pg_temp.checar((select count(*) from processos where numero_cnj like '000000_-00.2024.8.19.0001') = 0, 'escritório não lê a tabela de processos (valores e prognóstico)');
select pg_temp.checar((select count(*) from v_escritorio_processos) = 1, 'escritório vê só o processo atribuído a ele, pela view restrita');
select pg_temp.checar((select count(*) from demandas) = 1, 'escritório vê só suas demandas');
update demandas set resposta = 'Contestação protocolada' where id = 'd0000000-0000-0000-0000-000000000001';
select pg_temp.checar((select status::text from demandas where id = 'd0000000-0000-0000-0000-000000000001') = 'respondida', 'escritório responde a demanda');
do $$ begin
  update demandas set assunto = 'outro' where id = 'd0000000-0000-0000-0000-000000000001';
  raise exception 'FALHOU: escritório alterou o assunto';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: escritório só altera a resposta (%)', sqlerrm;
end $$;
insert into mensagens (demanda_id, texto) values ('d0000000-0000-0000-0000-000000000001', 'Segue o protocolo.');
select pg_temp.checar((select count(*) from mensagens) = 1, 'escritório conversa na própria demanda');
do $$ begin
  insert into custas (escritorio_id, descricao, valor, status) values ('e0000000-0000-0000-0000-000000000002', 'x', 1, 'solicitada');
  raise exception 'FALHOU: escritório lançou custa em nome de outro';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok: escritório não lança custa de outro escritório';
end $$;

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

reset role;
rollback;
