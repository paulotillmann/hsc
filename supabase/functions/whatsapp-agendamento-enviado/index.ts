import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders, handleCorsPreflight } from "../_shared/cors.ts";
import { requireCronOrUser } from "../_shared/auth.ts";

// ── FORMATAÇÃO DE NÚMERO DO DESTINATÁRIO ─────────────────────────────────────
function formatPhoneNumber(phone: string | undefined | null, defaultPhone: string): string {
  if (!phone) return defaultPhone;
  let digits = String(phone).replace(/\D/g, '');
  if (!digits) return defaultPhone;

  // Se tiver 10 ou 11 dígitos (ex: 34988511343 ou 84998444889), adiciona o DDI Brasil (55)
  if ((digits.length === 10 || digits.length === 11) && !digits.startsWith('55')) {
    digits = `55${digits}`;
  }

  return digits;
}

// ── MONTAGEM DO TEXTO DA MENSAGEM ─────────────────────────────────────────────
interface AgendamentoPayload {
  cardId?: string;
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
  text?: string;
  mensagem?: string;
  status?: string;
  tipo?: string;
  linkConfirmacao?: string;
  link?: string;
  origin?: string;
}

function formatDateToBR(dateStr?: string): string {
  if (!dateStr) return 'Data informada no agendamento';
  const trimmed = dateStr.trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) return trimmed;
  const clean = trimmed.split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return trimmed;
}

function formatHoraAgenda(horario?: string): string {
  if (!horario) return '';
  const trimmed = String(horario).trim();
  const match = trimmed.match(/(?:T|\s|^)([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?/);
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : '';
}

function buildAppointmentMessage(data: AgendamentoPayload): string {
  if (data.text || data.mensagem) {
    const raw = (data.text || data.mensagem) as string;
    return raw.replace(/(\d{4})-(\d{2})-(\d{2})/g, '$3/$2/$1');
  }

  const paciente = data.paciente || 'Paciente';
  const medico = data.medico || 'Médico(a) do Centro Médico';
  const crmInfo = data.crm ? ` (CRM: ${data.crm})` : '';
  const especialidade = data.especialidade ? ` - ${data.especialidade}` : '';
  const dataConsulta = formatDateToBR(data.data);
  const horaAgenda = formatHoraAgenda(data.horario) || formatHoraAgenda(data.data);
  const dataComHora = horaAgenda ? `${dataConsulta} às ${horaAgenda}` : dataConsulta;
  const horario = horaAgenda || data.horario || 'Horário agendado';
  const consultorio = data.consultorio || 'Centro Médico';
  const convenio = data.convenio ? `\n📄 *Convênio:* ${data.convenio}` : '';

  const baseUrl = (data.origin || Deno.env.get('APP_URL') || 'http://localhost:3000').replace(/\/+$/, '');
  const linkConfirmacao = data.linkConfirmacao || data.link || `${baseUrl}/confirmar-consulta/${encodeURIComponent(data.cardId || 'cons-101')}`;

  // Mensagem quando o paciente confirma (CONFIRMAÇÃO)
  if (data.status === 'Confirmadas' || data.tipo === 'confirmacao') {
    return `🏥 *Centro Médico - Hospital Santa Casa*
Olá, *${paciente}*!

Sua consulta no Centro Médico está *CONFIRMADA*:

📅 *Data:* ${dataComHora}
⏰ *Horário:* O atendimento é realizado por ordem de chegada.
👨‍⚕️ *Médico(a):* ${medico}${crmInfo}${especialidade}
📍 *Local:* Centro Médico da Santa Casa

Agradecemos a sua confirmação e aguardamos sua presença!

_Hospital Santa Casa de Misericórdia_`;
  }

  // Mensagem para "ENVIADO" (com o link de confirmação)
  return `🏥 *Centro Médico - Hospital Santa Casa*
Olá, *${paciente}*!

Você tem uma consulta agendada no Centro Médico:

👨‍⚕️ *Médico(a):* ${medico}${crmInfo}${especialidade}
📅 *Data:* ${dataComHora}
⏰ *Horário:* O atendimento é realizado por ordem de chegada.
📍 *Local:* Centro Médico da Santa Casa

Por favor, *confirme sua presença* clicando no link abaixo:
🔗 ${linkConfirmacao}

_Hospital Santa Casa de Misericórdia_`;
}

// ── CONFIGURAÇÃO DA INSTÂNCIA ÚNICA (EVOLUTION API) ────────────────────────
const SENDER_INSTANCE = 'HSC - CM01';
const INSTANCE_TOKEN_FALLBACK = Deno.env.get('EVOLUTION_TOKEN_CM01') || '';

// Busca o token da instância HSC - CM01 (prioriza Secret do ambiente, com fallback seguro em app_settings protegido por RLS)
async function resolveCm01Token(supabaseUrl: string, serviceRoleKey: string): Promise<string> {
  if (INSTANCE_TOKEN_FALLBACK) return INSTANCE_TOKEN_FALLBACK;
  if (!supabaseUrl || !serviceRoleKey) return '';
  try {
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data } = await admin
      .from('app_settings')
      .select('value')
      .eq('key', 'evolution_token_cm01')
      .maybeSingle();
    return (data?.value || '').trim();
  } catch {
    return '';
  }
}

// ── ENVIO PARA A EVOLUTION API ─────────────────────────────────────────────
async function sendWhatsAppMessage(
  apiUrl: string,
  apiKey: string,
  instance: string,
  recipient: string,
  text: string,
  instanceToken = ''
): Promise<{ success: boolean; data?: any; error?: string }> {
  const cleanUrl = apiUrl.replace(/\/+$/, '');
  const url = `${cleanUrl}/message/sendText/${encodeURIComponent(instance)}`;

  const payload = {
    number: recipient,
    text: text
  };

  console.log(`[WhatsApp Agendamento] Enviando POST para: ${url} (Destinatário: ${recipient})`);

  // Prioriza o token da instância HSC - CM01, seguido da chave global
  const candidateKeys = Array.from(new Set([instanceToken, INSTANCE_TOKEN_FALLBACK, apiKey].filter(Boolean)));
  let lastStatus = 0;
  let lastErrorText = '';

  for (const keyToTry of candidateKeys) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': keyToTry
      },
      body: JSON.stringify(payload)
    });

    if (response.ok) {
      const responseData = await response.json().catch(() => ({}));
      return { success: true, data: responseData };
    }

    lastStatus = response.status;
    lastErrorText = await response.text();
    if (response.status !== 401 && response.status !== 403) {
      break;
    }
  }

  return {
    success: false,
    error: `Evolution API retornou status ${lastStatus}: ${lastErrorText}`
  };
}

// ── FLUXO PRINCIPAL DA EDGE FUNCTION ────────────────────────────────────────
Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req, 'POST, OPTIONS');
  if (preflight) return preflight;
  const corsHeaders = getCorsHeaders(req, 'POST, OPTIONS');

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const EVOLUTION_API_URL = Deno.env.get('EVOLUTION_API_URL') || '';
  const EVOLUTION_API_KEY = Deno.env.get('EVOLUTION_API_KEY') || '';

  // ── AUTENTICAÇÃO E RBAC (Service/Cron ou Usuário com módulo centro-medico) ──
  const auth = await requireCronOrUser(req, { moduleSlugs: ['centro-medico'] });
  if (!auth.ok) {
    return new Response(
      JSON.stringify({ success: false, error: auth.error || 'Acesso não autorizado.' }),
      { status: auth.status || 401, headers: corsHeaders }
    );
  }

  // Destinatário padrão de contingência/teste
  const DEFAULT_RECIPIENT = Deno.env.get('DEFAULT_WHATSAPP_RECIPIENT') || '5584998444889';

  try {
    const rawBody = await req.json().catch(() => ({}));
    console.log('[WhatsApp Agendamento] Requisição recebida:', JSON.stringify(rawBody));

    // Ação Pública de Atualização de Status pelo Link do Paciente (Confirmar, Remarcar, Cancelar)
    if (rawBody.action === 'atualizar_status_publico') {
      const cardId = String(rawBody.cardId || '').trim();
      const targetStatus = String(rawBody.status || 'Confirmadas').trim();
      const validStatuses = ['Confirmadas', 'Remarcar', 'Canceladas'];

      if (!cardId || !validStatuses.includes(targetStatus)) {
        return new Response(
          JSON.stringify({ success: false, error: 'Parâmetros inválidos para atualização de status.' }),
          { status: 400, headers: corsHeaders }
        );
      }

      if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        return new Response(
          JSON.stringify({ success: false, error: 'Configuração do Supabase ausente na Edge Function.' }),
          { status: 500, headers: corsHeaders }
        );
      }

      const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const isConfirmed = targetStatus === 'Confirmadas';
      const nowBR = new Date().toLocaleTimeString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        minute: '2-digit'
      });

      const upsertPayload: Record<string, unknown> = {
        card_id: cardId,
        status: targetStatus,
        confirmado_pelo_paciente: isConfirmed,
        confirmado_em: isConfirmed ? nowBR : null,
        updated_at: new Date().toISOString()
      };

      if (rawBody.paciente) upsertPayload.paciente = rawBody.paciente;
      if (rawBody.data_consulta) upsertPayload.data_consulta = rawBody.data_consulta;
      if (rawBody.medico) upsertPayload.medico = rawBody.medico;
      if (rawBody.especialidade) upsertPayload.especialidade = rawBody.especialidade;
      if (rawBody.horario) upsertPayload.horario = rawBody.horario;
      if (rawBody.telefone) upsertPayload.telefone = rawBody.telefone;

      const { error: dbErr } = await supabaseAdmin
        .from('centro_medico_kanban_cards')
        .upsert(upsertPayload, { onConflict: 'card_id' });

      if (dbErr) {
        console.error('[WhatsApp Agendamento] Erro ao atualizar status público:', dbErr);
        return new Response(
          JSON.stringify({ success: false, error: dbErr.message }),
          { status: 500, headers: corsHeaders }
        );
      }

      // Se o paciente confirmou a presença, dispara a notificação de confirmação no WhatsApp imediatamente
      let whatsappResult: { sent: boolean; message?: string; error?: string } = { sent: false };

      if (isConfirmed) {
        try {
          // Busca registro do card para garantir os dados clínicos e o telefone mais atualizado
          const { data: savedCard } = await supabaseAdmin
            .from('centro_medico_kanban_cards')
            .select('*')
            .eq('card_id', cardId)
            .maybeSingle();

          const targetPhone = rawBody.telefone || savedCard?.telefone;
          const cleanDigits = String(targetPhone || '').replace(/\D/g, '');

          if (cleanDigits && cleanDigits.length >= 10) {
            const recipient = formatPhoneNumber(targetPhone, DEFAULT_RECIPIENT);
            const pacienteNome = rawBody.paciente || savedCard?.paciente || 'Paciente';
            const medicoNome = rawBody.medico || savedCard?.medico;
            const crmInfo = rawBody.crm || savedCard?.crm;
            const especialidadeNome = rawBody.especialidade || savedCard?.especialidade;
            const dataConsulta = rawBody.data_consulta || savedCard?.data_consulta;
            const horarioConsulta = rawBody.horario || savedCard?.horario;
            const consultorioNome = rawBody.consultorio || savedCard?.consultorio;

            const confirmMessageText = buildAppointmentMessage({
              cardId,
              paciente: pacienteNome,
              medico: medicoNome,
              crm: crmInfo,
              especialidade: especialidadeNome,
              data: dataConsulta,
              horario: horarioConsulta,
              consultorio: consultorioNome,
              status: 'Confirmadas',
              tipo: 'confirmacao'
            });

            console.log(`[WhatsApp Agendamento Auto] Disparando confirmação automática para: ${recipient} (${pacienteNome}) via ${SENDER_INSTANCE}`);

            if (EVOLUTION_API_URL && EVOLUTION_API_KEY) {
              const cm01Token = await resolveCm01Token(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
              const delivery = await sendWhatsAppMessage(
                EVOLUTION_API_URL,
                EVOLUTION_API_KEY,
                SENDER_INSTANCE,
                recipient,
                confirmMessageText,
                cm01Token
              );

              whatsappResult = {
                sent: delivery.success,
                message: delivery.success ? 'WhatsApp de confirmação disparado com sucesso.' : delivery.error,
                error: delivery.error
              };

              // Registro de log na tabela de auditoria
              await supabaseAdmin.from('whatsapp_agendamento_notification_logs').insert({
                card_id: cardId,
                destinatario: recipient,
                paciente: pacienteNome,
                medico: medicoNome,
                horario: horarioConsulta,
                data_consulta: dataConsulta,
                status: delivery.success ? 'sucesso' : 'falha',
                mensagem: confirmMessageText,
                detalhes: {
                  origem: 'confirmacao_automatica_paciente',
                  instance: SENDER_INSTANCE,
                  deliveryError: delivery.error
                }
              }).catch((e) => console.warn('[WhatsApp Agendamento] Erro ao gravar log de auditoria:', e));
            } else {
              whatsappResult = {
                sent: true,
                message: 'Modo simulado: credenciais da Evolution API ausentes.'
              };
            }
          } else {
            console.warn(`[WhatsApp Agendamento Auto] Paciente sem telefone válido para confirmação automática (Card ${cardId}).`);
            whatsappResult = {
              sent: false,
              message: 'Paciente sem telefone válido cadastrado para envio automático de confirmação.'
            };
          }
        } catch (autoErr: any) {
          console.error('[WhatsApp Agendamento Auto] Erro no envio automático:', autoErr);
          whatsappResult = {
            sent: false,
            error: autoErr.message
          };
        }
      }

      return new Response(
        JSON.stringify({
          success: true,
          card_id: cardId,
          status: targetStatus,
          confirmado_pelo_paciente: isConfirmed,
          confirmado_em: isConfirmed ? nowBR : null,
          whatsapp: whatsappResult
        }),
        { status: 200, headers: corsHeaders }
      );
    }

    // Suporta tanto chamada direta do front quanto Database Webhooks do Supabase
    let agendamentoData: AgendamentoPayload = {};

    if (rawBody.record) {
      // Formato disparado via Database Webhook / Trigger
      const rec = rawBody.record;
      agendamentoData = {
        cardId: rec.id?.toString(),
        paciente: rec.paciente || rec.nome_paciente || rec.nome,
        prontuario: rec.prontuario?.toString(),
        medico: rec.medico || rec.nome_medico,
        crm: rec.crm,
        especialidade: rec.especialidade,
        consultorio: rec.consultorio || rec.sala,
        horario: rec.horario || rec.hora,
        data: rec.data || rec.dt_agendamento,
        convenio: rec.convenio || rec.ds_convenio,
        telefone: rec.telefone || rec.celular || rec.contato,
        recipient: rawBody.recipient,
        text: rawBody.text || rawBody.mensagem,
        status: rec.status || rawBody.status,
        tipo: rawBody.tipo
      };
    } else {
      // Formato enviado diretamente pelo frontend
      agendamentoData = {
        cardId: rawBody.cardId || rawBody.id,
        paciente: rawBody.paciente,
        prontuario: rawBody.prontuario,
        medico: rawBody.medico,
        crm: rawBody.crm,
        especialidade: rawBody.especialidade,
        consultorio: rawBody.consultorio,
        horario: rawBody.horario,
        data: rawBody.data,
        convenio: rawBody.convenio,
        telefone: rawBody.telefone,
        recipient: rawBody.recipient,
        text: rawBody.text || rawBody.mensagem,
        status: rawBody.status,
        tipo: rawBody.tipo
      };
    }

    // Configuração do destinatário:
    // Se FORCE_TEST_RECIPIENT=true for configurado nas envs do Supabase, força o número de teste.
    // Caso contrário, usa rigorosamente o telefone cadastrado do paciente.
    const forceTestMode = Deno.env.get('FORCE_TEST_RECIPIENT') === 'true';
    const rawTargetPhone = agendamentoData.telefone || agendamentoData.recipient;
    let recipient: string;

    if (forceTestMode) {
      recipient = DEFAULT_RECIPIENT;
      console.log(`[WhatsApp Agendamento] Modo de teste ativo (FORCE_TEST_RECIPIENT). Enviando para número de teste: ${recipient}`);
    } else {
      const cleanPhone = String(rawTargetPhone || '').replace(/\D/g, '');
      if (!cleanPhone || cleanPhone.length < 10) {
        console.warn(`[WhatsApp Agendamento] Disparo abortado: Paciente "${agendamentoData.paciente}" não possui telefone válido (${rawTargetPhone || 'vazio'}).`);
        return new Response(
          JSON.stringify({
            success: false,
            error: `O paciente "${agendamentoData.paciente || 'selecionado'}" não possui um número de telefone válido cadastrado no sistema.`
          }),
          { status: 400, headers: corsHeaders }
        );
      }
      recipient = formatPhoneNumber(rawTargetPhone, DEFAULT_RECIPIENT);
    }

    const pacientePhone = agendamentoData.telefone || 'Não informado';
    const messageText = buildAppointmentMessage(agendamentoData);

    // Instância única da Evolution API para o Centro Médico: 'HSC - CM01'
    const usedInstance = SENDER_INSTANCE;

    console.log(`[WhatsApp Agendamento] Destinatário final: ${recipient} (Telefone: ${pacientePhone}) | Instância: ${usedInstance}`);

    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY) {
      console.warn('[WhatsApp Agendamento] EVOLUTION_API_URL ou EVOLUTION_API_KEY não configuradas no ambiente.');
      return new Response(
        JSON.stringify({
          success: true,
          simulated: true,
          message: 'Envio simulado com sucesso (credenciais da Evolution API não detectadas neste ambiente).',
          details: {
            recipient,
            instance: usedInstance,
            paciente: agendamentoData.paciente,
            text: messageText
          }
        }),
        { status: 200, headers: corsHeaders }
      );
    }

    // Disparo exclusivo pela instância HSC - CM01
    const cm01Token = await resolveCm01Token(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const delivery = await sendWhatsAppMessage(
      EVOLUTION_API_URL,
      EVOLUTION_API_KEY,
      usedInstance,
      recipient,
      messageText,
      cm01Token
    );

    if (!delivery.success) {
      console.error(`[WhatsApp Agendamento] Erro Evolution API (${usedInstance}): ${delivery.error}`);
      return new Response(
        JSON.stringify({
          success: false,
          error: `Erro na Evolution API (${usedInstance}): ${delivery.error || 'Falha de conexão com a instância'}`
        }),
        { status: 200, headers: corsHeaders }
      );
    }

    console.log(`[WhatsApp Agendamento] Mensagem disparada com sucesso para ${recipient}`);

    // Persistência segura do agendamento e log de auditoria no Supabase
    if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
      try {
        const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

        // 1. Atualiza o snapshot clínico do card no Centro Médico
        if (agendamentoData.cardId) {
          await supabaseAdmin.from('centro_medico_kanban_cards').upsert({
            card_id: agendamentoData.cardId,
            status: agendamentoData.status || 'Enviadas',
            paciente: agendamentoData.paciente,
            data_consulta: agendamentoData.data,
            medico: agendamentoData.medico,
            crm: agendamentoData.crm,
            especialidade: agendamentoData.especialidade,
            horario: agendamentoData.horario,
            consultorio: agendamentoData.consultorio,
            convenio: agendamentoData.convenio,
            telefone: agendamentoData.telefone || null,
            updated_at: new Date().toISOString()
          }, { onConflict: 'card_id' });
        }

        // 2. Registra log na tabela de auditoria
        await supabaseAdmin.from('whatsapp_agendamento_notification_logs').insert({
          card_id: agendamentoData.cardId,
          destinatario: recipient,
          paciente: agendamentoData.paciente,
          medico: agendamentoData.medico,
          horario: agendamentoData.horario,
          data_consulta: agendamentoData.data,
          status: 'sucesso',
          mensagem: messageText,
          detalhes: {
            consultorio: agendamentoData.consultorio,
            instance: usedInstance
          }
        });
      } catch (logErr) {
        console.warn('[WhatsApp Agendamento] Falha ao registrar log/snapshot no banco:', logErr);
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: `WhatsApp enviado com sucesso para ${agendamentoData.paciente || recipient}!`,
        details: {
          recipient,
          instance: usedInstance,
          paciente: agendamentoData.paciente,
          medico: agendamentoData.medico,
          horario: agendamentoData.horario,
          text: messageText
        }
      }),
      { status: 200, headers: corsHeaders }
    );

  } catch (error: any) {
    console.error('[WhatsApp Agendamento] Falha no processamento:', error.message);
    return new Response(
      JSON.stringify({
        success: false,
        error: error.message || 'Erro inesperado ao disparar mensagem de WhatsApp para o agendamento.'
      }),
      { status: 500, headers: corsHeaders }
    );
  }
});
