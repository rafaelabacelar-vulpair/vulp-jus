-- Projetos novos do Supabase não dão mais acesso automático às tabelas para os papéis da API.
-- Libera o acesso para usuários logados (authenticated); quem decide o que cada um vê continua sendo o RLS.
-- O papel anon (sem login) continua sem acesso a nada.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;

-- Auditoria: só leitura, sempre.
revoke insert, update, delete, truncate on auditoria from authenticated;
-- Robôs: só o agendador chama.
revoke all on function chamar_robos(text[]) from public, anon, authenticated;
