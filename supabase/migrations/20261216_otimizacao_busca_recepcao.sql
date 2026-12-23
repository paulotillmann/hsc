-- Migration: Otimização de performance nas buscas de Pacientes, Visitantes e Visitas (Módulo Recepção)
-- 1. Habilita pg_trgm para acelerar buscas ILIKE '%termo%' (wildcard inicial) via índices GIN
-- 2. Cria índices parciais e compostos em visitantes, visitas e pacientes_internados
-- 3. Cria RPC get_contagem_visitas_abertas() para agregar contagem de visitas em aberto no PostgreSQL

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============================================================================
-- 1. ÍNDICES EM public.visitantes
-- ============================================================================

-- Índices trigram (GIN) para busca por nome, documento e telefone (ILIKE '%...%')
CREATE INDEX IF NOT EXISTS idx_visitantes_nome_trgm
  ON public.visitantes USING gin (nome gin_trgm_ops)
  WHERE ativo = true;

CREATE INDEX IF NOT EXISTS idx_visitantes_documento_trgm
  ON public.visitantes USING gin (documento gin_trgm_ops)
  WHERE ativo = true AND documento IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_visitantes_telefone_trgm
  ON public.visitantes USING gin (telefone gin_trgm_ops)
  WHERE ativo = true AND telefone IS NOT NULL;

-- Índices B-tree parciais para listagem paginada padrão e filtro por cidade
CREATE INDEX IF NOT EXISTS idx_visitantes_ativo_terceiro_nome
  ON public.visitantes (terceiro, nome)
  WHERE ativo = true AND nome IS NOT NULL AND nome <> '';

CREATE INDEX IF NOT EXISTS idx_visitantes_ativo_terceiro_cidade_nome
  ON public.visitantes (terceiro, cidade, nome)
  WHERE ativo = true AND nome IS NOT NULL AND nome <> '';

-- ============================================================================
-- 2. ÍNDICES EM public.visitas
-- ============================================================================

-- Índice parcial para visitas em aberto (acelera contagens, KPIs e saída em lote)
CREATE INDEX IF NOT EXISTS idx_visitas_abertas_paciente_tipo
  ON public.visitas (paciente, identificado_como)
  WHERE data_hora_saida IS NULL;

-- Histórico de visitas por visitante
CREATE INDEX IF NOT EXISTS idx_visitas_visitante_id_entrada
  ON public.visitas (visitante_id, data_hora_entrada DESC)
  WHERE visitante_id IS NOT NULL;

-- Histórico de visitas por paciente
CREATE INDEX IF NOT EXISTS idx_visitas_paciente_entrada
  ON public.visitas (paciente, data_hora_entrada DESC);

-- Busca parcial por nome de paciente no relatório de visitas
CREATE INDEX IF NOT EXISTS idx_visitas_paciente_trgm
  ON public.visitas USING gin (paciente gin_trgm_ops);

-- Busca do próximo número de crachá (ORDER BY id_cracha DESC LIMIT 1)
CREATE INDEX IF NOT EXISTS idx_visitas_id_cracha_desc
  ON public.visitas (id_cracha DESC)
  WHERE id_cracha IS NOT NULL;

-- Busca de saída por QRCode
CREATE INDEX IF NOT EXISTS idx_visitas_qrcode
  ON public.visitas (qrcode)
  WHERE qrcode IS NOT NULL;

-- ============================================================================
-- 3. ÍNDICES EM public.pacientes_internados
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_pacientes_internados_ativo_nome
  ON public.pacientes_internados (nome_idade)
  WHERE ativo = true;

-- ============================================================================
-- 4. RPC: Contagem agregada de visitas em aberto por paciente
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_contagem_visitas_abertas()
RETURNS TABLE (
  paciente text,
  visitantes bigint,
  acompanhantes bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    v.paciente,
    COUNT(*) FILTER (WHERE UPPER(TRIM(v.identificado_como)) = 'VISITANTE')::bigint AS visitantes,
    COUNT(*) FILTER (WHERE UPPER(TRIM(v.identificado_como)) = 'ACOMPANHANTE')::bigint AS acompanhantes
  FROM public.visitas v
  WHERE v.data_hora_saida IS NULL
    AND v.paciente IS NOT NULL
    AND UPPER(TRIM(v.identificado_como)) IN ('VISITANTE', 'ACOMPANHANTE')
  GROUP BY v.paciente;
$$;

REVOKE ALL ON FUNCTION public.get_contagem_visitas_abertas() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_contagem_visitas_abertas() TO authenticated;
