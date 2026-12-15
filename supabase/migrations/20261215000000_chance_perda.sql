-- "Perda" na chance de recuperação (pedido da Fernanda, 15/12/2026): crédito que o jurídico considera perdido.
-- Vale só para processos com a Vulp autora; o prognóstico dos processos em que a Vulp é ré continua
-- provável, possível ou remoto.
alter type prognostico add value if not exists 'perda';

alter table processos drop constraint if exists processos_prognostico_sem_perda;
alter table processos add constraint processos_prognostico_sem_perda check (prognostico is null or prognostico::text <> 'perda');
