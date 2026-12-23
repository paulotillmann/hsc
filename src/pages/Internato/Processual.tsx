// src/pages/Internato/Processual.tsx
// Módulo de Avaliação Cognitiva Processual dos alunos do Internato pelos médicos preceptores

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ClipboardCheck, Calendar, Users, Award, Save, RefreshCw,
  CheckCircle2, XCircle, AlertTriangle, Info, Trash2, Edit2,
  ChevronDown, ChevronUp, Stethoscope, UserCheck, BookOpen,
  RotateCcw, BarChart3, Search
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { supabase } from '../../lib/supabase';
import {
  ESPECIALIDADES_PROCESSUAL,
  EspecialidadeProcessualConfig,
  NivelAvaliacao,
  PONTUACAO_MAXIMA_PROCESSUAL,
  PONTUACAO_MEDIA_PROCESSUAL,
  resolveEspecialidadeProcessual,
} from '../../config/internatoProcessualConfig';
import {
  AlunoProcessual,
  AvaliacaoProcessual,
  ItemAvaliadoPayload,
  ProfessorVinculado,
  TurmaProcessual,
  excluirAvaliacaoProcessual,
  fetchAlunosTurmaProcessual,
  fetchAvaliacoesTurmaClinica,
  fetchProfessorLogado,
  fetchTurmasAtivasProcessual,
  salvarAvaliacaoProcessual,
} from '../../services/internatoProcessualService';

function formatScore(value: number): string {
  return value.toFixed(1).replace('.', ',');
}

function formatDateBR(dateStr: string): string {
  if (!dateStr) return '-';
  const [y, m, d] = dateStr.split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const Processual: React.FC = () => {
  const { user, profile, isAdmin } = useAuth();
  const { canAccess } = usePermissions();

  const canSwitchEspecialidade = isAdmin || canAccess('internato-secretaria');

  // Estados de inicialização / professor
  const [initializing, setInitializing] = useState(true);
  const [professor, setProfessor] = useState<ProfessorVinculado | null>(null);
  const [especialidadeOverrideKey, setEspecialidadeOverrideKey] = useState<string>('');
  const [turmasAtivas, setTurmasAtivas] = useState<TurmaProcessual[]>([]);

  // Estados de seleção
  const [selectedTurmaId, setSelectedTurmaId] = useState<string>('');
  const [selectedSubgrupo, setSelectedSubgrupo] = useState<string>('');
  const [selectedAlunoId, setSelectedAlunoId] = useState<string>('');
  const [dataAvaliacao, setDataAvaliacao] = useState<string>(getTodayISO);
  const [cenario, setCenario] = useState<string>('');
  const [observacao, setObservacao] = useState<string>('');

  // Estados de dados carregados da turma
  const [loadingTurmaData, setLoadingTurmaData] = useState(false);
  const [alunos, setAlunos] = useState<AlunoProcessual[]>([]);
  const [avaliacoes, setAvaliacoes] = useState<AvaliacaoProcessual[]>([]);

  // Respostas do formulário atual: itemKey -> NivelAvaliacao
  const [respostas, setRespostas] = useState<Record<string, NivelAvaliacao>>({});
  const [mostrarCriteriosCompletos, setMostrarCriteriosCompletos] = useState(false);
  const [expandedAvaliacaoId, setExpandedAvaliacaoId] = useState<string | null>(null);

  // Navegação e UI
  const [activeSubTab, setActiveSubTab] = useState<'avaliar' | 'resumo'>('avaliar');
  const [searchResumo, setSearchResumo] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  // ── 1. Carrega vínculo do médico + turmas ativas ───────────────────────────
  useEffect(() => {
    let active = true;
    const init = async () => {
      if (!user?.id) return;
      setInitializing(true);
      try {
        const [profData, turmasData] = await Promise.all([
          fetchProfessorLogado(user.id, profile?.email || user.email),
          fetchTurmasAtivasProcessual(),
        ]);

        if (!active) return;
        setProfessor(profData);
        setTurmasAtivas(turmasData);

        const resolvedFromProf = resolveEspecialidadeProcessual(profData?.especialidade);
        if (resolvedFromProf) {
          setEspecialidadeOverrideKey(resolvedFromProf.modeloKey);
        } else if (canSwitchEspecialidade) {
          setEspecialidadeOverrideKey(ESPECIALIDADES_PROCESSUAL[0].modeloKey);
        }
      } catch (err: any) {
        if (active) showToast(err.message || 'Erro ao carregar dados iniciais do Processual.', 'error');
      } finally {
        if (active) setInitializing(false);
      }
    };

    init();
    return () => {
      active = false;
    };
  }, [user?.id, user?.email, profile?.email, canSwitchEspecialidade, showToast]);

  // ── 2. Resolve especialidade ativa ─────────────────────────────────────────
  const especialidadeAtiva: EspecialidadeProcessualConfig | null = useMemo(() => {
    if (canSwitchEspecialidade && especialidadeOverrideKey) {
      return ESPECIALIDADES_PROCESSUAL.find((e) => e.modeloKey === especialidadeOverrideKey) || null;
    }
    return resolveEspecialidadeProcessual(professor?.especialidade);
  }, [canSwitchEspecialidade, especialidadeOverrideKey, professor?.especialidade]);

  // ── 3. Filtra turmas compatíveis com o período da especialidade ────────────
  const turmasCompativeis = useMemo(() => {
    if (!especialidadeAtiva) return [];
    return turmasAtivas.filter((t) => (t.periodo || '').includes(especialidadeAtiva.periodoNumero));
  }, [turmasAtivas, especialidadeAtiva]);

  // Auto-seleciona turma quando a especialidade muda
  useEffect(() => {
    if (!especialidadeAtiva) {
      setSelectedTurmaId('');
      return;
    }
    const stillValid = turmasCompativeis.some((t) => t.id === selectedTurmaId);
    if (!stillValid) {
      setSelectedTurmaId(turmasCompativeis.length === 1 ? turmasCompativeis[0].id : '');
    }
    setSelectedSubgrupo('');
    setSelectedAlunoId('');
    setRespostas({});
    setObservacao('');
    setCenario(especialidadeAtiva.cenarios.length === 1 ? especialidadeAtiva.cenarios[0] : '');
  }, [especialidadeAtiva?.modeloKey, turmasCompativeis.length]);

  // ── 4. Carrega alunos da clínica e avaliações existentes da turma ──────────
  const loadTurmaData = useCallback(async () => {
    if (!selectedTurmaId || !especialidadeAtiva) {
      setAlunos([]);
      setAvaliacoes([]);
      return;
    }

    setLoadingTurmaData(true);
    try {
      const [alunosData, avaliacoesData] = await Promise.all([
        fetchAlunosTurmaProcessual(selectedTurmaId, especialidadeAtiva.turmaClinicaGrupo),
        fetchAvaliacoesTurmaClinica(selectedTurmaId, especialidadeAtiva.clinicaId),
      ]);
      setAlunos(alunosData);
      setAvaliacoes(avaliacoesData);
    } catch (err: any) {
      showToast(err.message || 'Erro ao carregar alunos e avaliações da turma.', 'error');
    } finally {
      setLoadingTurmaData(false);
    }
  }, [selectedTurmaId, especialidadeAtiva, showToast]);

  useEffect(() => {
    loadTurmaData();
  }, [loadTurmaData]);

  // Realtime para refletir lançamentos simultâneos de outros médicos da mesma clínica
  useEffect(() => {
    if (!selectedTurmaId) return;
    const channel = supabase
      .channel(`internato_processual_${selectedTurmaId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'internato_processual_avaliacoes',
          filter: `turma_id=eq.${selectedTurmaId}`,
        },
        () => {
          loadTurmaData();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedTurmaId, loadTurmaData]);

  // ── 5. Mapas derivados: estatísticas por aluno e grupos disponíveis ────────
  const statsPorAluno = useMemo(() => {
    const map: Record<
      string,
      {
        count: number;
        media: number;
        avaliadores: string[];
        ultimaData: string | null;
        avaliacoes: AvaliacaoProcessual[];
      }
    > = {};

    avaliacoes.forEach((av) => {
      if (!map[av.aluno_id]) {
        map[av.aluno_id] = {
          count: 0,
          media: 0,
          avaliadores: [],
          ultimaData: null,
          avaliacoes: [],
        };
      }
      const entry = map[av.aluno_id];
      entry.avaliacoes.push(av);
      entry.count += 1;
      if (av.avaliador_nome && !entry.avaliadores.includes(av.avaliador_nome)) {
        entry.avaliadores.push(av.avaliador_nome);
      }
      if (!entry.ultimaData || av.data_avaliacao > entry.ultimaData) {
        entry.ultimaData = av.data_avaliacao;
      }
    });

    Object.values(map).forEach((entry) => {
      const soma = entry.avaliacoes.reduce((acc, item) => acc + Number(item.nota_total || 0), 0);
      entry.media = entry.count > 0 ? Number((soma / entry.count).toFixed(2)) : 0;
    });

    return map;
  }, [avaliacoes]);

  const subgruposDisponiveis = useMemo(() => {
    if (!especialidadeAtiva) return [];
    const extras = alunos.map((a) => a.subgrupo).filter((s): s is string => Boolean(s));
    return Array.from(new Set([...especialidadeAtiva.subgrupos, ...extras]));
  }, [especialidadeAtiva, alunos]);

  const alunosFiltrados = useMemo(() => {
    return alunos.filter((a) => {
      if (!selectedSubgrupo) return true;
      if (selectedSubgrupo === 'sem_grupo') return !a.subgrupo;
      return a.subgrupo === selectedSubgrupo;
    });
  }, [alunos, selectedSubgrupo]);

  // Se o aluno selecionado sair do filtro de grupo, limpa a seleção
  useEffect(() => {
    if (selectedAlunoId && !alunosFiltrados.some((a) => a.id === selectedAlunoId)) {
      setSelectedAlunoId('');
    }
  }, [alunosFiltrados, selectedAlunoId]);

  const selectedAluno = useMemo(
    () => alunos.find((a) => a.id === selectedAlunoId) || null,
    [alunos, selectedAlunoId]
  );

  // Avaliações já registradas para o aluno selecionado (todos os avaliadores da clínica)
  const avaliacoesDoAluno = useMemo(() => {
    if (!selectedAlunoId) return [];
    return statsPorAluno[selectedAlunoId]?.avaliacoes || [];
  }, [selectedAlunoId, statsPorAluno]);

  // Detecta se o usuário atual já lançou avaliação para (aluno, especialidade, data)
  const avaliacaoExistenteDoDia = useMemo(() => {
    if (!selectedAlunoId || !dataAvaliacao || !user?.id || !especialidadeAtiva) return null;
    return (
      avaliacoesDoAluno.find(
        (av) =>
          av.avaliador_user_id === user.id &&
          av.data_avaliacao === dataAvaliacao &&
          av.especialidade === especialidadeAtiva.especialidade
      ) || null
    );
  }, [avaliacoesDoAluno, selectedAlunoId, dataAvaliacao, user?.id, especialidadeAtiva]);

  // Preenche ou reseta o formulário ao trocar aluno / data / especialidade
  useEffect(() => {
    if (!especialidadeAtiva) return;

    if (avaliacaoExistenteDoDia) {
      const nextRespostas: Record<string, NivelAvaliacao> = {};
      avaliacaoExistenteDoDia.itens.forEach((it) => {
        if (it.key && it.nivel) {
          nextRespostas[it.key] = it.nivel;
        }
      });
      setRespostas(nextRespostas);
      setCenario(
        avaliacaoExistenteDoDia.cenario ||
          (especialidadeAtiva.cenarios.length === 1 ? especialidadeAtiva.cenarios[0] : '')
      );
      setObservacao(avaliacaoExistenteDoDia.observacao || '');
    } else {
      setRespostas({});
      setObservacao('');
      setCenario(especialidadeAtiva.cenarios.length === 1 ? especialidadeAtiva.cenarios[0] : '');
    }
  }, [avaliacaoExistenteDoDia?.id, avaliacaoExistenteDoDia?.updated_at, selectedAlunoId, dataAvaliacao, especialidadeAtiva?.modeloKey]);

  // ── 6. Cálculo em tempo real do Total do Dia ───────────────────────────────
  const { totalDoDia, itensRespondidosCount, totalItens } = useMemo(() => {
    if (!especialidadeAtiva) {
      return { totalDoDia: 0, itensRespondidosCount: 0, totalItens: 0 };
    }
    let soma = 0;
    let respondidos = 0;
    especialidadeAtiva.itens.forEach((item) => {
      const nivel = respostas[item.key];
      if (nivel) {
        const opt = item.opcoes.find((o) => o.nivel === nivel);
        if (opt) {
          soma += opt.pontos;
          respondidos += 1;
        }
      }
    });
    return {
      totalDoDia: Number(Math.min(PONTUACAO_MAXIMA_PROCESSUAL, soma).toFixed(2)),
      itensRespondidosCount: respondidos,
      totalItens: especialidadeAtiva.itens.length,
    };
  }, [especialidadeAtiva, respostas]);

  const formularioCompleto = totalItens > 0 && itensRespondidosCount === totalItens;

  const handleSelecionarNivel = (itemKey: string, nivel: NivelAvaliacao) => {
    setRespostas((prev) => ({
      ...prev,
      [itemKey]: nivel,
    }));
  };

  const handleLimparFormulario = async () => {
    if (avaliacaoExistenteDoDia) {
      if (
        !confirm(
          `Esta avaliação de ${formatDateBR(avaliacaoExistenteDoDia.data_avaliacao)} já está salva.\n\nDeseja excluir a avaliação salva e limpar todos os campos? A média processual do aluno será recalculada automaticamente.`
        )
      ) {
        return;
      }

      setDeletingId(avaliacaoExistenteDoDia.id);
      try {
        await excluirAvaliacaoProcessual(avaliacaoExistenteDoDia.id);
        setRespostas({});
        setObservacao('');
        setCenario(
          especialidadeAtiva && especialidadeAtiva.cenarios.length === 1
            ? especialidadeAtiva.cenarios[0]
            : ''
        );
        await loadTurmaData();
        showToast('Avaliação removida e formulário limpo! Média processual recalculada.');
      } catch (err: any) {
        showToast(err.message || 'Erro ao limpar/remover avaliação salva.', 'error');
      } finally {
        setDeletingId(null);
      }
      return;
    }

    setRespostas({});
    setObservacao('');
    if (especialidadeAtiva && especialidadeAtiva.cenarios.length > 1) {
      setCenario('');
    }
  };

  // ── 7. Salvar Avaliação Processual ─────────────────────────────────────────
  const handleSalvarAvaliacao = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !especialidadeAtiva || !selectedTurmaId || !selectedAlunoId || !dataAvaliacao) {
      return;
    }
    if (!formularioCompleto) {
      showToast('Preencha todos os itens da avaliação antes de salvar.', 'error');
      return;
    }

    setSaving(true);
    try {
      const itensPayload: ItemAvaliadoPayload[] = especialidadeAtiva.itens.map((item) => {
        const nivel = respostas[item.key];
        const opt = item.opcoes.find((o) => o.nivel === nivel)!;
        return {
          key: item.key,
          ordem: item.ordem,
          titulo: item.titulo,
          nivel: opt.nivel,
          pontos: opt.pontos,
        };
      });

      const avaliadorNome =
        professor?.nome ||
        profile?.full_name ||
        profile?.email ||
        user.email ||
        'Médico Preceptor';

      await salvarAvaliacaoProcessual({
        turma_id: selectedTurmaId,
        aluno_id: selectedAlunoId,
        professor_id: professor?.id || null,
        avaliador_user_id: user.id,
        avaliador_nome: avaliadorNome,
        clinica: especialidadeAtiva.clinicaId,
        especialidade: especialidadeAtiva.especialidade,
        modelo_key: especialidadeAtiva.modeloKey,
        cenario: cenario || null,
        data_avaliacao: dataAvaliacao,
        itens: itensPayload,
        nota_total: totalDoDia,
        observacao: observacao.trim() || null,
      });

      await loadTurmaData();

      showToast(
        avaliacaoExistenteDoDia
          ? `Avaliação de ${selectedAluno?.nome} atualizada! Média processual sincronizada em Notas.`
          : `Avaliação de ${selectedAluno?.nome} salva (${formatScore(totalDoDia)} pts)! Média processual atualizada em Notas.`
      );
    } catch (err: any) {
      showToast(err.message || 'Erro ao salvar avaliação processual.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExcluirAvaliacao = async (av: AvaliacaoProcessual) => {
    if (
      !confirm(
        `Deseja realmente excluir a avaliação de ${formatDateBR(av.data_avaliacao)} (${formatScore(av.nota_total)} pts)?\n\nA média processual do aluno será recalculada automaticamente.`
      )
    ) {
      return;
    }

    setDeletingId(av.id);
    try {
      await excluirAvaliacaoProcessual(av.id);
      await loadTurmaData();
      showToast('Avaliação removida e média processual recalculada!');
    } catch (err: any) {
      showToast(err.message || 'Erro ao excluir avaliação.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleEditarDoHistorico = (av: AvaliacaoProcessual) => {
    const cfg = resolveEspecialidadeProcessual(av.especialidade);
    if (canSwitchEspecialidade && cfg) {
      setEspecialidadeOverrideKey(cfg.modeloKey);
    }
    setDataAvaliacao(av.data_avaliacao);
    const nextRespostas: Record<string, NivelAvaliacao> = {};
    av.itens.forEach((it) => {
      if (it.key && it.nivel) {
        nextRespostas[it.key] = it.nivel;
      }
    });
    setRespostas(nextRespostas);
    setCenario(
      av.cenario || (cfg && cfg.cenarios.length === 1 ? cfg.cenarios[0] : '')
    );
    setObservacao(av.observacao || '');
    setActiveSubTab('avaliar');
  };

  // ── Loading inicial ────────────────────────────────────────────────────────
  if (initializing) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center min-h-[60vh] gap-3 text-muted-foreground">
        <RefreshCw className="h-8 w-8 animate-spin text-primary" />
        <p className="text-sm font-semibold">Carregando módulo Processual...</p>
      </div>
    );
  }

  // ── Médico sem vínculo de professor / especialidade configurada ────────────
  if (!especialidadeAtiva) {
    return (
      <div className="flex flex-col gap-4 p-4 w-full max-w-2xl mx-auto mt-8">
        <div className="bg-card border border-amber-500/30 rounded-2xl p-8 shadow-sm text-center flex flex-col items-center gap-4">
          <div className="h-14 w-14 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Stethoscope className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
              Especialidade não vinculada ao seu perfil
            </h1>
            <p className="text-sm text-muted-foreground mt-2 max-w-md mx-auto leading-relaxed">
              Para lançar notas processuais, a Secretaria do Internato precisa vincular seu usuário do portal e sua
              especialidade médica na aba <strong>Secretaria &rarr; Professores</strong>.
            </p>
          </div>
          {professor && (
            <div className="text-xs bg-muted/50 border rounded-lg px-4 py-2.5 text-muted-foreground">
              Cadastro encontrado: <strong>{professor.nome}</strong> • Especialidade atual:{' '}
              <strong>{professor.especialidade || 'Não informada'}</strong>
            </div>
          )}
        </div>
      </div>
    );
  }

  const alunoStats = selectedAlunoId ? statsPorAluno[selectedAlunoId] : null;
  const alunosSemSubgrupoCount = alunos.filter((a) => !a.subgrupo).length;

  const alunosResumoFiltrados = alunosFiltrados.filter((a) => {
    if (!searchResumo.trim()) return true;
    const term = searchResumo.toLowerCase();
    return (
      a.nome.toLowerCase().includes(term) ||
      (a.matricula && a.matricula.toLowerCase().includes(term))
    );
  });

  return (
    <div className="flex flex-col gap-5 p-4 w-full max-w-[1600px] mx-auto min-h-[calc(100vh-5rem)]">
      {/* Cabeçalho */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="flex items-center flex-wrap gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
              <ClipboardCheck className="h-7 w-7 text-primary shrink-0" />
              Avaliação Processual
            </h1>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full bg-primary/10 text-primary border border-primary/20">
              <Stethoscope className="h-3.5 w-3.5" />
              {especialidadeAtiva.especialidade}
            </span>
            <span className="inline-flex items-center text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-border">
              {especialidadeAtiva.periodoLabel} &bull; {especialidadeAtiva.clinicaNome}
            </span>
          </div>
          <p className="text-sm text-muted-foreground mt-1.5">
            Avaliador:{' '}
            <strong className="text-foreground">
              {professor?.nome || profile?.full_name || profile?.email}
            </strong>{' '}
            &mdash; A média de todos os avaliadores atualiza automaticamente a nota Processual (máx. 30 pts).
          </p>
        </div>

        {/* Seletor de Especialidade (visível para Admin / Secretaria) */}
        {canSwitchEspecialidade && (
          <div className="flex flex-col gap-1 min-w-[260px]">
            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Especialidade / Modelo de Ficha (Admin / Secretaria)
            </label>
            <select
              value={especialidadeAtiva.modeloKey}
              onChange={(e) => setEspecialidadeOverrideKey(e.target.value)}
              className="border rounded-lg px-3 py-2 bg-card text-sm font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            >
              {ESPECIALIDADES_PROCESSUAL.map((esp) => (
                <option key={esp.modeloKey} value={esp.modeloKey}>
                  {esp.label} ({esp.periodoLabel})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`p-3.5 rounded-xl flex items-center gap-3 border shadow-xs transition-all ${
            toast.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/40 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/40 text-rose-800 dark:text-rose-300'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="h-5 w-5 shrink-0" />
          ) : (
            <XCircle className="h-5 w-5 shrink-0" />
          )}
          <span className="text-sm font-semibold">{toast.text}</span>
        </div>
      )}

      {/* Barra de Filtros: Turma, Grupo, Aluno e Data */}
      <div className="bg-card border rounded-xl p-4 shadow-sm flex flex-col gap-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {/* 1. Turma */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
              1. Turma ({especialidadeAtiva.periodoLabel})
            </label>
            <select
              value={selectedTurmaId}
              onChange={(e) => {
                setSelectedTurmaId(e.target.value);
                setSelectedSubgrupo('');
                setSelectedAlunoId('');
              }}
              className="w-full border rounded-lg px-3 py-2 bg-background text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="">
                {turmasCompativeis.length > 0
                  ? 'Selecione a turma...'
                  : `Nenhuma turma ativa no ${especialidadeAtiva.periodoLabel}`}
              </option>
              {turmasCompativeis.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nome} ({t.periodo})
                </option>
              ))}
            </select>
          </div>

          {/* 2. Grupo */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
              2. Grupo
            </label>
            <select
              value={selectedSubgrupo}
              onChange={(e) => setSelectedSubgrupo(e.target.value)}
              disabled={!selectedTurmaId || loadingTurmaData}
              className="w-full border rounded-lg px-3 py-2 bg-background text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
            >
              <option value="">Todos os grupos ({alunos.length} alunos)</option>
              {subgruposDisponiveis.map((sg) => {
                const count = alunos.filter((a) => a.subgrupo === sg).length;
                return (
                  <option key={sg} value={sg}>
                    Grupo {sg} ({count} {count === 1 ? 'aluno' : 'alunos'})
                  </option>
                );
              })}
              {alunosSemSubgrupoCount > 0 && (
                <option value="sem_grupo">Sem Grupo ({alunosSemSubgrupoCount})</option>
              )}
            </select>
          </div>

          {/* 3. Aluno */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
              3. Aluno
            </label>
            <select
              value={selectedAlunoId}
              onChange={(e) => {
                setSelectedAlunoId(e.target.value);
                setActiveSubTab('avaliar');
              }}
              disabled={!selectedTurmaId || loadingTurmaData}
              className="w-full border rounded-lg px-3 py-2 bg-background text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
            >
              <option value="">
                {!selectedTurmaId
                  ? 'Selecione a turma primeiro...'
                  : alunosFiltrados.length > 0
                    ? `Selecione o aluno (${alunosFiltrados.length})...`
                    : 'Nenhum aluno encontrado neste grupo/clínica'}
              </option>
              {alunosFiltrados.map((aluno) => {
                const st = statsPorAluno[aluno.id];
                const grupoTxt = aluno.subgrupo ? ` [Grupo ${aluno.subgrupo}]` : '';
                const mediaTxt = st ? ` — Média: ${formatScore(st.media)} (${st.count})` : '';
                return (
                  <option key={aluno.id} value={aluno.id}>
                    {aluno.nome}
                    {grupoTxt}
                    {mediaTxt}
                  </option>
                );
              })}
            </select>
          </div>

          {/* 4. Data da Avaliação */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
              4. Data da Avaliação
            </label>
            <input
              type="date"
              value={dataAvaliacao}
              onChange={(e) => setDataAvaliacao(e.target.value)}
              disabled={!selectedTurmaId}
              className="w-full border rounded-lg px-3 py-2 bg-background text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
            />
          </div>
        </div>

        {/* Atalhos rápidos de Grupo (pills) quando há turma selecionada */}
        {selectedTurmaId && alunos.length > 0 && (
          <div className="flex items-center flex-wrap gap-1.5 pt-2 border-t border-border/50">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mr-1">
              Grupos ({especialidadeAtiva.clinicaNome}):
            </span>
            <button
              type="button"
              onClick={() => setSelectedSubgrupo('')}
              className={`text-xs font-semibold px-2.5 py-1 rounded-md border transition-all ${
                selectedSubgrupo === ''
                  ? 'bg-primary border-primary text-primary-foreground shadow-xs'
                  : 'bg-muted/50 border-transparent text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
            >
              Todos: {alunos.length}
            </button>
            {subgruposDisponiveis.map((sg) => {
              const count = alunos.filter((a) => a.subgrupo === sg).length;
              return (
                <button
                  key={sg}
                  type="button"
                  onClick={() => setSelectedSubgrupo(selectedSubgrupo === sg ? '' : sg)}
                  className={`text-xs font-semibold px-2.5 py-1 rounded-md border transition-all ${
                    selectedSubgrupo === sg
                      ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs'
                      : 'bg-indigo-500/10 border-transparent text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20'
                  }`}
                >
                  Grupo {sg}: {count}
                </button>
              );
            })}
            {alunosSemSubgrupoCount > 0 && (
              <button
                type="button"
                onClick={() =>
                  setSelectedSubgrupo(selectedSubgrupo === 'sem_grupo' ? '' : 'sem_grupo')
                }
                className={`text-xs font-semibold px-2.5 py-1 rounded-md border transition-all ${
                  selectedSubgrupo === 'sem_grupo'
                    ? 'bg-slate-700 border-slate-700 text-white'
                    : 'bg-slate-200/80 dark:bg-slate-800 border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                Sem Grupo: {alunosSemSubgrupoCount}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Sub-abas: Lançar Avaliação vs Resumo da Turma */}
      {selectedTurmaId && (
        <div className="flex items-center justify-between border-b border-border">
          <div className="flex">
            <button
              type="button"
              onClick={() => setActiveSubTab('avaliar')}
              className={`px-4 py-2.5 border-b-2 text-sm font-semibold transition-colors flex items-center gap-2 ${
                activeSubTab === 'avaliar'
                  ? 'border-primary text-primary font-bold'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <ClipboardCheck className="h-4 w-4" />
              Avaliação Individual
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('resumo')}
              className={`px-4 py-2.5 border-b-2 text-sm font-semibold transition-colors flex items-center gap-2 ${
                activeSubTab === 'resumo'
                  ? 'border-primary text-primary font-bold'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <BarChart3 className="h-4 w-4" />
              Resumo da Turma / Grupo ({alunosFiltrados.length})
            </button>
          </div>
        </div>
      )}

      {/* Conteúdo principal */}
      {!selectedTurmaId ? (
        <div className="bg-card border border-dashed rounded-xl p-12 text-center flex flex-col items-center gap-3 text-muted-foreground">
          <BookOpen className="h-11 w-11 text-muted-foreground/40" />
          <p className="font-bold text-slate-700 dark:text-slate-300">
            {turmasCompativeis.length > 0
              ? 'Selecione uma turma para iniciar'
              : `Nenhuma turma ativa encontrada para o ${especialidadeAtiva.periodoLabel}`}
          </p>
          <p className="text-xs max-w-md">
            {turmasCompativeis.length > 0
              ? 'Escolha a turma, filtre pelo grupo se desejar, selecione o aluno e a data para preencher os itens avaliativos.'
              : 'Verifique na Secretaria se há uma turma ativa cadastrada neste período e com alunos vinculados à clínica correspondente.'}
          </p>
        </div>
      ) : loadingTurmaData ? (
        <div className="bg-card border rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <RefreshCw className="h-7 w-7 animate-spin text-primary" />
          <p className="text-sm font-semibold">Carregando alunos e avaliações...</p>
        </div>
      ) : activeSubTab === 'resumo' ? (
        /* ── ABA: RESUMO CONSOLIDADO DA TURMA / GRUPO ── */
        <div className="bg-card border rounded-xl p-4 shadow-sm flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-extrabold text-lg text-slate-900 dark:text-white">
                Consolidado Processual &mdash; {especialidadeAtiva.clinicaNome}
              </h2>
              <p className="text-xs text-muted-foreground">
                Média calculada automaticamente considerando todos os avaliadores e datas lançadas (máximo 30,0 pts).
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                placeholder="Buscar aluno..."
                value={searchResumo}
                onChange={(e) => setSearchResumo(e.target.value)}
                className="pl-9 pr-3 py-2 border rounded-lg w-full bg-background text-sm focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm border-collapse min-w-[700px]">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-border text-xs font-bold text-muted-foreground uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3">Aluno</th>
                  <th className="px-4 py-3 text-center">Grupo</th>
                  <th className="px-4 py-3 text-center">Avaliações</th>
                  <th className="px-4 py-3">Avaliadores</th>
                  <th className="px-4 py-3 text-center">Última Data</th>
                  <th className="px-4 py-3 text-center">Média Processual</th>
                  <th className="px-4 py-3 text-center">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-medium">
                {alunosResumoFiltrados.length > 0 ? (
                  alunosResumoFiltrados.map((aluno) => {
                    const st = statsPorAluno[aluno.id];
                    return (
                      <tr key={aluno.id} className="hover:bg-muted/40 transition-colors">
                        <td className="px-4 py-3">
                          <p className="font-bold text-slate-800 dark:text-slate-100">{aluno.nome}</p>
                          {aluno.matricula && (
                            <p className="text-[11px] font-mono text-muted-foreground">
                              Mat: {aluno.matricula}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {aluno.subgrupo ? (
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                              Grupo {aluno.subgrupo}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">-</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center font-bold">
                          {st ? st.count : 0}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground max-w-[220px]">
                          {st && st.avaliadores.length > 0 ? st.avaliadores.join(', ') : 'Sem lançamentos'}
                        </td>
                        <td className="px-4 py-3 text-center text-xs text-muted-foreground">
                          {st?.ultimaData ? formatDateBR(st.ultimaData) : '-'}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {st ? (
                            <span
                              className={`inline-block min-w-[68px] text-center px-2.5 py-1 rounded-lg text-xs font-extrabold border ${
                                st.media >= PONTUACAO_MEDIA_PROCESSUAL
                                  ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/40'
                                  : 'bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/40'
                              }`}
                            >
                              {formatScore(st.media)} / 30
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">-</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedAlunoId(aluno.id);
                              setActiveSubTab('avaliar');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary text-xs font-bold transition-colors"
                          >
                            Avaliar
                          </button>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-muted-foreground">
                      Nenhum aluno encontrado nesta clínica/grupo.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : !selectedAluno ? (
        /* ── SELECIONAR ALUNO ── */
        <div className="bg-card border border-dashed rounded-xl p-10 text-center flex flex-col items-center gap-3 text-muted-foreground">
          <Users className="h-11 w-11 text-muted-foreground/40" />
          <p className="font-bold text-slate-700 dark:text-slate-300">
            Selecione um aluno para preencher a ficha processual
          </p>
          <p className="text-xs max-w-md">
            Use o seletor de <strong>Aluno</strong> acima (ou escolha um aluno diretamente na aba{' '}
            <button
              type="button"
              onClick={() => setActiveSubTab('resumo')}
              className="text-primary font-bold hover:underline"
            >
              Resumo da Turma / Grupo
            </button>
            ) para iniciar a avaliação de {formatDateBR(dataAvaliacao)}.
          </p>
        </div>
      ) : (
        /* ── ABA: FORMULÁRIO DE AVALIAÇÃO + HISTÓRICO DO ALUNO ── */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Coluna Esquerda: Ficha de Avaliação */}
          <form
            onSubmit={handleSalvarAvaliacao}
            className="xl:col-span-8 bg-card border rounded-xl p-5 shadow-sm flex flex-col gap-5"
          >
            {/* Cabeçalho do Aluno selecionado + Cenário */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-border pb-4">
              <div>
                <div className="flex items-center flex-wrap gap-2">
                  <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    {selectedAluno.nome}
                  </h2>
                  {selectedAluno.subgrupo && (
                    <span className="text-xs font-bold px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 uppercase">
                      Grupo {selectedAluno.subgrupo}
                    </span>
                  )}
                  {avaliacaoExistenteDoDia && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                      Editando avaliação de {formatDateBR(dataAvaliacao)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Matrícula: <span className="font-mono">{selectedAluno.matricula || 'Não informada'}</span> &bull;
                  Data: <strong>{formatDateBR(dataAvaliacao)}</strong> &bull; Escala:{' '}
                  <strong>Ruim (0)</strong> / <strong>Regular (2,0)</strong> /{' '}
                  <strong>Ótimo ({formatScore(especialidadeAtiva.valorOtimo)})</strong> &bull; Teto:{' '}
                  <strong>{formatScore(PONTUACAO_MAXIMA_PROCESSUAL)} pts</strong>
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setMostrarCriteriosCompletos((v) => !v)}
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border hover:bg-muted transition-colors flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
                >
                  <Info className="h-3.5 w-3.5 text-primary" />
                  {mostrarCriteriosCompletos ? 'Ocultar rubrica' : 'Ver rubrica completa'}
                </button>
                <button
                  type="button"
                  onClick={handleLimparFormulario}
                  disabled={saving || Boolean(avaliacaoExistenteDoDia && deletingId === avaliacaoExistenteDoDia.id)}
                  className={`text-xs font-semibold px-2.5 py-1.5 rounded-lg border transition-colors flex items-center gap-1 disabled:opacity-50 ${
                    avaliacaoExistenteDoDia
                      ? 'border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                      : 'border-border text-muted-foreground hover:text-foreground hover:bg-muted'
                  }`}
                  title={
                    avaliacaoExistenteDoDia
                      ? 'Excluir avaliação salva desta data e limpar campos'
                      : 'Limpar marcações'
                  }
                >
                  {avaliacaoExistenteDoDia && deletingId === avaliacaoExistenteDoDia.id ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  {avaliacaoExistenteDoDia ? 'Limpar avaliação' : 'Limpar'}
                </button>
              </div>
            </div>

            {/* Seleção de Cenário (conforme PDF da especialidade) */}
            {especialidadeAtiva.cenarios.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 bg-slate-50 dark:bg-slate-900/60 border border-border/60 rounded-xl p-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 shrink-0">
                  Cenário:
                </span>
                <div className="flex items-center flex-wrap gap-2">
                  {especialidadeAtiva.cenarios.map((cen) => {
                    const active = cenario === cen;
                    return (
                      <button
                        key={cen}
                        type="button"
                        onClick={() => setCenario(active && especialidadeAtiva.cenarios.length > 1 ? '' : cen)}
                        className={`px-3 py-1 rounded-full text-xs font-bold border transition-all ${
                          active
                            ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                            : 'bg-card text-muted-foreground border-border hover:text-foreground hover:border-primary/40'
                        }`}
                      >
                        {cen}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Lista de Itens Avaliados */}
            <div className="flex flex-col gap-3">
              {especialidadeAtiva.itens.map((item) => {
                const nivelSelecionado = respostas[item.key];
                const opcaoSelecionada = item.opcoes.find((o) => o.nivel === nivelSelecionado);

                return (
                  <div
                    key={item.key}
                    className={`rounded-xl border p-4 transition-all ${
                      nivelSelecionado
                        ? 'bg-card border-border shadow-2xs'
                        : 'bg-slate-50/70 dark:bg-slate-900/40 border-border/70'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start gap-2.5">
                          <span className="h-6 w-6 rounded-full bg-primary/10 text-primary text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                            {item.ordem}
                          </span>
                          <div>
                            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug">
                              {item.titulo}
                            </h3>
                            {item.subtitulo && (
                              <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                                {item.subtitulo}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Botões de Seleção Rápida (apenas os níveis válidos no PDF) */}
                      <div className="flex items-center flex-wrap gap-2 shrink-0 pl-8 lg:pl-0">
                        {item.opcoes.map((opt) => {
                          const isSelected = nivelSelecionado === opt.nivel;
                          let activeStyles = '';
                          if (opt.nivel === 'ruim') {
                            activeStyles = isSelected
                              ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                              : 'bg-card text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900/50 hover:bg-rose-50 dark:hover:bg-rose-950/30';
                          } else if (opt.nivel === 'regular') {
                            activeStyles = isSelected
                              ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                              : 'bg-card text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/50 hover:bg-amber-50 dark:hover:bg-amber-950/30';
                          } else {
                            activeStyles = isSelected
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                              : 'bg-card text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/50 hover:bg-emerald-50 dark:hover:bg-emerald-950/30';
                          }

                          return (
                            <button
                              key={opt.nivel}
                              type="button"
                              onClick={() => handleSelecionarNivel(item.key, opt.nivel)}
                              title={opt.descricao}
                              className={`px-3.5 py-2 rounded-lg text-xs font-extrabold border transition-all flex items-center gap-1.5 cursor-pointer ${activeStyles}`}
                            >
                              <span>{opt.label}</span>
                              <span
                                className={`px-1.5 py-0.2 rounded text-[11px] font-mono ${
                                  isSelected
                                    ? 'bg-white/20 text-white'
                                    : 'bg-muted/80 text-foreground'
                                }`}
                              >
                                {formatScore(opt.pontos)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Descrição da rubrica selecionada */}
                    {opcaoSelecionada && !mostrarCriteriosCompletos && (
                      <div className="mt-2.5 ml-8 text-xs text-muted-foreground bg-muted/40 border border-border/50 rounded-lg px-3 py-2 leading-relaxed">
                        <strong className="text-foreground">{opcaoSelecionada.label}:</strong>{' '}
                        {opcaoSelecionada.descricao}
                      </div>
                    )}

                    {/* Rubrica completa expandida para referência */}
                    {mostrarCriteriosCompletos && (
                      <div className="mt-3 ml-8 grid grid-cols-1 md:grid-cols-3 gap-2">
                        {item.opcoes.map((opt) => (
                          <div
                            key={opt.nivel}
                            className={`text-[11px] rounded-lg p-2.5 border leading-relaxed ${
                              nivelSelecionado === opt.nivel
                                ? 'bg-primary/5 border-primary/40 text-foreground'
                                : 'bg-muted/30 border-border/50 text-muted-foreground'
                            }`}
                          >
                            <p className="font-bold text-foreground mb-0.5">
                              {opt.label} ({formatScore(opt.pontos)} pts)
                            </p>
                            <p>{opt.descricao}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Observações do Dia */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5 block">
                Observações do Avaliador (Opcional)
              </label>
              <textarea
                rows={3}
                placeholder="Registre observações, pontos fortes, pontos de melhoria ou intercorrências do dia..."
                value={observacao}
                onChange={(e) => setObservacao(e.target.value)}
                className="w-full border rounded-xl px-3.5 py-2.5 bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>

            {/* Aviso oficial do rodapé da ficha */}
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 text-amber-800 dark:text-amber-300 text-xs font-bold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              QUALQUER FALTA IDENTIFICADA NA ATIVIDADE DEVERÁ SER INFORMADA IMEDIATAMENTE À SECRETARIA!
            </div>

            {/* Rodapé de Total do Dia + Botão Salvar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-border">
              <div className="flex items-center gap-4">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Total do Dia ({itensRespondidosCount}/{totalItens} itens)
                  </p>
                  <div className="flex items-baseline gap-2 mt-0.5">
                    <span
                      className={`text-3xl font-black tracking-tight ${
                        itensRespondidosCount === 0
                          ? 'text-muted-foreground'
                          : totalDoDia >= PONTUACAO_MEDIA_PROCESSUAL
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatScore(totalDoDia)}
                    </span>
                    <span className="text-sm font-bold text-muted-foreground">
                      / {formatScore(PONTUACAO_MAXIMA_PROCESSUAL)} pts
                    </span>
                  </div>
                </div>

                {itensRespondidosCount > 0 && (
                  <span
                    className={`text-xs font-bold px-2.5 py-1 rounded-full border ${
                      totalDoDia >= PONTUACAO_MEDIA_PROCESSUAL
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                        : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
                    }`}
                  >
                    {totalDoDia >= PONTUACAO_MEDIA_PROCESSUAL
                      ? 'Na média (≥ 60%)'
                      : 'Abaixo da média (< 18 pts)'}
                  </span>
                )}
              </div>

              <button
                type="submit"
                disabled={saving || !formularioCompleto}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary text-primary-foreground font-bold text-sm shadow-sm hover:bg-primary/95 disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
              >
                {saving ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Salvando...
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" />
                    {avaliacaoExistenteDoDia ? 'Atualizar Avaliação' : 'Salvar Avaliação'}
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Coluna Direita: Média Consolidada e Histórico de Avaliações do Aluno */}
          <div className="xl:col-span-4 flex flex-col gap-4">
            {/* Card Média Consolidada */}
            <div className="bg-card border rounded-xl p-5 shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Award className="h-4 w-4 text-primary" />
                  Média Processual do Aluno
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-primary/10 text-primary">
                  {especialidadeAtiva.clinicaNome}
                </span>
              </div>

              {alunoStats ? (
                <>
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`text-4xl font-black ${
                        alunoStats.media >= PONTUACAO_MEDIA_PROCESSUAL
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatScore(alunoStats.media)}
                    </span>
                    <span className="text-sm font-bold text-muted-foreground">/ 30,0 pts</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900 border border-border/60 p-2.5">
                      <p className="text-[10px] font-bold uppercase text-muted-foreground">Avaliações</p>
                      <p className="text-lg font-extrabold text-foreground">{alunoStats.count}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900 border border-border/60 p-2.5">
                      <p className="text-[10px] font-bold uppercase text-muted-foreground">Avaliadores</p>
                      <p className="text-lg font-extrabold text-foreground">
                        {alunoStats.avaliadores.length}
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-2.5 py-1.5 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    Sincronizada automaticamente na coluna Processual de Notas
                  </p>
                </>
              ) : (
                <div className="py-4 text-center text-xs text-muted-foreground border border-dashed rounded-lg">
                  Nenhuma avaliação lançada ainda para este aluno nesta clínica.
                </div>
              )}
            </div>

            {/* Histórico de Avaliações do Aluno */}
            <div className="bg-card border rounded-xl p-4 shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-border pb-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-primary" />
                  Histórico de Avaliações ({avaliacoesDoAluno.length})
                </h3>
              </div>

              {avaliacoesDoAluno.length > 0 ? (
                <div className="flex flex-col gap-2.5 max-h-[520px] overflow-y-auto pr-1">
                  {avaliacoesDoAluno.map((av) => {
                    const isOwner = av.avaliador_user_id === user?.id;
                    const canManage = isOwner || canSwitchEspecialidade;
                    const isExpanded = expandedAvaliacaoId === av.id;

                    return (
                      <div
                        key={av.id}
                        className="rounded-xl border border-border/70 bg-slate-50/70 dark:bg-slate-900/50 p-3 flex flex-col gap-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center flex-wrap gap-1.5">
                              <span className="text-xs font-extrabold text-foreground">
                                {formatDateBR(av.data_avaliacao)}
                              </span>
                              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-primary/10 text-primary">
                                {av.especialidade}
                              </span>
                              {av.cenario && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-muted text-muted-foreground">
                                  {av.cenario}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1">
                              <UserCheck className="h-3 w-3 shrink-0" />
                              <span className="truncate">{av.avaliador_nome}</span>
                            </p>
                          </div>

                          <span
                            className={`text-sm font-black px-2 py-0.5 rounded-lg border shrink-0 ${
                              av.nota_total >= PONTUACAO_MEDIA_PROCESSUAL
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
                                : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20'
                            }`}
                          >
                            {formatScore(av.nota_total)}
                          </span>
                        </div>

                        {av.observacao && (
                          <p className="text-[11px] text-muted-foreground bg-card border border-border/50 rounded-md px-2.5 py-1.5 italic">
                            &ldquo;{av.observacao}&rdquo;
                          </p>
                        )}

                        <div className="flex items-center justify-between pt-1 border-t border-border/40">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAvaliacaoId(isExpanded ? null : av.id)
                            }
                            className="text-[11px] font-semibold text-primary hover:underline flex items-center gap-1"
                          >
                            {isExpanded ? (
                              <>
                                Ocultar itens <ChevronUp className="h-3 w-3" />
                              </>
                            ) : (
                              <>
                                Ver itens ({av.itens.length}) <ChevronDown className="h-3 w-3" />
                              </>
                            )}
                          </button>

                          {canManage && (
                            <div className="flex items-center gap-1">
                              {isOwner && (
                                <button
                                  type="button"
                                  onClick={() => handleEditarDoHistorico(av)}
                                  className="p-1 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                                  title="Carregar para edição"
                                >
                                  <Edit2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={deletingId === av.id}
                                onClick={() => handleExcluirAvaliacao(av)}
                                className="p-1 rounded-md text-muted-foreground hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors disabled:opacity-50"
                                title="Excluir avaliação"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {isExpanded && av.itens.length > 0 && (
                          <div className="flex flex-col gap-1 pt-1.5 border-t border-border/40">
                            {av.itens.map((it) => (
                              <div
                                key={it.key}
                                className="flex items-center justify-between gap-2 text-[11px] py-0.5"
                              >
                                <span className="text-muted-foreground truncate">
                                  {it.ordem}. {it.titulo}
                                </span>
                                <span className="font-bold text-foreground shrink-0">
                                  {it.nivel === 'ruim'
                                    ? 'Ruim'
                                    : it.nivel === 'regular'
                                      ? 'Regular'
                                      : 'Ótimo'}{' '}
                                  ({formatScore(Number(it.pontos))})
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  Ainda não há avaliações registradas para {selectedAluno.nome}.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Processual;
