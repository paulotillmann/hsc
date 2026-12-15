import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Stethoscope,
  Calendar,
  Clock,
  User,
  Search,
  RefreshCw,
  Filter,
  CheckCircle2,
  AlertCircle,
  XCircle,
  UserCheck,
  Building2,
  Phone,
  ShieldAlert,
  FileText,
  ChevronDown,
  Sparkles,
  Users,
  CalendarDays,
  Activity,
  Check,
  CheckSquare,
  Square,
  Send,
  MoveRight,
  GripVertical,
  ChevronRight,
  ChevronLeft,
  MessageCircle
} from 'lucide-react';
import { webhookService } from '../../services/webhookService';
import { supabase } from '../../lib/supabase';

// Tipos de Status do Kanban
export type KanbanStatus = 'Agendamentos' | 'Enviadas' | 'Remarcar' | 'Confirmadas' | 'Concluídas' | 'Canceladas';

// Interfaces de Dados
export interface EscalaMedica {
  id: string;
  medico: string;
  crm: string;
  especialidade: string;
  setor: string;
  turno: 'Manhã' | 'Tarde' | 'Noite' | '24 Horas';
  horario: string;
  status: 'Presencial' | 'Sobreaviso' | 'Ausente' | 'Folga';
  contato: string;
  avatarUrl?: string;
}

export interface ConsultaAgendada {
  id: string;
  paciente: string;
  prontuario: string;
  idade: number;
  medico: string;
  crm: string;
  especialidade: string;
  horario: string;
  data: string;
  consultorio: string;
  convenio: string;
  status: KanbanStatus;
  statusReal?: string;
  telefone?: string;
  observacoes?: string;
  confirmadoPeloPaciente?: boolean;
  confirmadoEm?: string;
  addedAt?: number;
}

// Configuração das Colunas do Kanban
const KANBAN_COLUMNS: {
  id: KanbanStatus;
  label: string;
  color: string;
  badgeBg: string;
  border: string;
  dotColor: string;
  isSynced?: boolean;
}[] = [
  {
    id: 'Agendamentos',
    label: 'AGENDA',
    color: 'text-blue-600 dark:text-blue-400',
    badgeBg: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30',
    border: 'border-blue-500/30',
    dotColor: 'bg-blue-500',
    isSynced: true
  },
  {
    id: 'Enviadas',
    label: 'ENVIADO',
    color: 'text-purple-600 dark:text-purple-400',
    badgeBg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/30',
    border: 'border-purple-500/30',
    dotColor: 'bg-purple-500'
  },
  {
    id: 'Confirmadas',
    label: 'CONFIRMAÇÃO',
    color: 'text-emerald-600 dark:text-emerald-400',
    badgeBg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
    border: 'border-emerald-500/30',
    dotColor: 'bg-emerald-500'
  },
  {
    id: 'Concluídas',
    label: 'EXECUTADA',
    color: 'text-teal-600 dark:text-teal-400',
    badgeBg: 'bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/30',
    border: 'border-teal-500/30',
    dotColor: 'bg-teal-500',
    isSynced: true
  },
  {
    id: 'Remarcar',
    label: 'REMARCAR',
    color: 'text-amber-600 dark:text-amber-400',
    badgeBg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30',
    border: 'border-amber-500/30',
    dotColor: 'bg-amber-500'
  },
  {
    id: 'Canceladas',
    label: 'CANCELADAS',
    color: 'text-rose-600 dark:text-rose-400',
    badgeBg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
    border: 'border-rose-500/30',
    dotColor: 'bg-rose-500',
    isSynced: true
  }
];

// Helper e tipagem dos status do Tasy retornados em DS_STATUS_AGENDA:
// - Aguardando: Já abriu o atendimento (recepção)
// - Em atendimento: Está no consultório com o Médico
// - Cancelada: Cancelou pelo Tasy
// - Executada: Já finalizou
// - Normal: Marcada
export interface TasyStatusInfo {
  isCancelado: boolean;
  isExecutada: boolean;
  isAguardando: boolean;
  isEmAtendimento: boolean;
  isNormal: boolean;
  displayLabel: string;
}

export const parseTasyStatus = (statusReal?: any, statusOriginal?: any): TasyStatusInfo => {
  const sReal = typeof statusReal === 'string'
    ? statusReal.trim()
    : (statusReal !== null && statusReal !== undefined ? String(statusReal).trim() : '');
  const sOrig = typeof statusOriginal === 'string'
    ? statusOriginal.trim()
    : (statusOriginal !== null && statusOriginal !== undefined ? String(statusOriginal).trim() : '');
  const combined = `${sReal} ${sOrig}`.toLowerCase();

  // 1. Executada / Concluída / Atendida (Finalizou a consulta no Tasy)
  if (
    combined.includes('execut') ||
    combined.includes('conclu') ||
    combined.includes('finaliz') ||
    combined.includes('atendid')
  ) {
    return {
      isCancelado: false,
      isExecutada: true,
      isAguardando: false,
      isEmAtendimento: false,
      isNormal: false,
      displayLabel: 'Executada'
    };
  }

  // 2. Em atendimento (Está no consultório com o Médico)
  if (
    combined.includes('em atendimento') ||
    combined.includes('atendendo') ||
    combined.includes('consultorio') ||
    combined.includes('consultório')
  ) {
    return {
      isCancelado: false,
      isExecutada: false,
      isAguardando: false,
      isEmAtendimento: true,
      isNormal: false,
      displayLabel: 'Em Atendimento'
    };
  }

  // 3. Aguardando (Já abriu atendimento na recepção, aguardando ser chamado)
  if (
    combined.includes('aguard') ||
    combined.includes('espera') ||
    combined.includes('recepcao') ||
    combined.includes('recepção') ||
    combined.includes('abriu')
  ) {
    return {
      isCancelado: false,
      isExecutada: false,
      isAguardando: true,
      isEmAtendimento: false,
      isNormal: false,
      displayLabel: 'Aguardando'
    };
  }

  // 4. Cancelada (Cancelou pelo Tasy)
  // Observação: somente cancelado se NÃO for nenhum dos status clínicos ativos acima
  const isC = sReal.toLowerCase() === 'c' || sOrig.toLowerCase() === 'c';
  if (combined.includes('cancelad') || combined.includes('desmarcad') || isC) {
    return {
      isCancelado: true,
      isExecutada: false,
      isAguardando: false,
      isEmAtendimento: false,
      isNormal: false,
      displayLabel: 'Cancelada'
    };
  }

  // 5. Normal / Marcada
  return {
    isCancelado: false,
    isExecutada: false,
    isAguardando: false,
    isEmAtendimento: false,
    isNormal: true,
    displayLabel: sReal && sReal.toLowerCase() !== 'normal' ? sReal : 'Normal'
  };
};

export const isStatusCanceladoTasy = (statusReal?: any, statusOriginal?: any): boolean => {
  return parseTasyStatus(statusReal, statusOriginal).isCancelado;
};

// Helper para identificar e ocultar horários bloqueados da agenda do Tasy
export const isHorarioBloqueado = (item: any): boolean => {
  if (!item) return false;
  const paciente = String(item.paciente || item.NM_PACIENTE || item.nm_paciente || item.nome_paciente || item.nome || '').trim().toLowerCase();
  const statusReal = String(item.statusReal || item.DS_STATUS_AGENDA || item.ds_status_agenda || item.STATUS || item.status || '').trim().toLowerCase();
  const ieStatus = String(item.IE_STATUS_AGENDA || item.ie_status_agenda || item.ie_status || '').trim().toLowerCase();
  const classificacao = String(item.convenio || item.DS_CLASSIFICACAO || item.ds_classificacao || '').trim().toLowerCase();

  return (
    paciente.includes('bloquead') ||
    paciente.includes('bloqueio') ||
    statusReal.includes('bloquead') ||
    statusReal.includes('bloqueio') ||
    classificacao.includes('bloquead') ||
    classificacao.includes('bloqueio') ||
    ieStatus === 'b'
  );
};

// Estilo visual da tag de status do Tasy no card
const getTasyStatusBadge = (statusReal?: any) => {
  try {
    const t = parseTasyStatus(statusReal);
    if (t.isCancelado) {
      return {
        label: 'Cancelada',
        badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30'
      };
    }
    if (t.isExecutada) {
      return {
        label: 'Executada',
        badgeClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/40 font-semibold'
      };
    }
    if (t.isEmAtendimento) {
      return {
        label: 'Em Atendimento',
        badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/40 font-semibold'
      };
    }
    if (t.isAguardando) {
      return {
        label: 'Aguardando',
        badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40 font-semibold'
      };
    }
    return {
      label: t.displayLabel || 'Normal',
      badgeClass: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20'
    };
  } catch {
    return {
      label: 'Normal',
      badgeClass: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20'
    };
  }
};

// Funções auxiliares para datas
const getDateOffset = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const formatDateLabel = (dateStr: string): string => {
  if (!dateStr) return '';
  const todayStr = getDateOffset(0);
  const yesterdayStr = getDateOffset(-1);
  const tomorrowStr = getDateOffset(1);

  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  const dateObj = new Date(year, month - 1, day);
  const formattedStr = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;

  if (dateStr === todayStr) return `Hoje (${formattedStr})`;
  if (dateStr === yesterdayStr) return `Ontem (${formattedStr})`;
  if (dateStr === tomorrowStr) return `Amanhã (${formattedStr})`;

  const daysOfWeek = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  return `${daysOfWeek[dateObj.getDay()]} (${formattedStr})`;
};

const formatDateToBR = (dateStr?: string): string => {
  if (!dateStr) return '';
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(dateStr)) return dateStr;
  const cleanDate = dateStr.trim().split('T')[0];
  const parts = cleanDate.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    const [year, month, day] = parts;
    return `${day.padStart(2, '0')}/${month.padStart(2, '0')}/${year}`;
  }
  return dateStr;
};

const formatHoraAgenda = (horario?: string): string => {
  if (!horario) return '';
  const trimmed = String(horario).trim();
  const match = trimmed.match(/(?:T|\s|^)([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?/);
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : '';
};

const formatDateWithTimeBR = (dateStr?: string, horario?: string): string => {
  const dataBR = formatDateToBR(dateStr);
  const hora = formatHoraAgenda(horario) || formatHoraAgenda(dateStr);
  if (dataBR && hora) return `${dataBR} às ${hora}`;
  return dataBR;
};

const TODAY = getDateOffset(0);
const YESTERDAY = getDateOffset(-1);
const TWO_DAYS_AGO = getDateOffset(-2);
const THREE_DAYS_AGO = getDateOffset(-3);
const TOMORROW = getDateOffset(1);

// Estilo visual da tag de status real do paciente
const getRealStatusBadgeStyle = (statusReal?: string): string => {
  if (!statusReal) return 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20';
  const s = statusReal.toLowerCase();
  if (s.includes('confirmad')) {
    return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
  }
  if (s.includes('conclu') || s.includes('atendid')) {
    return 'bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/30';
  }
  if (s.includes('cancel') || s.includes('falt') || s.includes('desmarc')) {
    return 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30';
  }
  if (s.includes('enviad') || s.includes('mensag') || s.includes('notific')) {
    return 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/30';
  }
  if (s.includes('agend')) {
    return 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30';
  }
  return 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30';
};

// Dados de demonstração (Mock Data)
const INITIAL_ESCALAS: EscalaMedica[] = [
  {
    id: 'esc-1',
    medico: 'Dr. Roberto Carlos Mendes',
    crm: 'CRM/MG 45.120',
    especialidade: 'Cardiologia',
    setor: 'Centro Médico - Consultório 01',
    turno: 'Manhã',
    horario: '07:00 - 13:00',
    status: 'Presencial',
    contato: '(34) 99876-1234'
  },
  {
    id: 'esc-2',
    medico: 'Dra. Amanda Silveira',
    crm: 'CRM/MG 52.890',
    especialidade: 'Pediatria',
    setor: 'Centro Médico - Consultório 03',
    turno: 'Tarde',
    horario: '13:00 - 19:00',
    status: 'Presencial',
    contato: '(34) 99123-4567'
  },
  {
    id: 'esc-3',
    medico: 'Dr. Fernando Henrique Lima',
    crm: 'CRM/MG 38.411',
    especialidade: 'Ortopedia',
    setor: 'Pronto Atendimento / Centro Médico',
    turno: '24 Horas',
    horario: '07:00 - 07:00 (Próx. dia)',
    status: 'Presencial',
    contato: '(34) 99765-4321'
  },
  {
    id: 'esc-4',
    medico: 'Dra. Juliana Vasconcelos',
    crm: 'CRM/MG 61.025',
    especialidade: 'Ginecologia e Obstetrícia',
    setor: 'Centro Médico - Consultório 05',
    turno: 'Manhã',
    horario: '08:00 - 12:00',
    status: 'Sobreaviso',
    contato: '(34) 99654-9876'
  },
  {
    id: 'esc-5',
    medico: 'Dr. Lucas Alcantara',
    crm: 'CRM/MG 49.332',
    especialidade: 'Neurologia',
    setor: 'Centro Médico - Consultório 02',
    turno: 'Tarde',
    horario: '14:00 - 18:00',
    status: 'Presencial',
    contato: '(34) 99432-1098'
  },
  {
    id: 'esc-6',
    medico: 'Dra. Patricia Medeiros',
    crm: 'CRM/MG 41.780',
    especialidade: 'Dermatologia',
    setor: 'Centro Médico - Consultório 04',
    turno: 'Manhã',
    horario: '08:00 - 12:00',
    status: 'Folga',
    contato: '(34) 99211-3344'
  }
];

const INITIAL_CONSULTAS: ConsultaAgendada[] = [
  // ── HOJE ──
  {
    id: 'cons-101',
    paciente: 'Maria das Graças Oliveira',
    prontuario: 'PRONT-88492',
    idade: 64,
    medico: 'Dr. Roberto Carlos Mendes',
    crm: 'CRM/MG 45.120',
    especialidade: 'Cardiologia',
    horario: '08:30',
    data: TODAY,
    consultorio: 'Consultório 01',
    convenio: 'Unimed',
    status: 'Agendamentos',
    statusReal: 'Concluída',
    telefone: '(34) 99111-2233',
    observacoes: 'Consulta de retorno pós-exames de holter'
  },
  {
    id: 'cons-102',
    paciente: 'João Pedro Santos',
    prontuario: 'PRONT-91024',
    idade: 12,
    medico: 'Dra. Amanda Silveira',
    crm: 'CRM/MG 52.890',
    especialidade: 'Pediatria',
    horario: '09:15',
    data: TODAY,
    consultorio: 'Consultório 03',
    convenio: 'Ipasgo / HSC Saúde',
    status: 'Agendamentos',
    statusReal: 'Confirmada',
    telefone: '(34) 99222-3344',
    observacoes: 'Acompanhado pela mãe'
  },
  {
    id: 'cons-103',
    paciente: 'Carlos Eduardo Martins',
    prontuario: 'PRONT-73910',
    idade: 45,
    medico: 'Dr. Fernando Henrique Lima',
    crm: 'CRM/MG 38.411',
    especialidade: 'Ortopedia',
    horario: '10:00',
    data: TODAY,
    consultorio: 'Consultório 01',
    convenio: 'Bradesco Saúde',
    status: 'Agendamentos',
    statusReal: 'Agendado',
    telefone: '(34) 99333-4455',
    observacoes: 'Dor em joelho esquerdo'
  },
  {
    id: 'cons-104',
    paciente: 'Beatriz Costa Rezende',
    prontuario: 'PRONT-95821',
    idade: 29,
    medico: 'Dra. Juliana Vasconcelos',
    crm: 'CRM/MG 61.025',
    especialidade: 'Ginecologia e Obstetrícia',
    horario: '10:45',
    data: TODAY,
    consultorio: 'Consultório 05',
    convenio: 'Particular',
    status: 'Agendamentos',
    statusReal: 'Enviada',
    telefone: '(34) 99444-5566',
    observacoes: 'Lembrete enviado via WhatsApp'
  },
  {
    id: 'cons-105',
    paciente: 'Antônio Ferreira Filho',
    prontuario: 'PRONT-66231',
    idade: 71,
    medico: 'Dr. Lucas Alcantara',
    crm: 'CRM/MG 49.332',
    especialidade: 'Neurologia',
    horario: '14:30',
    data: TODAY,
    consultorio: 'Consultório 02',
    convenio: 'Cassi',
    status: 'Agendamentos',
    statusReal: 'Confirmada',
    telefone: '(34) 99555-6677',
    observacoes: 'Confirmado presencialmente'
  },
  {
    id: 'cons-106',
    paciente: 'Luciana Rocha',
    prontuario: 'PRONT-84729',
    idade: 38,
    medico: 'Dra. Patricia Medeiros',
    crm: 'CRM/MG 41.780',
    especialidade: 'Dermatologia',
    horario: '11:30',
    data: TODAY,
    consultorio: 'Consultório 04',
    convenio: 'Amil',
    status: 'Agendamentos',
    statusReal: 'Cancelada',
    telefone: '(34) 99666-7788',
    observacoes: 'Paciente desmarcou devido a imprevisto'
  },
  // ── ONTEM (D-1) ──
  {
    id: 'cons-090',
    paciente: 'Antônio Ferreira Souza',
    prontuario: 'PRONT-64102',
    idade: 58,
    medico: 'Dr. Roberto Carlos Mendes',
    crm: 'CRM/MG 45.120',
    especialidade: 'Cardiologia',
    horario: '09:00',
    data: YESTERDAY,
    consultorio: 'Consultório 01',
    convenio: 'Unimed',
    status: 'Agendamentos',
    statusReal: 'Concluída',
    telefone: '(34) 99555-6677',
    observacoes: 'Avaliados exames eletrocardiograma'
  },
  {
    id: 'cons-091',
    paciente: 'Luciana Aparecida Lima',
    prontuario: 'PRONT-52891',
    idade: 37,
    medico: 'Dra. Patricia Medeiros',
    crm: 'CRM/MG 41.780',
    especialidade: 'Dermatologia',
    horario: '11:00',
    data: YESTERDAY,
    consultorio: 'Consultório 04',
    convenio: 'HSC Saúde',
    status: 'Agendamentos',
    statusReal: 'Concluída',
    telefone: '(34) 99666-7788'
  },
  {
    id: 'cons-092',
    paciente: 'Gabriel Henrique Ramos',
    prontuario: 'PRONT-43109',
    idade: 19,
    medico: 'Dr. Fernando Henrique Lima',
    crm: 'CRM/MG 38.411',
    especialidade: 'Ortopedia',
    horario: '14:30',
    data: YESTERDAY,
    consultorio: 'Consultório 01',
    convenio: 'Bradesco Saúde',
    status: 'Agendamentos',
    statusReal: 'Concluída',
    telefone: '(34) 99777-8899'
  },
  // ── HÁ 2 DIAS (D-2) ──
  {
    id: 'cons-080',
    paciente: 'Raimundo Nonato Silva',
    prontuario: 'PRONT-31908',
    idade: 71,
    medico: 'Dr. Lucas Alcantara',
    crm: 'CRM/MG 49.332',
    especialidade: 'Neurologia',
    horario: '10:00',
    data: TWO_DAYS_AGO,
    consultorio: 'Consultório 02',
    convenio: 'Unimed',
    status: 'Agendamentos',
    statusReal: 'Concluída',
    telefone: '(34) 99888-9900'
  },
  {
    id: 'cons-081',
    paciente: 'Fernanda Cristina Rocha',
    prontuario: 'PRONT-29014',
    idade: 42,
    medico: 'Dra. Amanda Silveira',
    crm: 'CRM/MG 52.890',
    especialidade: 'Pediatria',
    horario: '15:00',
    data: TWO_DAYS_AGO,
    consultorio: 'Consultório 03',
    convenio: 'Amil',
    status: 'Agendamentos',
    statusReal: 'Concluída',
    telefone: '(34) 99999-0011'
  },
  // ── HÁ 3 DIAS (D-3) ──
  {
    id: 'cons-070',
    paciente: 'Sebastião Alves Ribeiro',
    prontuario: 'PRONT-18239',
    idade: 68,
    medico: 'Dr. Roberto Carlos Mendes',
    crm: 'CRM/MG 45.120',
    especialidade: 'Cardiologia',
    horario: '16:00',
    data: THREE_DAYS_AGO,
    consultorio: 'Consultório 01',
    convenio: 'Ipasgo',
    status: 'Agendamentos',
    statusReal: 'Concluída',
    telefone: '(34) 99000-1122'
  },
  // ── AMANHÃ (D+1) ──
  {
    id: 'cons-110',
    paciente: 'Camila Fernandes Vilela',
    prontuario: 'PRONT-99210',
    idade: 31,
    medico: 'Dra. Juliana Vasconcelos',
    crm: 'CRM/MG 61.025',
    especialidade: 'Ginecologia e Obstetrícia',
    horario: '08:30',
    data: TOMORROW,
    consultorio: 'Consultório 05',
    convenio: 'Unimed',
    status: 'Agendamentos',
    statusReal: 'Agendado',
    telefone: '(34) 99123-9876'
  }
];

// ── GERENCIAMENTO DE PERSISTÊNCIA MANUAL DO KANBAN E CONFIRMAÇÕES ────────────
const KANBAN_STORAGE_KEY = 'hsc_centro_medico_kanban_manual_status_v1';
const KANBAN_CONFIRMED_KEY = 'hsc_centro_medico_confirmacoes_v1';
const KANBAN_ADDED_ORDER_KEY = 'hsc_centro_medico_kanban_added_order_v1';
const KANBAN_LAST_SYNC_KEY = 'hsc_centro_medico_last_sync_v1';

// Lê o mapa de status manuais do localStorage
const getStoredManualStatusMap = (): Record<string, KanbanStatus> => {
  try {
    const raw = localStorage.getItem(KANBAN_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

// Lê o mapa de confirmações do paciente
const getStoredConfirmedPatientsMap = (): Record<string, { confirmadoPeloPaciente: boolean; confirmadoEm?: string }> => {
  try {
    const raw = localStorage.getItem(KANBAN_CONFIRMED_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

// Lê o mapa da sequência/ordem em que os cards foram sendo adicionados (timestamp em ms)
const getStoredAddedOrderMap = (): Record<string, number> => {
  try {
    const raw = localStorage.getItem(KANBAN_ADDED_ORDER_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

// Grava o timestamp de adição de um card
const recordCardAddedOrder = (cardId: string, timestamp: number = Date.now()): Record<string, number> => {
  try {
    const current = getStoredAddedOrderMap();
    current[cardId] = timestamp;
    localStorage.setItem(KANBAN_ADDED_ORDER_KEY, JSON.stringify(current));
    return current;
  } catch {
    return {};
  }
};

// Salva a confirmação no localStorage e Supabase
const persistConfirmedPatient = async (cardId: string, confirmado: boolean) => {
  try {
    const current = getStoredConfirmedPatientsMap();
    const now = Date.now();
      const timeStr = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      if (confirmado) {
        current[cardId] = {
          confirmadoPeloPaciente: true,
          confirmadoEm: timeStr
        };
        recordCardAddedOrder(cardId, now);
      } else {
        delete current[cardId];
      }
      localStorage.setItem(KANBAN_CONFIRMED_KEY, JSON.stringify(current));

      try {
        await supabase.from('centro_medico_kanban_cards').upsert({
          card_id: cardId,
          status: confirmado ? 'Confirmadas' : 'Agendamentos',
          confirmado_pelo_paciente: confirmado,
          confirmado_em: confirmado ? timeStr : null,
          updated_at: new Date(now).toISOString()
        }, { onConflict: 'card_id' });
      } catch {}

    // Notifica outros componentes da tela
    window.dispatchEvent(new CustomEvent('consulta_confirmada_evento', { detail: { cardId, confirmado, addedAt: now } }));
  } catch (e) {
    console.warn('Erro ao persistir confirmação do paciente:', e);
  }
};

// Salva o novo status no localStorage e opcionalmente no Supabase
const persistCardManualStatus = async (
  cardId: string,
  newStatus: KanbanStatus,
  cardData?: Partial<ConsultaAgendada>
) => {
  try {
    const now = Date.now();
    // 1. Persistência imediata no navegador (localStorage)
    const currentMap = getStoredManualStatusMap();
    currentMap[cardId] = newStatus;
    localStorage.setItem(KANBAN_STORAGE_KEY, JSON.stringify(currentMap));

    // Se estiver sendo adicionado/movido para Confirmadas, grava a ordem de adição
    if (newStatus === 'Confirmadas') {
      recordCardAddedOrder(cardId, now);
    }

    // 2. Persistência remota assíncrona no Supabase
    try {
      await supabase.from('centro_medico_kanban_cards').upsert({
        card_id: cardId,
        status: newStatus,
        paciente: cardData?.paciente || null,
        data_consulta: cardData?.data || null,
        medico: cardData?.medico || null,
        crm: cardData?.crm || null,
        especialidade: cardData?.especialidade || null,
        horario: cardData?.horario || null,
        consultorio: cardData?.consultorio || null,
        convenio: cardData?.convenio || null,
        telefone: cardData?.telefone || null,
        updated_at: new Date(now).toISOString()
      }, { onConflict: 'card_id' });
    } catch {
      // Ignora falhas de conexão se a tabela remota for inacessível
    }
  } catch (err) {
    console.warn('[Kanban] Falha ao persistir status manual:', err);
  }
};

// Referência persistente para reaproveitar a mesma aba do WhatsApp Web sem abrir múltiplas abas
let whatsAppWindowRef: Window | null = null;

// Instância única da Evolution API para o Centro Médico e parâmetros anti-bloqueio (~10 msgs / 5 min)
const CM_INSTANCE_NAME = 'HSC - CM01';
const WHATSAPP_BATCH_SIZE = 10;
const WHATSAPP_MSG_DELAY_MIN_MS = 20000;   // 20s mínimo entre mensagens
const WHATSAPP_MSG_DELAY_MAX_MS = 32000;   // 32s máximo entre mensagens (média ~26s)
const WHATSAPP_BATCH_PAUSE_MIN_MS = 50000; // 50s mínimo de pausa entre lotes de 10
const WHATSAPP_BATCH_PAUSE_MAX_MS = 75000; // 75s máximo de pausa entre lotes de 10 (média ~62s)

const getRandomDelay = (minMs: number, maxMs: number): number =>
  Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;

const waitWhatsAppAntiBlockDelay = async (
  index: number,
  total: number,
  onBatchPause?: (pauseSeconds: number) => void
): Promise<void> => {
  if (index >= total - 1) return;

  if ((index + 1) % WHATSAPP_BATCH_SIZE === 0) {
    const batchPauseMs = getRandomDelay(WHATSAPP_BATCH_PAUSE_MIN_MS, WHATSAPP_BATCH_PAUSE_MAX_MS);
    const pauseSeconds = Math.round(batchPauseMs / 1000);
    onBatchPause?.(pauseSeconds);
    await new Promise(resolve => setTimeout(resolve, batchPauseMs));
  } else {
    const msgDelayMs = getRandomDelay(WHATSAPP_MSG_DELAY_MIN_MS, WHATSAPP_MSG_DELAY_MAX_MS);
    await new Promise(resolve => setTimeout(resolve, msgDelayMs));
  }
};

export default function CentroMedico() {
  // Estados Principais: Kanban e Escalas Médicas
  const [activeTab, setActiveTab] = useState<'escalas' | 'kanban'>('kanban');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDate, setSelectedDate] = useState<string>(() => getDateOffset(0));
  const [selectedEspecialidade, setSelectedEspecialidade] = useState<string>('TODAS');
  const [selectedStatus, setSelectedStatus] = useState<string>('TODOS');
  
  // Mapa de pacientes confirmados e mapa de ordem de adição
  const [confirmedPatientsMap, setConfirmedPatientsMap] = useState(getStoredConfirmedPatientsMap);
  const [addedOrderMap, setAddedOrderMap] = useState<Record<string, number>>(getStoredAddedOrderMap);

  // Status da fila persistente de disparos WhatsApp no Supabase (segundo plano)
  const [whatsappQueueStatus, setWhatsappQueueStatus] = useState<{
    pending: number;
    processing: number;
    sentToday: number;
    failedToday: number;
    nextScheduledFor: string | null;
  } | null>(null);
  const [isCancellingQueue, setIsCancellingQueue] = useState(false);

  // Estados de Dados inicializados respeitando o status fixado, confirmações e sequência de adição
  const [escalas, setEscalas] = useState<EscalaMedica[]>(INITIAL_ESCALAS);
  const [consultas, setConsultas] = useState<ConsultaAgendada[]>(() => {
    const manualMap = getStoredManualStatusMap();
    const confMap = getStoredConfirmedPatientsMap();
    const orderMap = getStoredAddedOrderMap();
    return INITIAL_CONSULTAS.map(c => {
      const isCancelado = isStatusCanceladoTasy(c.statusReal, c.status);
      const targetStatus: KanbanStatus = isCancelado
        ? 'Canceladas'
        : (manualMap[c.id] || (confMap[c.id]?.confirmadoPeloPaciente ? 'Confirmadas' : c.status));

      return {
        ...c,
        status: targetStatus,
        confirmadoPeloPaciente: Boolean(confMap[c.id]?.confirmadoPeloPaciente),
        confirmadoEm: confMap[c.id]?.confirmadoEm,
        addedAt: orderMap[c.id]
      };
    });
  });

  // Salva cache temporário na sessão (limpo automaticamente ao fechar o navegador)
  useEffect(() => {
    try {
      sessionStorage.setItem('hsc_centro_medico_consultas_cache_v1', JSON.stringify(consultas));
    } catch {}
  }, [consultas]);

  // Listener para sincronização em tempo real de confirmações
  useEffect(() => {
    const handleRemoteConfirmEvent = (e?: any) => {
      const updatedConf = getStoredConfirmedPatientsMap();
      const updatedOrder = getStoredAddedOrderMap();
      const updatedManual = getStoredManualStatusMap();

      if (e?.detail?.cardId && e?.detail?.addedAt) {
        updatedOrder[e.detail.cardId] = e.detail.addedAt;
      }

      setConfirmedPatientsMap(updatedConf);
      setAddedOrderMap(updatedOrder);

      setConsultas(prev => prev.map(c => {
        const manualSt = updatedManual[c.id];
        const isConf = Boolean(updatedConf[c.id]?.confirmadoPeloPaciente);
        const nextStatus: KanbanStatus = manualSt === 'Remarcar'
          ? 'Remarcar'
          : manualSt === 'Canceladas'
            ? 'Canceladas'
            : (isConf ? 'Confirmadas' : (manualSt || c.status));

        return {
          ...c,
          confirmadoPeloPaciente: isConf,
          confirmadoEm: updatedConf[c.id]?.confirmadoEm,
          status: nextStatus,
          addedAt: updatedOrder[c.id] ?? c.addedAt
        };
      }));
    };

    window.addEventListener('consulta_confirmada_evento', handleRemoteConfirmEvent);
    window.addEventListener('storage', handleRemoteConfirmEvent);
    return () => {
      window.removeEventListener('consulta_confirmada_evento', handleRemoteConfirmEvent);
      window.removeEventListener('storage', handleRemoteConfirmEvent);
    };
  }, []);

  // Sincronização em tempo real (Supabase Realtime) e periódica das confirmações de pacientes
  useEffect(() => {
    const syncRemoteKanbanStatus = async () => {
      try {
        const { data, error } = await supabase
          .from('centro_medico_kanban_cards')
          .select('card_id, status, confirmado_pelo_paciente, confirmado_em, updated_at');

        if (!error && data && data.length > 0) {
          const currentMap = getStoredManualStatusMap();
          const currentOrderMap = getStoredAddedOrderMap();
          const currentConfMap = getStoredConfirmedPatientsMap();

          data.forEach((row: any) => {
            if (row.card_id && row.status) {
              currentMap[row.card_id] = row.status as KanbanStatus;
            }
            if (row.card_id && row.confirmado_pelo_paciente) {
              currentConfMap[row.card_id] = {
                confirmadoPeloPaciente: true,
                confirmadoEm: row.confirmado_em || undefined
              };
            } else if (row.card_id && (row.status === 'Remarcar' || row.status === 'Canceladas')) {
              delete currentConfMap[row.card_id];
            }
            if (row.card_id && row.updated_at && !currentOrderMap[row.card_id]) {
              currentOrderMap[row.card_id] = new Date(row.updated_at).getTime();
            }
          });

          localStorage.setItem(KANBAN_STORAGE_KEY, JSON.stringify(currentMap));
          localStorage.setItem(KANBAN_ADDED_ORDER_KEY, JSON.stringify(currentOrderMap));
          localStorage.setItem(KANBAN_CONFIRMED_KEY, JSON.stringify(currentConfMap));

          setConfirmedPatientsMap(currentConfMap);
          setAddedOrderMap(currentOrderMap);
          setConsultas(prev => prev.map(c => {
            const tasyInfo = parseTasyStatus(c.statusReal, c.status);
            if (tasyInfo.isCancelado) {
              return { ...c, status: 'Canceladas', statusReal: 'Cancelada' };
            }
            if (tasyInfo.isExecutada) {
              return {
                ...c,
                status: 'Concluídas',
                statusReal: 'Executada',
                confirmadoPeloPaciente: true
              };
            }
            if (tasyInfo.isAguardando || tasyInfo.isEmAtendimento) {
              return {
                ...c,
                status: 'Confirmadas',
                statusReal: tasyInfo.displayLabel,
                confirmadoPeloPaciente: true
              };
            }
            const isConf = Boolean(currentConfMap[c.id]?.confirmadoPeloPaciente);
            const manualStatus = currentMap[c.id];
            const addedTimestamp = currentOrderMap[c.id];

            // REGRA AUTOMÁTICA: se o paciente já confirmou pelo link (isConf), vai OBRIGATORIAMENTE para 'Confirmadas' (CONFIRMAÇÃO)
            const targetStatus: KanbanStatus = manualStatus === 'Remarcar' ? 'Remarcar' : manualStatus === 'Canceladas' ? 'Canceladas' : (isConf ? 'Confirmadas' : (manualStatus || c.status));

            return {
              ...c,
              status: targetStatus,
              confirmadoPeloPaciente: isConf,
              confirmadoEm: currentConfMap[c.id]?.confirmadoEm,
              ...(addedTimestamp ? { addedAt: addedTimestamp } : {})
            };
          }));
        }
      } catch {
        // Fallback silencioso
      }
    };

    syncRemoteKanbanStatus();

    // ── SUPABASE REALTIME ──
    // Escuta em tempo real quando o paciente confirma pelo link em qualquer celular/dispositivo
    const realtimeChannel = supabase
      .channel('centro_medico_realtime_kanban')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'centro_medico_kanban_cards' },
        (payload: any) => {
          const row = payload.new;
          if (!row || !row.card_id) return;

          const cardId = String(row.card_id);
          const isConfirmed = Boolean(row.confirmado_pelo_paciente);
          const timeStr = row.confirmado_em || new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          const rowStatus = (row.status as KanbanStatus) || (isConfirmed ? 'Confirmadas' : 'Enviadas');

          // Atualiza mapas no localStorage
          const currentMap = getStoredManualStatusMap();
          const currentOrderMap = getStoredAddedOrderMap();
          const currentConfMap = getStoredConfirmedPatientsMap();

          currentMap[cardId] = rowStatus;
          if (isConfirmed) {
            currentConfMap[cardId] = {
              confirmadoPeloPaciente: true,
              confirmadoEm: timeStr
            };
            currentOrderMap[cardId] = Date.now();
          } else {
            delete currentConfMap[cardId];
          }

          localStorage.setItem(KANBAN_STORAGE_KEY, JSON.stringify(currentMap));
          localStorage.setItem(KANBAN_ADDED_ORDER_KEY, JSON.stringify(currentOrderMap));
          localStorage.setItem(KANBAN_CONFIRMED_KEY, JSON.stringify(currentConfMap));

          setConfirmedPatientsMap({ ...currentConfMap });

          setAddedOrderMap(prev => ({
            ...prev,
            ...(isConfirmed ? { [cardId]: Date.now() } : {})
          }));

          // Move o card automaticamente na interface em tempo real
          setConsultas(prev => prev.map(c => {
            if (c.id === cardId) {
              const nextStatus: KanbanStatus = rowStatus === 'Remarcar'
                ? 'Remarcar'
                : rowStatus === 'Canceladas'
                  ? 'Canceladas'
                  : (isConfirmed ? 'Confirmadas' : (rowStatus || c.status));
              return {
                ...c,
                status: nextStatus,
                confirmadoPeloPaciente: isConfirmed,
                confirmadoEm: isConfirmed ? timeStr : undefined,
                addedAt: isConfirmed ? Date.now() : c.addedAt
              };
            }
            return c;
          }));

          // Notificação de confirmação, remarcação ou cancelamento em tempo real na tela do atendente
          const pacienteNome = row.paciente || 'O paciente';
          if (isConfirmed) {
            showToast('success', `🎉 ${pacienteNome} confirmou presença pelo link! Movido para CONFIRMAÇÃO.`);
          } else if (rowStatus === 'Remarcar') {
            showToast('info', `🔄 ${pacienteNome} solicitou REMARCAR a consulta pelo link! Movido para REMARCAR.`);
          } else if (rowStatus === 'Canceladas') {
            showToast('error', `❌ ${pacienteNome} CANCELOU a consulta pelo link! Movido para CANCELADAS.`);
          }
        }
      )
      .subscribe();

    // Sincronização periódica de confirmações a cada 3 minutos (180.000 ms)
    const pollInterval = setInterval(syncRemoteKanbanStatus, 3 * 60 * 1000);

    return () => {
      supabase.removeChannel(realtimeChannel);
      clearInterval(pollInterval);
    };
  }, []);
  
  // Seleção múltipla de cards para disparo
  const [selectedCardIds, setSelectedCardIds] = useState<Set<string>>(new Set());
  const [isSendingSelected, setIsSendingSelected] = useState(false);
  const [selectedProgress, setSelectedProgress] = useState<{ current: number; total: number; instanceName?: string } | null>(null);

  const toggleCardSelection = (cardId: string) => {
    setSelectedCardIds(prev => {
      const next = new Set(prev);
      if (next.has(cardId)) {
        next.delete(cardId);
      } else {
        next.add(cardId);
      }
      return next;
    });
  };

  const selectAllCardsInStatus = (status: KanbanStatus, cards: ConsultaAgendada[]) => {
    const cardIds = cards.filter(c => c.status === status).map(c => c.id);
    setSelectedCardIds(prev => {
      const next = new Set(prev);
      const allSelected = cardIds.length > 0 && cardIds.every(id => next.has(id));
      if (allSelected) {
        cardIds.forEach(id => next.delete(id));
      } else {
        cardIds.forEach(id => next.add(id));
      }
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedCardIds(new Set());
  };

  // Estados de Drag and Drop
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<KanbanStatus | null>(null);

  // Estados de Operação / Sincronização
  const [isSyncing, setIsSyncing] = useState(false);
  const [usingMock, setUsingMock] = useState(true);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(() => {
    return localStorage.getItem(KANBAN_LAST_SYNC_KEY) || null;
  });
  const [resendingCardId, setResendingCardId] = useState<string | null>(null);
  const [isSendingAll, setIsSendingAll] = useState(false);
  const [sendingProgress, setSendingProgress] = useState<{ current: number; total: number; instanceName?: string } | null>(null);
  const [isResendingAllEnviadas, setIsResendingAllEnviadas] = useState(false);
  const [resendingAllProgress, setResendingAllProgress] = useState<{ current: number; total: number; instanceName?: string } | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [debugModalOpen, setDebugModalOpen] = useState(false);
  const [debugData, setDebugData] = useState<{
    url?: string;
    method?: string;
    timestamp?: string;
    targetDate?: string;
    count?: number;
    raw?: any;
    error?: string;
  } | null>(null);

  const toastTimerRef = useRef<any>(null);

  const showToast = (type: 'success' | 'error' | 'info', message: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ type, message });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4500);
  };

  // Lista de especialidades únicas para filtro
  const especialidades = useMemo(() => {
    const setEsp = new Set<string>();
    escalas.forEach(e => setEsp.add(e.especialidade));
    consultas.forEach(c => setEsp.add(c.especialidade));
    return ['TODAS', ...Array.from(setEsp)];
  }, [escalas, consultas]);

  // Handler de Sincronização com n8n por Data
  const handleSyncWebhookForDate = async (targetDate: string) => {
    setIsSyncing(true);
    try {
      showToast('info', `Consultando n8n para atualizar agendamentos de ${formatDateLabel(targetDate)}...`);
      const [ano, mes, dia] = targetDate.split('-');
      const dataBR = `${dia}/${mes}/${ano}`;

      // Calcula o dia seguinte para garantir que o BETWEEN do Oracle cubra as 24h do dia
      const dTarget = new Date(parseInt(ano, 10), parseInt(mes, 10) - 1, parseInt(dia, 10));
      const dNext = new Date(dTarget);
      dNext.setDate(dNext.getDate() + 1);
      const nextDia = String(dNext.getDate()).padStart(2, '0');
      const nextMes = String(dNext.getMonth() + 1).padStart(2, '0');
      const nextAno = dNext.getFullYear();
      const dataBRNext = `${nextDia}/${nextMes}/${nextAno}`;

      const espFilter = selectedEspecialidade && selectedEspecialidade !== 'TODAS' ? selectedEspecialidade : undefined;
      const searchFilter = searchTerm && searchTerm.trim() ? searchTerm.trim() : undefined;

      // Payload exatamente compatível com a query SQL do n8n:
      // AND a.DT_AGENDA BETWEEN TO_DATE(:dataini, 'DD/MM/YYYY') AND TO_DATE(:datafim, 'DD/MM/YYYY')
      const payload = {
        dataini: dataBR,               // '07/10/2026'
        datafim: dataBRNext,           // '08/10/2026' (dia seguinte para cobrir todas as horas de 07/10/2026 no BETWEEN do Oracle)
        dataini_dia: dataBR,
        datafim_dia: dataBR,
        DATAINI: dataBR,
        DATAFIM: dataBRNext,
        data_ini: dataBR,
        data_fim: dataBRNext,
        date: targetDate,              // '2026-10-07'
        data: dataBR,                  // '07/10/2026'
        data_br: dataBR,               // '07/10/2026'
        dt_agenda: dataBR,             // '07/10/2026'
        dt_agenda_br: dataBR,          // '07/10/2026'
        data_inicio: dataBR,
        dia,
        mes,
        ano,
        cd_setor_atendimento: '109',
        setor: '109',
        ...(espFilter ? { especialidade: espFilter } : {}),
        ...(searchFilter ? { search: searchFilter, busca: searchFilter } : {})
      };

      const result = await webhookService.triggerConsultaCentroMedico(payload);
      console.log('[Centro Médico] Resposta bruta recebida:', result);

      const responseData = (result && typeof result === 'object' && result.data !== undefined)
        ? result.data
        : result;

      const endpointUrl = result?.url || 'https://n8n-n8n.7woir1.easypanel.host/webhook/d3f00b1e-9dac-4be8-ad07-f58ec85789e5';
      const httpMethod = result?.method || 'POST';

      // Detecta aviso de Workflow Started
      const isWorkflowStartedNotice = 
        responseData && 
        typeof responseData === 'object' && 
        !Array.isArray(responseData) && 
        typeof responseData.message === 'string' && 
        responseData.message.toLowerCase().includes('workflow started');

      if (isWorkflowStartedNotice) {
        setDebugData({
          url: endpointUrl,
          method: httpMethod,
          timestamp: new Date().toLocaleTimeString('pt-BR'),
          targetDate,
          count: 0,
          raw: responseData,
          error: 'O nó Webhook do n8n está configurado com "Respond: Immediately". Altere para "Respond: When Last Node Finishes" no n8n para devolver a lista de agendamentos.'
        });
        showToast(
          'error',
          'O n8n iniciou o fluxo, mas o nó Webhook respondeu "Workflow started". No n8n, altere "Respond" para "When Last Node Finishes" para devolver as consultas.'
        );
        setIsSyncing(false);
        return;
      }

      // 1. Extração universal de consultas e escalas da resposta
      let rawConsultasList: any[] = [];
      let rawEscalasList: any[] = [];

      const extractItemsList = (data: any): any[] => {
        if (!data) return [];
        if (typeof data === 'string') {
          try {
            const parsed = JSON.parse(data);
            return extractItemsList(parsed);
          } catch {
            return [];
          }
        }
        if (Array.isArray(data)) return data;
        if (typeof data === 'object') {
          for (const key of ['consultas', 'agendamentos', 'agenda', 'data', 'items', 'result', 'results', 'rows', 'output', 'body', 'pacientes', 'consultas_agendadas']) {
            if (Array.isArray(data[key])) return data[key];
          }
          if (data.json || data.nm_paciente || data.paciente || data.cd_agenda || data.NM_PACIENTE) {
            return [data];
          }
        }
        return [];
      };

      rawConsultasList = extractItemsList(responseData);

      if (responseData && typeof responseData === 'object' && !Array.isArray(responseData)) {
        if (Array.isArray(responseData.escalas)) rawEscalasList = responseData.escalas;
        else if (Array.isArray(responseData.plantonistas)) rawEscalasList = responseData.plantonistas;
      }

      if (rawEscalasList.length > 0) {
        setEscalas(rawEscalasList);
      }

      // Guarda informações no painel de debug para conferência imediata
      setDebugData({
        url: endpointUrl,
        method: httpMethod,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        targetDate,
        count: rawConsultasList.length,
        raw: responseData
      });

      // Sincroniza confirmações e status do Supabase junto com os dados do Tasy
      let remoteSavedRows: any[] = [];
      try {
        const { data: kanbanRows } = await supabase
          .from('centro_medico_kanban_cards')
          .select('card_id, status, paciente, data_consulta, medico, crm, especialidade, horario, consultorio, convenio, telefone, confirmado_pelo_paciente, confirmado_em, updated_at');
        if (kanbanRows) remoteSavedRows = kanbanRows;
        if (kanbanRows && kanbanRows.length > 0) {
          const cMap = getStoredManualStatusMap();
          const oMap = getStoredAddedOrderMap();
          const cfMap = getStoredConfirmedPatientsMap();
          kanbanRows.forEach((row: any) => {
            if (row.card_id && row.status) cMap[row.card_id] = row.status as KanbanStatus;
            if (row.card_id && row.confirmado_pelo_paciente) {
              cfMap[row.card_id] = { confirmadoPeloPaciente: true, confirmadoEm: row.confirmado_em || undefined };
            }
            if (row.card_id && row.updated_at && !oMap[row.card_id]) {
              oMap[row.card_id] = new Date(row.updated_at).getTime();
            }
          });
          localStorage.setItem(KANBAN_STORAGE_KEY, JSON.stringify(cMap));
          localStorage.setItem(KANBAN_ADDED_ORDER_KEY, JSON.stringify(oMap));
          localStorage.setItem(KANBAN_CONFIRMED_KEY, JSON.stringify(cfMap));
          setConfirmedPatientsMap(cfMap);
          setAddedOrderMap(oMap);
        }
      } catch {}

      if (rawConsultasList.length > 0) {
        setConsultas(prev => {
          const previousRealCardsForDate = !usingMock
            ? prev.filter(c => c.data === targetDate && !c.id.startsWith('cons-') && !isHorarioBloqueado(c))
            : [];
          const currentMemMap = new Map(prev.map(c => [c.id, c.status]));
          const localSavedMap = getStoredManualStatusMap();
          const localConfirmedMap = getStoredConfirmedPatientsMap();

          // Filtra previamente horários bloqueados do Tasy para não entrar no Kanban
          const validConsultasList = rawConsultasList.filter((incoming: any) => {
            const target = incoming?.json && typeof incoming.json === 'object' ? { ...incoming.json, ...incoming } : incoming;
            return !isHorarioBloqueado(target);
          });

          const mappedConsultas: ConsultaAgendada[] = validConsultasList.map((incoming: any, idx: number) => {
            const target = incoming?.json && typeof incoming.json === 'object' 
              ? { ...incoming.json, ...incoming } 
              : incoming;

            const getVal = (possibleKeys: string[], defaultVal: any = '') => {
              if (!target || typeof target !== 'object') return defaultVal;
              for (const key of possibleKeys) {
                const foundKey = Object.keys(target).find(k => k.trim().toUpperCase() === key.toUpperCase());
                if (foundKey !== undefined && target[foundKey] !== null && target[foundKey] !== undefined && target[foundKey] !== '') {
                  return target[foundKey];
                }
              }
              return defaultVal;
            };

            // Mapeamento exato das colunas retornadas pela query Oracle
            const rawId = getVal(['NR_SEQUENCIA', 'id', 'cd_agenda', 'nr_atendimento', 'id_consulta'], `cons-tasy-${idx}`);
            const paciente = String(getVal(['NM_PACIENTE', 'nm_pessoa_fisica', 'paciente', 'nome_paciente', 'nome'], 'Paciente Não Informado'));
            const prontuario = String(getVal(['NR_PRONTUARIO', 'nr_sequencia', 'cd_pessoa_fisica', 'pront'], `SEQ-${rawId}`));
            const idade = Number(getVal(['idade', 'nr_idade', 'age', 'qt_anos'], 0)) || 0;
            const medico = String(getVal(['MEDICO', 'nm_medico', 'nm_prestador', 'prestador', 'profissional'], 'Médico Responsável'));
            const crm = String(getVal(['crm', 'cd_crm', 'nr_crm', 'nr_registro'], ''));
            const especialidade = String(getVal(['ESPECIALIDADE', 'ds_especialidade', 'specialty'], 'Clínica Geral'));
            
            // Tratamento de data
            let rawData = String(getVal(['DT_AGENDA', 'data', 'dt_consulta', 'date'], targetDate)).trim();
            if (/^\d{4}-\d{2}-\d{2}/.test(rawData)) rawData = rawData.slice(0, 10);
            else if (/^\d{2}\/\d{2}\/\d{4}/.test(rawData)) {
              const [d, m, y] = rawData.slice(0, 10).split('/');
              rawData = `${y}-${m}-${d}`;
            } else {
              rawData = targetDate;
            }

            // Tratamento de horário a partir de DT_AGENDA (Oracle) ou campo específico
            let rawHora = formatHoraAgenda(String(getVal(['horario', 'hr_agenda', 'hora', 'time', 'hora_agenda'], '')));
            if (!rawHora) {
              const dtOriginal = String(getVal(['DT_AGENDA', 'dt_consulta', 'dt_atendimento'], ''));
              rawHora = formatHoraAgenda(dtOriginal);
            }

            // Setor / Consultório retornado da query
            const consultorio = String(getVal(['SETOR', 'obter_desc_setor_atend', 'consultorio', 'ds_consultorio', 'ds_local', 'local'], 'Centro Médico (Setor 109)'));
            
            // Tipo de agendamento (Consulta, Retorno, Encaixe) da coluna DS_CLASSIFICACAO
            const convenio = String(getVal(['DS_CLASSIFICACAO', 'convenio', 'ds_convenio', 'nm_convenio'], 'Consulta'));
            
            // Telefone da coluna NR_TELEFONE ou snapshot persistido no banco
            const rawTelefone = String(getVal(['NR_TELEFONE', 'telefone', 'nr_telefone_celular', 'nr_celular', 'phone', 'celular'], ''));
            const remoteSavedRow = remoteSavedRows.find((r: any) => String(r.card_id) === String(rawId));
            const telefone = rawTelefone || remoteSavedRow?.telefone || '';
            
            // Status real retornado pelo Tasy:
            // DS_STATUS_AGENDA é a coluna oficial que identifica o status no Tasy:
            // - Aguardando: Já abriu o atendimento (recepção)
            // - Em atendimento: Está no consultório com o Médico
            // - Cancelada: Cancelou pelo Tasy
            // - Executada: Já finalizou
            // - Normal: Marcada
            const rawDsStatus = String(getVal(['DS_STATUS_AGENDA', 'STATUS_AGENDA', 'ds_status_agenda', 'status_agenda', 'STATUS', 'ds_status'], '')).trim();
            const rawIeStatus = String(getVal(['IE_STATUS_AGENDA', 'ie_status_agenda', 'IE_STATUS', 'ie_status'], '')).trim();
            const realStatus = rawDsStatus || (rawIeStatus ? `Status (${rawIeStatus})` : 'Normal');

            const tasyInfo = parseTasyStatus(rawDsStatus || realStatus, rawIeStatus);
            const isCancelado = tasyInfo.isCancelado;
            const isConfirmed = Boolean(localConfirmedMap[rawId]?.confirmadoPeloPaciente) || tasyInfo.isExecutada || tasyInfo.isAguardando || tasyInfo.isEmAtendimento;
            const manualStatus = localSavedMap[rawId] || currentMemMap.get(rawId);

            // REGRA INTELIGENTE DO KANBAN:
            // 1. Se Cancelada pelo Tasy -> Coluna CANCELADAS
            // 2. Se Executada (finalizou no Tasy) -> Coluna EXECUTADA (Concluídas)
            // 3. Se Aguardando (abriu atendimento), Em atendimento (no consultório) ou se confirmou -> Coluna CONFIRMAÇÃO
            // 4. Se houver ação manual (Remarcar) -> Coluna REMARCAR
            // 5. Se já foi enviado via WhatsApp -> respeita manualStatus (ENVIADO)
            // 6. Caso inicial padrão -> AGENDA (Agendamentos)
            let targetColumn: KanbanStatus = 'Agendamentos';
            if (isCancelado || manualStatus === 'Canceladas') {
              targetColumn = 'Canceladas';
            } else if (tasyInfo.isExecutada) {
              targetColumn = 'Concluídas';
            } else if (tasyInfo.isAguardando || tasyInfo.isEmAtendimento) {
              targetColumn = 'Confirmadas';
            } else if (manualStatus === 'Remarcar') {
              targetColumn = 'Remarcar';
            } else if (isConfirmed || manualStatus === 'Confirmadas') {
              targetColumn = 'Confirmadas';
            } else if (manualStatus) {
              targetColumn = manualStatus;
            } else {
              targetColumn = 'Agendamentos';
            }

            return {
              id: String(rawId),
              paciente,
              prontuario,
              idade,
              medico,
              crm,
              especialidade,
              horario: rawHora,
              data: rawData,
              consultorio,
              convenio,
              telefone,
              status: targetColumn,
              statusReal: tasyInfo.displayLabel,
              confirmadoPeloPaciente: isConfirmed,
              confirmadoEm: localConfirmedMap[rawId]?.confirmadoEm
            };
          });

          // Mantém cards anteriores da data que não vieram nessa query pontual mantendo seus status legítimos (e sem bloqueados)
          const returnedIds = new Set(mappedConsultas.map(c => c.id));
          const retainedCards = previousRealCardsForDate
            .filter(oldCard => !returnedIds.has(oldCard.id) && !isHorarioBloqueado(oldCard));

          return [...mappedConsultas, ...retainedCards];
        });

        // Preserva agendamentos reais do mesmo dia que já estavam no Kanban/Supabase
        // mantendo o status real que eles já tinham, sem forçá-los para Canceladas
        setConsultas(prev => {
          const incomingIds = new Set(prev.map(c => String(c.id)));
          const extraSaved: ConsultaAgendada[] = [];

          remoteSavedRows.forEach((row: any) => {
            const cId = String(row.card_id || '');
            if (!cId || incomingIds.has(cId) || cId.startsWith('cons-') || isHorarioBloqueado(row)) return;

            let rowDate = String(row.data_consulta || '').trim();
            if (/^\d{2}\/\d{2}\/\d{4}$/.test(rowDate)) {
              const [d, m, y] = rowDate.split('/');
              rowDate = `${y}-${m}-${d}`;
            }

            if (rowDate === targetDate && row.paciente && !isHorarioBloqueado(row)) {
              incomingIds.add(cId);
              const tInfo = parseTasyStatus(row.statusReal || row.status);
              extraSaved.push({
                id: cId,
                paciente: row.paciente,
                prontuario: `SEQ-${cId}`,
                idade: 0,
                medico: row.medico || 'Médico Responsável',
                crm: row.crm || '',
                especialidade: row.especialidade || 'Clínica Geral',
                horario: row.horario || '08:00',
                data: targetDate,
                consultorio: row.consultorio || 'Centro Médico (Setor 109)',
                convenio: row.convenio || 'Consulta',
                telefone: '',
                status: (row.status as KanbanStatus) || (tInfo.isCancelado ? 'Canceladas' : 'Agendamentos'),
                statusReal: tInfo.displayLabel
              });
            }
          });

          return extraSaved.length > 0 ? [...prev, ...extraSaved] : prev;
        });

        setUsingMock(false);
        const timeNow = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        setLastSyncTime(timeNow);
        localStorage.setItem(KANBAN_LAST_SYNC_KEY, timeNow);
        showToast('success', `${rawConsultasList.length} agendamento(s) sincronizados via n8n com sucesso às ${timeNow}!`);
      } else {
        setUsingMock(false);
        setConsultas([]);
        showToast('info', `O n8n respondeu com sucesso, mas retornou 0 agendamentos para ${formatDateLabel(targetDate)}.`);
      }
    } catch (error: any) {
      console.error('[Centro Médico] Falha ao consultar n8n:', error);
      const errMsg = error?.message || 'Falha de conexão com o webhook n8n';
      setDebugData({
        url: 'https://n8n-n8n.7woir1.easypanel.host/webhook/d3f00b1e-9dac-4be8-ad07-f58ec85789e5',
        method: 'POST',
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        targetDate,
        count: 0,
        error: errMsg
      });
      showToast('error', `Erro na sincronização: ${errMsg}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSyncWebhook = async () => {
    await handleSyncWebhookForDate(selectedDate);
  };

  const handleDateChange = (newDateStr: string) => {
    setSelectedDate(newDateStr);
    handleSyncWebhookForDate(newDateStr);
  };

  const handleStepDay = (days: number) => {
    if (!selectedDate) return;
    const parts = selectedDate.split('-');
    if (parts.length !== 3) return;
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);
    const d = new Date(year, month - 1, day);
    d.setDate(d.getDate() + days);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const newDateStr = `${yyyy}-${mm}-${dd}`;
    handleDateChange(newDateStr);
  };

  // Busca automática dos agendamentos do dia ao abrir a tela
  const hasAutoSyncedRef = useRef(false);
  useEffect(() => {
    if (hasAutoSyncedRef.current) return;
    hasAutoSyncedRef.current = true;
    const todayStr = getDateOffset(0);
    handleSyncWebhookForDate(todayStr);
  }, []);

  // Sincronização automática do Tasy (n8n) e confirmações de consulta a cada 3 minutos
  useEffect(() => {
    const tasySyncInterval = setInterval(() => {
      if (!isSyncing && !isSendingAll && !isResendingAllEnviadas && selectedDate) {
        handleSyncWebhookForDate(selectedDate);
      }
    }, 3 * 60 * 1000);

    return () => clearInterval(tasySyncInterval);
  }, [selectedDate, isSyncing, isSendingAll, isResendingAllEnviadas]);

  // Mover Card de Consulta entre Colunas do Kanban
  const moveCardToStatus = async (cardId: string, newStatus: KanbanStatus) => {
    const targetCard = consultas.find(c => c.id === cardId);
    if (!targetCard) return;

    const now = Date.now();
    const timeStr = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

    // Atualiza o estado da coluna no Kanban registrando a data/hora de movimentação
    setConsultas(prev => prev.map(c => {
      if (c.id === cardId) {
        return {
          ...c,
          status: newStatus,
          addedAt: now,
          ...(newStatus === 'Confirmadas' && !c.confirmadoEm ? { confirmadoEm: timeStr } : {})
        };
      }
      return c;
    }));

    if (newStatus === 'Confirmadas') {
      recordCardAddedOrder(cardId, now);
      setAddedOrderMap(prev => ({ ...prev, [cardId]: now }));
    }

    showToast('success', `Paciente ${targetCard.paciente} movido para "${newStatus}".`);

    // Fixa a movimentação permanentemente no localStorage e Supabase até nova movimentação manual
    persistCardManualStatus(cardId, newStatus, targetCard);

    // Disparo de WhatsApp ao mover para "Enviadas" ou "Confirmadas"
    if (newStatus === 'Enviadas' || newStatus === 'Confirmadas') {
      sendWhatsAppNotification(targetCard, newStatus, false);
    }
  };

  // Disparo / Reenvio de notificação de WhatsApp (utilizado no drag-and-drop e no botão de reenvio exclusivo do Kanban)
  const sendWhatsAppNotification = async (
    targetCard: ConsultaAgendada,
    statusRef: KanbanStatus,
    isResend = false
  ) => {
    const isConfirmacao = statusRef === 'Confirmadas';
    const actionLabel = isConfirmacao ? 'confirmação' : 'agendamento';
    const verb = isResend ? 'Reenviando' : 'Disparando';
    const selectedInstance = CM_INSTANCE_NAME;

    // Validação preventiva de telefone
    const cleanPhoneDigits = String(targetCard.telefone || '').replace(/\D/g, '');
    if (!cleanPhoneDigits || cleanPhoneDigits.length < 10) {
      showToast('error', `O paciente ${targetCard.paciente} não possui telefone válido cadastrado no Tasy (${targetCard.telefone || 'vazio'}).`);
      return;
    }

    try {
      showToast('info', `${verb} mensagem de ${actionLabel} por WhatsApp para ${targetCard.paciente}...`);

      const publicBaseUrl = (import.meta.env.VITE_PUBLIC_APP_URL as string) || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');
      const cleanBaseUrl = publicBaseUrl.replace(/\/+$/, '');
      const linkConfirmacao = `${cleanBaseUrl}/confirmar-consulta/${targetCard.id}`;

      const dataFormatada = formatDateToBR(targetCard.data);
      const dataComHora = formatDateWithTimeBR(targetCard.data, targetCard.horario);
      const customText = isConfirmacao
        ? `🏥 *Centro Médico - Hospital Santa Casa*\nOlá, *${targetCard.paciente}*!\n\nSua consulta no Centro Médico está *CONFIRMADA*:\n📅 *Data:* ${dataComHora}\n⏰ *Horário:* O atendimento é realizado por ordem de chegada.\n👨‍⚕️ *Médico(a):* ${targetCard.medico}${targetCard.crm ? ` (CRM: ${targetCard.crm})` : ''} - ${targetCard.especialidade}\n📍 *Local:* Centro Médico da Santa Casa\n\nAgradecemos a sua confirmação e aguardamos sua presença!\n\n_Hospital Santa Casa de Misericórdia_`
        : `🏥 *Centro Médico - Hospital Santa Casa*\nOlá, *${targetCard.paciente}*!\n\nVocê tem uma consulta agendada no Centro Médico:\n👨‍⚕️ *Médico(a):* ${targetCard.medico}${targetCard.crm ? ` (CRM: ${targetCard.crm})` : ''} - ${targetCard.especialidade}\n📅 *Data:* ${dataComHora}\n⏰ *Horário:* O atendimento é realizado por ordem de chegada.\n📍 *Local:* Centro Médico da Santa Casa\n\nPor favor, *confirme sua presença* clicando no link abaixo:\n🔗 ${linkConfirmacao}\n\n_Hospital Santa Casa de Misericórdia_`;

      const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';

      const getFreshAccessToken = async (forceRefresh = false): Promise<string | null> => {
        if (!forceRefresh) {
          const { data: { session } } = await supabase.auth.getSession();
          const expiresAtMs = session?.expires_at ? session.expires_at * 1000 : 0;
          if (session?.access_token && (!expiresAtMs || expiresAtMs - Date.now() > 60_000)) {
            return session.access_token;
          }
        }
        const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
        if (!refreshErr && refreshed.session?.access_token) {
          return refreshed.session.access_token;
        }
        return null;
      };

      const getInvokeErrorStatus = (err: unknown): number | undefined => {
        if (!err || typeof err !== 'object') return undefined;
        return (err as any)?.context?.status ?? (err as any)?.status;
      };

      let accessToken = await getFreshAccessToken(false);
      if (!accessToken) {
        showToast('error', 'Sua sessão expirou. Saia e faça login novamente para enviar mensagens pelo WhatsApp.');
        return;
      }

      const primaryBody = {
        cardId: targetCard.id,
        paciente: targetCard.paciente,
        prontuario: targetCard.prontuario,
        medico: targetCard.medico,
        crm: targetCard.crm,
        especialidade: targetCard.especialidade,
        consultorio: targetCard.consultorio,
        horario: targetCard.horario,
        data: dataFormatada,
        convenio: targetCard.convenio,
        telefone: targetCard.telefone || '',
        recipient: targetCard.telefone || '',
        status: statusRef,
        tipo: isConfirmacao ? 'confirmacao' : 'envio',
        linkConfirmacao: linkConfirmacao,
        origin: appOrigin,
        instance: selectedInstance,
        isResend: isResend
      };

      let res = await supabase.functions.invoke('whatsapp-agendamento-enviado', {
        body: primaryBody,
        headers: { Authorization: `Bearer ${accessToken}` }
      });

      // Se a Edge Function retornar 401, força renovação do JWT e tenta 1 vez novamente
      if (res.error && getInvokeErrorStatus(res.error) === 401) {
        const refreshedToken = await getFreshAccessToken(true);
        if (refreshedToken) {
          accessToken = refreshedToken;
          res = await supabase.functions.invoke('whatsapp-agendamento-enviado', {
            body: primaryBody,
            headers: { Authorization: `Bearer ${accessToken}` }
          });
        }
      }

      const primaryErrStatus = res.error ? getInvokeErrorStatus(res.error) : undefined;
      if (res.error && primaryErrStatus !== 401 && primaryErrStatus !== 403) {
        console.warn('[WhatsApp Agendamento] Tentando fallback para whatsapp-centro-medico:', res.error);
        const fallbackPhone = '553498434630';
        res = await supabase.functions.invoke('whatsapp-centro-medico', {
          body: {
            cardId: targetCard.id,
            paciente: targetCard.paciente,
            prontuario: targetCard.prontuario,
            medico: targetCard.medico,
            crm: targetCard.crm,
            especialidade: targetCard.especialidade,
            consultorio: targetCard.consultorio,
            horario: targetCard.horario,
            data: dataFormatada,
            convenio: targetCard.convenio,
            instance: selectedInstance,
            sender: fallbackPhone,
            recipient: targetCard.telefone || '',
            telefone: targetCard.telefone || '',
            text: customText || 'Você tem uma consulta no Centro Médico da Santa Casa'
          },
          headers: { Authorization: `Bearer ${accessToken}` }
        });
      }

      const { data, error } = res;

      if (error) {
        const finalErrStatus = getInvokeErrorStatus(error);
        let errorDetail = error.message || 'Erro de comunicação';
        try {
          if ('context' in error && (error as any).context) {
            const errBody = await (error as any).context.json();
            errorDetail = errBody?.error || errBody?.message || errorDetail;
          }
        } catch {}
        console.warn('[WhatsApp Agendamento] Erro retornado pela Edge Function:', errorDetail, error);
        if (finalErrStatus === 401) {
          showToast('error', 'Sessão expirada ou inválida. Saia e faça login novamente para enviar o WhatsApp.');
        } else {
          showToast('error', `Falha no envio do WhatsApp: ${errorDetail}`);
        }
      } else if (data?.success) {
        showToast('success', `WhatsApp de ${actionLabel} ${isResend ? 'reenviado' : 'enviado'} com sucesso para ${targetCard.paciente}!`);
      } else if (data?.error) {
        showToast('error', `WhatsApp: ${data.error}`);
      } else {
        showToast('info', data?.message || 'Notificação processada.');
      }
    } catch (err: any) {
      console.error('[WhatsApp Agendamento] Falha na requisição:', err);
      showToast('error', `Erro ao disparar WhatsApp: ${err.message}`);
    }
  };

  // Reenvio manual exclusivo do Kanban para um card específico
  const handleResendWhatsApp = async (card: ConsultaAgendada) => {
    if (resendingCardId) return;
    setResendingCardId(card.id);
    try {
      await sendWhatsAppNotification(card, card.status, true);
    } finally {
      setResendingCardId(null);
    }
  };

  // Abrir conversa diretamente no WhatsApp Web reutilizando a aba caso já esteja aberta
  const handleOpenWhatsAppChat = (card: ConsultaAgendada) => {
    const rawTelefone = card.telefone ? String(card.telefone).trim() : '';
    if (!rawTelefone) {
      showToast('info', `O paciente ${card.paciente} não possui telefone cadastrado no Tasy.`);
      return;
    }

    // Remove qualquer caractere não numérico
    let cleanPhone = rawTelefone.replace(/\D/g, '');
    if (!cleanPhone) {
      showToast('error', `O telefone informado (${rawTelefone}) é inválido.`);
      return;
    }

    // Se vier com 8 ou 9 dígitos (sem DDD), assume o DDD padrão regional (34)
    if (cleanPhone.length === 8 || cleanPhone.length === 9) {
      cleanPhone = `34${cleanPhone}`;
    }

    // Se tiver 10 ou 11 dígitos (DDD + número), adiciona o DDI do Brasil (55)
    if (cleanPhone.length === 10 || cleanPhone.length === 11) {
      cleanPhone = `55${cleanPhone}`;
    }

    const dataComHora = formatDateWithTimeBR(card.data, card.horario);
    const defaultMsg = `🏥 *Centro Médico - Hospital Santa Casa*\nOlá, *${card.paciente}*!\n\nVocê tem uma consulta agendada no Centro Médico:\n👨‍⚕️ *Médico(a):* ${card.medico}${card.crm ? ` (CRM: ${card.crm})` : ''} - ${card.especialidade}\n📅 *Data:* ${dataComHora}\n⏰ *Horário:* O atendimento é realizado por ordem de chegada.\n📍 *Local:* Centro Médico da Santa Casa\n\n_Hospital Santa Casa de Misericórdia_`;

    // URL direta do WhatsApp Web com mensagem pré-preenchida
    const url = `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(defaultMsg)}`;

    try {
      // Se a aba do WhatsApp já estiver aberta na sessão, foca nela e carrega a conversa do paciente
      if (whatsAppWindowRef && !whatsAppWindowRef.closed) {
        whatsAppWindowRef = window.open(url, 'hsc_whatsapp_web_tab');
        if (whatsAppWindowRef) {
          whatsAppWindowRef.focus();
        }
      } else {
        // Se ainda não estiver aberta, cria a aba nomeada e traz o foco para ela
        whatsAppWindowRef = window.open(url, 'hsc_whatsapp_web_tab');
        if (whatsAppWindowRef) {
          whatsAppWindowRef.focus();
        }
      }
    } catch {
      // Fallback seguro caso o navegador restrinja acesso à referência
      const fallbackWin = window.open(url, 'hsc_whatsapp_web_tab');
      if (fallbackWin) {
        fallbackWin.focus();
      }
    }
  };

  // Consulta o status da fila persistente no Supabase (em segundo plano)
  const fetchWhatsAppQueueStatus = async () => {
    try {
      const { data, error } = await supabase.functions.invoke('whatsapp-agendamento-queue', {
        body: { action: 'status' }
      });
      if (!error && data?.success) {
        setWhatsappQueueStatus({
          pending: Number(data.pending || 0),
          processing: Number(data.processing || 0),
          sentToday: Number(data.sentToday || 0),
          failedToday: Number(data.failedToday || 0),
          nextScheduledFor: data.nextScheduledFor || null,
        });
      }
    } catch {
      // Silencioso caso a Edge Function da fila ainda não esteja publicada
    }
  };

  useEffect(() => {
    fetchWhatsAppQueueStatus();
    const timer = window.setInterval(() => {
      fetchWhatsAppQueueStatus();
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const handleCancelPendingWhatsAppQueue = async () => {
    if (isCancellingQueue) return;
    setIsCancellingQueue(true);
    try {
      const { data, error } = await supabase.functions.invoke('whatsapp-agendamento-queue', {
        body: { action: 'cancel_pending' }
      });
      if (error || !data?.success) {
        showToast('error', data?.error || error?.message || 'Não foi possível cancelar a fila pendente.');
      } else {
        showToast('info', `${data.cancelledCount || 0} disparo(s) pendente(s) cancelado(s) na fila.`);
        await fetchWhatsAppQueueStatus();
      }
    } catch {
      showToast('error', 'Erro ao tentar cancelar disparos pendentes na fila.');
    } finally {
      setIsCancellingQueue(false);
    }
  };

  // Enfileira um lote na fila persistente do Supabase (com fallback automático caso a função não esteja publicada)
  const enqueueWhatsAppBatch = async (
    cards: ConsultaAgendada[],
    statusRef: KanbanStatus,
    isResend: boolean
  ): Promise<{ usedQueue: boolean; queuedCount: number }> => {
    const publicBaseUrl = (
      (import.meta.env.VITE_PUBLIC_APP_URL as string) ||
      (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000')
    ).replace(/\/+$/, '');

    const items = cards.map(card => ({
      cardId: card.id,
      paciente: card.paciente,
      prontuario: card.prontuario,
      medico: card.medico,
      crm: card.crm,
      especialidade: card.especialidade,
      consultorio: card.consultorio,
      horario: card.horario,
      data: formatDateToBR(card.data),
      convenio: card.convenio,
      telefone: card.telefone || '',
      recipient: card.telefone || '',
      status: statusRef,
      tipo: statusRef === 'Confirmadas' ? 'confirmacao' : 'envio',
      linkConfirmacao: `${publicBaseUrl}/confirmar-consulta/${card.id}`,
    }));

    try {
      const { data, error } = await supabase.functions.invoke('whatsapp-agendamento-queue', {
        body: {
          action: 'enqueue',
          items,
          isResend,
          origin: publicBaseUrl,
        },
      });

      if (error) {
        console.warn('[WhatsApp Queue] Edge Function indisponível, usando fallback local:', error.message);
        return { usedQueue: false, queuedCount: 0 };
      }

      if (!data?.success) {
        showToast('error', data?.error || 'Nenhum paciente com telefone válido para enfileirar.');
        return { usedQueue: true, queuedCount: 0 };
      }

      await fetchWhatsAppQueueStatus();

      const skippedNote =
        data.skippedInvalidCount > 0
          ? ` (${data.skippedInvalidCount} ignorado(s) sem telefone válido)`
          : '';
      showToast(
        'success',
        `${data.queuedCount} paciente(s) enfileirados no servidor (~${data.estimatedMinutes} min, 10 msgs/5 min)${skippedNote}. Você pode fechar ou trocar de aba normalmente.`
      );

      return { usedQueue: true, queuedCount: Number(data.queuedCount || 0) };
    } catch (err) {
      console.warn('[WhatsApp Queue] Falha ao conectar na fila do servidor, usando fallback local:', err);
      return { usedQueue: false, queuedCount: 0 };
    }
  };

  // Enviar todos os pacientes de "Agendamentos" para "Enviadas" com disparo de WhatsApp
  const handleSendAllAgendamentosToEnviadas = async () => {
    if (isSendingAll) return;
    const agendamentosCards = filteredConsultas.filter(c => c.status === 'Agendamentos');
    if (agendamentosCards.length === 0) {
      showToast('info', 'Não há pacientes na coluna Agendamentos para enviar.');
      return;
    }

    setIsSendingAll(true);
    setSendingProgress({ current: 0, total: agendamentosCards.length });
    showToast('info', `Enfileirando ${agendamentosCards.length} agendamento(s) para envio seguro...`);

    const now = Date.now();
    const updatedIds = new Set(agendamentosCards.map(c => c.id));

    // Move os cards visualmente para a coluna "Enviadas" imediatamente e persiste no Supabase
    setConsultas(prev => prev.map(c => {
      if (updatedIds.has(c.id)) {
        return {
          ...c,
          status: 'Enviadas' as KanbanStatus,
          statusReal: 'Enviadas',
          addedAt: now
        };
      }
      return c;
    }));

    const updatedCards = agendamentosCards.map(card => {
      const updatedCard: ConsultaAgendada = { ...card, status: 'Enviadas', statusReal: 'Enviadas', addedAt: now };
      persistCardManualStatus(card.id, 'Enviadas', updatedCard);
      return updatedCard;
    });

    // Tenta enfileirar na fila persistente do Supabase (segundo plano)
    const queueResult = await enqueueWhatsAppBatch(updatedCards, 'Enviadas', false);
    if (queueResult.usedQueue) {
      setIsSendingAll(false);
      setSendingProgress(null);
      return;
    }

    // Fallback local caso a Edge Function da fila ainda não tenha sido publicada
    let successCount = 0;
    for (let i = 0; i < updatedCards.length; i++) {
      const updatedCard = updatedCards[i];
      setSendingProgress({ current: i + 1, total: updatedCards.length, instanceName: CM_INSTANCE_NAME });

      try {
        await sendWhatsAppNotification(updatedCard, 'Enviadas', false);
        successCount++;
      } catch (err) {
        console.error(`Erro ao disparar WhatsApp via ${CM_INSTANCE_NAME} para ${updatedCard.paciente}:`, err);
      }

      await waitWhatsAppAntiBlockDelay(i, updatedCards.length, (pauseSeconds) => {
        showToast('info', `Pausa de segurança anti-bloqueio (${pauseSeconds}s) entre lotes...`);
      });
    }

    setIsSendingAll(false);
    setSendingProgress(null);
    showToast('success', `${successCount} paciente(s) movidos para "Enviadas" com sucesso!`);
  };

  // Reenviar WhatsApp para todos os pacientes da coluna "ENVIADO" (Enviadas)
  const handleResendAllEnviadas = async () => {
    if (isResendingAllEnviadas || isSendingAll) return;
    const enviadasCards = filteredConsultas.filter(c => c.status === 'Enviadas');
    if (enviadasCards.length === 0) {
      showToast('info', 'Não há pacientes na coluna ENVIADO para enviar.');
      return;
    }

    setIsResendingAllEnviadas(true);
    setResendingAllProgress({ current: 0, total: enviadasCards.length });
    showToast('info', `Enfileirando reenvio de WhatsApp para ${enviadasCards.length} paciente(s) da ENVIADO...`);

    const queueResult = await enqueueWhatsAppBatch(enviadasCards, 'Enviadas', true);
    if (queueResult.usedQueue) {
      setIsResendingAllEnviadas(false);
      setResendingAllProgress(null);
      return;
    }

    let successCount = 0;
    for (let i = 0; i < enviadasCards.length; i++) {
      const card = enviadasCards[i];
      setResendingAllProgress({ current: i + 1, total: enviadasCards.length, instanceName: CM_INSTANCE_NAME });

      try {
        await sendWhatsAppNotification(card, 'Enviadas', true);
        successCount++;
      } catch (err) {
        console.error(`Erro ao reenviar WhatsApp via ${CM_INSTANCE_NAME} para ${card.paciente}:`, err);
      }

      await waitWhatsAppAntiBlockDelay(i, enviadasCards.length, (pauseSeconds) => {
        showToast('info', `Pausa de segurança anti-bloqueio (${pauseSeconds}s) entre lotes...`);
      });
    }

    setIsResendingAllEnviadas(false);
    setResendingAllProgress(null);
    showToast('success', `WhatsApp reenviado com sucesso para ${successCount} paciente(s) da ENVIADO!`);
  };

  // Enviar apenas os pacientes SELECIONADOS via checkbox da coluna "Agendamentos" para "Enviadas"
  const handleSendSelectedAgendamentos = async () => {
    if (isSendingSelected || isSendingAll) return;
    const selectedCards = filteredConsultas.filter(c => c.status === 'Agendamentos' && selectedCardIds.has(c.id));
    if (selectedCards.length === 0) {
      showToast('info', 'Selecione pelo menos um paciente na coluna Agenda para enviar.');
      return;
    }

    setIsSendingSelected(true);
    setSelectedProgress({ current: 0, total: selectedCards.length });
    showToast('info', `Enfileirando ${selectedCards.length} paciente(s) selecionado(s) para envio seguro...`);

    const now = Date.now();
    const updatedIds = new Set(selectedCards.map(c => c.id));

    // Move os cards selecionados visualmente para "Enviadas"
    setConsultas(prev => prev.map(c => {
      if (updatedIds.has(c.id)) {
        return {
          ...c,
          status: 'Enviadas' as KanbanStatus,
          statusReal: 'Enviadas',
          addedAt: now
        };
      }
      return c;
    }));

    // Desmarca os enviados da seleção
    setSelectedCardIds(prev => {
      const next = new Set(prev);
      updatedIds.forEach(id => next.delete(id));
      return next;
    });

    const updatedCards = selectedCards.map(card => {
      const updatedCard: ConsultaAgendada = { ...card, status: 'Enviadas', statusReal: 'Enviadas', addedAt: now };
      persistCardManualStatus(card.id, 'Enviadas', updatedCard);
      return updatedCard;
    });

    const queueResult = await enqueueWhatsAppBatch(updatedCards, 'Enviadas', false);
    if (queueResult.usedQueue) {
      setIsSendingSelected(false);
      setSelectedProgress(null);
      return;
    }

    let successCount = 0;
    for (let i = 0; i < updatedCards.length; i++) {
      const updatedCard = updatedCards[i];
      setSelectedProgress({ current: i + 1, total: updatedCards.length, instanceName: CM_INSTANCE_NAME });

      try {
        await sendWhatsAppNotification(updatedCard, 'Enviadas', false);
        successCount++;
      } catch (err) {
        console.error(`Erro ao disparar WhatsApp via ${CM_INSTANCE_NAME} para ${updatedCard.paciente}:`, err);
      }

      await waitWhatsAppAntiBlockDelay(i, updatedCards.length, (pauseSeconds) => {
        showToast('info', `Pausa de segurança anti-bloqueio (${pauseSeconds}s) entre lotes...`);
      });
    }

    setIsSendingSelected(false);
    setSelectedProgress(null);
    showToast('success', `${successCount} paciente(s) selecionado(s) enviados com sucesso!`);
  };

  // Reenviar apenas os pacientes SELECIONADOS da coluna "Enviadas"
  const handleResendSelectedEnviadas = async () => {
    if (isSendingSelected || isResendingAllEnviadas) return;
    const selectedCards = filteredConsultas.filter(c => c.status === 'Enviadas' && selectedCardIds.has(c.id));
    if (selectedCards.length === 0) {
      showToast('info', 'Selecione pelo menos um paciente na coluna ENVIADO para reenviar.');
      return;
    }

    setIsSendingSelected(true);
    setSelectedProgress({ current: 0, total: selectedCards.length });
    showToast('info', `Enfileirando reenvio de ${selectedCards.length} paciente(s) selecionado(s)...`);

    // Desmarca os reenviados da seleção
    setSelectedCardIds(prev => {
      const next = new Set(prev);
      selectedCards.forEach(c => next.delete(c.id));
      return next;
    });

    const queueResult = await enqueueWhatsAppBatch(selectedCards, 'Enviadas', true);
    if (queueResult.usedQueue) {
      setIsSendingSelected(false);
      setSelectedProgress(null);
      return;
    }

    let successCount = 0;
    for (let i = 0; i < selectedCards.length; i++) {
      const card = selectedCards[i];
      setSelectedProgress({ current: i + 1, total: selectedCards.length, instanceName: CM_INSTANCE_NAME });

      try {
        await sendWhatsAppNotification(card, 'Enviadas', true);
        successCount++;
      } catch (err) {
        console.error(`Erro ao reenviar WhatsApp via ${CM_INSTANCE_NAME} para ${card.paciente}:`, err);
      }

      await waitWhatsAppAntiBlockDelay(i, selectedCards.length, (pauseSeconds) => {
        showToast('info', `Pausa de segurança anti-bloqueio (${pauseSeconds}s) entre lotes...`);
      });
    }

    setIsSendingSelected(false);
    setSelectedProgress(null);
    showToast('success', `${successCount} paciente(s) selecionado(s) reenviados com sucesso!`);
  };

  // Ação de Confirmação de Consulta do Paciente
  const handleToggleConfirmPatient = async (cardId: string) => {
    const target = consultas.find(c => c.id === cardId);
    if (!target) return;

    const isCurrentlyConfirmed = Boolean(target.confirmadoPeloPaciente || confirmedPatientsMap[cardId]?.confirmadoPeloPaciente);
    const newConfirmedState = !isCurrentlyConfirmed;

    const now = Date.now();

    // Atualiza estado de confirmação persistido
    await persistConfirmedPatient(cardId, newConfirmedState);
    const updatedMap = getStoredConfirmedPatientsMap();
    setConfirmedPatientsMap(updatedMap);

    // Se confirmou pelo paciente, move também a coluna do Kanban para "Confirmadas"
    const newStatus: KanbanStatus = newConfirmedState ? 'Confirmadas' : target.status;
    if (newConfirmedState) {
      persistCardManualStatus(cardId, 'Confirmadas', target);
      recordCardAddedOrder(cardId, now);
      setAddedOrderMap(prev => ({ ...prev, [cardId]: now }));
    }

    setConsultas(prev => prev.map(c => {
      if (c.id === cardId) {
        return {
          ...c,
          status: newStatus,
          confirmadoPeloPaciente: newConfirmedState,
          confirmadoEm: newConfirmedState ? updatedMap[cardId]?.confirmadoEm : undefined,
          addedAt: newConfirmedState ? now : c.addedAt
        };
      }
      return c;
    }));

    if (newConfirmedState) {
      showToast('success', `Consulta de ${target.paciente} confirmada com sucesso! O agendamento agora está completamente verde no Centro Médico.`);
    } else {
      showToast('info', `Confirmação de ${target.paciente} desfeita.`);
    }
  };

  // Eventos de Drag & Drop HTML5 Native
  const handleDragStart = (e: React.DragEvent, cardId: string) => {
    setDraggedCardId(cardId);
    e.dataTransfer.setData('text/plain', cardId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, status: KanbanStatus) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverColumn !== status) {
      setDragOverColumn(status);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverColumn(null);
  };

  const handleDrop = (e: React.DragEvent, targetStatus: KanbanStatus) => {
    e.preventDefault();
    setDragOverColumn(null);
    const cardId = e.dataTransfer.getData('text/plain') || draggedCardId;
    if (cardId) {
      moveCardToStatus(cardId, targetStatus);
    }
    setDraggedCardId(null);
  };

  // Escalas Filtradas
  const filteredEscalas = useMemo(() => {
    const term = (searchTerm || '').trim().toLowerCase();
    return escalas.filter(item => {
      const matchesSearch =
        !term ||
        String(item.medico || '').toLowerCase().includes(term) ||
        String(item.crm || '').toLowerCase().includes(term) ||
        String(item.especialidade || '').toLowerCase().includes(term) ||
        String(item.setor || '').toLowerCase().includes(term);

      const matchesEsp = selectedEspecialidade === 'TODAS' || item.especialidade === selectedEspecialidade;
      const matchesStatus = selectedStatus === 'TODOS' || item.status === selectedStatus;

      return matchesSearch && matchesEsp && matchesStatus;
    });
  }, [escalas, searchTerm, selectedEspecialidade, selectedStatus]);

  // Consultas Filtradas (com filtro por data selecionada)
  const filteredConsultas = useMemo(() => {
    const term = (searchTerm || '').trim().toLowerCase();
    return consultas.filter(item => {
      // Oculta completamente horários bloqueados do Kanban
      if (isHorarioBloqueado(item)) return false;

      const matchesDate = !selectedDate || item.data === selectedDate;

      const matchesSearch =
        !term ||
        String(item.paciente || '').toLowerCase().includes(term) ||
        String(item.prontuario || '').toLowerCase().includes(term) ||
        String(item.medico || '').toLowerCase().includes(term) ||
        String(item.convenio || '').toLowerCase().includes(term);

      const matchesEsp = selectedEspecialidade === 'TODAS' || item.especialidade === selectedEspecialidade;
      const matchesStatus = selectedStatus === 'TODOS' || item.status === selectedStatus;

      return matchesDate && matchesSearch && matchesEsp && matchesStatus;
    });
  }, [consultas, selectedDate, searchTerm, selectedEspecialidade, selectedStatus]);

  // Cards de Métricas
  const stats = useMemo(() => {
    const activeConsultas = consultas.filter(c => !isHorarioBloqueado(c));
    const totalPlantonistas = escalas.filter(e => e.status === 'Presencial' || e.status === 'Sobreaviso').length;
    const totalConsultasHoje = activeConsultas.length;
    const canceladas = activeConsultas.filter(c => c.status === 'Canceladas').length;
    const confirmadas = activeConsultas.filter(c => c.status === 'Confirmadas').length;
    const executadas = activeConsultas.filter(c => c.status === 'Concluídas').length;

    return { totalPlantonistas, totalConsultasHoje, canceladas, confirmadas, executadas };
  }, [escalas, consultas]);

  return (
    <div className="flex-1 space-y-3.5 pb-6 w-full text-foreground transition-all">
      {/* Header do Módulo Responsivo com Filtros no Canto Direito */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 bg-card border border-border/80 p-3.5 sm:p-4 rounded-2xl shadow-sm w-full min-w-0">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center border border-primary/20 shadow-inner shrink-0 mt-0.5 sm:mt-0">
            <Stethoscope className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
              <span>Centro Médico</span>
            </h1>
            <p className="text-xs text-muted-foreground break-words mt-0.5">
              Gestão integrada de escalas médicas, plantonistas e acompanhamento em modo Kanban.
            </p>
          </div>
        </div>

        {/* Filtros no canto direito do cabeçalho */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 justify-start xl:justify-end min-w-0 max-w-full">

          {/* Seletor de Data em Pill Box sem barra de rolagem */}
          <div className="flex items-center justify-between sm:justify-start gap-1 bg-background border border-border/80 px-1.5 h-9 rounded-xl text-xs shadow-xs hover:border-primary/40 transition-all shrink-0">
            <button
              type="button"
              onClick={() => handleStepDay(-1)}
              title="Dia Anterior"
              className="px-2 h-7 rounded-lg hover:bg-muted text-foreground transition-all flex items-center gap-1 font-medium text-xs active:scale-95 shrink-0"
            >
              <ChevronLeft className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="hidden sm:inline">Anterior</span>
            </button>

            <div className="flex items-center gap-1.5 px-2 h-7 bg-muted/40 rounded-lg border border-border/40 hover:bg-muted/70 transition-colors shrink-0">
              <Calendar className="h-3 w-3 text-primary shrink-0" />
              <input
                type="date"
                value={selectedDate}
                onChange={e => handleDateChange(e.target.value)}
                className="bg-transparent text-foreground font-semibold focus:outline-none cursor-pointer text-xs w-[105px] sm:w-[115px]"
              />
            </div>

            <button
              type="button"
              onClick={() => handleDateChange(getDateOffset(0))}
              title="Ir para Hoje"
              className={`px-2.5 h-7 rounded-lg text-xs font-bold transition-all shadow-xs active:scale-95 shrink-0 ${
                selectedDate === getDateOffset(0)
                  ? 'bg-primary text-primary-foreground shadow-sm ring-1 ring-primary/30'
                  : 'hover:bg-muted text-muted-foreground'
              }`}
            >
              Hoje
            </button>

            <button
              type="button"
              onClick={() => handleStepDay(1)}
              title="Próximo Dia"
              className="px-2 h-7 rounded-lg hover:bg-muted text-foreground transition-all flex items-center gap-1 font-medium text-xs active:scale-95 shrink-0"
            >
              <span className="hidden sm:inline">Próximo</span>
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          </div>

          {/* Filtro de Especialidade com Largura Flexível */}
          <div className="flex items-center gap-2 bg-background border border-border/80 px-3 h-9 rounded-xl text-xs shadow-xs hover:border-primary/40 focus-within:ring-2 focus-within:ring-primary/20 transition-all sm:min-w-[170px] shrink-0">
            <Filter className="h-3.5 w-3.5 text-primary shrink-0" />
            <select
              value={selectedEspecialidade}
              onChange={e => setSelectedEspecialidade(e.target.value)}
              className="bg-transparent text-foreground focus:outline-none font-semibold cursor-pointer w-full text-xs min-w-0"
            >
              {especialidades.map(esp => (
                <option key={esp} value={esp} className="bg-card text-foreground">
                  {esp === 'TODAS' ? 'Todas Especialidades' : esp}
                </option>
              ))}
            </select>
          </div>

          {/* Campo de Busca Rápida Compacto */}
          <div className="relative w-44 sm:w-52 lg:w-60 h-9 shrink-0">
            <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Buscar paciente, médico..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full h-full pl-8 pr-3 bg-background border border-border/80 rounded-xl text-xs placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary/50 transition-all shadow-xs"
            />
          </div>

          {/* Botão de Atualização de Agenda (Gatilho para n8n) */}
          <button
            type="button"
            onClick={handleSyncWebhook}
            disabled={isSyncing}
            title="Consultar o n8n para atualizar os agendamentos do Tasy agora"
            className="flex items-center justify-center gap-2 px-3.5 h-9 rounded-xl text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 transition-all shadow-sm active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Atualizando...' : 'Atualizar Agenda'}</span>
          </button>
        </div>
      </div>

      {/* Cards de Métricas / Estatísticas Responsivos */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 w-full min-w-0">
        <div className="bg-card border border-border/80 p-3.5 sm:p-4 rounded-xl shadow-sm flex items-center justify-between gap-3 min-w-0">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground font-medium truncate">Plantonistas Ativos</p>
            <p className="text-2xl font-bold text-foreground mt-1 truncate">{stats.totalPlantonistas}</p>
          </div>
          <div className="h-10 w-10 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <UserCheck className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-card border border-border/80 p-3.5 sm:p-4 rounded-xl shadow-sm flex items-center justify-between gap-3 min-w-0">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground font-medium truncate">Total de Pacientes</p>
            <p className="text-2xl font-bold text-foreground mt-1 truncate">{stats.totalConsultasHoje}</p>
          </div>
          <div className="h-10 w-10 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <CalendarDays className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-card border border-border/80 p-3.5 sm:p-4 rounded-xl shadow-sm flex items-center justify-between gap-3 min-w-0">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground font-medium truncate">Confirmadas</p>
            <p className="text-2xl font-bold text-foreground mt-1 truncate">{stats.confirmadas}</p>
          </div>
          <div className="h-10 w-10 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-card border border-border/80 p-3.5 sm:p-4 rounded-xl shadow-sm flex items-center justify-between gap-3 min-w-0">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground font-medium truncate">Executadas</p>
            <p className="text-2xl font-bold text-foreground mt-1 truncate">{stats.executadas}</p>
          </div>
          <div className="h-10 w-10 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="h-5 w-5 text-teal-600 dark:text-teal-400" />
          </div>
        </div>

        <div className="bg-card border border-border/80 p-3.5 sm:p-4 rounded-xl shadow-sm flex items-center justify-between gap-3 min-w-0">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground font-medium truncate">Canceladas</p>
            <p className="text-2xl font-bold text-foreground mt-1 truncate">{stats.canceladas}</p>
          </div>
          <div className="h-10 w-10 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
            <XCircle className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* Conteúdo Principal das Abas (Kanban / Escalas) */}
      <div className="bg-card border border-border/80 p-3.5 sm:p-4 rounded-2xl shadow-sm relative w-full min-w-0 overflow-hidden">
        {/* Glow sutil de fundo */}
        <div className="absolute top-0 right-0 -mt-8 -mr-8 w-40 h-40 bg-primary/5 rounded-full blur-3xl pointer-events-none" />
        {/* Conteúdo Principal das Abas */}
        {/* ── ABA KANBAN ── */}
        {activeTab === 'kanban' && (
          <div key="tab-kanban" className="space-y-3 w-full min-w-0">
              {/* Banner discreto da fila persistente de WhatsApp em segundo plano */}
              {whatsappQueueStatus && (whatsappQueueStatus.pending > 0 || whatsappQueueStatus.processing > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Clock className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 animate-pulse" />
                    <div className="min-w-0">
                      <span className="font-semibold text-foreground">
                        Fila WhatsApp ativa ({CM_INSTANCE_NAME}):{' '}
                      </span>
                      <span className="text-muted-foreground">
                        <strong className="text-emerald-700 dark:text-emerald-300">
                          {whatsappQueueStatus.pending + whatsappQueueStatus.processing}
                        </strong>{' '}
                        em andamento • {whatsappQueueStatus.sentToday} enviado(s) hoje • ritmo seguro ~10 msgs/5 min (pode fechar a aba).
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={fetchWhatsAppQueueStatus}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted text-foreground font-medium transition-colors cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Atualizar
                    </button>
                    {whatsappQueueStatus.pending > 0 && (
                      <button
                        type="button"
                        onClick={handleCancelPendingWhatsAppQueue}
                        disabled={isCancellingQueue}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600/15 hover:bg-rose-600/25 text-rose-700 dark:text-rose-300 border border-rose-500/30 font-medium transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="h-3 w-3" />
                        {isCancellingQueue ? 'Cancelando...' : 'Cancelar pendentes'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Grid das Colunas Kanban */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 items-stretch w-full min-w-0 pb-4">
                {KANBAN_COLUMNS.map(col => {
                  let colCards = filteredConsultas.filter(c => c.status === col.id);

                  // Organização rigorosa de todos os agendamentos
                  if (col.id === 'Confirmadas') {
                    // Na coluna "Confirmação", os pacientes confirmados recentemente ficam no topo, desempate por horário
                    colCards = [...colCards].sort((a, b) => {
                      const orderA = addedOrderMap?.[a.id] ?? a.addedAt ?? 0;
                      const orderB = addedOrderMap?.[b.id] ?? b.addedAt ?? 0;
                      if (orderA !== orderB) {
                        return orderB - orderA;
                      }
                      return String(a.horario || '').localeCompare(String(b.horario || ''), undefined, { numeric: true });
                    });
                  } else {
                    // Em todas as outras colunas (Agendamentos, Enviadas, Concluídas, Remarcar, Canceladas):
                    // Ordenação cronológica contínua por horário (ex: 07:00, 07:30, 08:00, 08:30...)
                    colCards = [...colCards].sort((a, b) => {
                      return String(a.horario || '').localeCompare(String(b.horario || ''), undefined, { numeric: true });
                    });
                  }

                  const isOver = dragOverColumn === col.id;

                  return (
                    <div
                      key={col.id}
                      onDragOver={e => handleDragOver(e, col.id)}
                      onDragLeave={handleDragLeave}
                      onDrop={e => handleDrop(e, col.id)}
                      className={`bg-background border rounded-2xl p-3 sm:p-3.5 space-y-3 min-h-[520px] lg:h-[calc(100vh-340px)] lg:min-h-[580px] flex flex-col justify-between transition-all duration-200 w-full min-w-0 ${
                        col.border
                      } ${
                        isOver
                          ? 'ring-2 ring-primary bg-primary/5 shadow-md scale-[1.01]'
                          : 'bg-muted/10 hover:bg-background'
                      }`}
                    >
                      {/* Cabeçalho da Coluna Perfeitamente Alinhado */}
                      <div className="pb-3 border-b border-border/60 space-y-2 shrink-0 w-full min-w-0">
                        <div className="flex items-start justify-between gap-2 w-full min-w-0">
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <span className={`h-2.5 w-2.5 rounded-full shrink-0 mt-0.5 ${col.dotColor}`} />
                            <h3 className={`font-bold text-xs uppercase tracking-tight leading-snug break-words ${col.color}`}>
                              {col.label}
                            </h3>
                          </div>
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${col.badgeBg}`}>
                            {colCards.length}
                          </span>
                        </div>
                        {/* Indicador de quando a sincronização funcionou (exclusivo para Agenda / Agendamentos) */}
                        {col.id === 'Agendamentos' && (
                          <div className="flex items-center justify-between gap-2 w-full min-w-0 pt-0.5">
                            {lastSyncTime ? (
                              <div
                                className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-[11px] font-medium min-w-0 flex-1 shadow-xs"
                                title={`Última sincronização bem-sucedida com o Tasy às ${lastSyncTime}`}
                              >
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                                <span className="break-words leading-tight">Sincronizado às {lastSyncTime}</span>
                              </div>
                            ) : isSyncing ? (
                              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 text-[11px] font-medium min-w-0 flex-1 shadow-xs">
                                <RefreshCw className="h-3 w-3 animate-spin shrink-0 text-blue-500" />
                                <span className="break-words leading-tight">Sincronizando com Tasy...</span>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-muted/60 text-muted-foreground border border-border/40 text-[11px] font-medium min-w-0 flex-1">
                                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60 shrink-0" />
                                <span className="break-words leading-tight">Aguardando sincronização</span>
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={handleSyncWebhook}
                              disabled={isSyncing}
                              title="Sincronizar agendamentos agora com o Tasy / n8n"
                              className="p-1.5 rounded-lg hover:bg-muted/80 text-muted-foreground hover:text-primary transition-all disabled:opacity-50 shrink-0 cursor-pointer"
                            >
                              <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin text-primary' : ''}`} />
                            </button>
                          </div>
                        )}

                        {/* Botões de Ação na coluna "Agendamentos" (Agenda) */}
                        {col.id === 'Agendamentos' && (() => {
                          const selectedCount = colCards.filter(c => selectedCardIds.has(c.id)).length;
                          const allColSelected = colCards.length > 0 && selectedCount === colCards.length;

                          return (
                            <div className="space-y-1.5 mt-1 w-full min-w-0">
                              {/* Botão de Enviar Selecionados (ou Enviar Todos) */}
                              {selectedCount > 0 ? (
                                <button
                                  type="button"
                                  onClick={handleSendSelectedAgendamentos}
                                  disabled={isSendingSelected || isSendingAll}
                                  title={`Enviar WhatsApp apenas para os ${selectedCount} paciente(s) selecionado(s)`}
                                  className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed text-center break-words ${
                                    isSendingSelected
                                      ? 'bg-purple-600/20 text-purple-700 dark:text-purple-300 border border-purple-500/40'
                                      : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/20'
                                  }`}
                                >
                                  {isSendingSelected ? (
                                    <>
                                      <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                                      <span>
                                        {selectedProgress
                                          ? `Enviando (${selectedProgress.current}/${selectedProgress.total})...`
                                          : 'Enviando selecionados...'}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <Send className="h-3.5 w-3.5 shrink-0" />
                                      <span>Enviar Selecionados ({selectedCount})</span>
                                    </>
                                  )}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={handleSendAllAgendamentosToEnviadas}
                                  disabled={colCards.length === 0 || isSendingAll || isSendingSelected}
                                  title={
                                    colCards.length === 0
                                      ? 'Nenhum agendamento para enviar'
                                      : `Mover todos os ${colCards.length} pacientes para ENVIADO e disparar WhatsApp`
                                  }
                                  className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed text-center break-words ${
                                    isSendingAll
                                      ? 'bg-purple-600/20 text-purple-700 dark:text-purple-300 border border-purple-500/40'
                                      : 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-500/20'
                                  }`}
                                >
                                  {isSendingAll ? (
                                    <>
                                      <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                                      <span>
                                        {sendingProgress
                                          ? `Enviando (${sendingProgress.current}/${sendingProgress.total}${sendingProgress.instanceName ? ` • ${sendingProgress.instanceName}` : ''})...`
                                          : 'Enviando todos...'}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <Send className="h-3.5 w-3.5 shrink-0" />
                                      <span>Enviar Todos</span>
                                    </>
                                  )}
                                </button>
                              )}

                              {/* Atalho Selecionar Todos / Desmarcar */}
                              {colCards.length > 0 && (
                                <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
                                  <button
                                    type="button"
                                    onClick={() => selectAllCardsInStatus('Agendamentos', filteredConsultas)}
                                    className="hover:text-primary transition-colors cursor-pointer flex items-center gap-1 font-medium"
                                  >
                                    {allColSelected ? (
                                      <>
                                        <CheckSquare className="h-3 w-3 text-primary" />
                                        <span>Desmarcar todos</span>
                                      </>
                                    ) : (
                                      <>
                                        <Square className="h-3 w-3" />
                                        <span>Selecionar todos</span>
                                      </>
                                    )}
                                  </button>
                                  {selectedCount > 0 && (
                                    <span className="font-semibold text-primary">
                                      {selectedCount} selecionado{selectedCount > 1 ? 's' : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* Botões de Ação na coluna "ENVIADO" (Enviadas) */}
                        {col.id === 'Enviadas' && (() => {
                          const selectedCount = colCards.filter(c => selectedCardIds.has(c.id)).length;
                          const allColSelected = colCards.length > 0 && selectedCount === colCards.length;

                          return (
                            <div className="space-y-1.5 mt-1 w-full min-w-0">
                              {selectedCount > 0 ? (
                                <button
                                  type="button"
                                  onClick={handleResendSelectedEnviadas}
                                  disabled={isSendingSelected || isResendingAllEnviadas}
                                  title={`Reenviar WhatsApp apenas para os ${selectedCount} paciente(s) selecionado(s)`}
                                  className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed text-center break-words ${
                                    isSendingSelected
                                      ? 'bg-purple-600/20 text-purple-700 dark:text-purple-300 border border-purple-500/40'
                                      : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/20'
                                  }`}
                                >
                                  {isSendingSelected ? (
                                    <>
                                      <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                                      <span>
                                        {selectedProgress
                                          ? `Reenviando (${selectedProgress.current}/${selectedProgress.total})...`
                                          : 'Reenviando selecionados...'}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <Send className="h-3.5 w-3.5 shrink-0" />
                                      <span>Reenviar Selecionados ({selectedCount})</span>
                                    </>
                                  )}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={handleResendAllEnviadas}
                                  disabled={colCards.length === 0 || isResendingAllEnviadas || isSendingSelected}
                                  title={
                                    colCards.length === 0
                                      ? 'Nenhum paciente para enviar'
                                      : `Reenviar notificação de WhatsApp para todos os ${colCards.length} pacientes da ENVIADO`
                                  }
                                  className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed text-center break-words ${
                                    isResendingAllEnviadas
                                      ? 'bg-purple-600/20 text-purple-700 dark:text-purple-300 border border-purple-500/40'
                                      : 'bg-purple-600 hover:bg-purple-700 text-white shadow-purple-500/20'
                                  }`}
                                >
                                  {isResendingAllEnviadas ? (
                                    <>
                                      <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                                      <span>
                                        {resendingAllProgress
                                          ? `Enviando (${resendingAllProgress.current}/${resendingAllProgress.total}${resendingAllProgress.instanceName ? ` • ${resendingAllProgress.instanceName}` : ''})...`
                                          : 'Enviando todos...'}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <Send className="h-3.5 w-3.5 shrink-0" />
                                      <span>Enviar Todos</span>
                                    </>
                                  )}
                                </button>
                              )}

                              {/* Atalho Selecionar Todos / Desmarcar */}
                              {colCards.length > 0 && (
                                <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
                                  <button
                                    type="button"
                                    onClick={() => selectAllCardsInStatus('Enviadas', filteredConsultas)}
                                    className="hover:text-primary transition-colors cursor-pointer flex items-center gap-1 font-medium"
                                  >
                                    {allColSelected ? (
                                      <>
                                        <CheckSquare className="h-3 w-3 text-primary" />
                                        <span>Desmarcar todos</span>
                                      </>
                                    ) : (
                                      <>
                                        <Square className="h-3 w-3" />
                                        <span>Selecionar todos</span>
                                      </>
                                    )}
                                  </button>
                                  {selectedCount > 0 && (
                                    <span className="font-semibold text-primary">
                                      {selectedCount} selecionado{selectedCount > 1 ? 's' : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Lista de Cards da Coluna com Organização Uniforme */}
                      <div className="flex-1 space-y-2.5 overflow-y-auto pr-0.5 custom-scrollbar w-full min-w-0">
                        {colCards.length === 0 ? (
                          <div className="h-36 border border-dashed border-border/70 rounded-xl flex items-center justify-center text-center p-3 text-muted-foreground text-xs">
                            Nenhum paciente nesta etapa
                          </div>
                        ) : (
                          colCards.map(card => {
                            const isConfirmed = Boolean(card.confirmadoPeloPaciente || confirmedPatientsMap?.[card.id]?.confirmadoPeloPaciente);

                            // Borda lateral sutil e limpa de acordo com a etapa do card
                            const accentBorder = 
                              card.status === 'Confirmadas' ? 'border-l-4 border-l-emerald-500 dark:border-l-emerald-400' :
                              card.status === 'Concluídas' ? 'border-l-4 border-l-teal-500 dark:border-l-teal-400' :
                              card.status === 'Remarcar' ? 'border-l-4 border-l-amber-500 dark:border-l-amber-400' :
                              card.status === 'Canceladas' ? 'border-l-4 border-l-rose-500 dark:border-l-rose-400' :
                              card.status === 'Enviadas' ? 'border-l-4 border-l-purple-500 dark:border-l-purple-400' :
                              'border-l-4 border-l-blue-500 dark:border-l-blue-400';

                            return (
                              <div
                                key={card.id}
                                draggable
                                onDragStart={e => handleDragStart(e, card.id)}
                                className={`w-full max-w-full min-w-0 box-border p-3 sm:p-3.5 rounded-2xl transition-all cursor-grab active:cursor-grabbing flex flex-col gap-2.5 relative group border bg-card border-border/80 hover:border-primary/40 shadow-xs hover:shadow-md text-foreground ${accentBorder}`}
                              >
                                {/* Selo de Confirmação do Paciente */}
                                {isConfirmed && (
                                  <div className="w-full min-w-0 flex items-center gap-1.5 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-2.5 py-1 rounded-xl border border-emerald-500/20 text-[10px] font-semibold shadow-xs">
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                    <span className="leading-tight break-words">Paciente Confirmou Presença</span>
                                  </div>
                                )}

                                {/* Selo de Solicitação de Remarcação */}
                                {!isConfirmed && card.status === 'Remarcar' && (
                                  <div className="w-full min-w-0 flex items-center gap-1.5 bg-amber-500/10 text-amber-700 dark:text-amber-300 px-2.5 py-1 rounded-xl border border-amber-500/20 text-[10px] font-semibold shadow-xs">
                                    <RefreshCw className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                                    <span className="leading-tight break-words">Solicitou Remarcação</span>
                                  </div>
                                )}

                                {/* Topo: Checkbox de Seleção + Classificação + Status Tasy + Horário */}
                                <div className="flex items-center justify-between gap-2 w-full min-w-0">
                                  <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleCardSelection(card.id);
                                      }}
                                      title={selectedCardIds.has(card.id) ? 'Desmarcar consulta' : 'Selecionar consulta para envio'}
                                      className={`h-5 w-5 rounded-md flex items-center justify-center transition-all cursor-pointer shrink-0 border ${
                                        selectedCardIds.has(card.id)
                                          ? 'bg-primary border-primary text-primary-foreground shadow-xs'
                                          : 'border-border/80 bg-background text-transparent hover:border-primary/60'
                                      }`}
                                    >
                                      <Check className={`h-3.5 w-3.5 stroke-[3] ${selectedCardIds.has(card.id) ? 'opacity-100' : 'opacity-0'}`} />
                                    </button>

                                    <span className="px-2 py-0.5 rounded-md font-semibold text-[10.5px] uppercase tracking-wide border border-border/60 bg-muted/70 text-muted-foreground break-words">
                                      {card.convenio || 'Consulta'}
                                    </span>

                                    {/* Badge oficial de status do Tasy (Aguardando, Em atendimento, Executada, Normal, Cancelada) */}
                                    {(() => {
                                      const tBadge = getTasyStatusBadge(card.statusReal);
                                      return (
                                        <span className={`px-2 py-0.5 rounded-md font-semibold text-[10px] border tracking-tight break-words ${tBadge?.badgeClass || 'bg-slate-500/10 text-slate-600 border-slate-500/20'}`}>
                                          {tBadge?.label || 'Normal'}
                                        </span>
                                      );
                                    })()}
                                  </div>

                                  {/* Horário no canto superior direito para fácil visualização */}
                                  {card.horario && (
                                    <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded border border-border/60 bg-muted/40 text-foreground">
                                      {card.horario}
                                    </span>
                                  )}
                                </div>

                                {/* Nome do Paciente */}
                                <div className="w-full min-w-0">
                                  <h4 className="text-sm sm:text-[15px] font-bold tracking-tight leading-snug break-words text-foreground group-hover:text-primary transition-colors">
                                    {card.paciente}
                                  </h4>
                                </div>

                                {/* Bloco Clínico: Médico e Especialidade */}
                                <div className="p-2.5 rounded-xl border border-border/60 bg-muted/30 space-y-1 text-xs w-full min-w-0">
                                  <div className="flex items-start gap-2 w-full min-w-0">
                                    <Stethoscope className="h-3.5 w-3.5 flex-shrink-0 mt-0.5 text-primary" />
                                    <div className="flex-1 min-w-0 space-y-0.5">
                                      <p className="font-semibold text-xs leading-snug break-words text-foreground">
                                        {card.medico}
                                      </p>
                                      <p className="text-[11px] font-medium leading-tight break-words text-muted-foreground">
                                        {card.especialidade}
                                      </p>
                                    </div>
                                  </div>
                                </div>

                                {/* Contato: Telefone do Paciente */}
                                {card.telefone && (
                                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-border/50 bg-muted/20 text-xs w-full min-w-0 text-foreground">
                                    <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                    <span className="font-medium text-[11.5px] tracking-wide break-words flex-1">
                                      {card.telefone}
                                    </span>
                                  </div>
                                )}

                                {/* Observações (quando existirem) */}
                                {card.observacoes && (
                                  <div className="w-full min-w-0">
                                    <div className="flex items-start gap-1.5 p-2 rounded-lg border border-border/50 bg-muted/40 leading-relaxed text-xs w-full min-w-0 break-words text-foreground/90">
                                      <FileText className="h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-muted-foreground/80" />
                                      <span className="flex-1 min-w-0 break-words">{card.observacoes}</span>
                                    </div>
                                  </div>
                                )}

                                {/* Rodapé com Botões de Ação */}
                                <div className="pt-1 w-full min-w-0 space-y-1.5">
                                  {/* Botão na coluna "Agendamentos": Abrir no WhatsApp */}
                                  {card.status === 'Agendamentos' && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleOpenWhatsAppChat(card);
                                      }}
                                      disabled={!card.telefone}
                                      title={
                                        card.telefone
                                          ? `Abrir conversa no WhatsApp com ${card.paciente} (${card.telefone})`
                                          : `Telefone não cadastrado no Tasy para ${card.paciente}`
                                      }
                                      className={`w-full min-w-0 flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-all active:scale-[0.98] shadow-xs text-center break-words ${
                                        card.telefone
                                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer shadow-emerald-500/20'
                                          : 'bg-muted/60 text-muted-foreground border border-border/40 opacity-70 cursor-not-allowed'
                                      }`}
                                    >
                                      <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                                      <span className="break-words">
                                        {card.telefone ? 'Abrir no WhatsApp' : 'Sem Telefone'}
                                      </span>
                                    </button>
                                  )}

                                  {/* Botão na coluna "Remarcar": Abrir conversa no WhatsApp para tratar remarcação */}
                                  {card.status === 'Remarcar' && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleOpenWhatsAppChat(card);
                                      }}
                                      disabled={!card.telefone}
                                      title={
                                        card.telefone
                                          ? `Abrir conversa no WhatsApp para remarcar consulta de ${card.paciente} (${card.telefone})`
                                          : `Telefone não cadastrado no Tasy para ${card.paciente}`
                                      }
                                      className={`w-full min-w-0 flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-all active:scale-[0.98] shadow-xs text-center break-words ${
                                        card.telefone
                                          ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 border border-amber-500/30 cursor-pointer'
                                          : 'bg-muted/60 text-muted-foreground border border-border/40 opacity-70 cursor-not-allowed'
                                      }`}
                                    >
                                      <MessageCircle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                                      <span className="break-words">
                                        {card.telefone ? 'Tratar no WhatsApp' : 'Sem Telefone'}
                                      </span>
                                    </button>
                                  )}

                                  {/* Botões nas colunas "Enviadas" e "Confirmadas": Reenviar WhatsApp e Abrir Chat */}
                                  {(card.status === 'Enviadas' || card.status === 'Confirmadas') && (
                                    <div className="flex items-center gap-1.5 w-full min-w-0">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleResendWhatsApp(card);
                                        }}
                                        disabled={resendingCardId === card.id}
                                        title={`Reenviar notificação de WhatsApp para ${card.paciente}`}
                                        className="flex-1 min-w-0 flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed text-center break-words bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                                      >
                                        {resendingCardId === card.id ? (
                                          <>
                                            <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-600 dark:text-emerald-400 shrink-0" />
                                            <span className="break-words">Reenviando...</span>
                                          </>
                                        ) : (
                                          <>
                                            <MessageCircle className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                            <span className="break-words">Reenviar WhatsApp</span>
                                          </>
                                        )}
                                      </button>

                                      {card.telefone && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleOpenWhatsAppChat(card);
                                          }}
                                          title={`Abrir conversa no WhatsApp com ${card.paciente}`}
                                          className="p-2 rounded-xl border border-border/60 bg-muted/80 hover:bg-muted text-muted-foreground hover:text-foreground transition-all active:scale-95 shrink-0 cursor-pointer"
                                        >
                                          <MessageCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                        </button>
                                      )}
                                    </div>
                                  )}

                                  {/* Status de Conclusão para a coluna EXECUTADA (Concluídas) */}
                                  {card.status === 'Concluídas' && (
                                    <div className="w-full flex items-center justify-between gap-1.5">
                                      <div className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-teal-500/10 border border-teal-500/20 text-teal-700 dark:text-teal-300 text-[11px] font-semibold text-center">
                                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
                                        <span>Consulta Finalizada</span>
                                      </div>
                                      {card.telefone && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleOpenWhatsAppChat(card);
                                          }}
                                          title={`Abrir conversa no WhatsApp com ${card.paciente}`}
                                          className="p-1.5 rounded-lg border border-border/60 bg-muted/80 hover:bg-muted text-muted-foreground hover:text-foreground transition-all active:scale-95 shrink-0 cursor-pointer"
                                        >
                                          <MessageCircle className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                                        </button>
                                      )}
                                    </div>
                                  )}

                                  {/* Aviso de Cancelamento no Tasy para a coluna Canceladas */}
                                  {card.status === 'Canceladas' && (
                                    <div className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-semibold text-center">
                                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                                      <span>Cancelado no Tasy</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── ABA ESCALAS ── */}
          {activeTab === 'escalas' && (
            <div key="tab-escalas" className="space-y-3 w-full min-w-0">
              {filteredEscalas.length === 0 ? (
                <div className="p-8 sm:p-12 text-center text-muted-foreground space-y-2 border border-dashed border-border rounded-xl">
                  <Users className="h-8 w-8 mx-auto text-muted-foreground/60" />
                  <p className="font-medium text-sm">Nenhum plantonista encontrado com os filtros aplicados.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 w-full min-w-0">
                  {filteredEscalas.map(escala => (
                    <div
                      key={escala.id}
                      className="bg-background border border-border/70 p-3.5 sm:p-4 rounded-xl shadow-xs hover:border-primary/40 transition-all flex flex-col justify-between gap-3 group w-full min-w-0"
                    >
                      <div className="space-y-2 w-full min-w-0">
                        <div className="flex items-start justify-between gap-2 w-full min-w-0">
                          <div className="min-w-0 flex-1">
                            <h3 className="font-bold text-sm text-foreground group-hover:text-primary transition-colors break-words">
                              {escala.medico}
                            </h3>
                            <p className="text-xs text-muted-foreground font-mono break-words">{escala.crm}</p>
                          </div>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border shrink-0 break-words ${
                              escala.status === 'Presencial'
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                                : escala.status === 'Sobreaviso'
                                ? 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400'
                                : escala.status === 'Ausente'
                                ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
                                : 'bg-slate-500/10 border-slate-500/30 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {escala.status}
                          </span>
                        </div>

                        <div className="space-y-1.5 text-xs text-muted-foreground w-full min-w-0">
                          <div className="flex items-center gap-1.5 w-full min-w-0">
                            <Stethoscope className="h-3.5 w-3.5 text-primary shrink-0" />
                            <span className="font-medium text-foreground break-words min-w-0 flex-1">{escala.especialidade}</span>
                          </div>
                          <div className="flex items-center gap-1.5 w-full min-w-0">
                            <Building2 className="h-3.5 w-3.5 shrink-0" />
                            <span className="break-words min-w-0 flex-1">{escala.setor}</span>
                          </div>
                          <div className="flex items-center gap-1.5 w-full min-w-0">
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            <span className="break-words min-w-0 flex-1">{escala.turno} ({escala.horario})</span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-border/50 flex items-center justify-between text-xs w-full min-w-0">
                        <div className="flex items-center gap-1.5 text-muted-foreground min-w-0 flex-1">
                          <Phone className="h-3.5 w-3.5 shrink-0" />
                          <span className="break-words truncate">{escala.contato}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Notificações Flutuantes (Toast) com transição CSS nativa e estável (previne erro PopChildMeasure) */}
        {toast && (
          <div
            key={`toast-${toast.type}-${toast.message.slice(0, 15)}`}
            className="fixed top-5 right-5 z-50 max-w-md w-[calc(100vw-2.5rem)] sm:w-full shadow-2xl rounded-2xl overflow-hidden pointer-events-auto border backdrop-blur-md transition-all duration-300 animate-in fade-in slide-in-from-top-4"
          >
            <div
              className={`p-4 flex items-start gap-3.5 ${
                toast.type === 'success'
                  ? 'bg-emerald-950/95 text-emerald-100 border-emerald-500/50 shadow-emerald-500/10'
                  : toast.type === 'error'
                  ? 'bg-rose-950/95 text-rose-100 border-rose-500/50 shadow-rose-500/10'
                  : 'bg-slate-900/95 text-slate-100 border-blue-500/50 shadow-blue-500/10'
              }`}
            >
              <div className="shrink-0 mt-0.5">
                {toast.type === 'success' && <CheckCircle2 className="h-5 w-5 text-emerald-400" />}
                {toast.type === 'error' && <AlertCircle className="h-5 w-5 text-rose-400" />}
                {toast.type === 'info' && <RefreshCw className="h-5 w-5 text-blue-400 animate-spin" />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider opacity-80">
                  {toast.type === 'success' ? 'Sincronização Concluída' : toast.type === 'error' ? 'Atenção na Sincronização' : 'Atualizando Agenda'}
                </p>
                <p className="text-sm mt-0.5 leading-relaxed break-words">{toast.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-white/60 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
                title="Fechar notificação"
              >
                <XCircle className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Modal de Diagnóstico da Resposta do n8n */}
        {debugModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm transition-opacity duration-200"
            onClick={() => setDebugModalOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-card border border-border rounded-2xl shadow-2xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200"
            >
                <div className="flex items-center justify-between p-4 border-b border-border bg-muted/20">
                  <div className="flex items-center gap-2">
                    <Activity className="h-5 w-5 text-primary" />
                    <h3 className="font-bold text-sm sm:text-base text-foreground">
                      Diagnóstico da Resposta n8n
                    </h3>
                  </div>
                  <button
                    onClick={() => setDebugModalOpen(false)}
                    className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                  >
                    <XCircle className="h-5 w-5" />
                  </button>
                </div>

                <div className="p-4 space-y-4 overflow-y-auto text-xs">
                  <div className="grid grid-cols-2 gap-2.5 p-3.5 bg-muted/40 rounded-xl border border-border/50">
                    <div>
                      <span className="text-muted-foreground font-medium">Data Consultada:</span>
                      <p className="font-semibold text-foreground text-sm">{debugData?.targetDate || selectedDate}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground font-medium">Horário da Consulta:</span>
                      <p className="font-semibold text-foreground text-sm">{debugData?.timestamp || '-'}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground font-medium">Registros Encontrados:</span>
                      <p className={`font-bold text-sm ${debugData?.count && debugData.count > 0 ? 'text-emerald-500' : 'text-amber-500'}`}>
                        {debugData?.count ?? 0} agendamento(s)
                      </p>
                    </div>
                    <div>
                      <span className="text-muted-foreground font-medium">Método HTTP:</span>
                      <p className="font-semibold text-foreground text-sm">{debugData?.method || 'POST'}</p>
                    </div>
                    <div className="col-span-2">
                      <span className="text-muted-foreground font-medium">URL do Webhook:</span>
                      <p className="font-mono text-[11px] text-foreground break-all">{debugData?.url || '-'}</p>
                    </div>
                  </div>

                  {debugData?.error && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs">
                      <strong>Aviso / Erro:</strong> {debugData.error}
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-foreground">Dados Brutos Retornados pelo n8n (JSON):</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(JSON.stringify(debugData?.raw, null, 2));
                          showToast('success', 'JSON copiado para a área de transferência!');
                        }}
                        className="text-[11px] text-primary hover:underline font-medium cursor-pointer"
                      >
                        Copiar JSON
                      </button>
                    </div>
                    <pre className="p-3 bg-muted rounded-xl text-[11px] font-mono overflow-x-auto max-h-60 border border-border/60 text-foreground">
                      {JSON.stringify(debugData?.raw, null, 2)}
                    </pre>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-border">
                    <button
                      type="button"
                      onClick={() => {
                        setConsultas(INITIAL_CONSULTAS);
                        setUsingMock(true);
                        setDebugModalOpen(false);
                        showToast('info', 'Dados de demonstração (mock) restaurados.');
                      }}
                      className="px-3 py-1.5 rounded-xl border border-border text-muted-foreground hover:text-foreground text-xs font-medium cursor-pointer"
                    >
                      Restaurar Mock de Exemplo
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleSyncWebhook();
                        setDebugModalOpen(false);
                      }}
                      className="px-4 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 cursor-pointer"
                    >
                      Consultar Novamente
                    </button>
                  </div>
                </div>
            </div>
          </div>
        )}
      </div>
  );
}
