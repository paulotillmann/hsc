import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders, handleCorsPreflight } from "../_shared/cors.ts";
import { requireCronOrUser } from "../_shared/auth.ts";
import {
  SENDER_INSTANCE,
  buildAppointmentMessage,
  formatDateToBR,
  formatPhoneNumber,
  resolveCm01Token,
  sendEvolutionTextMessage,
} from "../_shared/whatsapp-templates.ts";

// ── PARÂMETROS ANTI-BLOQUEIO (~10 msgs a cada 5 min) ─────────────────────────
const BATCH_SIZE = 10;
const MSG_DELAY_MIN_MS = 20_000;   // 20s mínimo entre mensagens
const MSG_DELAY_MAX_MS = 32_000;   // 32s máximo entre mensagens (média ~26s)
const BATCH_PAUSE_MIN_MS = 50_000; // 50s mínimo de pausa entre lotes de 10
const BATCH_PAUSE_MAX_MS = 75_000; // 75s máximo de pausa entre lotes de 10 (média ~62s)
const IN_TICK_GAP_MIN_MS = 18_000; // Gap de segurança quando 2 itens vencem no mesmo minuto
const IN_TICK_GAP_MAX_MS = 26_000;

const getRandomMs = (minMs: number, maxMs: number): number =>
  Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;

interface EnqueueItemInput {
  cardId?: string;
  id?: string;
  paciente?: string;
  prontuario?: string;
  medico?: string;
  crm?: string;
  especialidade?: string;
  consultorio?: string;
  horario?: string;
  data?: string;
  convenio?: string;
  telefone?: string;
  recipient?: string;
  status?: string;
  tipo?: string;
  linkConfirmacao?: string;
  mensagem?: string;
}

interface QueueRow {
  id: string;
  card_id: string;
  instance_name: string;
  status: string;
  tipo: string;
  is_resend: boolean;
  recipient: string;
  paciente: string;
  medico: string | null;
  crm: string | null;
  especialidade: string | null;
  consultorio: string | null;
  horario: string | null;
  data_consulta: string | null;
  convenio: string | null;
  prontuario: string | null;
  link_confirmacao: string | null;
  mensagem: string | null;
  scheduled_for: string;
  attempts: number;
  max_attempts: number;
}

async function processDueItems(
  supabaseAdmin: SupabaseClient,
  supabaseUrl: string,
  serviceRoleKey: string,
  evolutionApiUrl: string,
  evolutionApiKey: string,
  limit = 2
): Promise<{ processed: number; sent: number; failed: number; rescheduled: number }> {
  const { data: claimed, error: claimErr } = await supabaseAdmin.rpc(
    "claim_next_whatsapp_queue_items",
    { p_limit: limit, p_instance: SENDER_INSTANCE }
  );

  if (claimErr) {
    console.error("[WhatsApp Queue] Erro ao reservar itens da fila:", claimErr);
    throw new Error(claimErr.message);
  }

  const items = (claimed || []) as QueueRow[];
  if (items.length === 0) {
    return { processed: 0, sent: 0, failed: 0, rescheduled: 0 };
  }

  const cm01Token = await resolveCm01Token(supabaseUrl, serviceRoleKey);
  let sent = 0;
  let failed = 0;
  let rescheduled = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const messageText = buildAppointmentMessage({
      cardId: item.card_id,
      paciente: item.paciente,
      prontuario: item.prontuario || undefined,
      medico: item.medico || undefined,
      crm: item.crm || undefined,
      especialidade: item.especialidade || undefined,
      consultorio: item.consultorio || undefined,
      horario: item.horario || undefined,
      data: item.data_consulta || undefined,
      convenio: item.convenio || undefined,
      status: item.tipo === "confirmacao" ? "Confirmadas" : "Enviadas",
      tipo: item.tipo,
      linkConfirmacao: item.link_confirmacao || undefined,
      mensagem: item.mensagem || undefined,
    });

    let delivery: { success: boolean; error?: string };

    if (!evolutionApiUrl || !evolutionApiKey) {
      delivery = { success: true };
      console.warn(`[WhatsApp Queue] Modo simulado (sem credenciais Evolution) para item ${item.id}`);
    } else {
      delivery = await sendEvolutionTextMessage(
        evolutionApiUrl,
        evolutionApiKey,
        item.instance_name || SENDER_INSTANCE,
        item.recipient,
        messageText,
        cm01Token
      );
    }

    if (delivery.success) {
      sent++;
      await supabaseAdmin
        .from("whatsapp_agendamento_queue")
        .update({
          status: "sent",
          mensagem: messageText,
          sent_at: new Date().toISOString(),
          locked_at: null,
          last_error: null,
        })
        .eq("id", item.id);

      await supabaseAdmin
        .from("whatsapp_agendamento_notification_logs")
        .insert({
          card_id: item.card_id,
          destinatario: item.recipient,
          paciente: item.paciente,
          medico: item.medico,
          horario: item.horario,
          data_consulta: item.data_consulta,
          status: "sucesso",
          mensagem: messageText,
          detalhes: {
            origem: "fila_persistente_agendamento",
            queue_id: item.id,
            instance: item.instance_name || SENDER_INSTANCE,
            is_resend: item.is_resend,
          },
        })
        .catch((e) => console.warn("[WhatsApp Queue] Erro ao gravar log de sucesso:", e));
    } else {
      const errorMsg = delivery.error || "Falha desconhecida ao enviar via Evolution API";
      const canRetry = item.attempts < item.max_attempts;

      if (canRetry) {
        rescheduled++;
        const retryAt = new Date(Date.now() + 2 * 60_000).toISOString();
        await supabaseAdmin
          .from("whatsapp_agendamento_queue")
          .update({
            status: "pending",
            scheduled_for: retryAt,
            locked_at: null,
            last_error: errorMsg,
          })
          .eq("id", item.id);
      } else {
        failed++;
        await supabaseAdmin
          .from("whatsapp_agendamento_queue")
          .update({
            status: "failed",
            locked_at: null,
            last_error: errorMsg,
          })
          .eq("id", item.id);

        await supabaseAdmin
          .from("whatsapp_agendamento_notification_logs")
          .insert({
            card_id: item.card_id,
            destinatario: item.recipient,
            paciente: item.paciente,
            medico: item.medico,
            horario: item.horario,
            data_consulta: item.data_consulta,
            status: "erro",
            mensagem: messageText,
            error_message: errorMsg,
            detalhes: {
              origem: "fila_persistente_agendamento",
              queue_id: item.id,
              instance: item.instance_name || SENDER_INSTANCE,
              attempts: item.attempts,
            },
          })
          .catch((e) => console.warn("[WhatsApp Queue] Erro ao gravar log de falha:", e));
      }
    }

    // Se houver outro item reservado neste mesmo tick do cron, aplica gap humanizado
    if (i < items.length - 1) {
      const gapMs = getRandomMs(IN_TICK_GAP_MIN_MS, IN_TICK_GAP_MAX_MS);
      await new Promise((resolve) => setTimeout(resolve, gapMs));
    }
  }

  return { processed: items.length, sent, failed, rescheduled };
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req, "POST, OPTIONS");
  if (preflight) return preflight;
  const corsHeaders = getCorsHeaders(req, "POST, OPTIONS");

  const auth = await requireCronOrUser(req, { moduleSlugs: ["centro-medico"] });
  if (!auth.ok) {
    return new Response(
      JSON.stringify({ success: false, error: auth.error || "Acesso não autorizado." }),
      { status: auth.status || 401, headers: corsHeaders }
    );
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const EVOLUTION_API_URL = Deno.env.get("EVOLUTION_API_URL") || "";
  const EVOLUTION_API_KEY = Deno.env.get("EVOLUTION_API_KEY") || "";

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response(
      JSON.stringify({ success: false, error: "Configuração do Supabase ausente na Edge Function." }),
      { status: 500, headers: corsHeaders }
    );
  }

  const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "process").trim();

    // ── 1. PROCESSAR ITENS VENCIDOS DA FILA (chamado pelo pg_cron a cada 1 min) ──
    if (action === "process") {
      const limit = Number(body.limit) > 0 ? Math.min(Number(body.limit), 3) : 2;
      const result = await processDueItems(
        supabaseAdmin,
        SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY,
        EVOLUTION_API_URL,
        EVOLUTION_API_KEY,
        limit
      );

      return new Response(
        JSON.stringify({ success: true, ...result }),
        { status: 200, headers: corsHeaders }
      );
    }

    // ── 2. ENFILEIRAR LOTE DE MENSAGENS COM AGENDAMENTO ANTI-BLOQUEIO ─────────
    if (action === "enqueue") {
      const rawItems = Array.isArray(body.items) ? (body.items as EnqueueItemInput[]) : [];
      const isResend = Boolean(body.isResend);
      const origin = String(body.origin || Deno.env.get("APP_URL") || "http://localhost:3000").replace(/\/+$/, "");

      if (rawItems.length === 0) {
        return new Response(
          JSON.stringify({ success: false, error: "Nenhum paciente informado para enfileirar." }),
          { status: 400, headers: corsHeaders }
        );
      }

      // Consulta fila ativa da instância para encadear após o último horário agendado (proteção global multi-atendente)
      const { data: activeQueue, count: activeCount } = await supabaseAdmin
        .from("whatsapp_agendamento_queue")
        .select("scheduled_for", { count: "exact" })
        .eq("instance_name", SENDER_INSTANCE)
        .in("status", ["pending", "processing"])
        .order("scheduled_for", { ascending: false })
        .limit(1);

      const nowMs = Date.now();
      const existingCount = activeCount || 0;
      const lastScheduledMs = activeQueue?.[0]?.scheduled_for
        ? Math.max(nowMs, new Date(activeQueue[0].scheduled_for).getTime())
        : nowMs;

      const rowsToInsert: Record<string, unknown>[] = [];
      const skippedInvalid: Array<{ cardId: string; paciente: string; telefone: string }> = [];

      let cursorMs = lastScheduledMs;
      let globalPosition = existingCount;

      for (const item of rawItems) {
        const cardId = String(item.cardId || item.id || "").trim();
        const paciente = String(item.paciente || "Paciente").trim();
        const rawPhone = String(item.telefone || item.recipient || "").trim();
        const digits = rawPhone.replace(/\D/g, "");

        if (!cardId || digits.length < 10) {
          skippedInvalid.push({ cardId, paciente, telefone: rawPhone || "vazio" });
          continue;
        }

        const recipient = formatPhoneNumber(rawPhone);
        const tipo = item.status === "Confirmadas" || item.tipo === "confirmacao" ? "confirmacao" : "envio";
        const linkConfirmacao =
          item.linkConfirmacao || `${origin}/confirmar-consulta/${encodeURIComponent(cardId)}`;

        if (globalPosition > 0) {
          const isBatchBoundary = globalPosition % BATCH_SIZE === 0;
          const stepMs = isBatchBoundary
            ? getRandomMs(BATCH_PAUSE_MIN_MS, BATCH_PAUSE_MAX_MS)
            : getRandomMs(MSG_DELAY_MIN_MS, MSG_DELAY_MAX_MS);
          cursorMs += stepMs;
        }

        rowsToInsert.push({
          card_id: cardId,
          instance_name: SENDER_INSTANCE,
          status: "pending",
          tipo,
          is_resend: isResend,
          recipient,
          paciente,
          medico: item.medico || null,
          crm: item.crm || null,
          especialidade: item.especialidade || null,
          consultorio: item.consultorio || null,
          horario: item.horario || null,
          data_consulta: item.data ? formatDateToBR(item.data) : null,
          convenio: item.convenio || null,
          prontuario: item.prontuario || null,
          link_confirmacao: linkConfirmacao,
          mensagem: item.mensagem || null,
          scheduled_for: new Date(cursorMs).toISOString(),
          created_by: auth.userId || null,
        });

        globalPosition++;
      }

      if (rowsToInsert.length === 0) {
        return new Response(
          JSON.stringify({
            success: false,
            error: "Nenhum paciente possui telefone válido (mínimo 10 dígitos) para enfileirar.",
            skippedInvalid,
          }),
          { status: 400, headers: corsHeaders }
        );
      }

      const { error: insertErr } = await supabaseAdmin
        .from("whatsapp_agendamento_queue")
        .insert(rowsToInsert);

      if (insertErr) {
        console.error("[WhatsApp Queue] Erro ao inserir lote na fila:", insertErr);
        return new Response(
          JSON.stringify({ success: false, error: insertErr.message }),
          { status: 500, headers: corsHeaders }
        );
      }

      // Se a fila estava vazia, já dispara o primeiro item imediatamente para retorno rápido ao usuário
      let immediateSent = 0;
      if (existingCount === 0) {
        try {
          const immediate = await processDueItems(
            supabaseAdmin,
            SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY,
            EVOLUTION_API_URL,
            EVOLUTION_API_KEY,
            1
          );
          immediateSent = immediate.sent;
        } catch (immErr) {
          console.warn("[WhatsApp Queue] Primeiro disparo imediato falhou (cron retomará):", immErr);
        }
      }

      const totalDurationMs = Math.max(0, cursorMs - nowMs);
      const estimatedMinutes = Math.max(1, Math.ceil(totalDurationMs / 60_000));

      return new Response(
        JSON.stringify({
          success: true,
          queuedCount: rowsToInsert.length,
          immediateSent,
          skippedInvalidCount: skippedInvalid.length,
          skippedInvalid,
          estimatedMinutes,
          firstScheduledFor: rowsToInsert[0].scheduled_for,
          lastScheduledFor: rowsToInsert[rowsToInsert.length - 1].scheduled_for,
        }),
        { status: 200, headers: corsHeaders }
      );
    }

    // ── 3. CONSULTAR STATUS DA FILA ───────────────────────────────────────────
    if (action === "status") {
      const startOfDay = new Date();
      startOfDay.setUTCHours(0, 0, 0, 0);
      const startIso = startOfDay.toISOString();

      const [pendingRes, processingRes, sentRes, failedRes, nextRes] = await Promise.all([
        supabaseAdmin
          .from("whatsapp_agendamento_queue")
          .select("id", { count: "exact", head: true })
          .eq("instance_name", SENDER_INSTANCE)
          .eq("status", "pending"),
        supabaseAdmin
          .from("whatsapp_agendamento_queue")
          .select("id", { count: "exact", head: true })
          .eq("instance_name", SENDER_INSTANCE)
          .eq("status", "processing"),
        supabaseAdmin
          .from("whatsapp_agendamento_queue")
          .select("id", { count: "exact", head: true })
          .eq("instance_name", SENDER_INSTANCE)
          .eq("status", "sent")
          .gte("sent_at", startIso),
        supabaseAdmin
          .from("whatsapp_agendamento_queue")
          .select("id", { count: "exact", head: true })
          .eq("instance_name", SENDER_INSTANCE)
          .eq("status", "failed")
          .gte("updated_at", startIso),
        supabaseAdmin
          .from("whatsapp_agendamento_queue")
          .select("scheduled_for")
          .eq("instance_name", SENDER_INSTANCE)
          .eq("status", "pending")
          .order("scheduled_for", { ascending: true })
          .limit(1),
      ]);

      return new Response(
        JSON.stringify({
          success: true,
          instance: SENDER_INSTANCE,
          pending: pendingRes.count || 0,
          processing: processingRes.count || 0,
          sentToday: sentRes.count || 0,
          failedToday: failedRes.count || 0,
          nextScheduledFor: nextRes.data?.[0]?.scheduled_for || null,
        }),
        { status: 200, headers: corsHeaders }
      );
    }

    // ── 4. CANCELAR ITENS PENDENTES NA FILA ───────────────────────────────────
    if (action === "cancel_pending") {
      const { data: cancelled, error: cancelErr } = await supabaseAdmin
        .from("whatsapp_agendamento_queue")
        .update({ status: "cancelled", locked_at: null })
        .eq("instance_name", SENDER_INSTANCE)
        .eq("status", "pending")
        .select("id");

      if (cancelErr) {
        return new Response(
          JSON.stringify({ success: false, error: cancelErr.message }),
          { status: 500, headers: corsHeaders }
        );
      }

      return new Response(
        JSON.stringify({ success: true, cancelledCount: cancelled?.length || 0 }),
        { status: 200, headers: corsHeaders }
      );
    }

    return new Response(
      JSON.stringify({ success: false, error: `Ação desconhecida: ${action}` }),
      { status: 400, headers: corsHeaders }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro interno no processamento da fila.";
    console.error("[WhatsApp Queue] Erro não tratado:", err);
    return new Response(
      JSON.stringify({ success: false, error: message }),
      { status: 500, headers: corsHeaders }
    );
  }
});
