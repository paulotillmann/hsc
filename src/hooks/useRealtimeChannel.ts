import { useEffect, useId, useRef } from 'react';
import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

export interface PostgresChangeSubscription {
  event: '*' | 'INSERT' | 'UPDATE' | 'DELETE';
  schema?: string;
  table: string;
  filter?: string;
  onPayload: (payload: RealtimePostgresChangesPayload<Record<string, any>>) => void;
}

interface UseRealtimeChannelOptions {
  /** Prefixo legível do canal (um sufixo único é anexado automaticamente via useId) */
  channelPrefix: string;
  /** Lista de assinaturas postgres_changes neste canal */
  subscriptions: PostgresChangeSubscription[];
  /** Habilita/desabilita a assinatura (padrão: true) */
  enabled?: boolean;
  /** Callback disparado ao reconectar após erro/timeout (ideal para resync de TVs 24/7) */
  onReconnect?: () => void;
}

/**
 * Hook padronizado de Supabase Realtime:
 * - Gera nome de canal único por instância (evita colisão em StrictMode/múltiplas instâncias).
 * - Mantém callbacks em refs (evita re-subscribe desnecessário ao mudar filtros/estados).
 * - Garante cleanup via supabase.removeChannel().
 * - Monitora status (SUBSCRIBED / CHANNEL_ERROR / TIMED_OUT) e dispara onReconnect após queda.
 */
export function useRealtimeChannel({
  channelPrefix,
  subscriptions,
  enabled = true,
  onReconnect,
}: UseRealtimeChannelOptions): void {
  const uniqueId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const subsRef = useRef(subscriptions);
  const reconnectRef = useRef(onReconnect);

  subsRef.current = subscriptions;
  reconnectRef.current = onReconnect;

  // Chave estável apenas com metadados estruturais (tabela/evento/filtro)
  const structureKey = subscriptions
    .map((s) => `${s.schema || 'public'}:${s.table}:${s.event}:${s.filter || ''}`)
    .join('|');

  useEffect(() => {
    if (!enabled || subsRef.current.length === 0) return;

    const channelName = `${channelPrefix}_${uniqueId}`;
    let channel: RealtimeChannel = supabase.channel(channelName);
    let hadDisconnect = false;

    subsRef.current.forEach((sub, idx) => {
      const config: any = {
        event: sub.event,
        schema: sub.schema || 'public',
        table: sub.table,
      };
      if (sub.filter) {
        config.filter = sub.filter;
      }

      channel = channel.on('postgres_changes', config, (payload) => {
        if (import.meta.env.DEV) {
          console.debug(`[Realtime:${channelPrefix}] ${sub.table} ${payload.eventType}`);
        }
        subsRef.current[idx]?.onPayload(payload as RealtimePostgresChangesPayload<Record<string, any>>);
      });
    });

    channel.subscribe((status) => {
      if (import.meta.env.DEV) {
        console.debug(`[Realtime:${channelPrefix}] status=${status}`);
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        hadDisconnect = true;
      } else if (status === 'SUBSCRIBED' && hadDisconnect) {
        hadDisconnect = false;
        reconnectRef.current?.();
      }
    });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [channelPrefix, uniqueId, enabled, structureKey]);
}
