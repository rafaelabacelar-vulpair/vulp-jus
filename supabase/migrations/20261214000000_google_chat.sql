-- Google Chat: lembrete da tarde (14h37, dias úteis) com os prazos que vencem hoje ou já venceram e seguem abertos.
-- O resumo das 07h37 e as publicações urgentes vão para o Chat pelos robôs que já existem (alertas e ler).
-- Tudo só acontece quando o segredo GCHAT_WEBHOOK_URL está definido nas Edge Functions.
select cron.schedule('robo-demandas', '37 17 * * 1-5', $$select chamar_robos(array['demandas','chat_prazos'])$$);
