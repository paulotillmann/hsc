-- =====================================================================
-- MIGRATION: FASE 3 - REGULARIZAR PUBLICAÇÃO supabase_realtime
-- DATA: 08/12/2026
-- DESCRITIVO:
--   1. Remove public.tasy_snapshots_diarios da publicação (tabela órfã
--      sem consumidor Realtime no frontend, evitando tráfego WAL inútil).
--   2. Declara explicitamente (de forma idempotente) as 6 tabelas
--      consumidas no frontend que estavam fora das migrations.
-- =====================================================================

DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  -- 1. Remover tasy_snapshots_diarios se estiver na publicação
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'tasy_snapshots_diarios'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.tasy_snapshots_diarios;
  END IF;

  -- 2. Garantir na publicação todas as tabelas consumidas pelo frontend
  FOREACH v_tbl IN ARRAY ARRAY[
    'cirurgias',
    'centro_medico_kanban_cards',
    'pacientes_pronto_atendimento',
    'visitantes',
    'senhas',
    'configuracoes_tv'
  ] LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM pg_publication_tables
         WHERE pubname = 'supabase_realtime'
           AND schemaname = 'public'
           AND tablename = v_tbl
       ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END $$;
