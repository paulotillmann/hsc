-- =====================================================================
-- MIGRATION: MÓDULO PROCESSUAL DO INTERNATO
-- DATA: 2026-12-23
-- DESCRITIVO:
--   1. Cadastra o módulo 'internato-processual' em public.modules
--   2. Adiciona vínculo user_id em public.internato_professores
--   3. Cria RPC segura para Secretaria listar usuários do portal ao vincular professor
--   4. Cria tabela public.internato_processual_avaliacoes com RLS granular
--   5. Cria trigger que recalcula automaticamente a média de todos os avaliadores
--      e sincroniza a nota 'Processual' e 'Nota Final' em public.internato_notas
--   6. Atualiza policies de SELECT das tabelas do Internato para o novo módulo
-- =====================================================================

BEGIN;

-- 1. Inserir módulo 'internato-processual' se não existir
INSERT INTO public.modules (name, slug, icon, description, is_active, sort_order, is_system)
SELECT
  'Processual',
  'internato-processual',
  'ClipboardCheck',
  'Lançamento de avaliação cognitiva processual dos alunos do Internato pelos médicos preceptores',
  true,
  42,
  false
WHERE NOT EXISTS (
  SELECT 1 FROM public.modules WHERE slug = 'internato-processual'
);

-- Atribuir permissão inicial para o perfil 'admin'
INSERT INTO public.role_module_permissions (role_id, module_id)
SELECT r.id, m.id
FROM public.roles r
CROSS JOIN public.modules m
WHERE m.slug = 'internato-processual'
  AND r.slug = 'admin'
ON CONFLICT DO NOTHING;

-- 2. Vincular usuário autenticado (profiles.id) em public.internato_professores
ALTER TABLE public.internato_professores
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS internato_professores_user_id_unique_idx
  ON public.internato_professores (user_id)
  WHERE user_id IS NOT NULL;

COMMENT ON COLUMN public.internato_professores.user_id IS
  'Vínculo opcional do professor/médico com o usuário autenticado do portal (profiles.id) para identificar automaticamente sua especialidade no módulo Processual.';

-- Backfill seguro por e-mail para professores já cadastrados cujo e-mail coincide com um usuário do portal
WITH matched_users AS (
  SELECT DISTINCT ON (LOWER(TRIM(pr.email)))
    ip.id AS professor_id,
    pr.id AS profile_id
  FROM public.internato_professores ip
  JOIN public.profiles pr
    ON LOWER(TRIM(ip.email)) = LOWER(TRIM(pr.email))
  WHERE ip.user_id IS NULL
    AND ip.email IS NOT NULL
    AND TRIM(ip.email) <> ''
    AND COALESCE(pr.is_blocked, false) = false
    AND NOT EXISTS (
      SELECT 1
      FROM public.internato_professores existing
      WHERE existing.user_id = pr.id
    )
  ORDER BY LOWER(TRIM(pr.email)), ip.created_at ASC
)
UPDATE public.internato_professores ip
SET user_id = mu.profile_id
FROM matched_users mu
WHERE ip.id = mu.professor_id;

-- 3. RPC segura para a Secretaria listar usuários ativos do portal (apenas id, full_name, email)
CREATE OR REPLACE FUNCTION public.list_internato_portal_users()
RETURNS TABLE (
  id UUID,
  full_name TEXT,
  email TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.user_has_module('internato-secretaria') THEN
    RAISE EXCEPTION 'Acesso negado: permissão de Secretaria do Internato necessária.';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.full_name::TEXT,
    p.email::TEXT
  FROM public.profiles p
  WHERE COALESCE(p.is_blocked, false) = false
  ORDER BY COALESCE(p.full_name, p.email, '') ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_internato_portal_users() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_internato_portal_users() TO authenticated;

-- 4. Criar tabela de avaliações processuais diárias por avaliador
CREATE TABLE IF NOT EXISTS public.internato_processual_avaliacoes (
  id UUID DEFAULT gen_random_uuid() NOT NULL,
  turma_id UUID NOT NULL REFERENCES public.internato_turmas(id) ON DELETE CASCADE,
  aluno_id UUID NOT NULL REFERENCES public.internato_alunos(id) ON DELETE CASCADE,
  professor_id UUID REFERENCES public.internato_professores(id) ON DELETE SET NULL,
  avaliador_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  avaliador_nome VARCHAR(255) NOT NULL,
  clinica VARCHAR(50) NOT NULL,
  especialidade VARCHAR(100) NOT NULL,
  modelo_key VARCHAR(50) NOT NULL,
  cenario VARCHAR(100),
  data_avaliacao DATE NOT NULL,
  itens JSONB NOT NULL DEFAULT '[]'::jsonb,
  nota_total NUMERIC(5, 2) NOT NULL CHECK (nota_total >= 0 AND nota_total <= 30),
  observacao TEXT,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,

  CONSTRAINT internato_processual_avaliacoes_pkey PRIMARY KEY (id),
  CONSTRAINT internato_processual_avaliacoes_unique UNIQUE (
    turma_id,
    aluno_id,
    clinica,
    especialidade,
    avaliador_user_id,
    data_avaliacao
  )
);

-- Índices para performance das consultas e do trigger de consolidação
CREATE INDEX IF NOT EXISTS internato_processual_turma_clinica_aluno_idx
  ON public.internato_processual_avaliacoes (turma_id, clinica, aluno_id);

CREATE INDEX IF NOT EXISTS internato_processual_aluno_clinica_data_idx
  ON public.internato_processual_avaliacoes (aluno_id, clinica, data_avaliacao DESC);

CREATE INDEX IF NOT EXISTS internato_processual_avaliador_data_idx
  ON public.internato_processual_avaliacoes (avaliador_user_id, data_avaliacao DESC);

-- 5. Trigger de updated_at automático
CREATE OR REPLACE FUNCTION public.trg_internato_processual_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_updated_at_internato_processual ON public.internato_processual_avaliacoes;
CREATE TRIGGER set_updated_at_internato_processual
  BEFORE UPDATE ON public.internato_processual_avaliacoes
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_internato_processual_set_updated_at();

-- 6. Função e trigger para consolidar automaticamente a média de todos os avaliadores em internato_notas
CREATE OR REPLACE FUNCTION public.recalcular_internato_nota_processual(
  p_turma_id UUID,
  p_aluno_id UUID,
  p_clinica VARCHAR,
  p_professor_user_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count INTEGER;
  v_media NUMERIC(5, 2);
  v_soma_componentes NUMERIC(6, 2);
  v_componentes_count INTEGER;
BEGIN
  SELECT
    COUNT(*),
    ROUND(AVG(nota_total)::numeric, 2)
  INTO v_count, v_media
  FROM public.internato_processual_avaliacoes
  WHERE turma_id = p_turma_id
    AND aluno_id = p_aluno_id
    AND clinica = p_clinica;

  IF v_count > 0 AND v_media IS NOT NULL THEN
    INSERT INTO public.internato_notas (
      turma_id,
      aluno_id,
      clinica,
      descricao,
      nota,
      professor_id,
      updated_at
    )
    VALUES (
      p_turma_id,
      p_aluno_id,
      p_clinica,
      'Processual',
      LEAST(30.00, GREATEST(0.00, v_media)),
      p_professor_user_id,
      timezone('utc'::text, now())
    )
    ON CONFLICT (turma_id, aluno_id, clinica, descricao)
    DO UPDATE SET
      nota = EXCLUDED.nota,
      professor_id = COALESCE(EXCLUDED.professor_id, public.internato_notas.professor_id),
      updated_at = timezone('utc'::text, now());
  ELSE
    DELETE FROM public.internato_notas
    WHERE turma_id = p_turma_id
      AND aluno_id = p_aluno_id
      AND clinica = p_clinica
      AND descricao = 'Processual';
  END IF;

  -- Recalcular Nota Final a partir dos 5 componentes oficiais
  SELECT
    COUNT(*),
    COALESCE(SUM(nota), 0)
  INTO v_componentes_count, v_soma_componentes
  FROM public.internato_notas
  WHERE turma_id = p_turma_id
    AND aluno_id = p_aluno_id
    AND clinica = p_clinica
    AND descricao IN ('Teórica', 'Processual', 'OSCE 1', 'OSCE 2', 'Bonificação');

  IF v_componentes_count > 0 THEN
    INSERT INTO public.internato_notas (
      turma_id,
      aluno_id,
      clinica,
      descricao,
      nota,
      professor_id,
      updated_at
    )
    VALUES (
      p_turma_id,
      p_aluno_id,
      p_clinica,
      'Nota Final',
      LEAST(100.00, ROUND(v_soma_componentes, 2)),
      p_professor_user_id,
      timezone('utc'::text, now())
    )
    ON CONFLICT (turma_id, aluno_id, clinica, descricao)
    DO UPDATE SET
      nota = EXCLUDED.nota,
      updated_at = timezone('utc'::text, now());
  ELSE
    DELETE FROM public.internato_notas
    WHERE turma_id = p_turma_id
      AND aluno_id = p_aluno_id
      AND clinica = p_clinica
      AND descricao = 'Nota Final';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.recalcular_internato_nota_processual(UUID, UUID, VARCHAR, UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.trg_sync_internato_nota_processual()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recalcular_internato_nota_processual(
      OLD.turma_id,
      OLD.aluno_id,
      OLD.clinica,
      OLD.avaliador_user_id
    );
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    OLD.turma_id IS DISTINCT FROM NEW.turma_id OR
    OLD.aluno_id IS DISTINCT FROM NEW.aluno_id OR
    OLD.clinica IS DISTINCT FROM NEW.clinica
  ) THEN
    PERFORM public.recalcular_internato_nota_processual(
      OLD.turma_id,
      OLD.aluno_id,
      OLD.clinica,
      OLD.avaliador_user_id
    );
  END IF;

  PERFORM public.recalcular_internato_nota_processual(
    NEW.turma_id,
    NEW.aluno_id,
    NEW.clinica,
    NEW.avaliador_user_id
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_sync_internato_nota_processual() FROM PUBLIC;

DROP TRIGGER IF EXISTS sync_internato_nota_processual_trigger ON public.internato_processual_avaliacoes;
CREATE TRIGGER sync_internato_nota_processual_trigger
  AFTER INSERT OR UPDATE OR DELETE ON public.internato_processual_avaliacoes
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_internato_nota_processual();

-- 7. Habilitar RLS e criar policies granulares em internato_processual_avaliacoes
REVOKE ALL ON TABLE public.internato_processual_avaliacoes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.internato_processual_avaliacoes TO authenticated;

ALTER TABLE public.internato_processual_avaliacoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "processual_select_policy" ON public.internato_processual_avaliacoes;
CREATE POLICY "processual_select_policy"
  ON public.internato_processual_avaliacoes
  FOR SELECT TO authenticated
  USING (
    public.user_has_module('internato-processual')
    OR public.user_has_module('internato-secretaria')
    OR public.user_has_module('internato-notas')
  );

DROP POLICY IF EXISTS "processual_insert_policy" ON public.internato_processual_avaliacoes;
CREATE POLICY "processual_insert_policy"
  ON public.internato_processual_avaliacoes
  FOR INSERT TO authenticated
  WITH CHECK (
    (
      public.user_has_module('internato-processual')
      OR public.user_has_module('internato-secretaria')
    )
    AND avaliador_user_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS "processual_update_policy" ON public.internato_processual_avaliacoes;
CREATE POLICY "processual_update_policy"
  ON public.internato_processual_avaliacoes
  FOR UPDATE TO authenticated
  USING (
    (avaliador_user_id = (SELECT auth.uid()) AND public.user_has_module('internato-processual'))
    OR public.user_has_module('internato-secretaria')
  )
  WITH CHECK (
    (avaliador_user_id = (SELECT auth.uid()) AND public.user_has_module('internato-processual'))
    OR public.user_has_module('internato-secretaria')
  );

DROP POLICY IF EXISTS "processual_delete_policy" ON public.internato_processual_avaliacoes;
CREATE POLICY "processual_delete_policy"
  ON public.internato_processual_avaliacoes
  FOR DELETE TO authenticated
  USING (
    (avaliador_user_id = (SELECT auth.uid()) AND public.user_has_module('internato-processual'))
    OR public.user_has_module('internato-secretaria')
  );

-- 8. Liberar leitura (SELECT) das tabelas de apoio do Internato para usuários do módulo internato-processual
DROP POLICY IF EXISTS "Permitir leitura de turmas para secretaria ou notas" ON public.internato_turmas;
DROP POLICY IF EXISTS "Permitir leitura de turmas para internato" ON public.internato_turmas;
CREATE POLICY "Permitir leitura de turmas para internato"
  ON public.internato_turmas FOR SELECT TO authenticated
  USING (
    public.user_has_module('internato-secretaria')
    OR public.user_has_module('internato-notas')
    OR public.user_has_module('internato-agenda')
    OR public.user_has_module('internato-processual')
  );

DROP POLICY IF EXISTS "Permitir leitura de alunos para secretaria ou notas" ON public.internato_alunos;
DROP POLICY IF EXISTS "Permitir leitura de alunos para internato" ON public.internato_alunos;
CREATE POLICY "Permitir leitura de alunos para internato"
  ON public.internato_alunos FOR SELECT TO authenticated
  USING (
    public.user_has_module('internato-secretaria')
    OR public.user_has_module('internato-notas')
    OR public.user_has_module('internato-processual')
  );

DROP POLICY IF EXISTS "Permitir leitura de turma_alunos para secretaria ou notas" ON public.internato_turma_alunos;
DROP POLICY IF EXISTS "Permitir leitura de turma_alunos para internato" ON public.internato_turma_alunos;
CREATE POLICY "Permitir leitura de turma_alunos para internato"
  ON public.internato_turma_alunos FOR SELECT TO authenticated
  USING (
    public.user_has_module('internato-secretaria')
    OR public.user_has_module('internato-notas')
    OR public.user_has_module('internato-processual')
  );

DROP POLICY IF EXISTS "Permitir leitura de professores para secretaria, notas ou agenda" ON public.internato_professores;
DROP POLICY IF EXISTS "Permitir leitura de professores para internato" ON public.internato_professores;
CREATE POLICY "Permitir leitura de professores para internato"
  ON public.internato_professores FOR SELECT TO authenticated
  USING (
    public.user_has_module('internato-secretaria')
    OR public.user_has_module('internato-notas')
    OR public.user_has_module('internato-agenda')
    OR public.user_has_module('internato-processual')
  );

-- 9. Habilitar Realtime para internato_processual_avaliacoes
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.internato_processual_avaliacoes;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN
    NULL;
END $$;

COMMIT;
