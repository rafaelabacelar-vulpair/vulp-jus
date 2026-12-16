-- Permissões revistas em 16/12/2026 (Rafael, com o jurídico).
-- Todos os processos passam a ser conduzidos por escritórios terceirizados; o sistema vira o lugar de acompanhar e conversar.
--
--   Administrador  tudo
--   Jurídico       tudo, menos Acessos e Configurações; aprova acordo fora da alçada da POL-142
--   Escritório     tudo nos processos atribuídos a ele (e nos vinculados a eles), inclusive valores e prognóstico;
--                  não mexe em Acessos, Configurações, fechamento do mês, nem troca o escritório responsável
--   Visualizador   vê tudo, inclusive a auditoria; não altera nada

update papeis set descricao = 'Vê e faz tudo, inclusive Acessos e Configurações.' where papel = 'admin';
update papeis set descricao = 'Vê e faz tudo, menos Acessos e Configurações. Aprova acordo fora da alçada.' where papel = 'juridico';
update papeis set descricao = 'Vê e faz tudo nos processos atribuídos ao escritório, inclusive valores. Não mexe em Acessos nem Configurações.' where papel = 'escritorio';
update papeis set descricao = 'Vê tudo e acompanha, inclusive a auditoria. Não altera nada.' where papel = 'leitura';

-- Configurações só com o administrador.
delete from permissoes where papel = 'juridico' and acao = 'escrever' and recurso in ('parametros', 'feriados');
-- Visualizador também acompanha a auditoria.
insert into permissoes values ('leitura', 'auditoria', 'ler') on conflict do nothing;

-- ---------------------------------------------------------------------------------------------
-- Escritório: o "dono" de um processo é o escritório atribuído a ele ou ao processo principal.
-- ---------------------------------------------------------------------------------------------
create or replace function processo_do_escritorio(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select pid is not null and e_escritorio() and exists (
    select 1 from processos p left join processos pr on pr.id = p.principal_id
     where p.id = pid and escritorio_atual() in (p.escritorio_id, pr.escritorio_id))
$$;
revoke all on function processo_do_escritorio(uuid) from public, anon;
grant execute on function processo_do_escritorio(uuid) to authenticated;

-- Políticas antigas do escritório que ficam mais amplas (as demais continuam valendo).
drop policy if exists escritorio_prazos on prazos;
drop policy if exists escritorio_demandas_le on demandas;
drop policy if exists escritorio_demandas_responde on demandas;
drop policy if exists escritorio_custas_le on custas;
drop policy if exists escritorio_custas_lanca on custas;
drop policy if exists escritorio_andamentos on andamentos;

-- Processos: lê e altera os seus; não cria nem apaga.
create policy escritorio_le on processos for select to authenticated using (processo_do_escritorio(id));
create policy escritorio_altera on processos for update to authenticated using (processo_do_escritorio(id)) with check (processo_do_escritorio(id));

-- Tabelas ligadas ao processo: tudo nas linhas dos processos dele.
do $$ declare t text; begin
  foreach t in array array['prazos', 'demandas', 'acordos', 'recebimentos', 'pagamentos'] loop
    execute format($f$create policy escritorio_tudo on %I for all to authenticated
      using (processo_do_escritorio(processo_id)) with check (processo_do_escritorio(processo_id))$f$, t);
  end loop;
end $$;
create policy escritorio_le on andamentos for select to authenticated using (processo_do_escritorio(processo_id));
create policy escritorio_le on publicacoes for select to authenticated using (processo_do_escritorio(processo_id));
create policy escritorio_altera on publicacoes for update to authenticated using (processo_do_escritorio(processo_id)) with check (processo_do_escritorio(processo_id));
create policy escritorio_le on dividas for select to authenticated using (processo_do_escritorio(processo_id));
create policy escritorio_altera on dividas for update to authenticated using (processo_do_escritorio(processo_id)) with check (processo_do_escritorio(processo_id));
create policy escritorio_tudo on acordo_parcelas for all to authenticated
  using (exists (select 1 from acordos a where a.id = acordo_id and processo_do_escritorio(a.processo_id)))
  with check (exists (select 1 from acordos a where a.id = acordo_id and processo_do_escritorio(a.processo_id)));
-- Custas: as dos processos dele e as que ele lançou sem processo.
create policy escritorio_tudo on custas for all to authenticated
  using (processo_do_escritorio(processo_id) or (e_escritorio() and processo_id is null and escritorio_id = escritorio_atual()))
  with check (processo_do_escritorio(processo_id) or (e_escritorio() and processo_id is null and escritorio_id = escritorio_atual()));

-- Dados públicos de apoio ao cálculo (índices, feriados) e o % de sucumbência padrão.
create policy escritorio_le on indices_mensais for select to authenticated using (e_escritorio());
create policy escritorio_le on feriados for select to authenticated using (e_escritorio());
create policy escritorio_le on parametros for select to authenticated using (e_escritorio() and chave = 'honorarios_sucumbencia_pct');

-- Pessoas: o escritório vê o jurídico e os colegas do próprio escritório (para a conversa), não os outros escritórios.
create policy perfis_escritorio on perfis for select to authenticated
  using (e_escritorio() and ativo and (papel <> 'escritorio' or escritorio_id = escritorio_atual()));
create policy escritorio_le on pessoas_escritorio for select to authenticated using (e_escritorio() and escritorio_id = escritorio_atual());

-- O escritório não troca quem é o responsável pelo processo nem o vínculo com o principal
-- (seria um jeito de puxar ou soltar processos da própria carteira).
create or replace function processos_guarda_escritorio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if escritorio_atual() is not null and (new.escritorio_id is distinct from old.escritorio_id or new.principal_id is distinct from old.principal_id) then
    raise exception 'Só o jurídico da Vulp Air troca o escritório responsável ou o processo principal';
  end if;
  return new;
end $$;
drop trigger if exists t_processos_guarda_escritorio on processos;
create trigger t_processos_guarda_escritorio before update on processos for each row execute function processos_guarda_escritorio();

-- Custas, prazos, demandas e acordos não mudam de processo pelas mãos do escritório para um processo de outro
-- (o with check acima já barra), e a demanda deixa de ter campos travados: o escritório faz tudo.
create or replace function demanda_resposta_escritorio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if escritorio_atual() is not null and new.resposta is distinct from old.resposta then
    new.respondida_em := now(); new.respondida_por := auth.uid();
    if new.status = 'aberta' then new.status := 'respondida'; end if;
  end if;
  return new;
end $$;

-- Acordo fora da alçada (POL-142): aprovado pelo jurídico (ou administrador). Escritório propõe, não aprova.
create or replace function acordos_alcada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.aprovado_por is distinct from (case when tg_op = 'UPDATE' then old.aprovado_por end)
     and new.aprovado_por is not null and coalesce(papel_atual(), '') not in ('admin', 'juridico') then
    raise exception 'Só o jurídico da Vulp Air aprova acordo fora da alçada (POL-142, 3.7)';
  end if;
  if new.fora_da_alcada and new.status in ('aceita', 'cumprida') and new.aprovado_por is null then
    raise exception 'Acordo fora da alçada precisa de aprovação do jurídico (POL-142, 3.7)';
  end if;
  return new;
end $$;
