import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts';
import { getAdminClient, requireUserWithAccess } from '../_shared/auth.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req, 'POST, OPTIONS');
  if (preflight) return preflight;
  const corsHeaders = getCorsHeaders(req, 'POST, OPTIONS');

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: corsHeaders,
    });
  }

  // Somente administradores ativos podem derrubar sessões de outros usuários
  const auth = await requireUserWithAccess(req, { requireAdmin: true });
  if (!auth.ok) {
    return new Response(JSON.stringify({ error: auth.error }), {
      status: auth.status || 401,
      headers: corsHeaders,
    });
  }

  try {
    const body = await req.json();
    const targetUserIds: string[] = Array.isArray(body?.targetUserIds)
      ? body.targetUserIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
      : [];

    if (targetUserIds.length === 0) {
      return new Response(JSON.stringify({ error: 'targetUserIds é obrigatório.' }), {
        status: 400,
        headers: corsHeaders,
      });
    }

    const adminClient = getAdminClient();
    const results: { userId: string; revoked: boolean; error?: string }[] = [];

    // 1. Revoga refresh tokens / sessões no Supabase Auth (server-side)
    for (const userId of targetUserIds) {
      try {
        const { error: signOutErr } = await adminClient.auth.admin.signOut(userId, 'global');
        results.push({
          userId,
          revoked: !signOutErr,
          error: signOutErr?.message,
        });
      } catch (err: any) {
        results.push({ userId, revoked: false, error: err?.message });
      }
    }

    // 2. Limpa last_seen_at na tabela profiles
    await adminClient
      .from('profiles')
      .update({ last_seen_at: null })
      .in('id', targetUserIds);

    // 3. Notifica abas abertas via Realtime Broadcast (origem autenticada no servidor)
    try {
      const channel = adminClient.channel('global-user-events');
      await channel.send({
        type: 'broadcast',
        event: 'FORCE_LOGOUT',
        payload: { targetUserIds },
      });
      await adminClient.removeChannel(channel);
    } catch (broadcastErr) {
      console.warn('[force-logout-user] Falha no broadcast auxiliar:', broadcastErr);
    }

    return new Response(JSON.stringify({ success: true, results }), {
      status: 200,
      headers: corsHeaders,
    });
  } catch (err: any) {
    console.error('[force-logout-user] Erro:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Erro interno.' }), {
      status: 500,
      headers: corsHeaders,
    });
  }
});
