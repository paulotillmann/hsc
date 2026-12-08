-- =====================================================================
-- MIGRATION: FASE 2.1 - HARDENING DE RLS POR MÓDULO + SECURITY DEFINER
-- DATA: 08/12/2026
-- DESCRITIVO: Substitui policies permissivas (USING true / WITH CHECK true)
--             por controle baseado em public.user_has_module(slug), trava
--             search_path nas funções SECURITY DEFINER e corrige
--             has_internato_role para validar auth.uid() e is_blocked.
-- =====================================================================

-- 0. Garantir helper central public.user_has_module(slug) e helper de terminal PA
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

CREATE OR REPLACE FUNCTION public.user_is_pa_terminal()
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
    WHERE p.id = auth.uid()
      AND COALESCE(p.is_blocked, false) = false
      AND (
        LOWER(COALESCE(p.email, '')) IN ('pa@email.com', 'tvpa@email.com')
        OR LOWER(COALESCE(r.slug, '')) IN ('enfermagem_pa', 'tv_pa')
      )
  );
$$;

REVOKE ALL ON FUNCTION public.user_is_pa_terminal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_is_pa_terminal() TO authenticated;

-- 1. Corrigir has_internato_role (se existir) para validar auth.uid() e is_blocked
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'has_internato_role'
  ) THEN
    CREATE OR REPLACE FUNCTION public.has_internato_role(user_id UUID, module_slug TEXT)
    RETURNS BOOLEAN
    LANGUAGE sql
    SECURITY DEFINER
    STABLE
    SET search_path = public, pg_temp
    AS $fn$
      SELECT (user_id = auth.uid()) AND public.user_has_module(module_slug);
    $fn$;
  END IF;
END $$;

-- 2. Travar search_path em todas as funções SECURITY DEFINER conhecidas (se existirem)
DO $$
DECLARE
  fn_record RECORD;
BEGIN
  FOR fn_record IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef = true
      AND p.proname IN (
        'handle_ordem_servico_estagio_log',
        'check_duplicate_historico_ordem_servico',
        'has_internato_role',
        'trg_fn_whatsapp_nova_solicitacao',
        'trg_fn_whatsapp_documento_anexado',
        'trg_fn_whatsapp_cadastro_aprovado',
        'user_can_access_recrutamento'
      )
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', fn_record.sig);
  END LOOP;
END $$;

-- 3. Helper temporário para limpar todas as policies existentes de uma tabela antes de aplicar as novas
CREATE OR REPLACE FUNCTION pg_temp.drop_all_policies(p_table TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = p_table
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, p_table);
  END LOOP;
END $$;

-- 4. Aplicar RLS restritivo por módulo (cada bloco verifica existência da tabela)

-- 4.1 Prontuários (permite INSERT público para formulário de solicitação + gestão restrita ao módulo)
DO $$
BEGIN
  IF to_regclass('public.solicitacoes_prontuario') IS NOT NULL THEN
    ALTER TABLE public.solicitacoes_prontuario ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_all_policies('solicitacoes_prontuario');

    CREATE POLICY "prontuarios_public_insert"
      ON public.solicitacoes_prontuario FOR INSERT TO anon, authenticated
      WITH CHECK (true);

    CREATE POLICY "prontuarios_module_manage"
      ON public.solicitacoes_prontuario FOR ALL TO authenticated
      USING (public.user_has_module('gestao-prontuarios'))
      WITH CHECK (public.user_has_module('gestao-prontuarios'));
  END IF;

  IF to_regclass('public.historico_solicitacoes_prontuario') IS NOT NULL THEN
    ALTER TABLE public.historico_solicitacoes_prontuario ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_all_policies('historico_solicitacoes_prontuario');

    CREATE POLICY "hist_prontuarios_module_manage"
      ON public.historico_solicitacoes_prontuario FOR ALL TO authenticated
      USING (public.user_has_module('gestao-prontuarios'))
      WITH CHECK (public.user_has_module('gestao-prontuarios'));
  END IF;
END $$;

-- 4.2 Solicitações de Cadastro
DO $$
BEGIN
  IF to_regclass('public.solicitacoes_cadastro') IS NOT NULL THEN
    ALTER TABLE public.solicitacoes_cadastro ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_all_policies('solicitacoes_cadastro');

    CREATE POLICY "solicitacoes_cadastro_public_insert"
      ON public.solicitacoes_cadastro FOR INSERT TO anon, authenticated
      WITH CHECK (true);

    CREATE POLICY "solicitacoes_cadastro_module_manage"
      ON public.solicitacoes_cadastro FOR ALL TO authenticated
      USING (public.user_has_module('gestao-prontuarios') OR public.user_has_module('configuracoes'))
      WITH CHECK (public.user_has_module('gestao-prontuarios') OR public.user_has_module('configuracoes'));
  END IF;

  IF to_regclass('public.historico_solicitacoes_cadastro') IS NOT NULL THEN
    ALTER TABLE public.historico_solicitacoes_cadastro ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_all_policies('historico_solicitacoes_cadastro');

    CREATE POLICY "hist_cadastro_module_manage"
      ON public.historico_solicitacoes_cadastro FOR ALL TO authenticated
      USING (public.user_has_module('gestao-prontuarios') OR public.user_has_module('configuracoes'))
      WITH CHECK (public.user_has_module('gestao-prontuarios') OR public.user_has_module('configuracoes'));
  END IF;
END $$;

-- 4.3 Repasses Médicos e Plantão Médico (Financeiro / Gestão de Pendências)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'repasse_competencias',
    'repasse_itens',
    'repasse_detalhes_producao',
    'plantao_medico_contatos',
    'plantao_medico_producoes',
    'plantao_medico_email_logs',
    'plantao_medico_tipos_producao'
  ] LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      PERFORM pg_temp.drop_all_policies(tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
         USING (
           public.user_has_module(''financeiro'')
           OR public.user_has_module(''plantao-medico'')
           OR public.user_has_module(''repasses-medicos'')
           OR public.user_has_module(''gestao-pendencias'')
         )
         WITH CHECK (
           public.user_has_module(''financeiro'')
           OR public.user_has_module(''plantao-medico'')
           OR public.user_has_module(''repasses-medicos'')
           OR public.user_has_module(''gestao-pendencias'')
         )',
        tbl || '_financeiro_all', tbl
      );
    END IF;
  END LOOP;
END $$;

-- 4.4 Snapshots Tasy (somente módulo usuarios-tasy; zero anon)
DO $$
BEGIN
  IF to_regclass('public.tasy_snapshots_diarios') IS NOT NULL THEN
    ALTER TABLE public.tasy_snapshots_diarios ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_all_policies('tasy_snapshots_diarios');

    CREATE POLICY "tasy_snapshots_module_all"
      ON public.tasy_snapshots_diarios FOR ALL TO authenticated
      USING (public.user_has_module('usuarios-tasy'))
      WITH CHECK (public.user_has_module('usuarios-tasy'));
  END IF;
END $$;

-- 4.5 Centro Médico Kanban
DO $$
BEGIN
  IF to_regclass('public.centro_medico_kanban_cards') IS NOT NULL THEN
    ALTER TABLE public.centro_medico_kanban_cards ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_all_policies('centro_medico_kanban_cards');

    CREATE POLICY "centro_medico_kanban_module_all"
      ON public.centro_medico_kanban_cards FOR ALL TO authenticated
      USING (public.user_has_module('centro-medico'))
      WITH CHECK (public.user_has_module('centro-medico'));
  END IF;
END $$;

-- 4.6 Centro Cirúrgico
DO $$
BEGIN
  IF to_regclass('public.cirurgias') IS NOT NULL THEN
    ALTER TABLE public.cirurgias ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_all_policies('cirurgias');

    CREATE POLICY "cirurgias_module_select"
      ON public.cirurgias FOR SELECT TO authenticated
      USING (public.user_has_module('centro-cirurgico'));
  END IF;

  IF to_regclass('public.historico_eventos_cirurgia') IS NOT NULL THEN
    ALTER TABLE public.historico_eventos_cirurgia ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_all_policies('historico_eventos_cirurgia');

    CREATE POLICY "hist_cirurgias_module_select"
      ON public.historico_eventos_cirurgia FOR SELECT TO authenticated
      USING (public.user_has_module('centro-cirurgico'));
  END IF;
END $$;

-- 4.7 Pronto Atendimento (preserva terminais dedicados PA / TV PA)
DO $$
BEGIN
  IF to_regclass('public.pacientes_pronto_atendimento') IS NOT NULL THEN
    ALTER TABLE public.pacientes_pronto_atendimento ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_all_policies('pacientes_pronto_atendimento');

    CREATE POLICY "pacientes_pa_module_select"
      ON public.pacientes_pronto_atendimento FOR SELECT TO authenticated
      USING (
        public.user_has_module('pronto-atendimento')
        OR public.user_has_module('painel-pa')
        OR public.user_is_pa_terminal()
      );
  END IF;
END $$;

-- 4.8 Ordem de Serviço
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['ordem_servico', 'historico_ordem_servico', 'ordem_servico_estagio_log'] LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      PERFORM pg_temp.drop_all_policies(tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
         USING (
           public.user_has_module(''ordem-servico'')
           OR public.user_has_module(''ordem-servico-mobile'')
         )',
        tbl || '_os_select', tbl
      );
    END IF;
  END LOOP;
END $$;

-- 4.9 Logs de WhatsApp (restritos a administradores / módulos respectivos)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'whatsapp_agendamento_notification_logs',
    'whatsapp_cadastro_notification_logs',
    'whatsapp_document_notification_logs',
    'whatsapp_prontuarios_notification_logs'
  ] LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      PERFORM pg_temp.drop_all_policies(tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
         USING (
           public.user_has_module(''centro-medico'')
           OR public.user_has_module(''gestao-prontuarios'')
           OR public.user_has_module(''configuracoes'')
         )',
        tbl || '_restricted_select', tbl
      );
    END IF;
  END LOOP;
END $$;
