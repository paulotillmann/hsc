// src/services/informesService.ts
// Serviço responsável por toda comunicação com Supabase para a feature de Informes
// Processamento de PDF ocorre no browser (pdfjs-dist + pdf-lib)

import { supabase } from '../lib/supabase';
import { fetchEmailFromBubble, clearBubbleEmailCache } from './bubbleService';
// @ts-ignore
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument } from 'pdf-lib';

// Worker local (copiado de node_modules para public/) — sem dependência de CDN
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

// ─────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────

export interface InformeRecord {
  id: string;
  nome_completo: string;
  email: string | null;
  cpf: string;
  paginas: number[];
  pdf_url: string;
  pdf_filename: string;
  ano_referencia: number;
  uploaded_by: string | null;
  created_at: string;
  email_enviado_em: string | null;
}

// ─────────────────────────────────────────────────────────────
// UPDATE — registra data/hora do envio de e-mail
// ─────────────────────────────────────────────────────────────
export async function updateEmailEnviadoEm(id: string): Promise<string> {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('informes')
    .update({ email_enviado_em: now })
    .eq('id', id);
  if (error) throw new Error(error.message);
  return now;
}

export async function updateInformeEmail(id: string, newEmail: string): Promise<void> {
  const { error } = await supabase
    .from('informes')
    .update({ email: newEmail })
    .eq('id', id);
  if (error) throw new Error(error.message);
}

export interface UploadProgress {
  stage: 'reading' | 'extracting' | 'uploading' | 'saving' | 'done' | 'error' | 'interrupted';
  current: number;   // colaborador atual
  total: number;     // total de colaboradores
  percent: number;   // 0–100
  message: string;
  error?: string;
}

// ─────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────

function sanitizeFilename(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s-]/g, '')
    .replace(/\s+/g, '_')
    .toUpperCase();
}

function extractCpfAndName(text: string): { cpf: string | null; nomeCompleto: string | null } {
  const cpfMatch   = text.match(/CPF\s+([\d]{3}\.[\d]{3}\.[\d]{3}-[\d]{2})/);
  const nameMatch  = text.match(/Nome Completo\s+([A-ZÀ-ÚÇ\s]+?)(?=\s+Natureza)/);
  return {
    cpf:          cpfMatch  ? cpfMatch[1]          : null,
    nomeCompleto: nameMatch ? nameMatch[1].trim()  : null,
  };
}

async function getPageText(page: any): Promise<string> {
  const content = await page.getTextContent();
  return content.items.map((item: any) => item.str).join(' ');
}

// ─────────────────────────────────────────────────────────────
// FETCH — lista de informes do banco
// ─────────────────────────────────────────────────────────────

export async function fetchInformes(anoReferencia?: number, cpfFilter?: string): Promise<InformeRecord[]> {
  let query = supabase
    .from('informes')
    .select('*')
    .order('nome_completo', { ascending: true });

  if (anoReferencia) {
    query = query.eq('ano_referencia', anoReferencia);
  }

  // Se cpfFilter for fornecido, restringe aos registros do próprio colaborador
  if (cpfFilter) {
    query = query.eq('cpf', cpfFilter);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as InformeRecord[];
}

// ─────────────────────────────────────────────────────────────
// UPLOAD — processa PDF consolidado e persiste no Supabase
// ─────────────────────────────────────────────────────────────

export async function uploadInformePDF(
  file: File,
  anoReferencia: number,
  uploadedBy: string,
  onProgress: (p: UploadProgress) => void,
  abortSignal?: AbortSignal
): Promise<InformeRecord[]> {

  // Limpa o cache de e-mails do Bubble antes de cada importação
  clearBubbleEmailCache();

  onProgress({ stage: 'reading', current: 0, total: 0, percent: 2, message: 'Lendo arquivo PDF...' });

  const arrayBuffer = await file.arrayBuffer();

  // pdfjs-dist pode transferir (detach) o ArrayBuffer internamente.
  // Passamos uma CÓPIA para o pdfjs e mantemos o original para o pdf-lib.
  const pdfjsData = new Uint8Array(arrayBuffer.slice(0));

  // ── 1. Buscar registros já existentes no banco para este ano (deduplicação) ──
  onProgress({ stage: 'reading', current: 0, total: 0, percent: 3, message: 'Verificando registros existentes...' });
  const { data: existingRecords } = await supabase
    .from('informes')
    .select('cpf, nome_completo')
    .eq('ano_referencia', anoReferencia);

  const existingCpfs = new Set(
    (existingRecords ?? []).map((r: { cpf: string }) => r.cpf.replace(/\D/g, ''))
  );
  const existingNames = new Set(
    (existingRecords ?? []).map((r: { nome_completo: string }) => r.nome_completo.trim().toUpperCase())
  );
  console.log(`[Upload] Registros já existentes no ano ${anoReferencia}: ${existingCpfs.size}`);

  // ── 2. Descobrir quantas páginas e colaboradores existem ──
  console.log('[Upload] Iniciando leitura do PDF...');
  const pdfDoc = await pdfjs.getDocument({ data: pdfjsData }).promise;
  const totalPages = pdfDoc.numPages;
  const totalColabs = Math.ceil(totalPages / 2);
  console.log(`[Upload] Total de páginas: ${totalPages}, colaboradores estimados: ${totalColabs}`);

  onProgress({ stage: 'extracting', current: 0, total: totalColabs, percent: 5, message: 'Analisando colaboradores...' });

  const results: InformeRecord[] = [];
  let skippedCount = 0;

  // Acumuladores em lote (elimina N+1 roundtrips ao banco)
  const DB_BATCH_SIZE = 50;
  const pendingWithEmail: Record<string, unknown>[] = [];
  const pendingWithoutEmail: Record<string, unknown>[] = [];

  const flushInformeBatches = async () => {
    for (const batch of [pendingWithEmail, pendingWithoutEmail]) {
      if (batch.length === 0) continue;
      const chunk = batch.splice(0, batch.length);
      const { data: savedRows, error: dbError } = await supabase
        .from('informes')
        .insert(chunk)
        .select();

      if (dbError) {
        const msg = `Erro ao salvar lote de informes: ${dbError.message}`;
        console.error('[Upload]', msg);
        throw new Error(msg);
      }
      if (savedRows) {
        results.push(...(savedRows as InformeRecord[]));
      }
    }
  };

  // ── 2. Iterar de 2 em 2 páginas ──
  for (let startPage = 1; startPage <= totalPages; startPage += 2) {
    if (abortSignal?.aborted) {
      await flushInformeBatches();
      console.log('[Upload] Processo abortado pelo usuário.');
      onProgress({
        stage: 'interrupted',
        current: results.length,
        total: totalColabs,
        percent: 100,
        message: `Importação interrompida. ${results.length} de ${totalColabs} foram salvos.`,
      });
      return results;
    }

    const colabIndex = Math.ceil(startPage / 2);
    const endPage    = Math.min(startPage + 1, totalPages);

    // Extrair texto da primeira página do par
    const page = await pdfDoc.getPage(startPage);
    const text = await getPageText(page);
    const { cpf, nomeCompleto } = extractCpfAndName(text);

    console.log(`[Upload] Página ${startPage}: CPF=${cpf}, Nome=${nomeCompleto}`);

    if (!cpf || !nomeCompleto) {
      console.warn(`[Upload] Página ${startPage}: não encontrou CPF/Nome, pulando.`);
      continue;
    }

    // ── Verificação de duplicata: pular se CPF ou Nome já existem no banco ──
    const cleanCpf = cpf.replace(/\D/g, '');
    const upperName = nomeCompleto.trim().toUpperCase();
    if (existingCpfs.has(cleanCpf) || existingNames.has(upperName)) {
      console.log(`[Upload] Duplicata detectada, pulando: ${nomeCompleto} (${cpf})`);
      skippedCount++;
      continue;
    }

    const pctProgress = 5 + Math.round((colabIndex / totalColabs) * 45); // 5 → 50%
    onProgress({
      stage: 'extracting',
      current: colabIndex,
      total: totalColabs,
      percent: pctProgress,
      message: `Extraindo: ${nomeCompleto}`,
    });

    // ── 3. Gerar subPDF com pdf-lib (cópia fresca do buffer a cada iteração) ──
    const srcPdf   = await PDFDocument.load(arrayBuffer.slice(0));
    const subPdf   = await PDFDocument.create();
    const indices  = [startPage - 1, ...(endPage > startPage ? [endPage - 1] : [])];
    const copied   = await subPdf.copyPages(srcPdf, indices);
    copied.forEach((p) => subPdf.addPage(p));
    const subBytes = await subPdf.save();

    const safeName    = sanitizeFilename(nomeCompleto);
    const safeCpf     = cpf.replace(/\D/g, '');
    const pdfFilename = `INFORME_${safeCpf}_${safeName}.pdf`;
    const storagePath = `${anoReferencia}/${pdfFilename}`;

    const pctUpload = 50 + Math.round((colabIndex / totalColabs) * 40); // 50 → 90%
    onProgress({
      stage: 'uploading',
      current: colabIndex,
      total: totalColabs,
      percent: pctUpload,
      message: `Enviando: ${nomeCompleto}`,
    });

    // ── 4. Upload para Supabase Storage ──
    console.log(`[Upload] Enviando para storage: ${storagePath}`);
    const { error: storageError } = await supabase.storage
      .from('informes-pdfs')
      .upload(storagePath, subBytes, {
        contentType: 'application/pdf',
        upsert: true,
      });

    if (storageError) {
      const msg = `Erro no Storage para "${nomeCompleto}": ${storageError.message}`;
      console.error('[Upload]', msg);
      onProgress({ stage: 'error', current: colabIndex, total: totalColabs, percent: pctUpload, message: '', error: msg });
      throw new Error(msg);
    }

    // ── 5. Salva o storagePath interno (bucket privado; leitura via Signed URL) ──
    const pdfUrl = storagePath;

    // ── 6. Enriquecer e-mail via API do Bubble (usando CPF como chave) ──
    onProgress({
      stage: 'saving',
      current: colabIndex,
      total: totalColabs,
      percent: pctUpload,
      message: `Buscando e-mail: ${nomeCompleto}`,
    });
    const emailFromBubble = await fetchEmailFromBubble(cpf);

    // ── 7. Upsert em public.informes ──
    // Regra: preservar o e-mail existente no Supabase caso o Bubble não retorne.
    // Por isso montamos o payload condicionalmente — só incluímos `email`
    // se o Bubble retornou um valor não-nulo, evitando sobrescrever com null.
    console.log(`[Upload] Salvando no banco: ${nomeCompleto} (${cpf}) | e-mail: ${emailFromBubble ?? '(não encontrado)'}`);

    const upsertPayload: Record<string, unknown> = {
      nome_completo:  nomeCompleto,
      cpf,
      paginas:        [startPage, endPage],
      pdf_url:        pdfUrl,
      pdf_filename:   pdfFilename,
      ano_referencia: anoReferencia,
      uploaded_by:    uploadedBy,
    };

    // Só inclui email se o Bubble retornou valor válido
    if (emailFromBubble !== null) {
      upsertPayload.email = emailFromBubble;
      pendingWithEmail.push(upsertPayload);
    } else {
      pendingWithoutEmail.push(upsertPayload);
    }

    // Adiciona ao set de CPFs/nomes para evitar duplicatas dentro do próprio PDF
    existingCpfs.add(cleanCpf);
    existingNames.add(upperName);

    if (pendingWithEmail.length + pendingWithoutEmail.length >= DB_BATCH_SIZE) {
      await flushInformeBatches();
    }
  }

  // Persiste o último lote pendente
  await flushInformeBatches();

  const skippedMsg = skippedCount > 0 ? ` ${skippedCount} duplicata(s) ignorada(s).` : '';
  onProgress({
    stage: 'done',
    current: results.length,
    total: totalColabs,
    percent: 100,
    message: `${results.length} informe(s) importado(s) com sucesso!${skippedMsg}`,
  });

  return results;
}


// ─────────────────────────────────────────────────────────────
// N8N — busca e-mail do colaborador pelo CPF via webhook
// ─────────────────────────────────────────────────────────────

const N8N_WEBHOOK_URL = 'https://n8n.technocode.site/webhook/colab';

export interface N8nEmailResult {
  id: string;
  nome_completo: string;
  cpf: string;
  emailEncontrado: string | null;
  atualizado: boolean;
}

export interface SyncEmailsProgress {
  stage: 'running' | 'done' | 'error';
  current: number;
  total: number;
  percent: number;
  currentName: string;
  currentEmail: string | null;
  results: N8nEmailResult[];
}

export async function fetchEmailFromN8n(cpf: string): Promise<string | null> {
  try {
    const response = await fetch(N8N_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cpf }),
    });

    if (!response.ok) return null;

    const text = await response.text();
    if (!text || text === '""' || text === '') return null;

    const json = JSON.parse(text);
    // Resposta esperada: { value: [{ EMAIL: "...", ... }], Count: 1 }
    if (json?.value && Array.isArray(json.value) && json.value.length > 0) {
      return json.value[0]?.EMAIL ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

export async function syncMissingEmailsFromN8n(
  informesSemEmail: InformeRecord[],
  onProgress: (progress: SyncEmailsProgress) => void,
  abortSignal?: AbortSignal
): Promise<SyncEmailsProgress> {
  const total = informesSemEmail.length;
  const results: N8nEmailResult[] = [];

  for (let i = 0; i < total; i++) {
    if (abortSignal?.aborted) break;

    const informe = informesSemEmail[i];
    onProgress({
      stage: 'running',
      current: i + 1,
      total,
      percent: Math.round(((i + 1) / total) * 100),
      currentName: informe.nome_completo,
      currentEmail: null,
      results: [...results],
    });

    const emailEncontrado = await fetchEmailFromN8n(informe.cpf);
    let atualizado = false;

    if (emailEncontrado) {
      try {
        await updateInformeEmail(informe.id, emailEncontrado);
        atualizado = true;
      } catch {
        atualizado = false;
      }
    }

    results.push({
      id: informe.id,
      nome_completo: informe.nome_completo,
      cpf: informe.cpf,
      emailEncontrado,
      atualizado,
    });

    onProgress({
      stage: 'running',
      current: i + 1,
      total,
      percent: Math.round(((i + 1) / total) * 100),
      currentName: informe.nome_completo,
      currentEmail: emailEncontrado,
      results: [...results],
    });

    // Pausa de 2 segundos entre cada requisição (exceto na última)
    if (i < total - 1 && !abortSignal?.aborted) {
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }

  const finalProgress: SyncEmailsProgress = {
    stage: 'done',
    current: total,
    total,
    percent: 100,
    currentName: '',
    currentEmail: null,
    results,
  };

  onProgress(finalProgress);
  return finalProgress;
}

// ─────────────────────────────────────────────────────────────
// DELETE — exclui registros do banco + arquivos do Storage
// ─────────────────────────────────────────────────────────────

export async function deleteInformes(ids: string[], informes: InformeRecord[]): Promise<void> {
  // 1. Excluir arquivos do Storage
  const toRemove = informes
    .filter(i => ids.includes(i.id))
    .map(i => `${i.ano_referencia}/${i.pdf_filename}`);

  if (toRemove.length > 0) {
    const { error: storageErr } = await supabase.storage
      .from('informes-pdfs')
      .remove(toRemove);
    if (storageErr) console.error('Erro ao remover do Storage:', storageErr.message);
  }

  // 2. Excluir registros do banco
  const { error: dbErr } = await supabase
    .from('informes')
    .delete()
    .in('id', ids);

  if (dbErr) throw new Error(dbErr.message);
}
