-- Migration: RPC para relatório de movimentação por setor/clínica
-- Resolve o limite padrão de 1.000 linhas do PostgREST fazendo a agregação diretamente no PostgreSQL.

CREATE INDEX IF NOT EXISTS idx_visitas_data_hora_entrada
  ON public.visitas (data_hora_entrada);

CREATE OR REPLACE FUNCTION public.relatorio_movimentacao_por_setor(
  p_data_inicio timestamptz,
  p_data_fim timestamptz
)
RETURNS TABLE (
  sector text,
  visitantes bigint,
  acompanhantes bigint,
  terceiros bigint,
  total bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH base AS (
    SELECT
      UPPER(COALESCE(NULLIF(TRIM(v.identificado_como), ''), 'VISITANTE')) AS tipo,
      TRIM(COALESCE(v.clinica, '')) AS clinica_trim,
      TRIM(COALESCE(v.setor_acesso_terceiro, '')) AS setor_terceiro_trim
    FROM public.visitas v
    WHERE v.data_hora_entrada >= p_data_inicio
      AND v.data_hora_entrada <= p_data_fim
  ),
  normalizado AS (
    SELECT
      tipo,
      CASE
        WHEN tipo IN ('TERCEIRO', 'PRESTADOR DE SERVIÇO', 'EXAME EXTERNO', 'ENTREGADOR') THEN
          COALESCE(NULLIF(UPPER(setor_terceiro_trim), ''), 'NÃO INFORMADO')
        ELSE
          COALESCE(NULLIF(UPPER(clinica_trim), ''), 'NÃO INFORMADO')
      END AS sector
    FROM base
  )
  SELECT
    n.sector,
    COUNT(*) FILTER (WHERE n.tipo = 'VISITANTE')::bigint AS visitantes,
    COUNT(*) FILTER (WHERE n.tipo = 'ACOMPANHANTE')::bigint AS acompanhantes,
    COUNT(*) FILTER (WHERE n.tipo NOT IN ('VISITANTE', 'ACOMPANHANTE'))::bigint AS terceiros,
    COUNT(*)::bigint AS total
  FROM normalizado n
  GROUP BY n.sector
  ORDER BY total DESC, n.sector ASC;
$$;

REVOKE ALL ON FUNCTION public.relatorio_movimentacao_por_setor(timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.relatorio_movimentacao_por_setor(timestamptz, timestamptz) TO authenticated;
