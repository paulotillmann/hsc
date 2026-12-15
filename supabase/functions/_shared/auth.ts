// supabase/functions/_shared/auth.ts
// Camada compartilhada de autenticação e autorização (JWT + RBAC + Cron/Service Secret)

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

export interface AuthResult {
  ok: boolean;
  status?: number;
  error?: string;
  caller?: 'service' | 'user';
  userId?: string;
  userEmail?: string;
  isAdmin?: boolean;
}

export interface AccessOptions {
  requireAdmin?: boolean;
  moduleSlugs?: string[];
  allowedRoleSlugs?: string[];
  allowedEmails?: string[];
}

export function getAdminClient(): SupabaseClient {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  return createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/** Comparação em tempo constante para segredos (previne timing attacks) */
export function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Extrai o Bearer token do header Authorization */
export function extractBearerToken(req: Request): string {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  return authHeader.replace(/^Bearer\s+/i, '').trim();
}

/** Valida se a chamada veio do backend (SERVICE_ROLE_KEY ou X-Cron-Secret) */
export function isServiceOrCronAuthorized(req: Request): boolean {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const cronSecret = Deno.env.get('CRON_SECRET') || '';

  const bearer = extractBearerToken(req);
  const cronHeader = (req.headers.get('x-cron-secret') || '').trim();

  if (serviceKey && bearer && timingSafeEqual(bearer, serviceKey)) {
    return true;
  }
  if (cronSecret && cronHeader && timingSafeEqual(cronHeader, cronSecret)) {
    return true;
  }
  if (cronSecret && bearer && timingSafeEqual(bearer, cronSecret)) {
    return true;
  }
  return false;
}

/** Valida JWT de usuário + is_blocked = false + role/módulo no banco */
export async function requireUserWithAccess(
  req: Request,
  options: AccessOptions = {}
): Promise<AuthResult> {
  const token = extractBearerToken(req);
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';

  if (!token || (anonKey && timingSafeEqual(token, anonKey))) {
    return { ok: false, status: 401, error: 'Autenticação obrigatória.' };
  }

  const adminClient = getAdminClient();
  const { data: userData, error: userErr } = await adminClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    console.error('[auth] Falha ao validar JWT em getUser:', {
      status: (userErr as any)?.status ?? null,
      code: (userErr as any)?.code ?? null,
      message: userErr?.message ?? 'Usuário não encontrado para o token informado',
    });
    return { ok: false, status: 401, error: 'Sessão inválida ou expirada.' };
  }

  const userId = userData.user.id;
  const userEmail = userData.user.email || '';

  const { data: profile, error: profErr } = await adminClient
    .from('profiles')
    .select('id, role, role_id, is_blocked')
    .eq('id', userId)
    .maybeSingle();

  if (profErr || !profile) {
    return { ok: false, status: 403, error: 'Perfil do usuário não encontrado.' };
  }

  if (profile.is_blocked === true) {
    return { ok: false, status: 403, error: 'Usuário bloqueado.' };
  }

  let roleSlug = '';
  let roleName = '';
  let canConfig = false;

  if (profile.role_id) {
    const { data: roleRow } = await adminClient
      .from('roles')
      .select('slug, name, can_config')
      .eq('id', profile.role_id)
      .maybeSingle();
    if (roleRow) {
      roleSlug = (roleRow.slug || '').toLowerCase();
      roleName = (roleRow.name || '').toLowerCase();
      canConfig = Boolean(roleRow.can_config);
    }
  }

  const isAdmin = Boolean(
    profile.role === 'admin' ||
    profile.role === 'Administrador' ||
    roleSlug === 'admin' ||
    roleName.includes('administrador') ||
    canConfig
  );

  if (options.requireAdmin && !isAdmin) {
    return { ok: false, status: 403, error: 'Acesso restrito a administradores.' };
  }

  // Libera contas/roles dedicadas de terminal quando explicitamente autorizadas pela função
  const normalizedEmail = userEmail.toLowerCase();
  const isAllowedTerminal = Boolean(
    (options.allowedEmails && options.allowedEmails.map((e) => e.toLowerCase()).includes(normalizedEmail)) ||
    (options.allowedRoleSlugs && roleSlug && options.allowedRoleSlugs.map((r) => r.toLowerCase()).includes(roleSlug))
  );

  if (!isAdmin && !isAllowedTerminal && options.moduleSlugs && options.moduleSlugs.length > 0) {
    if (!profile.role_id) {
      return { ok: false, status: 403, error: 'Permissão insuficiente para este módulo.' };
    }

    const { data: perms } = await adminClient
      .from('role_module_permissions')
      .select('modules!inner(slug, is_active)')
      .eq('role_id', profile.role_id);

    const activeSlugs = (perms || [])
      .map((p: any) => p?.modules)
      .filter((m: any) => m && m.is_active)
      .map((m: any) => m.slug);

    const hasAccess = options.moduleSlugs.some((slug) => activeSlugs.includes(slug));
    if (!hasAccess) {
      return { ok: false, status: 403, error: 'Permissão insuficiente para este módulo.' };
    }
  }

  return {
    ok: true,
    caller: 'user',
    userId,
    userEmail,
    isAdmin,
  };
}

/** Aceita Service Role / Cron Secret OU usuário autenticado com permissão */
export async function requireCronOrUser(
  req: Request,
  options: AccessOptions = {}
): Promise<AuthResult> {
  if (isServiceOrCronAuthorized(req)) {
    return { ok: true, caller: 'service', isAdmin: true };
  }
  return await requireUserWithAccess(req, options);
}
