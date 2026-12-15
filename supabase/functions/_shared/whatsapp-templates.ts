// supabase/functions/_shared/whatsapp-templates.ts
// Helpers compartilhados de formatação, variação natural de saudação e envio Evolution API

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const SENDER_INSTANCE = 'HSC - CM01';
export const INSTANCE_TOKEN_FALLBACK = Deno.env.get('EVOLUTION_TOKEN_CM01') || '';

export interface AgendamentoPayload {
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

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/** Retorna uma saudação natural compatível com o horário de Brasília */
function buildNaturalGreeting(paciente: string): string {
  const hourStr = new Date().toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    hour12: false,
  });
  const hour = Number.parseInt(hourStr, 10);

  let greetings: readonly string[];
  if (!Number.isNaN(hour) && hour >= 5 && hour < 12) {
    greetings = [
      `Bom dia, *${paciente}*!`,
      `Olá, *${paciente}*! Bom dia.`,
      `Oi, *${paciente}*! Bom dia.`,
      `Olá, *${paciente}*!`,
    ];
  } else if (!Number.isNaN(hour) && hour >= 12 && hour < 18) {
    greetings = [
      `Boa tarde, *${paciente}*!`,
      `Olá, *${paciente}*! Boa tarde.`,
      `Oi, *${paciente}*! Boa tarde.`,
      `Olá, *${paciente}*!`,
    ];
  } else {
    greetings = [
      `Boa noite, *${paciente}*!`,
      `Olá, *${paciente}*! Boa noite.`,
      `Oi, *${paciente}*! Boa noite.`,
      `Olá, *${paciente}*!`,
    ];
  }

  return pickRandom(greetings);
}

export function formatPhoneNumber(phone: string | undefined | null, defaultPhone = ''): string {
  if (!phone) return defaultPhone;
  let digits = String(phone).replace(/\D/g, '');
  if (!digits) return defaultPhone;

  // Se tiver 10 ou 11 dígitos (ex: 34988511343), adiciona DDI Brasil (55)
  if ((digits.length === 10 || digits.length === 11) && !digits.startsWith('55')) {
    digits = `55${digits}`;
  }

  return digits;
}

export function formatDateToBR(dateStr?: string): string {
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

export function formatHoraAgenda(horario?: string): string {
  if (!horario) return '';
  const trimmed = String(horario).trim();
  const match = trimmed.match(/(?:T|\s|^)([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?/);
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : '';
}

export function buildAppointmentMessage(data: AgendamentoPayload): string {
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

  const baseUrl = (data.origin || Deno.env.get('APP_URL') || 'http://localhost:3000').replace(/\/+$/, '');
  const linkConfirmacao =
    data.linkConfirmacao ||
    data.link ||
    `${baseUrl}/confirmar-consulta/${encodeURIComponent(data.cardId || 'cons-101')}`;

  const saudacao = buildNaturalGreeting(paciente);

  // Mensagem quando o paciente confirma (CONFIRMAÇÃO)
  if (data.status === 'Confirmadas' || data.tipo === 'confirmacao') {
    const introConfirmacao = pickRandom([
      'Sua consulta no Centro Médico está *CONFIRMADA*:',
      'Recebemos sua confirmação! Sua consulta no Centro Médico está *CONFIRMADA*:',
      'Tudo certo! Sua consulta no Centro Médico foi *CONFIRMADA*:',
    ]);

    const encerramentoConfirmacao = pickRandom([
      'Agradecemos a sua confirmação e aguardamos sua presença!',
      'Obrigado por confirmar! Aguardamos você no dia agendado.',
      'Agradecemos o retorno. Esperamos por você!',
    ]);

    return `🏥 *Centro Médico - Hospital Santa Casa*
${saudacao}

${introConfirmacao}

📅 *Data:* ${dataComHora}
⏰ *Horário:* O atendimento é realizado por ordem de chegada.
👨‍⚕️ *Médico(a):* ${medico}${crmInfo}${especialidade}
📍 *Local:* Centro Médico da Santa Casa

${encerramentoConfirmacao}

_Hospital Santa Casa de Misericórdia_`;
  }

  // Mensagem para "ENVIADO" (com o link de confirmação)
  const introEnvio = pickRandom([
    'Você tem uma consulta agendada no Centro Médico:',
    'Passando para lembrar da sua consulta agendada no Centro Médico:',
    'Informamos que sua consulta está agendada no Centro Médico:',
    'Segue o lembrete da sua consulta no Centro Médico:',
  ]);

  const ctaConfirmacao = pickRandom([
    'Por favor, *confirme sua presença* clicando no link abaixo:',
    'Para agilizar seu atendimento, *confirme sua presença* no link abaixo:',
    'Pedimos a gentileza de *confirmar sua presença* pelo link abaixo:',
  ]);

  return `🏥 *Centro Médico - Hospital Santa Casa*
${saudacao}

${introEnvio}

👨‍⚕️ *Médico(a):* ${medico}${crmInfo}${especialidade}
📅 *Data:* ${dataComHora}
⏰ *Horário:* O atendimento é realizado por ordem de chegada.
📍 *Local:* Centro Médico da Santa Casa

${ctaConfirmacao}
🔗 ${linkConfirmacao}

_Hospital Santa Casa de Misericórdia_`;
}

// Busca o token da instância HSC - CM01 (prioriza Secret do ambiente, com fallback seguro em app_settings protegido por RLS)
export async function resolveCm01Token(supabaseUrl: string, serviceRoleKey: string): Promise<string> {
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

export async function sendEvolutionTextMessage(
  apiUrl: string,
  apiKey: string,
  instance: string,
  recipient: string,
  text: string,
  instanceToken = ''
): Promise<{ success: boolean; data?: unknown; error?: string }> {
  const cleanUrl = apiUrl.replace(/\/+$/, '');
  const url = `${cleanUrl}/message/sendText/${encodeURIComponent(instance)}`;

  // Simula presença "digitando..." (1,5s a 3s) na Evolution API antes do envio
  const typingDelayMs = Math.floor(Math.random() * (3000 - 1500 + 1)) + 1500;
  const payload = {
    number: recipient,
    text,
    delay: typingDelayMs,
  };

  console.log(`[WhatsApp Evolution] Enviando POST para: ${url} (Destinatário: ${recipient}, delay: ${typingDelayMs}ms)`);

  const candidateKeys = Array.from(new Set([instanceToken, INSTANCE_TOKEN_FALLBACK, apiKey].filter(Boolean)));
  let lastStatus = 0;
  let lastErrorText = '';

  for (const keyToTry of candidateKeys) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: keyToTry,
      },
      body: JSON.stringify(payload),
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
    error: `Evolution API retornou status ${lastStatus}: ${lastErrorText}`,
  };
}
