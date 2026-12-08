-- =====================================================================
-- MIGRATION: FASE 0 - ALLOWLIST ESTRITA EM public.app_settings
-- DATA: 08/12/2026
-- DESCRITIVO: Cria a função segura public.user_has_module(slug) e
--             substitui a política de denylist (key NOT LIKE 'smtp_%')
--             que expunha rh_recrutamento_email_config (IMAP/SMTP do RH)
--             para usuários anônimos por uma allowlist explícita.
-- =====================================================================

-- 0. Função auxiliar segura (autocontida, com search_path travado e checagem de is_blocked)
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

-- 1. Garantir RLS habilitada
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- 2. Remover políticas antigas permissivas
DROP POLICY IF EXISTS "Permitir leitura publica apenas de configuracoes visuais" ON public.app_settings;
DROP POLICY IF EXISTS "Permitir leitura para autenticados e anon" ON public.app_settings;
DROP POLICY IF EXISTS "Permitir leitura de configurações para todos" ON public.app_settings;
DROP POLICY IF EXISTS "Permitir escrita apenas para administradores" ON public.app_settings;
DROP POLICY IF EXISTS "Permitir acesso completo a administradores" ON public.app_settings;
DROP POLICY IF EXISTS "Allow read for authenticated" ON public.app_settings;
DROP POLICY IF EXISTS "Allow all for admin" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_public_allowlist_select" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_recrutamento_manage" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_admin_all" ON public.app_settings;

-- 3. Allowlist explícita de chaves não sensíveis (TV PA e timeout de sessão)
CREATE POLICY "app_settings_public_allowlist_select"
ON public.app_settings
FOR SELECT
TO authenticated, anon
USING (
  key IN (
    'session_inactivity_timeout_minutes',
    'pa_tv_video_url',
    'pa_tv_ticker_text'
  )
);

-- 4. Acesso restrito ao módulo Recrutamento & Seleção para configuração de triagem (nunca anon)
CREATE POLICY "app_settings_recrutamento_manage"
ON public.app_settings
FOR ALL
TO authenticated
USING (
  key = 'rh_recrutamento_email_config'
  AND public.user_has_module('recrutamento-selecao')
)
WITH CHECK (
  key = 'rh_recrutamento_email_config'
  AND public.user_has_module('recrutamento-selecao')
);

-- 5. Acesso completo apenas para Administradores ativos (is_blocked = false)
CREATE POLICY "app_settings_admin_all"
ON public.app_settings
FOR ALL
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.roles r ON p.role_id = r.id
    WHERE p.id = auth.uid()
      AND COALESCE(p.is_blocked, false) = false
      AND (
        p.role IN ('admin', 'Administrador')
        OR r.slug = 'admin'
        OR r.name ILIKE '%administrador%'
      )
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.roles r ON p.role_id = r.id
    WHERE p.id = auth.uid()
      AND COALESCE(p.is_blocked, false) = false
      AND (
        p.role IN ('admin', 'Administrador')
        OR r.slug = 'admin'
        OR r.name ILIKE '%administrador%'
      )
  )
);
