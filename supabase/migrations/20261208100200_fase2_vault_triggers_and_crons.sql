-- =====================================================================
-- MIGRATION: FASE 2.3 - SUPABASE VAULT EM TRIGGERS pg_net E CRON JOBS
-- DATA: 08/12/2026
-- DESCRITIVO:
--   1. Cria helper seguro public.get_hsc_vault_secret(name) lendo
--      vault.decrypted_secrets (elimina URLs hardcoded, JWT anon
--      hardcoded e placeholders 'Bearer SUA_SERVICE_ROLE_KEY').
--   2. Atualiza os 3 triggers WhatsApp (pg_net) para usar Vault +
--      header x-cron-secret.
--   3. Reagenda os cron jobs de sync usando Vault + x-cron-secret,
--      com cron.unschedule protegido por EXCEPTION e sem alterar
--      comentários de catálogo cron.job.
--
-- PRÉ-REQUISITO MANUAL ANTES/DEPOIS DESTA MIGRATION:
--   Cadastrar no Vault (SQL Editor):
--     SELECT vault.create_secret('https://drbzogwimvaziaydwqfk.supabase.co', 'hsc_supabase_url');
--     SELECT vault.create_secret('SEU_CRON_SECRET_FORTE_AQUI', 'hsc_cron_secret');
--   E cadastrar o mesmo valor em Edge Functions Secrets:
--     npx supabase secrets set CRON_SECRET="SEU_CRON_SECRET_FORTE_AQUI"
-- =====================================================================

-- 1. Helper para ler segredos do Vault com segurança (sem expor para PUBLIC/anon/authenticated)
CREATE OR REPLACE FUNCTION public.get_hsc_vault_secret(p_name TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, vault, pg_temp
AS $$
DECLARE
  v_secret TEXT;
BEGIN
  SELECT decrypted_secret
  INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = p_name
  LIMIT 1;

  RETURN v_secret;
EXCEPTION
  WHEN OTHERS THEN
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.get_hsc_vault_secret(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_hsc_vault_secret(TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.get_hsc_vault_secret(TEXT) FROM authenticated;

-- 2. Helper interno para disparar Edge Function via pg_net usando Vault
CREATE OR REPLACE FUNCTION public.invoke_hsc_edge_function(
  p_function_name TEXT,
  p_payload JSONB DEFAULT '{}'::jsonb
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, vault, pg_temp
AS $$
DECLARE
  v_base_url TEXT := public.get_hsc_vault_secret('hsc_supabase_url');
  v_cron_secret TEXT := public.get_hsc_vault_secret('hsc_cron_secret');
BEGIN
  IF v_base_url IS NULL OR v_cron_secret IS NULL THEN
    RAISE WARNING '[HSC Vault] Segredos hsc_supabase_url ou hsc_cron_secret não configurados no Vault; chamada para % ignorada.', p_function_name;
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := rtrim(v_base_url, '/') || '/functions/v1/' || p_function_name,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_cron_secret,
      'x-cron-secret', v_cron_secret
    ),
    body := COALESCE(p_payload, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.invoke_hsc_edge_function(TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.invoke_hsc_edge_function(TEXT, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.invoke_hsc_edge_function(TEXT, JSONB) FROM authenticated;

-- 3. Atualizar os 3 triggers de WhatsApp (eliminando URL e JWT anon hardcoded)
CREATE OR REPLACE FUNCTION public.trg_fn_whatsapp_nova_solicitacao()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.invoke_hsc_edge_function(
    'whatsapp-solicitacao-prontuario',
    jsonb_build_object(
      'type', 'INSERT',
      'table', TG_TABLE_NAME,
      'schema', TG_TABLE_SCHEMA,
      'record', row_to_json(NEW)::jsonb
    )
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_whatsapp_documento_anexado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.arquivo_url IS DISTINCT FROM OLD.arquivo_url AND NEW.arquivo_url IS NOT NULL)
     OR (NEW.status = 'Documento Disponibilizado' AND OLD.status IS DISTINCT FROM 'Documento Disponibilizado') THEN
    PERFORM public.invoke_hsc_edge_function(
      'whatsapp-documento-anexado',
      jsonb_build_object(
        'type', 'UPDATE',
        'table', TG_TABLE_NAME,
        'schema', TG_TABLE_SCHEMA,
        'record', row_to_json(NEW)::jsonb,
        'old_record', row_to_json(OLD)::jsonb
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_whatsapp_cadastro_aprovado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'Aprovado' AND OLD.status IS DISTINCT FROM 'Aprovado' THEN
    PERFORM public.invoke_hsc_edge_function(
      'whatsapp-cadastro-aprovado',
      jsonb_build_object(
        'type', 'UPDATE',
        'table', TG_TABLE_NAME,
        'schema', TG_TABLE_SCHEMA,
        'record', row_to_json(NEW)::jsonb,
        'old_record', row_to_json(OLD)::jsonb
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

-- 4. Reagendar os Cron Jobs usando public.invoke_hsc_edge_function (Vault) com unschedule seguro
DO $$
DECLARE
  v_job_name TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    FOREACH v_job_name IN ARRAY ARRAY[
      'sync-cirurgias-every-3-min',
      'sync-ordem-servico-every-3-min',
      'sync-status-ordem-servico-every-10-min',
      'sync-pacientes-pa-every-3-min',
      'sync-tasy-snapshot-daily'
    ] LOOP
      BEGIN
        PERFORM cron.unschedule(v_job_name);
      EXCEPTION
        WHEN OTHERS THEN NULL;
      END;
    END LOOP;

    PERFORM cron.schedule(
      'sync-cirurgias-every-3-min',
      '*/3 * * * *',
      $cron$SELECT public.invoke_hsc_edge_function('sync-cirurgias', '{}'::jsonb);$cron$
    );

    PERFORM cron.schedule(
      'sync-ordem-servico-every-3-min',
      '*/3 * * * *',
      $cron$SELECT public.invoke_hsc_edge_function('sync-ordem-servico', '{}'::jsonb);$cron$
    );

    PERFORM cron.schedule(
      'sync-status-ordem-servico-every-10-min',
      '*/10 * * * *',
      $cron$SELECT public.invoke_hsc_edge_function('sync-status-ordem-servico', '{}'::jsonb);$cron$
    );

    PERFORM cron.schedule(
      'sync-pacientes-pa-every-3-min',
      '*/3 * * * *',
      $cron$SELECT public.invoke_hsc_edge_function('sync-pacientes-pa', '{}'::jsonb);$cron$
    );

    PERFORM cron.schedule(
      'sync-tasy-snapshot-daily',
      '50 2 * * *',
      $cron$SELECT public.invoke_hsc_edge_function('sync-tasy-snapshot', '{}'::jsonb);$cron$
    );
  END IF;
END $$;
