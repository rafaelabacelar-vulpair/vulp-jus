-- Trocar o escritório do processo leva junto os prazos abertos que estavam com o escritório anterior.
-- Sem isso, o e-mail de prazos continuava mostrando "Jurídico interno Vulp Air" depois da troca (22/12/2026).
create or replace function processos_escritorio_prazos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update prazos set escritorio_id = new.escritorio_id
   where processo_id = new.id and status = 'aberto' and escritorio_id is not distinct from old.escritorio_id;
  return null;
end $$;
revoke all on function processos_escritorio_prazos() from public, anon, authenticated;
drop trigger if exists t_processos_escritorio_prazos on processos;
create trigger t_processos_escritorio_prazos after update of escritorio_id on processos
  for each row when (new.escritorio_id is distinct from old.escritorio_id) execute function processos_escritorio_prazos();

-- Trocas já feitas: prazos abertos que ficaram no jurídico interno enquanto o processo já tem outro escritório.
update prazos z set escritorio_id = p.escritorio_id
  from processos p, escritorios i
 where p.id = z.processo_id and z.status = 'aberto' and i.nome = 'Jurídico interno Vulp Air'
   and z.escritorio_id = i.id and p.escritorio_id is not null and p.escritorio_id <> i.id;
