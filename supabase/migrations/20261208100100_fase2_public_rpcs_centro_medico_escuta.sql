-- =====================================================================
-- MIGRATION: FASE 2.2 - HARDENING DE RPCS PÚBLICAS (CENTRO MÉDICO & ESCUTA)
-- DATA: 08/12/2026
-- DESCRITIVO:
--   1. Adiciona confirmation_token UUID em centro_medico_kanban_cards.
--   2. Dropa todas as sobrecargas antigas de confirmar_presenca_paciente.
--   3. Recria obter_detalhes_consulta_publica (sem telefone/convenio) e
--      confirmar_presenca_paciente (somente UPDATE de status em card
--      já existente — nunca INSERT nem sobrescrita de PII por anon).
--   4. Cria consultar_status_denuncia_publica(p_protocolo) retornando
--      apenas status/categoria/timeline (nunca PII do relator).
-- =====================================================================

-- 1. Centro Médico: adicionar confirmation_token opaco
DO $$
BEGIN
  IF to_regclass('public.centro_medico_kanban_cards') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'centro_medico_kanban_cards'
        AND column_name = 'confirmation_token'
    ) THEN
      ALTER TABLE public.centro_medico_kanban_cards
        ADD COLUMN confirmation_token UUID DEFAULT gen_random_uuid() NOT NULL;
    END IF;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_cm_kanban_confirmation_token
      ON public.centro_medico_kanban_cards (confirmation_token);
  END IF;
END $$;

-- 2. Dropar TODAS as sobrecargas antigas de confirmar_presenca_paciente e obter_detalhes_consulta_publica
DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('confirmar_presenca_paciente', 'obter_detalhes_consulta_publica')
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', fn.sig);
  END LOOP;
END $$;

-- 3. Recriar obter_detalhes_consulta_publica (sem telefone nem convênio)
CREATE OR REPLACE FUNCTION public.obter_detalhes_consulta_publica(p_card_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row RECORD;
BEGIN
  IF p_card_id IS NULL OR LENGTH(TRIM(p_card_id)) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT
    card_id,
    paciente,
    medico,
    crm,
    especialidade,
    data_consulta,
    horario,
    consultorio,
    status,
    confirmado_pelo_paciente,
    confirmado_em
  INTO v_row
  FROM public.centro_medico_kanban_cards
  WHERE confirmation_token::text = TRIM(p_card_id)
     OR card_id = TRIM(p_card_id)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'card_id', v_row.card_id,
    'paciente', v_row.paciente,
    'medico', v_row.medico,
    'crm', v_row.crm,
    'especialidade', v_row.especialidade,
    'data_consulta', v_row.data_consulta,
    'horario', v_row.horario,
    'consultorio', v_row.consultorio,
    'status', v_row.status,
    'confirmado_pelo_paciente', COALESCE(v_row.confirmado_pelo_paciente, false),
    'confirmado_em', v_row.confirmado_em
  );
END;
$$;

REVOKE ALL ON FUNCTION public.obter_detalhes_consulta_publica(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.obter_detalhes_consulta_publica(TEXT) TO anon, authenticated;

-- 4. Recriar confirmar_presenca_paciente (somente UPDATE de status em registro existente; nunca INSERT/sobrescrita de PII)
CREATE OR REPLACE FUNCTION public.confirmar_presenca_paciente(
  p_token_or_card_id TEXT,
  p_status TEXT DEFAULT 'Confirmadas'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_id TEXT := TRIM(COALESCE(p_token_or_card_id, ''));
  v_clean_status TEXT := TRIM(COALESCE(p_status, 'Confirmadas'));
  v_is_confirmed BOOLEAN := (v_clean_status = 'Confirmadas');
  v_now_br TEXT := TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI');
  v_updated_card_id TEXT;
BEGIN
  IF v_clean_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Identificador da consulta inválido.');
  END IF;

  IF v_clean_status NOT IN ('Confirmadas', 'Remarcar', 'Canceladas') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Status inválido.');
  END IF;

  UPDATE public.centro_medico_kanban_cards
  SET
    status = v_clean_status,
    confirmado_pelo_paciente = v_is_confirmed,
    confirmado_em = CASE WHEN v_is_confirmed THEN v_now_br ELSE NULL END,
    updated_at = NOW()
  WHERE confirmation_token::text = v_clean_id
     OR card_id = v_clean_id
  RETURNING card_id INTO v_updated_card_id;

  IF v_updated_card_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Consulta não encontrada.');
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'card_id', v_updated_card_id,
    'status', v_clean_status,
    'confirmado_em', CASE WHEN v_is_confirmed THEN v_now_br ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.confirmar_presenca_paciente(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirmar_presenca_paciente(TEXT, TEXT) TO anon, authenticated;

-- 5. Escuta Santa Casa: RPC pública segura para acompanhamento por protocolo (sem PII do relator)
CREATE OR REPLACE FUNCTION public.consultar_status_denuncia_publica(p_protocolo TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean TEXT := UPPER(TRIM(COALESCE(p_protocolo, '')));
  v_row RECORD;
BEGIN
  IF v_clean = '' OR LENGTH(v_clean) < 8 THEN
    RETURN NULL;
  END IF;

  IF to_regclass('public.denuncias') IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    id,
    protocolo,
    categoria,
    categoria_label,
    data_submetida,
    status,
    prioridade,
    timeline
  INTO v_row
  FROM public.denuncias
  WHERE UPPER(protocolo) = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'protocolo', v_row.protocolo,
    'categoria', v_row.categoria,
    'categoria_label', v_row.categoria_label,
    'data_submetida', v_row.data_submetida,
    'status', v_row.status,
    'prioridade', v_row.prioridade,
    'timeline', COALESCE(v_row.timeline, '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consultar_status_denuncia_publica(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consultar_status_denuncia_publica(TEXT) TO anon, authenticated;
