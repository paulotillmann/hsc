-- =====================================================================
-- MIGRATION: FASE 0 - PRIVATIZAR BUCKETS SENSÍVEIS DE STORAGE (LGPD)
-- DATA: 08/12/2026
-- DESCRITIVO: Torna privados (public = false) os buckets com dados
--             médicos, fiscais, trabalhistas e operacionais sensíveis,
--             remove acesso anônimo (inclusive INSERT/UPDATE anon em
--             tasy-snapshots) e remove SELECT anon de tasy_snapshots_diarios.
-- =====================================================================

-- 0. Garantir que public.user_has_module(slug) exista mesmo se este script rodar isolado
CREATE OR REPLACE FUNCTION public.user_has_module(p_slug TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.roles r ON r.id = p.role_id
    LEFT JOIN public.role_module_permissions rmp ON rmp.role_id = p.role_id
    LEFT JOIN public.modules m ON m.id = rmp.module_id
    WHERE p.id = auth.uid()
      AND COALESCE(p.is_blocked, false) = false
      AND (
        p.role IN ('admin', 'Administrador')
        OR r.slug = 'admin'
        OR r.name ILIKE '%administrador%'
        OR r.can_config = true
        OR (m.slug = p_slug AND m.is_active = true)
      )
  );
$$;

REVOKE ALL ON FUNCTION public.user_has_module(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_has_module(TEXT) TO authenticated;

-- 1. Tornar privados todos os buckets sensíveis
UPDATE storage.buckets
SET public = false
WHERE id IN (
  'prontuarios-pdfs',
  'atestados-internato',
  'curriculos',
  'tasy-snapshots',
  'holerites-pdfs',
  'informes-pdfs'
);

-- 2. Remover políticas antigas públicas/permissivas de storage.objects
-- prontuarios-pdfs (20260622000000_create_gestao_prontuarios.sql)
DROP POLICY IF EXISTS "Permitir upload em prontuarios-pdfs para autenticados" ON storage.objects;
DROP POLICY IF EXISTS "Permitir leitura em prontuarios-pdfs para qualquer um" ON storage.objects;
DROP POLICY IF EXISTS "Permitir exclusão em prontuarios-pdfs para autenticados" ON storage.objects;

-- atestados-internato (20260626160000_create_internato_reposicoes.sql)
DROP POLICY IF EXISTS "Acesso leitura publica bucket atestados" ON storage.objects;
DROP POLICY IF EXISTS "Acesso total autenticados bucket atestados" ON storage.objects;

-- curriculos (20261109080000_create_recrutamento_selecao_module.sql)
DROP POLICY IF EXISTS "Leitura publica de curriculos" ON storage.objects;
DROP POLICY IF EXISTS "Upload de curriculos por usuarios autenticados" ON storage.objects;

-- tasy-snapshots (20260911140000_create_tasy_snapshots_table_and_cron.sql)
DROP POLICY IF EXISTS "Permitir leitura pública do bucket tasy-snapshots" ON storage.objects;
DROP POLICY IF EXISTS "Permitir upload autenticado no bucket tasy-snapshots" ON storage.objects;
DROP POLICY IF EXISTS "Permitir update autenticado no bucket tasy-snapshots" ON storage.objects;

-- holerites-pdfs e informes-pdfs (eventuais políticas públicas criadas manualmente)
DROP POLICY IF EXISTS "Public read holerites-pdfs" ON storage.objects;
DROP POLICY IF EXISTS "Public read informes-pdfs" ON storage.objects;

-- 3. Criar políticas autenticadas restritas (usuários ativos não bloqueados)
-- 3.1 curriculos: restrito a quem tem acesso ao módulo recrutamento-selecao
DROP POLICY IF EXISTS "storage_curriculos_rh_all" ON storage.objects;
CREATE POLICY "storage_curriculos_rh_all"
ON storage.objects
FOR ALL
TO authenticated
USING (
  bucket_id = 'curriculos'
  AND public.user_has_module('recrutamento-selecao')
)
WITH CHECK (
  bucket_id = 'curriculos'
  AND public.user_has_module('recrutamento-selecao')
);

-- 3.2 atestados-internato: restrito a usuários ativos com permissão de internato
DROP POLICY IF EXISTS "storage_atestados_internato_all" ON storage.objects;
CREATE POLICY "storage_atestados_internato_all"
ON storage.objects
FOR ALL
TO authenticated
USING (
  bucket_id = 'atestados-internato'
  AND (
    public.user_has_module('internato-secretaria')
    OR public.user_has_module('internato')
  )
)
WITH CHECK (
  bucket_id = 'atestados-internato'
  AND (
    public.user_has_module('internato-secretaria')
    OR public.user_has_module('internato')
  )
);

-- 3.3 prontuarios-pdfs, holerites-pdfs, informes-pdfs, tasy-snapshots:
-- Bloqueia anon imediatamente; na Fase 2 será refinado por módulo via user_has_module()
DROP POLICY IF EXISTS "storage_sensitive_buckets_auth_active" ON storage.objects;
CREATE POLICY "storage_sensitive_buckets_auth_active"
ON storage.objects
FOR ALL
TO authenticated
USING (
  bucket_id IN ('prontuarios-pdfs', 'holerites-pdfs', 'informes-pdfs', 'tasy-snapshots')
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND COALESCE(p.is_blocked, false) = false
  )
)
WITH CHECK (
  bucket_id IN ('prontuarios-pdfs', 'holerites-pdfs', 'informes-pdfs', 'tasy-snapshots')
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND COALESCE(p.is_blocked, false) = false
  )
);

-- 4. Remover exposição anônima imediata em tasy_snapshots_diarios
DROP POLICY IF EXISTS "Permitir leitura pública de snapshots" ON public.tasy_snapshots_diarios;
