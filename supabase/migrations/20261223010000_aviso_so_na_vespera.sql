-- Aviso único de prazo, na véspera (Micaelly, 23/12/2026): sai o lembrete das 14h37 com prazos de hoje e vencidos.
-- O horário continua para as demandas. A regra da véspera fica no robô `alertas`.
select cron.schedule('robo-demandas', '37 17 * * 1-5', $$select chamar_robos(array['demandas'])$$);
