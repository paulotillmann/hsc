// supabase/functions/_shared/cors.ts
// Política centralizada de CORS para todas as Edge Functions do HSC

const DEFAULT_ALLOWED_ORIGINS = [
  'https://hscsistemas.org',
  'https://www.hscsistemas.org',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function getAllowedOrigins(): string[] {
  const extra = (Deno.env.get('ALLOWED_ORIGINS') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra];
}

export function getCorsHeaders(
  req: Request,
  methods = 'POST, OPTIONS'
): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const allowed = getAllowedOrigins();
  const matchedOrigin = allowed.includes(origin) ? origin : 'https://hscsistemas.org';

  return {
    'Access-Control-Allow-Origin': matchedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': methods,
    'Vary': 'Origin',
    'Content-Type': 'application/json',
  };
}

export function handleCorsPreflight(
  req: Request,
  methods = 'POST, OPTIONS'
): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(req, methods) });
  }
  return null;
}
