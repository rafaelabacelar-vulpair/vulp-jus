-- Parte contrária e polo automáticos, pelos destinatários das publicações do DJEN e pelas partes do Domicílio.
-- Passada única nos processos que já estão sem parte ou com polo a revisar: 25 por rodada, a cada 30 minutos,
-- até acabar (depois disso a rodada não faz nada). Nunca troca parte ou polo que o jurídico já definiu.
alter table processos add column if not exists partes_consultado_em timestamptz;
select cron.schedule('robo-djen-partes', '50,20 * * * *', $$select chamar_robos(array['djen_partes'])$$);
