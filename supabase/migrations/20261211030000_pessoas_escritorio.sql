-- Pessoas de cada escritório (contatos), com ou sem acesso ao sistema.
-- O acesso em si continua sendo dado por convite (tabela convites) e controlado em perfis; aqui fica o cadastro do contato.
create table if not exists pessoas_escritorio (
  id uuid primary key default gen_random_uuid(),
  escritorio_id uuid not null references escritorios(id) on delete cascade,
  nome text not null default '',
  email text,
  funcao text,
  acesso text not null default 'sem' check (acesso in ('sem','convidado','ativo','revogado')),
  expira date,
  convidado_em timestamptz,
  removido boolean not null default false,
  criado_em timestamptz not null default now()
);
create index if not exists pessoas_escritorio_esc on pessoas_escritorio (escritorio_id);
alter table pessoas_escritorio enable row level security;
revoke all on pessoas_escritorio from anon;
grant select, insert, update, delete on pessoas_escritorio to authenticated;
create policy interno_le on pessoas_escritorio for select to authenticated using (pode('escritorios', 'ler'));
create policy interno_insere on pessoas_escritorio for insert to authenticated with check (pode('escritorios', 'escrever'));
create policy interno_altera on pessoas_escritorio for update to authenticated using (pode('escritorios', 'escrever')) with check (pode('escritorios', 'escrever'));
create policy interno_exclui on pessoas_escritorio for delete to authenticated using (pode('escritorios', 'escrever'));
create trigger t_auditar after insert or update or delete on pessoas_escritorio for each row execute function auditar();
