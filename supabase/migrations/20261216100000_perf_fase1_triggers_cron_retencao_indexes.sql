-- =============================================================================
-- MIGRATION: PERFORMANCE FASE 1 — TRIGGERS ANTI-NOOP, RETENÇÃO 7 DIAS,
--            CRON INTELIGENTE, ÍNDICES CRÍTICOS E RPCs AGREGADAS
-- DATA: 16/12/2026
-- DESCRITIVO:
--   1. Suprime UPDATEs redundantes (no-op) nas tabelas sincronizadas via
--      suppress_redundant_updates_trigger(), eliminando >90% do WAL e eventos
--      fantasmas no supabase_realtime (ordem_servico, pacientes_pronto_atendimento,
--      pacientes_internados e cirurgias).
--      OBS: Prefixo "a_" garante execução ANTES dos triggers set_*_updated_at.
--   2. Ajusta autovacuum nas tabelas grandes/quentes para evitar bloat crônico.
--   3. Expurga logs operacionais com mais de 7 dias (pendencias_webhook_logs e
--      cron.job_run_details) e agenda limpeza diária automática via pg_cron.
--   4. Otimiza cron da fila de WhatsApp para só disparar pg_net quando houver
--      itens pendentes/vencidos (reduzindo criação de linhas em net._http_response).
--   5. Cria índices críticos faltantes (taxa_ocupacao_dia, visitas, visitantes,
--      senhas e 16 FKs sem índice) e remove índices duplicados confirmados.
--   6. Cria RPCs otimizadas: get_contagem_visitas_abertas(), get_proximo_cracha()
--      (via SEQUENCE), buscar_visitantes() e ajusta get_visitantes_cidades() para STABLE.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. TRIGGERS ANTI-NOOP (executam antes dos triggers set_*_updated_at)
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS a_skip_redundant_update ON public.ordem_servico;
CREATE TRIGGER a_skip_redundant_update
  BEFORE UPDATE ON public.ordem_servico
  FOR EACH ROW
  EXECUTE FUNCTION suppress_redundant_updates_trigger();

DROP TRIGGER IF EXISTS a_skip_redundant_update ON public.pacientes_pronto_atendimento;
CREATE TRIGGER a_skip_redundant_update
  BEFORE UPDATE ON public.pacientes_pronto_atendimento
  FOR EACH ROW
  EXECUTE FUNCTION suppress_redundant_updates_trigger();

DROP TRIGGER IF EXISTS a_skip_redundant_update ON public.pacientes_internados;
CREATE TRIGGER a_skip_redundant_update
  BEFORE UPDATE ON public.pacientes_internados
  FOR EACH ROW
  EXECUTE FUNCTION suppress_redundant_updates_trigger();

DROP TRIGGER IF EXISTS a_skip_redundant_update ON public.cirurgias;
CREATE TRIGGER a_skip_redundant_update
  BEFORE UPDATE ON public.cirurgias
  FOR EACH ROW
  EXECUTE FUNCTION suppress_redundant_updates_trigger();

-- -----------------------------------------------------------------------------
-- 2. TUNING DE AUTOVACUUM EM TABELAS QUENTES / GRANDES
-- -----------------------------------------------------------------------------
ALTER TABLE public.visitas
  SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.01);

ALTER TABLE public.visitantes
  SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);

ALTER TABLE public.ordem_servico
  SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);

ALTER TABLE public.pacientes_pronto_atendimento
  SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);

ALTER TABLE public.taxa_ocupacao_dia_setor_leito
  SET (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);

-- -----------------------------------------------------------------------------
-- 3. RETENÇÃO DE 7 DIAS PARA LOGS OPERACIONAIS (pendencias_webhook_logs + cron)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_old_operational_logs()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron, pg_temp
AS $$
BEGIN
  -- Mantém apenas últimos 7 dias de logs pesados de webhook (326 MB acumulados)
  DELETE FROM public.pendencias_webhook_logs
  WHERE created_at < timezone('utc'::text, now()) - INTERVAL '7 days';

  -- Mantém apenas últimos 7 dias do histórico de execuções do pg_cron
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'cron' AND table_name = 'job_run_details'
  ) THEN
    DELETE FROM cron.job_run_details
    WHERE start_time < timezone('utc'::text, now()) - INTERVAL '7 days';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_old_operational_logs() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cleanup_old_operational_logs() FROM anon;
REVOKE ALL ON FUNCTION public.cleanup_old_operational_logs() FROM authenticated;

-- Executa a primeira limpeza de registros com mais de 7 dias
SELECT public.cleanup_old_operational_logs();

-- Agenda limpeza diária às 03:30 UTC (00:30 BRT)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    BEGIN
      PERFORM cron.unschedule('cleanup-operational-logs-7d');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    PERFORM cron.schedule(
      'cleanup-operational-logs-7d',
      '30 3 * * *',
      $cron$SELECT public.cleanup_old_operational_logs();$cron$
    );
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 4. CRON INTELIGENTE DA FILA DE WHATSAPP (evita 1.440 reqs/dia no pg_net vazias)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_whatsapp_queue_if_pending()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.whatsapp_agendamento_queue q
    WHERE (q.status = 'pending' AND q.scheduled_for <= timezone('utc'::text, now()))
       OR (q.status = 'processing' AND q.locked_at < timezone('utc'::text, now()) - INTERVAL '5 minutes')
  ) THEN
    PERFORM public.invoke_hsc_edge_function('whatsapp-agendamento-queue', '{"action":"process"}'::jsonb);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.trigger_whatsapp_queue_if_pending() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.trigger_whatsapp_queue_if_pending() FROM anon;
REVOKE ALL ON FUNCTION public.trigger_whatsapp_queue_if_pending() FROM authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    BEGIN
      PERFORM cron.unschedule('process-whatsapp-agendamento-queue-every-min');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    PERFORM cron.schedule(
      'process-whatsapp-agendamento-queue-every-min',
      '* * * * *',
      $cron$SELECT public.trigger_whatsapp_queue_if_pending();$cron$
    );
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 5. ÍNDICES CRÍTICOS FALTANTES + 16 FKs SEM ÍNDICE + REMOÇÃO DE DUPLICADOS
-- -----------------------------------------------------------------------------

-- 5.1 taxa_ocupacao_dia (estava com 35,5% de erro 5xx por falta de índices)
CREATE INDEX IF NOT EXISTS idx_taxa_ocupacao_dia_data_horario
  ON public.taxa_ocupacao_dia (data DESC, horario_envio DESC);

CREATE INDEX IF NOT EXISTS idx_taxa_ocupacao_dia_setor_data
  ON public.taxa_ocupacao_dia (setor_id, data DESC);

CREATE INDEX IF NOT EXISTS idx_taxa_ocupacao_dia_created_by
  ON public.taxa_ocupacao_dia (created_by)
  WHERE created_by IS NOT NULL;

-- 5.2 visitas abertas (ordem correta para filtro por identificado_como + GROUP BY paciente)
CREATE INDEX IF NOT EXISTS idx_visitas_abertas_tipo_paciente
  ON public.visitas (identificado_como, paciente)
  WHERE data_hora_saida IS NULL;

-- 5.3 visitantes: índice de cidades + coluna gerada unificada com GIN trigram
CREATE INDEX IF NOT EXISTS idx_visitantes_ativo_cidade
  ON public.visitantes (cidade)
  WHERE ativo = true AND cidade IS NOT NULL;

ALTER TABLE public.visitantes
  ADD COLUMN IF NOT EXISTS busca_texto TEXT
  GENERATED ALWAYS AS (
    COALESCE(nome, '') || ' ' || COALESCE(documento, '') || ' ' || COALESCE(telefone, '')
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_visitantes_busca_texto_trgm
  ON public.visitantes USING gin (busca_texto gin_trgm_ops);

-- 5.4 senhas (tinha 0 índices secundários e 138k seq scans)
CREATE INDEX IF NOT EXISTS idx_senhas_pendente_tipo_created_at
  ON public.senhas (tipo, created_at ASC)
  WHERE status = 'pendente';

CREATE INDEX IF NOT EXISTS idx_senhas_created_at_desc
  ON public.senhas (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_senhas_called_at_desc
  ON public.senhas (called_at DESC)
  WHERE called_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_senhas_status_called_at
  ON public.senhas (status, called_at DESC);

CREATE INDEX IF NOT EXISTS idx_senhas_user_id
  ON public.senhas (user_id)
  WHERE user_id IS NOT NULL;

-- 5.5 Demais FKs sem índice (advisor 0001_unindexed_foreign_keys)
CREATE INDEX IF NOT EXISTS idx_profiles_role_id
  ON public.profiles (role_id);

CREATE INDEX IF NOT EXISTS idx_taxa_ocupacao_dia_setor_leito_leito_id
  ON public.taxa_ocupacao_dia_setor_leito (leito_id);

CREATE INDEX IF NOT EXISTS idx_taxa_leitos_setor_id
  ON public.taxa_leitos (setor_id);

CREATE INDEX IF NOT EXISTS idx_app_settings_updated_by
  ON public.app_settings (updated_by)
  WHERE updated_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_holerites_uploaded_by
  ON public.holerites (uploaded_by)
  WHERE uploaded_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_internato_notas_aluno_id
  ON public.internato_notas (aluno_id);

CREATE INDEX IF NOT EXISTS idx_internato_presencas_aluno_id
  ON public.internato_presencas (aluno_id);

CREATE INDEX IF NOT EXISTS idx_pesquisa_respostas_pergunta_id
  ON public.pesquisa_respostas (pergunta_id);

CREATE INDEX IF NOT EXISTS idx_pesquisa_respostas_respondente_id
  ON public.pesquisa_respostas (respondente_id);

CREATE INDEX IF NOT EXISTS idx_solicitacoes_cadastro_responsavel_id
  ON public.solicitacoes_cadastro (responsavel_id)
  WHERE responsavel_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_taxa_relatorio_config_updated_by
  ON public.taxa_relatorio_config (updated_by)
  WHERE updated_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_taxa_setores_usuarios_usuario_id
  ON public.taxa_setores_usuarios (usuario_id);

CREATE INDEX IF NOT EXISTS idx_whatsapp_agendamento_queue_created_by
  ON public.whatsapp_agendamento_queue (created_by)
  WHERE created_by IS NOT NULL;

-- 5.6 Índice em pendencias_webhook_logs(created_at) para acelerar retenção de 7 dias
CREATE INDEX IF NOT EXISTS idx_pendencias_webhook_logs_created_at
  ON public.pendencias_webhook_logs (created_at DESC);

-- 5.7 Remoção de índices estritamente duplicados confirmados em produção
DROP INDEX IF EXISTS public.idx_visitantes_bubble_id;
DROP INDEX IF EXISTS public.idx_ordem_servico_nr_sequencia;
DROP INDEX IF EXISTS public.idx_pacientes_pa_nr_atendimento;
DROP INDEX IF EXISTS public.idx_visitas_data_hora_entrada;

-- -----------------------------------------------------------------------------
-- 6. RPCs OTIMIZADAS (visitas abertas agregadas, crachá via SEQUENCE, visitantes)
-- -----------------------------------------------------------------------------

-- 6.1 Contagem agregada de visitas abertas por paciente (evita trafegar milhares de
--     linhas e corrige o truncamento de max_rows = 1000 do PostgREST; preserva 100%
--     os registros históricos sem alterar regra de negócio).
CREATE OR REPLACE FUNCTION public.get_contagem_visitas_abertas()
RETURNS TABLE(paciente TEXT, visitantes BIGINT, acompanhantes BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    v.paciente,
    COUNT(*) FILTER (WHERE UPPER(v.identificado_como) = 'VISITANTE') AS visitantes,
    COUNT(*) FILTER (WHERE UPPER(v.identificado_como) = 'ACOMPANHANTE') AS acompanhantes
  FROM public.visitas v
  WHERE v.data_hora_saida IS NULL
    AND v.paciente IS NOT NULL
    AND v.identificado_como IN ('VISITANTE', 'ACOMPANHANTE', 'Visitante', 'Acompanhante')
  GROUP BY v.paciente;
$$;

REVOKE ALL ON FUNCTION public.get_contagem_visitas_abertas() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_contagem_visitas_abertas() TO authenticated;

-- 6.2 Sequence e RPC O(1) para geração segura do próximo número de crachá
CREATE SEQUENCE IF NOT EXISTS public.visitas_id_cracha_seq AS INTEGER;

DO $$
DECLARE
  v_max INTEGER;
BEGIN
  SELECT COALESCE(MAX(id_cracha), 0) INTO v_max
  FROM public.visitas
  WHERE id_cracha IS NOT NULL;

  IF v_max > 0 THEN
    PERFORM setval('public.visitas_id_cracha_seq', v_max, true);
  ELSE
    PERFORM setval('public.visitas_id_cracha_seq', 1, false);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_proximo_cracha()
RETURNS INTEGER
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    ELSE nextval('public.visitas_id_cracha_seq')::INTEGER
  END;
$$;

REVOKE ALL ON FUNCTION public.get_proximo_cracha() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_proximo_cracha() TO authenticated;

-- 6.3 get_visitantes_cidades() convertida para STABLE com search_path travado
CREATE OR REPLACE FUNCTION public.get_visitantes_cidades()
RETURNS TABLE(cidade TEXT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT v.cidade
  FROM public.visitantes v
  WHERE v.ativo = true
    AND v.cidade IS NOT NULL
    AND v.cidade <> ''
  ORDER BY v.cidade;
$$;

REVOKE ALL ON FUNCTION public.get_visitantes_cidades() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_visitantes_cidades() TO authenticated;

-- 6.4 Busca paginada otimizada de visitantes usando índice GIN único em busca_texto
--     (evita que ORDER BY nome force Index Scan em idx_visitantes_nome lendo 8,94B tuplas)
CREATE OR REPLACE FUNCTION public.buscar_visitantes(
  p_busca TEXT DEFAULT NULL,
  p_cidade TEXT DEFAULT NULL,
  p_terceiro BOOLEAN DEFAULT FALSE,
  p_order_by TEXT DEFAULT 'nome',
  p_order_asc BOOLEAN DEFAULT TRUE,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE(
  id UUID,
  bubble_id TEXT,
  nome TEXT,
  documento TEXT,
  cidade TEXT,
  endereco TEXT,
  telefone TEXT,
  foto_url TEXT,
  ativo BOOLEAN,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  bloqueado BOOLEAN,
  motivo_bloqueio TEXT,
  telefone_contato TEXT,
  terceiro BOOLEAN,
  parentesco TEXT,
  total_count BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_busca TEXT := NULLIF(BTRIM(COALESCE(p_busca, '')), '');
  v_cidade TEXT := NULLIF(BTRIM(COALESCE(p_cidade, '')), '');
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
  v_offset INTEGER := GREATEST(0, COALESCE(p_offset, 0));
  v_order_col TEXT;
  v_order_dir TEXT := CASE WHEN COALESCE(p_order_asc, TRUE) THEN 'ASC' ELSE 'DESC' END;
  v_sql TEXT;
BEGIN
  v_order_col := CASE p_order_by
    WHEN 'documento' THEN 'v.documento'
    WHEN 'cidade' THEN 'v.cidade'
    WHEN 'telefone' THEN 'v.telefone'
    WHEN 'created_at' THEN 'v.created_at'
    ELSE 'v.nome'
  END;

  IF v_busca IS NOT NULL THEN
    -- Materializa o conjunto filtrado via índice GIN trigram em busca_texto ANTES de ordenar,
    -- impedindo o planejador de escolher Index Scan em idx_visitantes_nome com milhões de fetches.
    v_sql := format(
      $q$
      WITH filtrados AS MATERIALIZED (
        SELECT
          v.id, v.bubble_id, v.nome, v.documento, v.cidade, v.endereco,
          v.telefone, v.foto_url, v.ativo, v.created_at, v.updated_at,
          v.bloqueado, v.motivo_bloqueio, v.telefone_contato, v.terceiro, v.parentesco
        FROM public.visitantes v
        WHERE v.busca_texto ILIKE ('%%' || $1 || '%%')
          AND v.ativo = true
          AND v.terceiro = $2
          AND v.nome IS NOT NULL
          AND v.nome <> ''
          AND ($3::text IS NULL OR v.cidade = $3)
      ),
      contagem AS (
        SELECT COUNT(*)::BIGINT AS total FROM filtrados
      )
      SELECT
        f.id, f.bubble_id, f.nome, f.documento, f.cidade, f.endereco,
        f.telefone, f.foto_url, f.ativo, f.created_at, f.updated_at,
        f.bloqueado, f.motivo_bloqueio, f.telefone_contato, f.terceiro, f.parentesco,
        c.total AS total_count
      FROM filtrados f
      CROSS JOIN contagem c
      ORDER BY %s %s NULLS LAST, f.id ASC
      LIMIT $4 OFFSET $5
      $q$,
      REPLACE(v_order_col, 'v.', 'f.'),
      v_order_dir
    );

    RETURN QUERY EXECUTE v_sql USING v_busca, COALESCE(p_terceiro, FALSE), v_cidade, v_limit, v_offset;
  ELSE
    v_sql := format(
      $q$
      WITH contagem AS (
        SELECT COUNT(*)::BIGINT AS total
        FROM public.visitantes v
        WHERE v.ativo = true
          AND v.terceiro = $1
          AND v.nome IS NOT NULL
          AND v.nome <> ''
          AND ($2::text IS NULL OR v.cidade = $2)
      )
      SELECT
        v.id, v.bubble_id, v.nome, v.documento, v.cidade, v.endereco,
        v.telefone, v.foto_url, v.ativo, v.created_at, v.updated_at,
        v.bloqueado, v.motivo_bloqueio, v.telefone_contato, v.terceiro, v.parentesco,
        c.total AS total_count
      FROM public.visitantes v
      CROSS JOIN contagem c
      WHERE v.ativo = true
        AND v.terceiro = $1
        AND v.nome IS NOT NULL
        AND v.nome <> ''
        AND ($2::text IS NULL OR v.cidade = $2)
      ORDER BY %s %s NULLS LAST, v.id ASC
      LIMIT $3 OFFSET $4
      $q$,
      v_order_col,
      v_order_dir
    );

    RETURN QUERY EXECUTE v_sql USING COALESCE(p_terceiro, FALSE), v_cidade, v_limit, v_offset;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.buscar_visitantes(TEXT, TEXT, BOOLEAN, TEXT, BOOLEAN, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.buscar_visitantes(TEXT, TEXT, BOOLEAN, TEXT, BOOLEAN, INTEGER, INTEGER) TO authenticated;
