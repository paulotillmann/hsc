-- =====================================================================
-- MIGRATION: CORRIGIR CAMPO 'encontrado' EM obter_detalhes_consulta_publica
-- DATA: 09/12/2026
-- DESCRITIVO: Inclui 'encontrado': true no JSONB retornado pela RPC
--             obter_detalhes_consulta_publica, esperado por
--             ConfirmarConsultaPublica.tsx (linha 107).
-- =====================================================================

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
    RETURN jsonb_build_object('encontrado', false);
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
    RETURN jsonb_build_object('encontrado', false);
  END IF;

  RETURN jsonb_build_object(
    'encontrado', true,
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
