// src/config/internatoProcessualConfig.ts
// Fonte única de verdade para especialidades, períodos, clínicas, grupos e rubricas
// da Avaliação Cognitiva Processual (baseada nos modelos oficiais HSC / UniCerrado).

export type NivelAvaliacao = 'ruim' | 'regular' | 'otimo';

export interface OpcaoItemProcessual {
  nivel: NivelAvaliacao;
  label: string;
  pontos: number;
  descricao: string;
}

export interface ItemProcessual {
  key: string;
  ordem: number;
  titulo: string;
  subtitulo?: string;
  opcoes: OpcaoItemProcessual[];
}

export interface EspecialidadeProcessualConfig {
  /** Chave única do modelo */
  modeloKey: string;
  /** Nome padronizado salvo em internato_professores.especialidade */
  especialidade: string;
  /** Nome exibido nos seletores e títulos */
  label: string;
  /** Número do período da turma ('10' | '11' | '12') */
  periodoNumero: '10' | '11' | '12';
  /** Descrição legível do período */
  periodoLabel: string;
  /** Slug da clínica salvo em internato_notas.clinica */
  clinicaId: string;
  /** Nome legível da clínica */
  clinicaNome: string;
  /** Grupo da clínica em internato_turma_alunos.grupo ('A' ou 'B') */
  turmaClinicaGrupo: 'A' | 'B';
  /** Subgrupos (grupos dentro da especialidade) */
  subgrupos: string[];
  /** Cenários previstos na ficha oficial */
  cenarios: string[];
  /** Valor de Ótimo exibido na legenda */
  valorOtimo: number;
  /** Itens de avaliação (soma máxima sempre = 30,0 pontos) */
  itens: ItemProcessual[];
}

// ── Rubrica Modelo 1: 8 itens — Escala fixa 0 / 2,0 / 4,8 (Teto do dia = 30,0) ──
// Aplicado em: G.O. e Cirurgia Geral
const ITENS_MODELO_8_48: ItemProcessual[] = [
  {
    key: 'pontualidade',
    ordem: 1,
    titulo: 'Pontualidade',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Chegou atrasado na atividade.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Chegou com pequeno atraso pontual ou justificou previamente.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 4.8, descricao: 'Não se atrasou na chegada à atividade.' },
    ],
  },
  {
    key: 'apresentacao',
    ordem: 2,
    titulo: 'Apresentação e vestuário',
    subtitulo: 'Higiene pessoal, cabelos presos durante exame, calçado fechado, jaleco, crachá e material de uso pessoal',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Apresentou-se de forma inadequada.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Apresentação parcialmente adequada ou faltou algum item/material de uso pessoal.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 4.8, descricao: 'Apresentação e vestuário adequados (não portava adornos nem celular).' },
    ],
  },
  {
    key: 'relacionamento_equipe',
    ordem: 3,
    titulo: 'Relacionamento com a equipe de cenário',
    subtitulo: 'Preceptores, colegas e equipe de saúde',
    opcoes: [
      {
        nivel: 'ruim',
        label: 'Ruim',
        pontos: 0,
        descricao: 'Não conseguiu se relacionar bem com os membros da equipe, não reconhecendo o trabalho em equipe e/ou aglomerou nos corredores ou participou de conversas fora do contexto preceptor-aluno.',
      },
      {
        nivel: 'regular',
        label: 'Regular',
        pontos: 2.0,
        descricao: 'Relacionou-se de forma parcialmente adequada com a equipe, necessitando de orientação pontual quanto à postura ou normas do setor.',
      },
      {
        nivel: 'otimo',
        label: 'Ótimo',
        pontos: 4.8,
        descricao: 'Facilidade em estabelecer contatos com os membros da equipe, valorizando cada membro. Permaneceu no local determinado pelo preceptor mantendo comportamento adequado às normas sanitárias e do setor.',
      },
    ],
  },
  {
    key: 'relacionamento_paciente',
    ordem: 4,
    titulo: 'Relacionamento médico-paciente',
    subtitulo: 'Acolhimento e humanização',
    opcoes: [
      {
        nivel: 'ruim',
        label: 'Ruim',
        pontos: 0,
        descricao: 'Apresentou acentuada dificuldade em estabelecer um relacionamento caracterizado por empatia, respeito e solidariedade.',
      },
      {
        nivel: 'regular',
        label: 'Regular',
        pontos: 2.0,
        descricao: 'Relacionamento cordial, porém ainda em desenvolvimento quanto à empatia, acolhimento ou comunicação.',
      },
      {
        nivel: 'otimo',
        label: 'Ótimo',
        pontos: 4.8,
        descricao: 'Apresentou facilidade e criatividade em estabelecer contatos com a população usuária do serviço.',
      },
    ],
  },
  {
    key: 'registros',
    ordem: 5,
    titulo: 'Registros em prontuários, prescrição e preenchimento de formulários e fichas',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Não registrou e/ou não preencheu de forma adequada.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Registrou de forma parcialmente adequada ou precisou de auxílio para preenchimento de formulários ou receitas.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 4.8, descricao: 'Registrou em prontuário de forma completa e concisa. Preencheu corretamente formulários, guias e receitas.' },
    ],
  },
  {
    key: 'interesse',
    ordem: 6,
    titulo: 'Interesse e participação',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Não se interessou pelas atividades, não participando de forma efetiva ou fez uso de celular durante as atividades.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Participou das atividades de forma parcial ou necessitou de estímulo para maior engajamento.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 4.8, descricao: 'Foi interessado por todas as atividades, participando efetivamente de todas. Não fez uso de celular.' },
    ],
  },
  {
    key: 'iniciativa',
    ordem: 7,
    titulo: 'Iniciativa',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Não apresentou capacidade para sugerir alternativas adequadas frente ao problema ou situação.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Apresentou alguma dificuldade para sugerir novas alternativas frente ao problema ou situação.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 4.8, descricao: 'Apresentou facilidade para sugerir novas alternativas frente ao problema ou situação.' },
    ],
  },
  {
    key: 'conhecimento',
    ordem: 8,
    titulo: 'Aquisição de Conhecimento cognitivo, afetivo e psicomotor',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Encontrou dificuldade para aplicar o conhecimento teórico nas atividades práticas — não demonstrou ter buscado conhecimento teórico.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Busca de conhecimento teórico de forma superficial.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 4.8, descricao: 'Aplicou adequadamente o conhecimento teórico nas atividades práticas — demonstrando busca por conhecimento baseado em evidência.' },
    ],
  },
];

// ── Rubrica Modelo 2: 8 itens — Escala fixa 0 / 2,0 / 5,5 (Teto do dia = 30,0) ──
// Aplicado em: Clínica Médica, Pediatria e Saúde Mental
const ITENS_MODELO_8_55: ItemProcessual[] = [
  {
    key: 'pontualidade',
    ordem: 1,
    titulo: 'Pontualidade',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Chegou atrasado na atividade.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Chegou com pequeno atraso pontual ou justificou previamente.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 5.5, descricao: 'Não se atrasou na chegada à atividade.' },
    ],
  },
  {
    key: 'apresentacao',
    ordem: 2,
    titulo: 'Apresentação e vestuário',
    subtitulo: 'Higiene pessoal, cabelos presos durante exame, calçado fechado, jaleco, crachá e material de uso pessoal',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Apresentou-se de forma inadequada ou sem portar material de uso pessoal.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Apresentação parcialmente adequada ou faltou algum item/material de uso pessoal.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 5.5, descricao: 'Apresentação e vestuário adequados e portando material de uso pessoal.' },
    ],
  },
  {
    key: 'relacionamento_equipe',
    ordem: 3,
    titulo: 'Relacionamento com a equipe de cenário',
    subtitulo: 'Preceptores, colegas e equipe de saúde',
    opcoes: [
      {
        nivel: 'ruim',
        label: 'Ruim',
        pontos: 0,
        descricao: 'Não conseguiu se relacionar bem com os membros da equipe, não reconhecendo o trabalho em equipe como parte do processo de atenção à saúde.',
      },
      {
        nivel: 'regular',
        label: 'Regular',
        pontos: 2.0,
        descricao: 'Relacionou-se de forma parcialmente adequada com a equipe, ainda desenvolvendo integração no trabalho em equipe.',
      },
      {
        nivel: 'otimo',
        label: 'Ótimo',
        pontos: 5.5,
        descricao: 'Apresentou facilidade em estabelecer contatos com os membros da equipe, valorizando adequadamente cada membro no processo de atenção à saúde.',
      },
    ],
  },
  {
    key: 'relacionamento_paciente',
    ordem: 4,
    titulo: 'Relacionamento médico-paciente',
    subtitulo: 'Acolhimento e humanização',
    opcoes: [
      {
        nivel: 'ruim',
        label: 'Ruim',
        pontos: 0,
        descricao: 'Apresentou acentuada dificuldade em estabelecer um relacionamento caracterizado por empatia, respeito e solidariedade.',
      },
      {
        nivel: 'regular',
        label: 'Regular',
        pontos: 2.0,
        descricao: 'Relacionamento cordial, porém ainda em desenvolvimento quanto à empatia, acolhimento ou comunicação.',
      },
      {
        nivel: 'otimo',
        label: 'Ótimo',
        pontos: 5.5,
        descricao: 'Apresentou facilidade e criatividade em estabelecer contatos com a população usuária do serviço.',
      },
    ],
  },
  {
    key: 'registros',
    ordem: 5,
    titulo: 'Registros em prontuários, prescrição e preenchimento de formulários e fichas',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Não registrou e/ou não preencheu de forma adequada.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Registrou de forma parcialmente adequada ou precisou de auxílio para preenchimento de formulários ou receitas.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 5.5, descricao: 'Registrou em prontuário de forma completa e concisa. Preencheu corretamente formulários, guias e receitas.' },
    ],
  },
  {
    key: 'interesse',
    ordem: 6,
    titulo: 'Interesse e participação',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Não se interessou pelas atividades, não participando de forma efetiva ou fez uso de celular durante as atividades.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Participou das atividades de forma parcial ou necessitou de estímulo para maior engajamento.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 5.5, descricao: 'Foi interessado por todas as atividades, participando efetivamente de todas. Não fez uso de celular.' },
    ],
  },
  {
    key: 'iniciativa',
    ordem: 7,
    titulo: 'Iniciativa',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Não apresentou capacidade para sugerir alternativas adequadas frente ao problema ou situação.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Apresentou alguma dificuldade para sugerir novas alternativas frente ao problema ou situação.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 5.5, descricao: 'Apresentou facilidade para sugerir novas alternativas frente ao problema ou situação.' },
    ],
  },
  {
    key: 'conhecimento',
    ordem: 8,
    titulo: 'Aquisição de Conhecimento cognitivo, afetivo e psicomotor',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Encontrou dificuldade para aplicar o conhecimento teórico nas atividades práticas — não demonstrou ter buscado conhecimento teórico.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Busca de conhecimento teórico de forma superficial.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 5.5, descricao: 'Aplicou adequadamente o conhecimento teórico nas atividades práticas — demonstrando busca por conhecimento baseado em evidência.' },
    ],
  },
];

// ── Rubrica Modelo 3: 7 itens — Escala fixa 0 / 2,0 / 6,0 (Teto do dia = 30,0) ──
// Aplicado em: Anestesiologia, Ortopedia Conservadora e Urgência e Emergência (12º Período)
const ITENS_MODELO_7_60: ItemProcessual[] = [
  {
    key: 'pontualidade',
    ordem: 1,
    titulo: 'Pontualidade',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Chegou atrasado na atividade.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Chegou com pequeno atraso pontual ou justificou previamente.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 6.0, descricao: 'Não se atrasou na chegada à atividade.' },
    ],
  },
  {
    key: 'apresentacao',
    ordem: 2,
    titulo: 'Apresentação e vestuário',
    subtitulo: 'Higiene pessoal, cabelos presos, calçado fechado e crachá. Não utilizava adornos nem trazia celular',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Apresentou-se de forma inadequada.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Apresentação parcialmente adequada ou faltou algum item exigido pelo setor.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 6.0, descricao: 'Apresentação e vestuário adequados (não portava adornos nem celular).' },
    ],
  },
  {
    key: 'relacionamento_equipe',
    ordem: 3,
    titulo: 'Relacionamento com a equipe de cenário',
    subtitulo: 'Preceptores, colegas e equipe do cenário; comportamento em relação às regras sanitárias e do setor',
    opcoes: [
      {
        nivel: 'ruim',
        label: 'Ruim',
        pontos: 0,
        descricao: 'Não conseguiu se relacionar bem com os membros da equipe, não reconhecendo o trabalho em equipe e/ou aglomerou nos corredores ou participou de conversas fora do contexto preceptor-aluno.',
      },
      {
        nivel: 'regular',
        label: 'Regular',
        pontos: 2.0,
        descricao: 'Relacionou-se de forma parcialmente adequada com a equipe, necessitando de orientação pontual quanto à postura ou normas do setor.',
      },
      {
        nivel: 'otimo',
        label: 'Ótimo',
        pontos: 6.0,
        descricao: 'Facilidade em estabelecer contatos com os membros da equipe, valorizando cada membro. Permaneceu no local determinado pelo preceptor mantendo comportamento adequado às normas sanitárias e do setor.',
      },
    ],
  },
  {
    key: 'registros',
    ordem: 4,
    titulo: 'Registros em prontuários, prescrição e preenchimento de formulários e fichas',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Não registrou e/ou não preencheu as fichas de forma adequada.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Registrou de forma parcialmente adequada ou precisou de auxílio para preenchimento de formulários, guias ou receitas.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 6.0, descricao: 'Registrou em prontuário de forma completa e concisa. Preencheu corretamente formulários, guias e/ou receitas.' },
    ],
  },
  {
    key: 'interesse',
    ordem: 5,
    titulo: 'Interesse e participação',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Não se interessou pelas atividades, não participando de forma efetiva e/ou fez uso de celular durante as atividades.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Participou das atividades de forma parcial ou necessitou de estímulo para maior engajamento.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 6.0, descricao: 'Foi interessado por todas as atividades, participando efetivamente de todas. Não fez uso de celular.' },
    ],
  },
  {
    key: 'iniciativa',
    ordem: 6,
    titulo: 'Iniciativa',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Não apresentou capacidade para sugerir alternativas adequadas frente ao problema ou situação.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Apresentou alguma dificuldade para sugerir novas alternativas frente ao problema ou situação.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 6.0, descricao: 'Apresentou facilidade para sugerir novas alternativas frente ao problema ou situação.' },
    ],
  },
  {
    key: 'conhecimento',
    ordem: 7,
    titulo: 'Conhecimento cognitivo, afetivo e psicomotor',
    opcoes: [
      { nivel: 'ruim', label: 'Ruim', pontos: 0, descricao: 'Encontrou dificuldade para aplicar o conhecimento teórico nas atividades práticas — não demonstrou ter buscado conhecimento teórico.' },
      { nivel: 'regular', label: 'Regular', pontos: 2.0, descricao: 'Busca de conhecimento teórico de forma superficial.' },
      { nivel: 'otimo', label: 'Ótimo', pontos: 6.0, descricao: 'Aplicou adequadamente o conhecimento teórico nas atividades práticas — demonstrando busca por conhecimento baseado em evidência.' },
    ],
  },
];

// ── Catálogo oficial de Especialidades do Internato ─────────────────────────
export const ESPECIALIDADES_PROCESSUAL: EspecialidadeProcessualConfig[] = [
  {
    modeloKey: 'go',
    especialidade: 'Ginecologia e Obstetrícia (G.O.)',
    label: 'Ginecologia e Obstetrícia (G.O.)',
    periodoNumero: '10',
    periodoLabel: '10º Período',
    clinicaId: 'GO',
    clinicaNome: 'Ginecologia e Obstetrícia (G.O.)',
    turmaClinicaGrupo: 'A',
    subgrupos: ['A', 'B', 'C', 'D'],
    cenarios: ['Enfermaria', 'Centro Cirúrgico', 'Ambulatório', 'CPN/PA'],
    valorOtimo: 4.8,
    itens: ITENS_MODELO_8_48,
  },
  {
    modeloKey: 'pediatria',
    especialidade: 'Pediatria',
    label: 'Pediatria',
    periodoNumero: '10',
    periodoLabel: '10º Período',
    clinicaId: 'Pediatria',
    clinicaNome: 'Pediatria',
    turmaClinicaGrupo: 'B',
    subgrupos: ['A', 'B', 'C', 'D', 'E'],
    cenarios: ['Enfermaria', 'Alojamento Conjunto', 'Ambulatório'],
    valorOtimo: 5.5,
    itens: ITENS_MODELO_8_55,
  },
  {
    modeloKey: 'clinica_medica',
    especialidade: 'Clínica Médica',
    label: 'Clínica Médica',
    periodoNumero: '11',
    periodoLabel: '11º Período',
    clinicaId: 'Clinica Medica',
    clinicaNome: 'Clínica Médica',
    turmaClinicaGrupo: 'A',
    subgrupos: ['A', 'B', 'C', 'D', 'E'],
    cenarios: ['Enfermaria', 'Ambulatório'],
    valorOtimo: 5.5,
    itens: ITENS_MODELO_8_55,
  },
  {
    modeloKey: 'cirurgia',
    especialidade: 'Cirurgia Geral',
    label: 'Cirurgia Geral',
    periodoNumero: '11',
    periodoLabel: '11º Período',
    clinicaId: 'Clinica Cirurgica',
    clinicaNome: 'Clínica Cirúrgica',
    turmaClinicaGrupo: 'B',
    subgrupos: ['A', 'B', 'C', 'D', 'E'],
    cenarios: ['Enfermaria', 'Centro Cirúrgico', 'Ambulatório'],
    valorOtimo: 4.8,
    itens: ITENS_MODELO_8_48,
  },
  {
    modeloKey: 'anestesiologia',
    especialidade: 'Anestesiologia',
    label: 'Anestesiologia (12º Período)',
    periodoNumero: '12',
    periodoLabel: '12º Período',
    clinicaId: 'Urgencia Emergencia',
    clinicaNome: 'Urgência e Emergência',
    turmaClinicaGrupo: 'B',
    subgrupos: ['A', 'B', 'C', 'D'],
    cenarios: ['Centro Cirúrgico'],
    valorOtimo: 6.0,
    itens: ITENS_MODELO_7_60,
  },
  {
    modeloKey: 'ortopedia_conservadora',
    especialidade: 'Ortopedia Conservadora',
    label: 'Ortopedia Conservadora (12º Período)',
    periodoNumero: '12',
    periodoLabel: '12º Período',
    clinicaId: 'Urgencia Emergencia',
    clinicaNome: 'Urgência e Emergência',
    turmaClinicaGrupo: 'B',
    subgrupos: ['A', 'B', 'C', 'D'],
    cenarios: ['Pronto Atendimento'],
    valorOtimo: 6.0,
    itens: ITENS_MODELO_7_60,
  },
  {
    modeloKey: 'urgencia_emergencia',
    especialidade: 'Urgência e Emergência',
    label: 'Urgência e Emergência (12º Período)',
    periodoNumero: '12',
    periodoLabel: '12º Período',
    clinicaId: 'Urgencia Emergencia',
    clinicaNome: 'Urgência e Emergência',
    turmaClinicaGrupo: 'B',
    subgrupos: ['A', 'B', 'C', 'D'],
    cenarios: ['Pronto Atendimento'],
    valorOtimo: 6.0,
    itens: ITENS_MODELO_7_60,
  },
  {
    modeloKey: 'saude_mental',
    especialidade: 'Saúde Mental',
    label: 'Saúde Mental (12º Período)',
    periodoNumero: '12',
    periodoLabel: '12º Período',
    clinicaId: 'Saude Mental',
    clinicaNome: 'Saúde Mental',
    turmaClinicaGrupo: 'A',
    subgrupos: ['A', 'B', 'C', 'D'],
    cenarios: ['Enfermaria', 'Ambulatório'],
    valorOtimo: 5.5,
    itens: ITENS_MODELO_8_55,
  },
];

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Resolve o modelo de avaliação processual a partir da string de especialidade
 * cadastrada em internato_professores (aceita valores padronizados e aliases comuns).
 */
export function resolveEspecialidadeProcessual(
  especialidade?: string | null
): EspecialidadeProcessualConfig | null {
  if (!especialidade) return null;
  const norm = normalizeText(especialidade);

  // Match exato por nome padronizado ou modeloKey
  const exact = ESPECIALIDADES_PROCESSUAL.find(
    (e) => normalizeText(e.especialidade) === norm || e.modeloKey === norm
  );
  if (exact) return exact;

  // Aliases flexíveis para cadastros existentes
  if (norm.includes('gineco') || norm.includes('obstet') || norm === 'go' || norm === 'g.o.' || norm === 'g.o') {
    return ESPECIALIDADES_PROCESSUAL.find((e) => e.modeloKey === 'go') || null;
  }
  if (norm.includes('pediatr')) {
    return ESPECIALIDADES_PROCESSUAL.find((e) => e.modeloKey === 'pediatria') || null;
  }
  if (norm.includes('cirurg')) {
    return ESPECIALIDADES_PROCESSUAL.find((e) => e.modeloKey === 'cirurgia') || null;
  }
  if (norm.includes('clinica medica') || norm.includes('clínica médica') || norm === 'clinica' || norm === 'cm') {
    return ESPECIALIDADES_PROCESSUAL.find((e) => e.modeloKey === 'clinica_medica') || null;
  }
  if (norm.includes('anestes')) {
    return ESPECIALIDADES_PROCESSUAL.find((e) => e.modeloKey === 'anestesiologia') || null;
  }
  if (norm.includes('ortoped')) {
    return ESPECIALIDADES_PROCESSUAL.find((e) => e.modeloKey === 'ortopedia_conservadora') || null;
  }
  if (norm.includes('urgenc') || norm.includes('emergenc') || norm.includes('pronto atendimento')) {
    return ESPECIALIDADES_PROCESSUAL.find((e) => e.modeloKey === 'urgencia_emergencia') || null;
  }
  if (norm.includes('mental') || norm.includes('psiquiat')) {
    return ESPECIALIDADES_PROCESSUAL.find((e) => e.modeloKey === 'saude_mental') || null;
  }

  return null;
}

export const PONTUACAO_MAXIMA_PROCESSUAL = 30;
export const PONTUACAO_MEDIA_PROCESSUAL = 18; // 60% de 30 pontos
