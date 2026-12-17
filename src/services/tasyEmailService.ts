// src/services/tasyEmailService.ts
// Serviço centralizado para consulta de e-mail de colaboradores no Tasy via webhook n8n.
// Usado pelos módulos de Holerites e Informes de Rendimento.

const DEFAULT_N8N_COLAB_URL = 'https://n8n.technocode.site/webhook/colab';
const REQUEST_TIMEOUT_MS = 15000;

export function getTasyEmailWebhookUrl(): string {
  return import.meta.env.VITE_N8N_WEBHOOK_COLAB || DEFAULT_N8N_COLAB_URL;
}

export type TasyEmailLookupResult =
  | { status: 'found'; email: string }
  | { status: 'not_found' }
  | { status: 'error'; error: string };

/**
 * Extrai o primeiro e-mail válido de um objeto retornado pelo n8n/Oracle,
 * tolerando variações de caixa/nome de coluna (EMAIL, email, DS_EMAIL, ds_email).
 */
function extractEmailFromRecord(item: unknown): string | null {
  if (!item || typeof item !== 'object') return null;

  const obj = item as Record<string, unknown>;
  const candidateKeys = ['EMAIL', 'email', 'DS_EMAIL', 'ds_email', 'Email'];

  for (const key of candidateKeys) {
    const val = obj[key];
    if (typeof val === 'string') {
      const normalized = val.trim().toLowerCase();
      if (normalized.length > 0 && normalized.includes('@')) {
        return normalized;
      }
    }
  }

  return null;
}

/**
 * Extrai o primeiro e-mail válido de qualquer formato comum retornado pelo n8n:
 * - Array na raiz: [{ EMAIL: "..." }]
 * - Wrapper de lista: { value: [...] }, { data: [...] }, { rows: [...] }, { items: [...] }
 * - Objeto único: { EMAIL: "..." }
 */
export function parseTasyEmailResponse(payload: unknown): string | null {
  if (!payload) return null;

  if (Array.isArray(payload)) {
    for (const item of payload) {
      const email = extractEmailFromRecord(item);
      if (email) return email;
    }
    return null;
  }

  if (typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;

    const directEmail = extractEmailFromRecord(obj);
    if (directEmail) return directEmail;

    const wrapperKeys = ['value', 'data', 'rows', 'items', 'result', 'results'];
    for (const key of wrapperKeys) {
      const nested = obj[key];
      if (Array.isArray(nested)) {
        for (const item of nested) {
          const email = extractEmailFromRecord(item);
          if (email) return email;
        }
      } else if (nested && typeof nested === 'object') {
        const email = extractEmailFromRecord(nested);
        if (email) return email;
      }
    }
  }

  return null;
}

/**
 * Normaliza CPF para 11 dígitos numéricos (compatível com PESSOA_FISICA.NR_CPF no Tasy).
 */
export function normalizeCpfDigits(cpf: string): string {
  const digits = cpf.replace(/\D/g, '');
  if (!digits) return '';
  return digits.length < 11 ? digits.padStart(11, '0') : digits.slice(0, 11);
}

/**
 * Consulta o e-mail atualizado do colaborador no Tasy via webhook n8n.
 * Nunca mascara erros HTTP, de rede, timeout ou JSON inválido como "não encontrado".
 */
export async function fetchEmailFromTasy(
  cpf: string,
  abortSignal?: AbortSignal
): Promise<TasyEmailLookupResult> {
  const cpfClean = normalizeCpfDigits(cpf);
  if (!cpfClean) {
    return { status: 'error', error: 'CPF inválido para consulta no Tasy.' };
  }

  const timeoutController = new AbortController();
  const onExternalAbort = () => timeoutController.abort();

  if (abortSignal) {
    if (abortSignal.aborted) {
      return { status: 'error', error: 'Sincronização interrompida.' };
    }
    abortSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutId = setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(getTasyEmailWebhookUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ cpf: cpfClean }),
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      return {
        status: 'error',
        error: `Webhook n8n retornou HTTP ${response.status}`,
      };
    }

    const rawText = await response.text();
    const trimmed = rawText.trim();

    if (!trimmed || trimmed === '""' || trimmed === 'null' || trimmed === '[]' || trimmed === '{}') {
      return { status: 'not_found' };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        status: 'error',
        error: 'Resposta inválida (não-JSON) retornada pelo webhook n8n.',
      };
    }

    const email = parseTasyEmailResponse(parsed);
    if (!email) {
      return { status: 'not_found' };
    }

    return { status: 'found', email };
  } catch (err: unknown) {
    if (abortSignal?.aborted) {
      return { status: 'error', error: 'Sincronização interrompida.' };
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'error', error: 'Tempo limite excedido ao consultar o n8n (15s).' };
    }
    const message = err instanceof Error ? err.message : 'Falha de conexão com o webhook n8n.';
    return { status: 'error', error: message };
  } finally {
    clearTimeout(timeoutId);
    if (abortSignal) {
      abortSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
