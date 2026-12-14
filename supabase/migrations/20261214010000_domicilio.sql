-- Domicílio Judicial Eletrônico: lista as comunicações (sem abrir o inteiro teor, que registraria ciência).
-- Dias úteis: de hora em hora, das 07h23 às 19h23 (horário de Brasília). Sábado e domingo: uma vez, às 09h23.
-- Sem as credenciais DOMICILIO_CLIENT_ID / DOMICILIO_CLIENT_SECRET, o robô apenas registra que não há credencial.
select cron.schedule('robo-domicilio',     '23 10-22 * * 1-5', $$select chamar_robos(array['domicilio','ler'])$$);
select cron.schedule('robo-domicilio-fds', '23 12 * * 0,6',    $$select chamar_robos(array['domicilio'])$$);
