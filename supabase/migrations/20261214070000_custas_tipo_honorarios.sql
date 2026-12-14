-- Pedidos do jurídico em 14/12/2026 (Fernanda):
-- 1. Depósito recursal separado das custas: é pago no processo, mas é abatido da condenação no fim,
--    então não soma no valor perdido (a perda é condenação + custas + honorários de sucumbência).
-- 2. Honorários de sucumbência em porcentagem, por processo.
-- 3. Trabalhista: reclamante empregado próprio ou de prestador (Vulp subsidiária).

alter table custas add column if not exists tipo text not null default 'custa'
  check (tipo in ('custa','deposito_recursal'));
update custas set tipo = 'deposito_recursal'
 where tipo = 'custa' and descricao ~* '(dep[oó]sito\s*recursal|\mdep\.?\s*rec(ursal)?\M|\mDR(RO|RR|AIRR)?\M)';

alter table processos
  add column if not exists honorarios_sucumbencia_pct numeric(5,2) check (honorarios_sucumbencia_pct between 0 and 100),
  add column if not exists reclamante_tipo text check (reclamante_tipo in ('proprio','terceiro')),
  add column if not exists empresa_terceira text;

-- Valor perdido: depósito recursal fora das custas somadas.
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
  select r.raiz as processo_id,
         sum(c.valor) filter (where c.tipo = 'custa') as custas,
         sum(c.valor) filter (where c.tipo = 'deposito_recursal') as depositos
    from custas c join raiz r on r.id = c.processo_id where c.status = 'paga' group by 1)
select x.id, x.numero_cnj, x.esfera, x.uf, x.transito_em_julgado_em,
       coalesce(pag.pago, 0) as pagamentos,
       coalesce(cus.custas, 0) as custas_pagas,
       case when coalesce(pag.pago_condenacao, 0) = 0 and p.valor_condenacao > 0 and (x.encerrado or x.transito_em_julgado_em is not null)
            then coalesce(p.valor_atualizado, p.valor_condenacao) else 0 end as condenacao_atualizada,
       coalesce(pag.acordos, 0) as acordos,
       coalesce(cus.depositos, 0) as depositos_recursais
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
