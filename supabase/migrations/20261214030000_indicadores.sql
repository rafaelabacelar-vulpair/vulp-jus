-- Indicadores do jurídico (pedido da Fernanda, 14/12/2026):
--   1. processos recebidos para ajuizamento   -> dividas (planilha do financeiro) com etapa de ajuizamento
--   2. valor recuperado (polo ativo)          -> recebimentos
--   3. ranking da causa de pedir              -> processos.assuntos (DataJud/TPU) + processos.causa_pedir (ajuste manual)
--   4. valor perdido após trânsito em julgado -> pagamentos + processos.transito_em_julgado_em (movimento TPU 848)
--   5. valor médio de perda por estado        -> processos.uf (DataJud: município IBGE do órgão julgador; reserva: tribunal)

-- ---------------------------------------------------------------- processos
alter table processos
  add column if not exists uf text check (uf ~ '^[A-Z]{2}$'),
  add column if not exists municipio_ibge integer,
  add column if not exists assuntos jsonb,                 -- [{codigo, nome}] da Tabela Processual Unificada, via DataJud
  add column if not exists causa_pedir text,               -- classificação da casa; quando vazia, vale o 1º assunto do DataJud
  add column if not exists transito_em_julgado_em date;

-- UF pelo código IBGE do município (os 2 primeiros dígitos são a UF)
create or replace function uf_ibge(cod integer) returns text language sql immutable as $$
  select case left(cod::text, 2)
    when '11' then 'RO' when '12' then 'AC' when '13' then 'AM' when '14' then 'RR' when '15' then 'PA' when '16' then 'AP' when '17' then 'TO'
    when '21' then 'MA' when '22' then 'PI' when '23' then 'CE' when '24' then 'RN' when '25' then 'PB' when '26' then 'PE' when '27' then 'AL'
    when '28' then 'SE' when '29' then 'BA' when '31' then 'MG' when '32' then 'ES' when '33' then 'RJ' when '35' then 'SP' when '41' then 'PR'
    when '42' then 'SC' when '43' then 'RS' when '50' then 'MS' when '51' then 'MT' when '52' then 'GO' when '53' then 'DF' end $$;

-- UF pelo tribunal do número CNJ (reserva enquanto o DataJud não traz o município).
-- TRT 8, 10, 11 e 14 cobrem dois estados: fica o da sede.
create or replace function uf_tribunal(seg smallint, tr smallint) returns text language sql immutable as $$
  select case
    when seg = 8 then (array['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SE','SP','TO'])[tr]
    when seg = 5 then (array['RJ','SP','MG','RS','BA','PE','CE','PA','PR','DF','AM','SC','PB','RO','SP','MA','ES','GO','AL','SE','RN','PI','MT','MS'])[tr]
  end $$;

create or replace function esfera(seg smallint) returns text language sql immutable as $$
  select case when seg = 5 then 'trabalhista' else 'civel' end $$;

-- Trânsito em julgado: movimento 848 da TPU, gravado pelo robô do DataJud em `andamentos`
create or replace function marcar_transito() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.codigo = 848 then
    update processos set transito_em_julgado_em = least(coalesce(transito_em_julgado_em, new.ocorrido_em::date), new.ocorrido_em::date)
     where id = new.processo_id;
  end if;
  return new;
end $$;
drop trigger if exists t_transito on andamentos;
create trigger t_transito after insert on andamentos for each row execute function marcar_transito();

update processos p set transito_em_julgado_em = a.d
  from (select processo_id, min(ocorrido_em)::date d from andamentos where codigo = 848 group by processo_id) a
 where a.processo_id = p.id and p.transito_em_julgado_em is null;

-- ---------------------------------------------------------------- 1. recebidos para ajuizamento
alter table dividas
  add column if not exists recebida_em date,
  add column if not exists status_ajuizamento text not null default 'recebida'
    check (status_ajuizamento in ('recebida', 'em_analise', 'ajuizada', 'acordo_extrajudicial', 'descartada')),
  add column if not exists ajuizada_em date;
update dividas set recebida_em = criado_em::date where recebida_em is null;
alter table dividas alter column recebida_em set default current_date;

-- ---------------------------------------------------------------- 2. recebimentos (polo ativo)
create table if not exists recebimentos (
  id uuid primary key default gen_random_uuid(),
  processo_id uuid not null references processos(id) on delete cascade,
  recebido_em date not null,
  valor numeric(16,2) not null check (valor > 0),
  origem text not null default 'outro' check (origem in ('acordo', 'alvara', 'penhora', 'pagamento_direto', 'outro')),
  comprovante_path text, nota text,
  criado_por uuid default auth.uid() references perfis(id), criado_em timestamptz not null default now()
);
create index if not exists recebimentos_proc on recebimentos (processo_id);

-- ---------------------------------------------------------------- 4. pagamentos (polo passivo)
create table if not exists pagamentos (
  id uuid primary key default gen_random_uuid(),
  processo_id uuid not null references processos(id) on delete cascade,
  pago_em date not null,
  valor numeric(16,2) not null check (valor > 0),
  tipo text not null default 'condenacao'
    check (tipo in ('condenacao', 'honorarios_sucumbencia', 'deposito_recursal', 'custas_finais', 'acordo', 'outro')),
  comprovante_path text, nota text,
  criado_por uuid default auth.uid() references perfis(id), criado_em timestamptz not null default now()
);
create index if not exists pagamentos_proc on pagamentos (processo_id);

-- permissões, regras de acesso e auditoria, no mesmo padrão das outras tabelas
insert into permissoes select p, t, 'ler' from unnest(array['admin', 'juridico', 'leitura']) p, unnest(array['recebimentos', 'pagamentos']) t
on conflict do nothing;
insert into permissoes select p, t, 'escrever' from unnest(array['admin', 'juridico']) p, unnest(array['recebimentos', 'pagamentos']) t
on conflict do nothing;
alter table recebimentos enable row level security;
alter table pagamentos enable row level security;
do $$ declare t text; begin
  foreach t in array array['recebimentos', 'pagamentos'] loop
    execute format($f$drop policy if exists interno_le on %I$f$, t);
    execute format($f$drop policy if exists interno_insere on %I$f$, t);
    execute format($f$drop policy if exists interno_altera on %I$f$, t);
    execute format($f$drop policy if exists interno_exclui on %I$f$, t);
    execute format($f$create policy interno_le on %I for select to authenticated using (pode(%L, 'ler'))$f$, t, t);
    execute format($f$create policy interno_insere on %I for insert to authenticated with check (pode(%L, 'escrever'))$f$, t, t);
    execute format($f$create policy interno_altera on %I for update to authenticated using (pode(%L, 'escrever')) with check (pode(%L, 'escrever'))$f$, t, t, t);
    execute format($f$create policy interno_exclui on %I for delete to authenticated using (pode(%L, 'escrever'))$f$, t, t);
    execute format('drop trigger if exists t_auditoria on %I', t);
    execute format('create trigger t_auditoria after insert or update or delete on %I for each row execute function auditar()', t);
  end loop;
end $$;
grant select, insert, update, delete on recebimentos, pagamentos to authenticated;

-- ---------------------------------------------------------------- visões (respeitam as regras de acesso de quem consulta)
create or replace view v_ind_processos with (security_invoker = true) as
select p.id, p.numero_cnj, p.polo, p.titular, p.encerrado, p.transito_em_julgado_em, p.escritorio_id,
       esfera(p.segmento) as esfera,
       coalesce(p.uf, uf_tribunal(p.segmento, p.tribunal)) as uf,
       coalesce(nullif(trim(p.causa_pedir), ''), p.assuntos -> 0 ->> 'nome', 'Sem classificação') as causa,
       coalesce(p.valor_atualizado, 0) as valor_atualizado
  from processos p;

create or replace view v_ind_ajuizamento with (security_invoker = true) as
select date_trunc('month', recebida_em)::date as mes, count(*) as recebidos,
       count(*) filter (where status_ajuizamento = 'ajuizada') as ajuizados,
       sum(valor_original) as valor_recebido
  from dividas group by 1;

create or replace view v_ind_recuperado with (security_invoker = true) as
select date_trunc('month', r.recebido_em)::date as mes, x.esfera,
       sum(r.valor) filter (where x.titular = 'vulp') as recuperado_vulp,
       sum(r.valor) filter (where x.titular <> 'vulp') as recuperado_cedido
  from recebimentos r join v_ind_processos x on x.id = r.processo_id
 where x.polo = 'ativo' group by 1, 2;

create or replace view v_ind_causas with (security_invoker = true) as
select esfera, causa, count(*) as processos, sum(valor_atualizado) as valor_em_risco
  from v_ind_processos where polo = 'passivo' group by 1, 2;

create or replace view v_ind_perdido with (security_invoker = true) as
select date_trunc('month', g.pago_em)::date as mes, x.esfera,
       sum(g.valor) filter (where g.tipo <> 'acordo') as perdido,
       sum(g.valor) filter (where g.tipo = 'acordo') as acordos
  from pagamentos g join v_ind_processos x on x.id = g.processo_id
 where x.polo = 'passivo' group by 1, 2;

create or replace view v_ind_perda_uf with (security_invoker = true) as
with por_proc as (
  select x.id, x.uf, x.esfera, (x.encerrado or x.transito_em_julgado_em is not null) as encerrado,
         coalesce(sum(g.valor) filter (where g.tipo <> 'acordo'), 0) as perdido
    from v_ind_processos x left join pagamentos g on g.processo_id = x.id
   where x.polo = 'passivo' group by 1, 2, 3, 4)
select uf, esfera,
       count(*) filter (where perdido > 0) as processos_com_perda,
       sum(perdido) as total_perdido,
       round(avg(perdido) filter (where perdido > 0), 2) as media_com_perda,
       count(*) filter (where encerrado) as encerrados,
       round(avg(perdido) filter (where encerrado), 2) as media_por_encerrado
  from por_proc group by 1, 2;

revoke all on v_ind_processos, v_ind_ajuizamento, v_ind_recuperado, v_ind_causas, v_ind_perdido, v_ind_perda_uf from anon;
grant select on v_ind_processos, v_ind_ajuizamento, v_ind_recuperado, v_ind_causas, v_ind_perdido, v_ind_perda_uf to authenticated;
