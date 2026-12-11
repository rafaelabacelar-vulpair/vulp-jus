-- Robôs agendados dentro do próprio Supabase: pg_cron dispara, pg_net chama a Edge Function `robos`
-- com x-region: sa-east-1 (execução em São Paulo). Horários em UTC (São Paulo = UTC-3).
--
-- Antes de aplicar em produção, crie os segredos no Vault (SQL Editor):
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/robos', 'robos_url');
--   select vault.create_secret('<mesmo valor de ROBO_SEGREDO>', 'robo_segredo');

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Leitura das publicações: sinaliza divergência entre IA e prazo expresso no texto
alter table publicacoes add column if not exists conferir boolean not null default false;
alter table publicacoes add column if not exists motivo_conferir text;

create or replace function chamar_robos(jobs text[]) returns bigint
language sql security definer set search_path = public, extensions as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'robos_url'),
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-region', 'sa-east-1',
      'x-robo-segredo', (select decrypted_secret from vault.decrypted_secrets where name = 'robo_segredo')),
    body := jsonb_build_object('jobs', to_jsonb(jobs)),
    timeout_milliseconds := 300000);
$$;
revoke all on function chamar_robos(text[]) from public, anon, authenticated;

-- DJEN: 06:07 e 13:07 (SP), dias úteis
select cron.schedule('robo-djen',     '7 9,16 * * 1-5',     $$select chamar_robos(array['djen'])$$);
-- Varredura da carteira processo a processo (rede de segurança): a cada 30 min, das 07h às 19h (SP), dias úteis
select cron.schedule('robo-djen-carteira', '15,45 10-22 * * 1-5', $$select chamar_robos(array['djen_carteira'])$$);
-- Leitura das publicações novas: a cada 20 min, das 06h às 20h (SP), dias úteis
select cron.schedule('robo-ler',      '*/20 9-23 * * 1-5',  $$select chamar_robos(array['ler'])$$);
-- DataJud: lote a cada 30 min (40 processos por vez; a carteira inteira é revista algumas vezes por dia)
select cron.schedule('robo-datajud',  '*/30 * * * *',       $$select chamar_robos(array['datajud'])$$);
-- Índices do Banco Central e recálculo dos valores: 05:41 (SP)
select cron.schedule('robo-valores',  '41 8 * * *',         $$select chamar_robos(array['indices','valores'])$$);
-- Resumo de prazos e envio de demandas: 07:37 (SP), dias úteis; demandas também às 14:37
select cron.schedule('robo-alertas',  '37 10 * * 1-5',      $$select chamar_robos(array['alertas','demandas'])$$);
select cron.schedule('robo-demandas', '37 17 * * 1-5',      $$select chamar_robos(array['demandas'])$$);
-- Convites de acesso (advogados externos): enviados em até 10 minutos, todos os dias.
-- Só chama o robô quando há convite pendente, para não gastar chamadas à toa.
select cron.schedule('robo-convites', '*/10 * * * *',
  $$select chamar_robos(array['convites']) where exists (select 1 from public.convites where enviado_em is null and usado_em is null and expira_em > now())$$);

-- Saúde dos robôs: última execução de cada um
create or replace view v_robos with (security_invoker = true) as
select distinct on (job) job, iniciado_em, terminado_em, status, resumo
from execucoes order by job, iniciado_em desc;
