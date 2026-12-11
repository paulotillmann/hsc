// src/components/configuracoes/SessionManager.tsx
// Aba de Configuração de Sessão e Timeout de Inatividade

import React, { useState, useEffect } from 'react';
import {
  Clock,
  Save,
  Loader2,
  Info,
  Tv,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { fetchSessionSettings, saveSessionSettings } from '../../services/settingsService';

interface SessionManagerProps {
  showToast: (type: 'success' | 'error', message: string) => void;
}

const PRESET_TIMEOUTS = [15, 30, 45, 60, 120];

export const SessionManager: React.FC<SessionManagerProps> = ({ showToast }) => {
  const { user: currentUser } = useAuth();

  // Estados de Configuração de Timeout
  const [timeoutMinutes, setTimeoutMinutes] = useState<number>(30);
  const [customMinutes, setCustomMinutes] = useState<string>('30');
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  // Carrega configurações iniciais
  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    setLoadingSettings(true);
    try {
      const data = await fetchSessionSettings();
      setTimeoutMinutes(data.inactivity_timeout_minutes);
      setCustomMinutes(data.inactivity_timeout_minutes.toString());
    } catch {
      showToast('error', 'Erro ao carregar configurações de sessão.');
    } finally {
      setLoadingSettings(false);
    }
  };

  const handleSaveTimeout = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!currentUser?.id) return;

    const parsed = parseInt(customMinutes, 10);
    if (isNaN(parsed) || parsed < 5 || parsed > 720) {
      showToast('error', 'O tempo limite deve ser entre 5 e 720 minutos (12 horas).');
      return;
    }

    setSavingSettings(true);
    const res = await saveSessionSettings(parsed, currentUser.id);
    setSavingSettings(false);

    if (res.success) {
      setTimeoutMinutes(parsed);
      showToast('success', `Tempo limite de inatividade atualizado para ${parsed} minutos!`);
    } else {
      showToast('error', res.error || 'Erro ao salvar tempo limite.');
    }
  };

  const handleSelectPreset = (minutes: number) => {
    setCustomMinutes(minutes.toString());
    setTimeoutMinutes(minutes);
  };

  return (
    <div className="space-y-6">
      {/* ── CARD 1: CONFIGURAÇÃO DE TEMPO DE INATIVIDADE ── */}
      <div className="bg-card border border-border rounded-2xl p-6 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-bold text-foreground text-base">Tempo Limite de Inatividade (Auto-Logout)</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Defina após quantos minutos sem interação o sistema deslogará os usuários automaticamente
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold px-3 py-1 rounded-full bg-muted border border-border text-foreground">
              Configuração Atual: <strong>{timeoutMinutes} min</strong>
            </span>
          </div>
        </div>

        {loadingSettings ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground py-6">
            <Loader2 className="h-4 w-4 animate-spin text-primary" /> Carregando configurações...
          </div>
        ) : (
          <form onSubmit={handleSaveTimeout} className="space-y-5">
            <div>
              <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider block mb-2">
                Atalhos Rápidos
              </label>
              <div className="flex flex-wrap gap-2">
                {PRESET_TIMEOUTS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => handleSelectPreset(mins)}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold border transition-all duration-200 ${
                      customMinutes === mins.toString()
                        ? 'bg-primary text-primary-foreground border-primary shadow-sm shadow-primary/25 scale-105'
                        : 'bg-muted/40 text-foreground border-border hover:bg-muted hover:border-border/80'
                    }`}
                  >
                    {mins} minutos {mins === 30 ? '(Padrão)' : ''}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div>
                <label className="text-xs font-bold text-muted-foreground uppercase tracking-wider block mb-1.5">
                  Tempo Personalizado (em minutos)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min={5}
                    max={720}
                    value={customMinutes}
                    onChange={(e) => setCustomMinutes(e.target.value)}
                    placeholder="Ex: 30"
                    className="w-full bg-background border border-border rounded-xl px-3.5 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary font-medium"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-semibold">
                    min
                  </span>
                </div>
              </div>

              <div>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition-all shadow-sm"
                >
                  {savingSettings ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  Salvar Tempo Limite
                </button>
              </div>
            </div>

            {/* Avisos informativos */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
              <div className="p-3 bg-muted/30 border border-border rounded-xl flex items-start gap-2.5 text-xs text-muted-foreground leading-relaxed">
                <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                <span>
                  O temporizador zera sempre que o usuário move o mouse, digita no teclado, rola a tela ou clica.
                </span>
              </div>
              <div className="p-3 bg-amber-500/5 border border-amber-500/20 rounded-xl flex items-start gap-2.5 text-xs text-amber-700 dark:text-amber-300 leading-relaxed">
                <Tv className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                <span>
                  Contas configuradas como <strong>Exceção de TV/Painel</strong> ignoram este tempo limite e permanecem ativas 24/7.
                </span>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default SessionManager;
