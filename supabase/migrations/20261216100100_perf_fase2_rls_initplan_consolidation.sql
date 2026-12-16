-- =============================================================================
-- MIGRATION: PERFORMANCE FASE 2 — OTIMIZAÇÃO DE RLS (HELPERS + ALTER POLICY)
-- DATA: 16/12/2026
-- APLICADA EM PRODUÇÃO COMO:
--   - perf_fase2a_rls_helpers
--   - perf_fase2b_rls_initplan_alter
-- DESCRITIVO:
--   1. Atualiza helpers STABLE (get_my_role, user_has_module, user_is_pa_terminal,
--      has_internato_role) e cria is_active_admin() com (SELECT auth.uid()).
--   2. Zera os 49 alertas de 0003_auth_rls_initplan via ALTER POLICY (zero
--      downtime, sem janela sem política) e substitui auth.role() por TO authenticated.
-- =============================================================================

-- 1. HELPERS RLS OTIMIZADOS COM (SELECT auth.uid())
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role FROM public.profiles WHERE id = (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.user_has_module(p_slug TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.roles r ON r.id = p.role_id
    LEFT JOIN public.role_module_permissions rmp ON rmp.role_id = p.role_id
    LEFT JOIN public.modules m ON m.id = rmp.module_id
    WHERE p.id = (SELECT auth.uid())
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

CREATE OR REPLACE FUNCTION public.user_is_pa_terminal()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.roles r ON r.id = p.role_id
    WHERE p.id = (SELECT auth.uid())
      AND COALESCE(p.is_blocked, false) = false
      AND (
        LOWER(COALESCE(p.email, '')) IN ('pa@email.com', 'tvpa@email.com')
        OR LOWER(COALESCE(r.slug, '')) IN ('enfermagem_pa', 'tv_pa')
      )
  );
$$;

REVOKE ALL ON FUNCTION public.user_is_pa_terminal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_is_pa_terminal() TO authenticated;

CREATE OR REPLACE FUNCTION public.has_internato_role(user_id UUID, module_slug TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (user_id = (SELECT auth.uid())) AND public.user_has_module(module_slug);
$$;

REVOKE ALL ON FUNCTION public.has_internato_role(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_internato_role(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.roles r ON r.id = p.role_id
    WHERE p.id = (SELECT auth.uid())
      AND COALESCE(p.is_blocked, false) = false
      AND (
        p.role IN ('admin', 'Administrador')
        OR r.slug = 'admin'
        OR r.name ILIKE '%administrador%'
      )
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_admin() TO authenticated;

-- 2. ALTER POLICY (zero-downtime) — InitPlan + TO authenticated
ALTER POLICY "app_settings_admin_all" ON public.app_settings
  USING ((SELECT public.is_active_admin()))
  WITH CHECK ((SELECT public.is_active_admin()));

ALTER POLICY "app_settings_recrutamento_manage" ON public.app_settings
  USING (key = 'rh_recrutamento_email_config'::text AND (SELECT public.user_has_module('recrutamento-selecao'::text)))
  WITH CHECK (key = 'rh_recrutamento_email_config'::text AND (SELECT public.user_has_module('recrutamento-selecao'::text)));

ALTER POLICY "app_settings_admin_delete" ON public.app_settings
  TO authenticated USING ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "app_settings_admin_write" ON public.app_settings
  TO authenticated WITH CHECK ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "app_settings_admin_read" ON public.app_settings
  TO authenticated USING ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "app_settings_admin_update" ON public.app_settings
  TO authenticated USING ((SELECT public.get_my_role()) = 'admin'::text);

ALTER POLICY "profiles_insert_trigger" ON public.profiles
  TO authenticated WITH CHECK ((SELECT auth.uid()) = id);
ALTER POLICY "profiles_admin_select_all" ON public.profiles
  TO authenticated USING ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "profiles_select_own" ON public.profiles
  TO authenticated USING ((SELECT auth.uid()) = id);
ALTER POLICY "profiles_admin_update_all" ON public.profiles
  TO authenticated USING ((SELECT public.get_my_role()) = 'admin'::text) WITH CHECK ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "profiles_update_own" ON public.profiles
  TO authenticated USING ((SELECT auth.uid()) = id) WITH CHECK ((SELECT auth.uid()) = id);

ALTER POLICY "Enable read access for authenticated users on taxa_ocupacao_dia" ON public.taxa_ocupacao_dia
  TO authenticated USING (true);
ALTER POLICY "Enable insert for authenticated users on taxa_ocupacao_dia" ON public.taxa_ocupacao_dia
  TO authenticated WITH CHECK (true);
ALTER POLICY "Enable update for authenticated users on taxa_ocupacao_dia" ON public.taxa_ocupacao_dia
  TO authenticated USING (true) WITH CHECK (true);
ALTER POLICY "Enable delete for authenticated users on taxa_ocupacao_dia" ON public.taxa_ocupacao_dia
  TO authenticated USING (true);

ALTER POLICY "Enable read access for authenticated users on taxa_ocupacao_dia" ON public.taxa_ocupacao_dia_setor_leito
  TO authenticated USING (true);
ALTER POLICY "Enable insert for authenticated users on taxa_ocupacao_dia_seto" ON public.taxa_ocupacao_dia_setor_leito
  TO authenticated WITH CHECK (true);
ALTER POLICY "Enable update for authenticated users on taxa_ocupacao_dia_seto" ON public.taxa_ocupacao_dia_setor_leito
  TO authenticated USING (true) WITH CHECK (true);
ALTER POLICY "Enable delete for authenticated users on taxa_ocupacao_dia_seto" ON public.taxa_ocupacao_dia_setor_leito
  TO authenticated USING (true);

ALTER POLICY "Authenticated users can read config" ON public.taxa_relatorio_config
  TO authenticated USING (true);
ALTER POLICY "Authenticated users can insert config" ON public.taxa_relatorio_config
  TO authenticated WITH CHECK (true);
ALTER POLICY "Authenticated users can update config" ON public.taxa_relatorio_config
  TO authenticated USING (true) WITH CHECK (true);
ALTER POLICY "Authenticated users can read logs" ON public.taxa_relatorio_log
  TO authenticated USING (true);

ALTER POLICY "Apenas administradores podem ler logs de auditoria" ON public.denuncia_audit_logs
  TO authenticated USING ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "Apenas administradores podem registrar logs de auditoria" ON public.denuncia_audit_logs
  TO authenticated WITH CHECK ((SELECT public.get_my_role()) = 'admin'::text);

ALTER POLICY "Apenas administradores podem visualizar relatos" ON public.denuncias
  TO authenticated USING ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "Apenas administradores podem atualizar relatos" ON public.denuncias
  TO authenticated USING ((SELECT public.get_my_role()) = 'admin'::text) WITH CHECK ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "Apenas administradores podem deletar relatos" ON public.denuncias
  TO authenticated USING ((SELECT public.get_my_role()) = 'admin'::text);

ALTER POLICY "modules_write_admin" ON public.modules
  USING ((SELECT public.get_my_role()) = 'admin'::text) WITH CHECK ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "rmp_write_admin" ON public.role_module_permissions
  USING ((SELECT public.get_my_role()) = 'admin'::text) WITH CHECK ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "Permitir escrita de escalas apenas para administradores" ON public.plantao_ti_escala
  USING ((SELECT public.get_my_role()) = 'admin'::text) WITH CHECK ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "Permitir atualizacao de ocorrencias para administradores" ON public.plantao_ti_ocorrencias
  USING ((SELECT public.get_my_role()) = 'admin'::text) WITH CHECK ((SELECT public.get_my_role()) = 'admin'::text);
ALTER POLICY "Permitir delecao de ocorrencias para administradores" ON public.plantao_ti_ocorrencias
  USING ((SELECT public.get_my_role()) = 'admin'::text);

ALTER POLICY "Permitir escrita de agenda para secretaria ou agenda" ON public.internato_agenda
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-agenda'::text)))
  WITH CHECK ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-agenda'::text)));
ALTER POLICY "Permitir leitura de agenda para secretaria, notas ou agenda" ON public.internato_agenda
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)) OR (SELECT public.user_has_module('internato-agenda'::text)));

ALTER POLICY "Permitir escrita de alunos apenas para secretaria" ON public.internato_alunos
  USING ((SELECT public.user_has_module('internato-secretaria'::text))) WITH CHECK ((SELECT public.user_has_module('internato-secretaria'::text)));
ALTER POLICY "Permitir leitura de alunos para secretaria ou notas" ON public.internato_alunos
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)));

ALTER POLICY "Permitir escrita de atestados apenas para secretaria" ON public.internato_atestados
  USING ((SELECT public.user_has_module('internato-secretaria'::text))) WITH CHECK ((SELECT public.user_has_module('internato-secretaria'::text)));
ALTER POLICY "Permitir leitura de atestados para secretaria ou notas" ON public.internato_atestados
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)));

ALTER POLICY "Permitir escrita de notas para secretaria ou notas" ON public.internato_notas
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)))
  WITH CHECK ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)));
ALTER POLICY "Permitir leitura de notas para secretaria ou notas" ON public.internato_notas
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)));

ALTER POLICY "Permitir escrita de presencas apenas para secretaria" ON public.internato_presencas
  USING ((SELECT public.user_has_module('internato-secretaria'::text))) WITH CHECK ((SELECT public.user_has_module('internato-secretaria'::text)));
ALTER POLICY "Permitir leitura de presencas para secretaria ou notas" ON public.internato_presencas
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)));

ALTER POLICY "Permitir escrita de professores apenas para secretaria" ON public.internato_professores
  USING ((SELECT public.user_has_module('internato-secretaria'::text))) WITH CHECK ((SELECT public.user_has_module('internato-secretaria'::text)));
ALTER POLICY "Permitir leitura de professores para secretaria, notas ou agend" ON public.internato_professores
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)) OR (SELECT public.user_has_module('internato-agenda'::text)));

ALTER POLICY "Permitir escrita de reposicoes apenas para secretaria" ON public.internato_reposicoes
  USING ((SELECT public.user_has_module('internato-secretaria'::text))) WITH CHECK ((SELECT public.user_has_module('internato-secretaria'::text)));
ALTER POLICY "Permitir leitura de reposicoes para secretaria ou notas" ON public.internato_reposicoes
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)));

ALTER POLICY "Permitir escrita de turma_alunos apenas para secretaria" ON public.internato_turma_alunos
  USING ((SELECT public.user_has_module('internato-secretaria'::text))) WITH CHECK ((SELECT public.user_has_module('internato-secretaria'::text)));
ALTER POLICY "Permitir leitura de turma_alunos para secretaria ou notas" ON public.internato_turma_alunos
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)));

ALTER POLICY "Permitir escrita de turmas apenas para secretaria" ON public.internato_turmas
  USING ((SELECT public.user_has_module('internato-secretaria'::text))) WITH CHECK ((SELECT public.user_has_module('internato-secretaria'::text)));
ALTER POLICY "Permitir leitura de turmas para agenda" ON public.internato_turmas
  USING ((SELECT public.user_has_module('internato-agenda'::text)));
ALTER POLICY "Permitir leitura de turmas para secretaria ou notas" ON public.internato_turmas
  USING ((SELECT public.user_has_module('internato-secretaria'::text)) OR (SELECT public.user_has_module('internato-notas'::text)));

ALTER POLICY "ordem_servico_os_select" ON public.ordem_servico
  USING ((SELECT public.user_has_module('ordem-servico'::text)) OR (SELECT public.user_has_module('ordem-servico-mobile'::text)));
ALTER POLICY "pacientes_pa_module_select" ON public.pacientes_pronto_atendimento
  USING ((SELECT public.user_has_module('pronto-atendimento'::text)) OR (SELECT public.user_has_module('painel-pa'::text)) OR (SELECT public.user_is_pa_terminal()));
ALTER POLICY "cirurgias_module_select" ON public.cirurgias
  USING ((SELECT public.user_has_module('centro-cirurgico'::text)));
ALTER POLICY "centro_medico_kanban_module_all" ON public.centro_medico_kanban_cards
  USING ((SELECT public.user_has_module('centro-medico'::text))) WITH CHECK ((SELECT public.user_has_module('centro-medico'::text)));
