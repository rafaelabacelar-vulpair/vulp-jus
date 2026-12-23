-- Publicação descartada (ou "ciência, sem prazo") não deixa prazo aberto para trás (retorno da Micaelly, 23/12/2026).
-- O prazo não é apagado: vira "cancelado" ("Descartado" na tela), fica na ficha do processo e pode ser reaberto.
create or replace function publicacoes_descarta_prazos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update prazos set status = 'cancelado' where publicacao_id = new.id and status = 'aberto';
  return null;
end $$;
revoke all on function publicacoes_descarta_prazos() from public, anon, authenticated;
drop trigger if exists t_publicacoes_descarta_prazos on publicacoes;
create trigger t_publicacoes_descarta_prazos after update of status on publicacoes
  for each row when (new.status in ('descartada', 'sem_prazo') and new.status is distinct from old.status)
  execute function publicacoes_descarta_prazos();

-- Os que já ficaram abertos assim.
update prazos z set status = 'cancelado'
  from publicacoes x
 where x.id = z.publicacao_id and z.status = 'aberto' and x.status in ('descartada', 'sem_prazo');
