// supabase/functions/_shared/sanitize.ts
// Sanitização contra SMTP/IMAP Injection, HTML Injection e SSRF

/** Remove quebras de linha (\r, \n) e caracteres de controle de cabeçalhos SMTP/IMAP */
export function sanitizeHeaderValue(value: string): string {
  return String(value || '').replace(/[\r\n\0]+/g, ' ').trim();
}

/** Valida formato de e-mail estrito sem quebras de linha */
export function isValidEmail(email: string): boolean {
  if (!email || typeof email !== 'string') return false;
  if (/[\r\n\0<>]/.test(email) || email.length > 254) return false;
  return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email.trim());
}

/** Escapa caracteres especiais HTML para evitar HTML/XSS injection em templates de e-mail */
export function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Valida host SMTP/IMAP contra SSRF (bloqueia IPs privados, loopback, link-local e metadata) */
export function isAllowedMailHost(host: string): boolean {
  const clean = (host || '').trim().toLowerCase();
  if (!clean || clean.length > 253) return false;
  if (/[\r\n\s/\\@]/.test(clean)) return false;

  // Bloqueia localhost, IPv6 loopback/private e metadados de nuvem
  if (
    clean === 'localhost' ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean.includes(':') ||
    clean.startsWith('127.') ||
    clean.startsWith('10.') ||
    clean.startsWith('0.') ||
    clean.startsWith('169.254.') ||
    clean.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)
  ) {
    return false;
  }

  // Exige hostname de domínio válido (não IP puro)
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(clean);
}

/** Valida porta TCP segura para SMTP/IMAP */
export function isAllowedMailPort(port: number): boolean {
  return [25, 143, 465, 587, 993, 995, 2525].includes(Number(port));
}

/** Valida que a URL do PDF pertence ao Storage do projeto Supabase (ou '#' em e-mail de teste) */
export function isAllowedStorageUrl(url: string, supabaseUrl: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed === '#') return true;
  if (!supabaseUrl) return false;

  try {
    const parsed = new URL(trimmed);
    const expected = new URL(supabaseUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === expected.hostname &&
      parsed.pathname.startsWith('/storage/v1/object/')
    );
  } catch {
    return false;
  }
}
