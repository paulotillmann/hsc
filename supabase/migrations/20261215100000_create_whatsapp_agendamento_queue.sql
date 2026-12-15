-- =====================================================================
-- MIGRATION: FILA PERSISTENTE DE DISPAROS WHATSAPP (CENTRO MÉDICO)
-- DATA: 15/12/2026
-- DESCRITIVO:
--   1. Cria tabela public.whatsapp_agendamento_queue com agendamento
--      humanizado (scheduled_for) e RLS ativo.
--   2. Cria RPC atômica claim_next_whatsapp_queue_items usando
--      FOR UPDATE SKIP LOCKED (evita disparos duplicados entre execuções).
--   3. Agenda cron job (pg_cron) a cada 1 minuto chamando a Edge Function
--      whatsapp-agendamento-queue via public.invoke_hsc_edge_function (Vault).
-- =====================================================================

-- 1. Tabela da fila persistente de envios de agendamento
CREATE TABLE IF NOT EXISTS public.whatsapp_agendamento_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id TEXT NOT NULL,
  instance_name TEXT NOT NULL DEFAULT 'HSC - CM01',
  status TEXT NOT NULL DEFAULT 'pending'
    CONSTRAINT whatsapp_agendamento_queue_status_check
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'cancelled')),
  tipo TEXT NOT NULL DEFAULT 'envio'
    CONSTRAINT whatsapp_agendamento_queue_tipo_check
    CHECK (tipo IN ('envio', 'confirmacao')),
  is_resend BOOLEAN NOT NULL DEFAULT false,
  recipient TEXT NOT NULL,
  paciente TEXT NOT NULL,
  medico TEXT,
  crm TEXT,
  especialidade TEXT,
  consultorio TEXT,
  horario TEXT,
  data_consulta TEXT,
  convenio TEXT,
  prontuario TEXT,
  link_confirmacao TEXT,
  mensagem TEXT,
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  locked_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

COMMENT ON TABLE public.whatsapp_agendamento_queue IS
  'Fila persistente anti-bloqueio para disparos de WhatsApp do Centro Médico (processada em segundo plano via pg_cron + Edge Function).';

-- 2. Índices para performance na busca da fila e prevenção de rajadas por instância
CREATE INDEX IF NOT EXISTS idx_whatsapp_queue_status_scheduled
  ON public.whatsapp_agendamento_queue (status, scheduled_for ASC)
  WHERE status IN ('pending', 'processing');

CREATE INDEX IF NOT EXISTS idx_whatsapp_queue_instance_scheduled
  ON public.whatsapp_agendamento_queue (instance_name, scheduled_for DESC)
  WHERE status IN ('pending', 'processing');

CREATE INDEX IF NOT EXISTS idx_whatsapp_queue_card_id
  ON public.whatsapp_agendamento_queue (card_id);

CREATE INDEX IF NOT EXISTS idx_whatsapp_queue_created_at
  ON public.whatsapp_agendamento_queue (created_at DESC);

-- 3. Trigger de atualização automática de updated_at
CREATE OR REPLACE FUNCTION public.set_whatsapp_queue_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_whatsapp_queue_updated_at ON public.whatsapp_agendamento_queue;
CREATE TRIGGER trg_whatsapp_queue_updated_at
  BEFORE UPDATE ON public.whatsapp_agendamento_queue
  FOR EACH ROW
  EXECUTE FUNCTION public.set_whatsapp_queue_updated_at();

-- 4. Row Level Security (RLS)
-- Leitura liberada para usuários autenticados (acompanhamento do painel);
-- Escrita/alteração exclusiva via Edge Functions (service_role + RBAC).
ALTER TABLE public.whatsapp_agendamento_queue ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'whatsapp_agendamento_queue'
      AND policyname = 'Permitir leitura da fila de WhatsApp para autenticados'
  ) THEN
    CREATE POLICY "Permitir leitura da fila de WhatsApp para autenticados"
      ON public.whatsapp_agendamento_queue
      FOR SELECT
      TO authenticated
      USING (true);
  END IF;
END $$;

-- 5. RPC atômica para reservar os próximos itens vencidos da fila (SKIP LOCKED)
CREATE OR REPLACE FUNCTION public.claim_next_whatsapp_queue_items(
  p_limit INTEGER DEFAULT 2,
  p_instance TEXT DEFAULT 'HSC - CM01'
)
RETURNS SETOF public.whatsapp_agendamento_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Recupera itens travados em 'processing' há mais de 5 minutos (proteção contra crash do worker)
  UPDATE public.whatsapp_agendamento_queue
  SET
    status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'pending' END,
    locked_at = NULL,
    last_error = COALESCE(last_error, 'Worker timeout: item liberado automaticamente para retentativa.'),
    updated_at = timezone('utc'::text, now())
  WHERE status = 'processing'
    AND locked_at < timezone('utc'::text, now()) - INTERVAL '5 minutes';

  -- Reserva atomicamente os próximos itens prontos para envio
  RETURN QUERY
  WITH next_items AS (
    SELECT q.id
    FROM public.whatsapp_agendamento_queue q
    WHERE q.status = 'pending'
      AND q.instance_name = p_instance
      AND q.scheduled_for <= timezone('utc'::text, now())
    ORDER BY q.scheduled_for ASC, q.created_at ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 2), 5))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.whatsapp_agendamento_queue q
  SET
    status = 'processing',
    locked_at = timezone('utc'::text, now()),
    attempts = q.attempts + 1,
    updated_at = timezone('utc'::text, now())
  FROM next_items
  WHERE q.id = next_items.id
  RETURNING q.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_next_whatsapp_queue_items(INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_next_whatsapp_queue_items(INTEGER, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.claim_next_whatsapp_queue_items(INTEGER, TEXT) FROM authenticated;

-- 6. Cron job a cada 1 minuto para processar a fila via Vault + pg_net
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    BEGIN
      PERFORM cron.unschedule('process-whatsapp-agendamento-queue-every-min');
    EXCEPTION
      WHEN OTHERS THEN NULL;
    END;

    PERFORM cron.schedule(
      'process-whatsapp-agendamento-queue-every-min',
      '* * * * *',
      $cron$SELECT public.invoke_hsc_edge_function('whatsapp-agendamento-queue', '{"action":"process"}'::jsonb);$cron$
    );
  END IF;
END $$;
