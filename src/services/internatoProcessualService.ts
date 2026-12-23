// src/services/internatoProcessualService.ts
// Serviço de dados para o módulo de Avaliação Cognitiva Processual do Internato

import { supabase } from '../lib/supabase';
import { NivelAvaliacao } from '../config/internatoProcessualConfig';

export interface ProfessorVinculado {
  id: string;
  nome: string;
  email: string | null;
  especialidade: string | null;
  user_id: string | null;
}

export interface TurmaProcessual {
  id: string;
  nome: string;
  periodo: string;
  ativa: boolean;
}

export interface AlunoProcessual {
  id: string;
  nome: string;
  matricula: string | null;
  email: string | null;
  grupo: string | null; // 'A' ou 'B' (clínica/rodízio)
  subgrupo: string | null; // 'A'..'E' (grupo dentro da especialidade)
}

export interface ItemAvaliadoPayload {
  key: string;
  ordem: number;
  titulo: string;
  nivel: NivelAvaliacao;
  pontos: number;
}

export interface AvaliacaoProcessual {
  id: string;
  turma_id: string;
  aluno_id: string;
  professor_id: string | null;
  avaliador_user_id: string;
  avaliador_nome: string;
  clinica: string;
  especialidade: string;
  modelo_key: string;
  cenario: string | null;
  data_avaliacao: string;
  itens: ItemAvaliadoPayload[];
  nota_total: number;
  observacao: string | null;
  created_at: string;
  updated_at: string;
}

export interface SalvarAvaliacaoInput {
  turma_id: string;
  aluno_id: string;
  professor_id: string | null;
  avaliador_user_id: string;
  avaliador_nome: string;
  clinica: string;
  especialidade: string;
  modelo_key: string;
  cenario: string | null;
  data_avaliacao: string;
  itens: ItemAvaliadoPayload[];
  nota_total: number;
  observacao: string | null;
}

/**
 * Busca o registro do professor vinculado ao usuário logado.
 * Tenta primeiro por user_id; caso ainda não vinculado explicitamente, tenta por e-mail.
 */
export async function fetchProfessorLogado(
  userId: string,
  email?: string | null
): Promise<ProfessorVinculado | null> {
  const { data: byUserId, error: errByUser } = await supabase
    .from('internato_professores')
    .select('id, nome, email, especialidade, user_id')
    .eq('user_id', userId)
    .maybeSingle();

  if (errByUser && !errByUser.message?.includes('user_id')) {
    throw new Error(errByUser.message);
  }
  if (byUserId) {
    return byUserId as ProfessorVinculado;
  }

  if (email && email.trim() !== '') {
    const { data: byEmail, error: errByEmail } = await supabase
      .from('internato_professores')
      .select('id, nome, email, especialidade, user_id')
      .ilike('email', email.trim())
      .limit(1)
      .maybeSingle();

    if (errByEmail) {
      throw new Error(errByEmail.message);
    }
    if (byEmail) {
      return byEmail as ProfessorVinculado;
    }
  }

  return null;
}

export async function fetchTurmasAtivasProcessual(): Promise<TurmaProcessual[]> {
  const { data, error } = await supabase
    .from('internato_turmas')
    .select('id, nome, periodo, ativa')
    .eq('ativa', true)
    .order('nome', { ascending: true });

  if (error) throw new Error(error.message);
  return (data as TurmaProcessual[]) || [];
}

export async function fetchAlunosTurmaProcessual(
  turmaId: string,
  turmaClinicaGrupo: 'A' | 'B'
): Promise<AlunoProcessual[]> {
  const { data, error } = await supabase
    .from('internato_turma_alunos')
    .select(`
      aluno_id,
      grupo,
      subgrupo,
      internato_alunos (id, nome, matricula, email)
    `)
    .eq('turma_id', turmaId)
    .eq('grupo', turmaClinicaGrupo);

  if (error) throw new Error(error.message);

  const alunos = (data || [])
    .map((row: any) => {
      if (!row.internato_alunos) return null;
      return {
        id: row.internato_alunos.id,
        nome: row.internato_alunos.nome,
        matricula: row.internato_alunos.matricula,
        email: row.internato_alunos.email,
        grupo: row.grupo ?? null,
        subgrupo: row.subgrupo ?? null,
      } as AlunoProcessual;
    })
    .filter((a): a is AlunoProcessual => a !== null);

  alunos.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return alunos;
}

export async function fetchAvaliacoesTurmaClinica(
  turmaId: string,
  clinicaId: string
): Promise<AvaliacaoProcessual[]> {
  const { data, error } = await supabase
    .from('internato_processual_avaliacoes')
    .select('*')
    .eq('turma_id', turmaId)
    .eq('clinica', clinicaId)
    .order('data_avaliacao', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);

  return ((data || []) as any[]).map((row) => ({
    ...row,
    nota_total: Number(row.nota_total),
    itens: Array.isArray(row.itens) ? row.itens : [],
  }));
}

export async function salvarAvaliacaoProcessual(
  payload: SalvarAvaliacaoInput
): Promise<AvaliacaoProcessual> {
  const { data, error } = await supabase
    .from('internato_processual_avaliacoes')
    .upsert(payload, {
      onConflict: 'turma_id,aluno_id,clinica,especialidade,avaliador_user_id,data_avaliacao',
    })
    .select()
    .single();

  if (error) throw new Error(error.message);

  return {
    ...(data as any),
    nota_total: Number((data as any).nota_total),
    itens: Array.isArray((data as any).itens) ? (data as any).itens : [],
  };
}

export async function excluirAvaliacaoProcessual(id: string): Promise<void> {
  const { error } = await supabase
    .from('internato_processual_avaliacoes')
    .delete()
    .eq('id', id);

  if (error) throw new Error(error.message);
}
