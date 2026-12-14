-- Trabalhista: a Vulp Air (Colortel) é sempre a reclamada. No Astrea vários vieram como "autora" ou
-- "polo a revisar", e por isso a ficha mostrava "chance de recuperação" no lugar do risco.
update processos set polo = 'passivo', chance_recuperacao = null
 where segmento = 5 and polo <> 'passivo';

-- Processo novo (publicação, Domicílio, relatório trabalhista ou tela): completa justiça, tribunal e ano pelo
-- número CNJ; trabalhista entra como ré e com o escritório que já cuida dos trabalhistas.
create or replace function processos_padrao() returns trigger language plpgsql as $$
declare d text := regexp_replace(coalesce(new.numero_cnj, ''), '\D', '', 'g');
begin
  if new.segmento is null and length(d) = 20 then
    new.segmento := substr(d, 14, 1)::smallint;
    new.tribunal := substr(d, 15, 2)::smallint;
    new.ano_distribuicao := coalesce(new.ano_distribuicao, substr(d, 10, 4)::smallint);
  end if;
  if new.segmento = 5 then
    if new.tribunal_sigla is null then
      new.tribunal_sigla := case when new.tribunal = 0 then 'TST' else 'TRT' || new.tribunal end;
    end if;
    if new.polo = 'revisar' then new.polo := 'passivo'; end if;
    if new.escritorio_id is null then
      select escritorio_id into new.escritorio_id from processos
       where segmento = 5 and escritorio_id is not null group by escritorio_id order by count(*) desc limit 1;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists t_processos_padrao on processos;
create trigger t_processos_padrao before insert on processos for each row execute function processos_padrao();

-- ======================================================================
-- Processos vinculados (apensos): execução provisória, cumprimento de sentença, recursos e incidentes com
-- número próprio ficam ligados ao processo principal. O risco e a provisão ficam no principal.
-- ======================================================================
alter table processos
  add column if not exists principal_id uuid references processos(id) on delete set null,
  add column if not exists vinculo text check (vinculo in
    ('execucao_provisoria','execucao','cumprimento_sentenca','recurso','agravo','embargos','incidente','outro'));
alter table processos drop constraint if exists processos_principal_nao_proprio;
alter table processos add constraint processos_principal_nao_proprio check (principal_id is null or principal_id <> id);
create index if not exists processos_principal on processos (principal_id);

-- Sempre aponta para o principal da cadeia (sem apenso de apenso) e recusa vínculo circular.
create or replace function processos_vinculo() returns trigger language plpgsql as $$
declare raiz uuid := new.principal_id; prox uuid; n int := 0;
begin
  if new.principal_id is null then new.vinculo := null; return new; end if;
  loop
    select principal_id into prox from processos where id = raiz;
    exit when prox is null;
    raiz := prox; n := n + 1;
    if n > 20 then exit; end if;
  end loop;
  if raiz = new.id then raise exception 'Vínculo circular: o processo não pode ficar apensado a ele mesmo'; end if;
  new.principal_id := raiz;
  new.vinculo := coalesce(new.vinculo, 'outro');
  return new;
end $$;
drop trigger if exists t_processos_vinculo on processos;
create trigger t_processos_vinculo before insert or update of principal_id, vinculo on processos
  for each row execute function processos_vinculo();

-- Quem estava apensado a um processo que virou apenso passa para o novo principal.
create or replace function processos_vinculo_filhos() returns trigger language plpgsql as $$
begin
  if new.principal_id is not null then
    update processos set principal_id = new.principal_id where principal_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists t_processos_vinculo_filhos on processos;
create trigger t_processos_vinculo_filhos after update of principal_id on processos
  for each row when (new.principal_id is distinct from old.principal_id) execute function processos_vinculo_filhos();

-- Indicador de perda: pagamentos e custas dos apensos somam no processo principal.
drop view if exists v_ind_perda_uf;
drop view if exists v_ind_perda_processo;
create view v_ind_perda_processo with (security_invoker = true) as
with raiz as (select id, coalesce(principal_id, id) as raiz from processos),
pag as (
  select r.raiz as processo_id,
         sum(g.valor) filter (where g.tipo <> 'acordo') as pago,
         sum(g.valor) filter (where g.tipo = 'condenacao') as pago_condenacao,
         sum(g.valor) filter (where g.tipo = 'acordo') as acordos
    from pagamentos g join raiz r on r.id = g.processo_id group by 1),
cus as (
  select r.raiz as processo_id, sum(c.valor) as custas
    from custas c join raiz r on r.id = c.processo_id where c.status = 'paga' group by 1)
select x.id, x.numero_cnj, x.esfera, x.uf, x.transito_em_julgado_em,
       coalesce(pag.pago, 0) as pagamentos,
       coalesce(cus.custas, 0) as custas_pagas,
       case when coalesce(pag.pago_condenacao, 0) = 0 and p.valor_condenacao > 0 and (x.encerrado or x.transito_em_julgado_em is not null)
            then coalesce(p.valor_atualizado, p.valor_condenacao) else 0 end as condenacao_atualizada,
       coalesce(pag.acordos, 0) as acordos
  from v_ind_processos x join processos p on p.id = x.id
  left join pag on pag.processo_id = x.id left join cus on cus.processo_id = x.id
 where x.polo = 'passivo' and p.principal_id is null;

create view v_ind_perda_uf with (security_invoker = true) as
select uf, esfera,
       count(*) filter (where pagamentos + custas_pagas + condenacao_atualizada > 0) as processos_com_perda,
       sum(pagamentos + custas_pagas + condenacao_atualizada) as total_perdido,
       round(avg(pagamentos + custas_pagas + condenacao_atualizada) filter (where pagamentos + custas_pagas + condenacao_atualizada > 0), 2) as media_com_perda
  from v_ind_perda_processo group by 1, 2;

revoke all on v_ind_perda_processo, v_ind_perda_uf from anon;
grant select on v_ind_perda_processo, v_ind_perda_uf to authenticated;
