-- Indicadores, ajustes com as respostas da Fernanda (14/12/2026):
--  1. Recebidos para ajuizamento: importação da "Planilha de Débitos" do financeiro (um cliente por arquivo,
--     reenviada a cada atualização). A 1ª importação conta como recebida; as seguintes atualizam os valores.
--  2. Valor perdido = condenação atualizada + custas pagas no processo (inclui recursos) + honorários de sucumbência.
--     Lê do histórico: custas pagas que já estão no sistema e condenações registradas. Acordos ficam à parte.
--  5. Média por estado: só a média dos processos em que houve perda.

-- ---------------------------------------------------------------- 1. planilha de débitos
alter table dividas
  add column if not exists filial text,
  add column if not exists data_calculo date,
  add column if not exists honorarios_pct numeric(6,3),
  add column if not exists custas_previstas numeric(16,2),
  add column if not exists total_debito numeric(16,2),          -- "TOTAL DO DÉBITO" da planilha, como o financeiro calculou
  add column if not exists itens jsonb,                          -- [{vencimento, valor, historico, documento}]
  add column if not exists importacoes integer not null default 0,
  add column if not exists importada_em timestamptz;
create index if not exists dividas_documento on dividas (regexp_replace(coalesce(documento, ''), '\D', '', 'g'));

-- ---------------------------------------------------------------- 4. valor perdido por processo
create or replace view v_ind_perda_processo with (security_invoker = true) as
with pag as (
  select processo_id,
         sum(valor) filter (where tipo <> 'acordo') as pago,
         sum(valor) filter (where tipo = 'condenacao') as pago_condenacao,
         sum(valor) filter (where tipo = 'acordo') as acordos
    from pagamentos group by 1),
cus as (
  select processo_id, sum(valor) as custas from custas where status = 'paga' and processo_id is not null group by 1)
select x.id, x.numero_cnj, x.esfera, x.uf, x.transito_em_julgado_em,
       coalesce(pag.pago, 0) as pagamentos,
       coalesce(cus.custas, 0) as custas_pagas,
       -- condenação registrada no processo, já atualizada pelo robô de valores, quando ainda não houve pagamento lançado
       case when coalesce(pag.pago_condenacao, 0) = 0 and p.valor_condenacao > 0 and (x.encerrado or x.transito_em_julgado_em is not null)
            then coalesce(p.valor_atualizado, p.valor_condenacao) else 0 end as condenacao_atualizada,
       coalesce(pag.acordos, 0) as acordos
  from v_ind_processos x join processos p on p.id = x.id
  left join pag on pag.processo_id = x.id left join cus on cus.processo_id = x.id
 where x.polo = 'passivo';

drop view if exists v_ind_perda_uf;
create view v_ind_perda_uf with (security_invoker = true) as
select uf, esfera,
       count(*) filter (where pagamentos + custas_pagas + condenacao_atualizada > 0) as processos_com_perda,
       sum(pagamentos + custas_pagas + condenacao_atualizada) as total_perdido,
       round(avg(pagamentos + custas_pagas + condenacao_atualizada) filter (where pagamentos + custas_pagas + condenacao_atualizada > 0), 2) as media_com_perda
  from v_ind_perda_processo group by 1, 2;

revoke all on v_ind_perda_processo from anon;
grant select on v_ind_perda_processo to authenticated;
