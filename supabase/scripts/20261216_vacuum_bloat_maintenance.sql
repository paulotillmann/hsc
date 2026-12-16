-- =============================================================================
-- MANUTENÇÃO FORA DE TRANSAÇÃO — RECUPERAÇÃO DE BLOAT (VACUUM FULL / VACUUM)
-- =============================================================================
-- IMPORTANTE:
--   VACUUM e VACUUM FULL NÃO podem ser executados dentro de um bloco BEGIN/COMMIT.
--   Execute cada comando separadamente (ou via SQL Editor sem transação explícita /
--   psql em autocommit) APÓS aplicar a migration 20261216100000.
--   Recomendado rodar em janela de baixa movimentação (ex.: madrugada).
-- =============================================================================

-- 1. Recupera 282 MB de bloat em net._http_response (396 linhas vivas -> ~100 KB)
VACUUM FULL ANALYZE net._http_response;

-- 2. Recupera ~208 MB de bloat em cron.job_run_details (após retenção de 7 dias)
VACUUM FULL ANALYZE cron.job_run_details;

-- 3. Recupera ~300+ MB de TOAST em pendencias_webhook_logs (após retenção de 7 dias)
VACUUM FULL ANALYZE public.pendencias_webhook_logs;

-- 4. Atualiza Visibility Map e estatísticas das tabelas quentes (sem lock exclusivo)
VACUUM ANALYZE public.visitas;
VACUUM ANALYZE public.visitantes;
VACUUM ANALYZE public.taxa_ocupacao_dia;
VACUUM ANALYZE public.senhas;
VACUUM ANALYZE public.ordem_servico;
VACUUM ANALYZE public.pacientes_pronto_atendimento;
VACUUM ANALYZE public.pacientes_internados;
VACUUM ANALYZE public.profiles;
