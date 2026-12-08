-- =====================================================================
-- MIGRATION: FASE 4 - ÍNDICES EM FKS, set_updated_at() E SOFT DELETE
-- DATA: 08/12/2026
-- DESCRITIVO:
--   1. Cria índices B-tree nas FKs e colunas de filtro/ordenação sem índice.
--   2. Padroniza função única public.set_updated_at() e cria triggers
--      faltantes em tasy_snapshots_diarios, internato_reposicoes e
--      rh_candidatos_triagem.
--   3. Adiciona deleted_at TIMESTAMPTZ (soft delete) em tabelas auditáveis.
-- =====================================================================

-- 1. Função única padronizada de updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 2. Índices B-tree em FKs e colunas de filtro frequente (100% defensivo)
DO $$
BEGIN
  -- plantao_ti_escala
  IF to_regclass('public.plantao_ti_escala') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_plantao_ti_escala_usuario_id ON public.plantao_ti_escala (usuario_id);
  END IF;

  -- solicitacoes_prontuario (não tinha nenhum índice secundário)
  IF to_regclass('public.solicitacoes_prontuario') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_solicitacoes_prontuario_responsavel_id ON public.solicitacoes_prontuario (responsavel_id);
    CREATE INDEX IF NOT EXISTS idx_solicitacoes_prontuario_status ON public.solicitacoes_prontuario (status);
    CREATE INDEX IF NOT EXISTS idx_solicitacoes_prontuario_numero ON public.solicitacoes_prontuario (numero_solicitacao);
    CREATE INDEX IF NOT EXISTS idx_solicitacoes_prontuario_created_at ON public.solicitacoes_prontuario (created_at DESC);
  END IF;

  -- historico_solicitacoes_prontuario
  IF to_regclass('public.historico_solicitacoes_prontuario') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_hist_sol_prontuario_solicitacao_id ON public.historico_solicitacoes_prontuario (solicitacao_id);
    CREATE INDEX IF NOT EXISTS idx_hist_sol_prontuario_usuario_id ON public.historico_solicitacoes_prontuario (usuario_id);
  END IF;

  -- historico_solicitacoes_cadastro
  IF to_regclass('public.historico_solicitacoes_cadastro') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_hist_sol_cadastro_solicitacao_id ON public.historico_solicitacoes_cadastro (solicitacao_id);
    CREATE INDEX IF NOT EXISTS idx_hist_sol_cadastro_usuario_id ON public.historico_solicitacoes_cadastro (usuario_id);
  END IF;

  -- internato_reposicoes
  IF to_regclass('public.internato_reposicoes') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_internato_reposicoes_aluno_id ON public.internato_reposicoes (aluno_id);
    CREATE INDEX IF NOT EXISTS idx_internato_reposicoes_turma_id ON public.internato_reposicoes (turma_id);
  END IF;

  -- internato_agenda e internato_notas
  IF to_regclass('public.internato_agenda') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_internato_agenda_professor_id ON public.internato_agenda (professor_id);
  END IF;
  IF to_regclass('public.internato_notas') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_internato_notas_professor_id ON public.internato_notas (professor_id);
  END IF;

  -- repasse_itens e repasse_competencias
  IF to_regclass('public.repasse_itens') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_repasse_itens_medico_id ON public.repasse_itens (medico_id);
    CREATE INDEX IF NOT EXISTS idx_repasse_itens_setor_id ON public.repasse_itens (setor_id);
  END IF;
  IF to_regclass('public.repasse_competencias') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_repasse_competencias_created_by ON public.repasse_competencias (created_by);
  END IF;

  -- rh_candidatos_triagem
  IF to_regclass('public.rh_candidatos_triagem') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_rh_candidatos_feedback_por ON public.rh_candidatos_triagem (feedback_enviado_por);
  END IF;

  -- whatsapp_agendamento_notification_logs
  IF to_regclass('public.whatsapp_agendamento_notification_logs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_whatsapp_agend_logs_card_id ON public.whatsapp_agendamento_notification_logs (card_id);
  END IF;

  -- centro_medico_kanban_cards
  IF to_regclass('public.centro_medico_kanban_cards') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_cm_kanban_data_consulta ON public.centro_medico_kanban_cards (data_consulta);
    CREATE INDEX IF NOT EXISTS idx_cm_kanban_status ON public.centro_medico_kanban_cards (status);
  END IF;
END $$;

-- 3. Triggers de updated_at faltantes
DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'tasy_snapshots_diarios',
    'internato_reposicoes',
    'rh_candidatos_triagem'
  ] LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = v_tbl AND column_name = 'updated_at'
       ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_set_updated_at ON public.%I', v_tbl);
      EXECUTE format(
        'CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
        v_tbl
      );
    END IF;
  END LOOP;
END $$;

-- 4. Soft delete (deleted_at TIMESTAMPTZ) em tabelas críticas auditáveis
DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'denuncias',
    'solicitacoes_prontuario',
    'solicitacoes_cadastro',
    'repasse_competencias',
    'repasse_itens',
    'rh_candidatos_triagem'
  ] LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL', v_tbl);
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (deleted_at) WHERE deleted_at IS NULL', 'idx_' || v_tbl || '_active', v_tbl);
    END IF;
  END LOOP;
END $$;
