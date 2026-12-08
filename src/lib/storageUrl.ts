import { supabase } from './supabase';

/**
 * Extrai o caminho interno (object path) no bucket do Supabase Storage.
 * Aceita tanto um path relativo já salvo (ex: "2026/arquivo.pdf") quanto
 * URLs antigas salvas no banco (ex: "https://<ref>.supabase.co/storage/v1/object/public/<bucket>/<path>").
 */
export function extractStoragePath(
  bucket: string,
  urlOrPath: string | null | undefined
): string | null {
  if (!urlOrPath) return null;
  const trimmed = urlOrPath.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
    return null;
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    const markers = [
      `/storage/v1/object/public/${bucket}/`,
      `/storage/v1/object/sign/${bucket}/`,
      `/storage/v1/object/authenticated/${bucket}/`,
    ];

    for (const marker of markers) {
      const idx = trimmed.indexOf(marker);
      if (idx !== -1) {
        const rawPath = trimmed.slice(idx + marker.length).split('?')[0];
        try {
          return decodeURIComponent(rawPath);
        } catch {
          return rawPath;
        }
      }
    }
    return null;
  }

  return trimmed.replace(/^\/+/, '');
}

/**
 * Gera uma Signed URL temporária (padrão: 120s) para um arquivo em bucket privado.
 * Se o valor informado for uma URL externa ou blob local, retorna-o sem alteração.
 */
export async function getSignedStorageUrl(
  bucket: string,
  urlOrPath: string | null | undefined,
  expiresInSeconds = 120
): Promise<string | null> {
  if (!urlOrPath) return null;
  const trimmed = urlOrPath.trim();
  if (!trimmed) return null;

  const path = extractStoragePath(bucket, trimmed);
  if (!path) {
    // URL externa (não Supabase Storage) ou blob:
    return trimmed;
  }

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, expiresInSeconds);

  if (error || !data?.signedUrl) {
    console.error(`[Storage] Erro ao gerar signed URL (${bucket}/${path}):`, error?.message);
    return null;
  }

  return data.signedUrl;
}

/**
 * Gera uma Signed URL temporária e abre em nova aba de forma segura (noopener, noreferrer).
 */
export async function openPrivateStorageFile(
  bucket: string,
  urlOrPath: string | null | undefined,
  expiresInSeconds = 120
): Promise<boolean> {
  const signedUrl = await getSignedStorageUrl(bucket, urlOrPath, expiresInSeconds);
  if (!signedUrl) return false;
  window.open(signedUrl, '_blank', 'noopener,noreferrer');
  return true;
}
