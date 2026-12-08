import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts';
import { requireUserWithAccess } from '../_shared/auth.ts';

const BUBBLE_BASE =
  Deno.env.get('BUBBLE_API_BASE') ||
  'https://hsc.santacasaaraguari.org.br/version-test/api/1.1/obj';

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

  // Exige usuário autenticado ativo com acesso à Recepção, Taxa de Ocupação ou Admin
  const auth = await requireUserWithAccess(req, {
    moduleSlugs: [
      'recepcao',
      'recepcao-visitantes',
      'recepcao-visao-geral',
      'taxa-ocupacao',
      'taxa-ocupacao-lancamentos',
    ],
  });
  if (!auth.ok) {
    return new Response(JSON.stringify({ error: auth.error }), {
      status: auth.status || 401,
      headers: corsHeaders,
    });
  }

  try {
    const body = await req.json();
    const tableName = String(body?.tableName || '').trim();
    const tokenScope = body?.tokenScope === 'recepcao' ? 'recepcao' : 'sync';
    const cursor = Math.max(0, Number(body?.cursor || 0));
    const limit = Math.min(100, Math.max(1, Number(body?.limit || 50)));
    const sortField = body?.sortField ? String(body.sortField) : '';
    const descending = Boolean(body?.descending);
    const constraints = Array.isArray(body?.constraints) ? body.constraints : null;

    // Previne SSRF / path traversal no nome da tabela
    if (!/^[A-Za-z0-9_-]{2,64}$/.test(tableName)) {
      return new Response(JSON.stringify({ error: 'tableName inválido.' }), {
        status: 400,
        headers: corsHeaders,
      });
    }

    const token =
      tokenScope === 'recepcao'
        ? Deno.env.get('BUBBLE_RECEPCAO_TOKEN') || ''
        : Deno.env.get('BUBBLE_SYNC_TOKEN') || '';

    if (!token) {
      return new Response(
        JSON.stringify({
          error: `Secret ${tokenScope === 'recepcao' ? 'BUBBLE_RECEPCAO_TOKEN' : 'BUBBLE_SYNC_TOKEN'} não configurado no Supabase Secrets.`,
        }),
        { status: 500, headers: corsHeaders }
      );
    }

    const params = new URLSearchParams();
    params.set('cursor', String(cursor));
    params.set('limit', String(limit));
    if (sortField) {
      params.set('sort_field', sortField);
      params.set('descending', descending ? 'true' : 'false');
    }
    if (constraints && constraints.length > 0) {
      params.set('constraints', JSON.stringify(constraints));
    }

    const url = `${BUBBLE_BASE.replace(/\/+$/, '')}/${encodeURIComponent(tableName)}?${params.toString()}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: `Bubble API retornou HTTP ${res.status}` }),
        { status: 502, headers: corsHeaders }
      );
    }

    const json = await res.json();
    return new Response(
      JSON.stringify({
        count: json?.response?.count ?? 0,
        remaining: json?.response?.remaining ?? 0,
        results: json?.response?.results ?? [],
      }),
      { status: 200, headers: corsHeaders }
    );
  } catch (err: any) {
    console.error('[bubble-proxy] Erro:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Erro interno no proxy Bubble.' }), {
      status: 500,
      headers: corsHeaders,
    });
  }
});
