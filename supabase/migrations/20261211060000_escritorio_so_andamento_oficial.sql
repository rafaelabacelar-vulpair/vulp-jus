-- O escritório externo vê só o andamento oficial (DataJud), nunca as anotações internas que vieram do Astrea.
create or replace view v_escritorio_processos as
select p.id, p.numero_cnj, p.incidente, p.tribunal_sigla, p.parte_contraria, p.acao, p.classe, p.vara, p.foro,
       p.fase, p.distribuido_em,
       (select a.ocorrido_em from andamentos a where a.processo_id = p.id order by a.ocorrido_em desc limit 1) as ultimo_andamento_em,
       (select a.nome || coalesce(' (' || a.complemento || ')', '') from andamentos a where a.processo_id = p.id order by a.ocorrido_em desc limit 1) as ultimo_andamento,
       p.url_tribunal
from processos p
where e_escritorio() and p.escritorio_id = escritorio_atual() and not p.encerrado;

-- E pode ler os andamentos oficiais (DataJud) dos processos atribuídos a ele, para a linha do tempo da ficha.
create policy escritorio_andamentos on andamentos for select to authenticated
  using (e_escritorio() and exists (select 1 from processos p where p.id = andamentos.processo_id and p.escritorio_id = escritorio_atual()));
