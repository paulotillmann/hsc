import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders, handleCorsPreflight } from "../_shared/cors.ts";
import { requireCronOrUser } from "../_shared/auth.ts";

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const N8N_WEBHOOK_URL = 'https://n8n-n8n.7woir1.easypanel.host/webhook/consulta_os';

// Interface representando a estrutura que vem do n8n em UPPERCASE
interface N8NOrdemServico {
  DS_GRUPO_DES: string | null;
  NR_SEQUENCIA: number;
  NR_SEQ_LOCALIZACAO: number | null;
  DS_LOCALIZACAO: string | null;
  NR_SEQ_EQUIPAMENTO: number | null;
  DS_EQUIPAMENTO: string | null;
  NM_SOLICITANTE: string | null;
  TELEFONE_SOLICITANTE: string | null;
  NM_Executor: string | null;
  NM_USUARIO_ENCER: string | null;
  NM_USUARIO: string | null;
  DT_ORDEM_SERVICO: string | null;
  DT_ATUALIZACAO: string | null;
  MINUTOS_ATUALIZA: number | null;
  DS_ESTAGIO: string | null;
  IE_STATUS_ORDEM: string | null;
  IE_PRIORIDADE: string | null;
  DS_PRIORIDADE: string | null;
  IE_PARADO: string | null;
  DS_DANO_BREVE: string | null;
  DS_DANO: string | null;
  NR_SEQ_ESTAGIO: number | null;
  DS_SITUACAO: string | null;
  DS_SOLUCAO: string | null;
  DS_RELAT_TECNICO: string | null;
  HISTORICO: string | null;
  DT_HISTORICO: string | null;
  NR_GRUPO_PLANEJ: number | null;
}

// Interface representando o schema do PostgreSQL no Supabase (snake_case)
interface DBOrdemServico {
  nr_sequencia: number;
  ds_grupo_des: string | null;
  nr_seq_localizacao: number | null;
  ds_localizacao: string | null;
  nr_seq_equipamento: number | null;
  ds_equipamento: string | null;
  nm_solicitante: string | null;
  telefone_solicitante: string | null;
  nm_executor: string | null;
  nm_usuario_encer: string | null;
  nm_usuario: string | null;
  dt_ordem_servico: string | null;
  dt_atualizacao: string | null;
  minutos_atualiza: number | null;
  ds_estagio: string | null;
  ie_status_ordem: string | null;
  ie_prioridade: string | null;
  ds_prioridade: string | null;
  ie_parado: string | null;
  ds_dano_breve: string | null;
  ds_dano: string | null;
  nr_seq_estagio: number | null;
  ds_situacao: string | null;
  ds_solucao: string | null;
  ds_relat_tecnico: string | null;
  nr_grupo_planej: number | null;
}

// Função para remover tags HTML e decodificar entidades HTML comuns
function cleanHTML(html: string | null): string {
  if (!html) return '';
  
  // 1. Remover tags HTML
  let text = html.replace(/<[^>]*>/g, '');
  
  // 2. Substituir entidades HTML comuns
  text = text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
    
  return text.trim();
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req, 'POST, OPTIONS');
  if (preflight) return preflight;
  const corsHeaders = getCorsHeaders(req, 'POST, OPTIONS');

  const auth = await requireCronOrUser(req, {
    moduleSlugs: ['ordem-servico', 'ordem-servico-mobile'],
  });
  if (!auth.ok) {
    return new Response(JSON.stringify({ success: false, error: auth.error || 'Acesso não autorizado.' }), {
      status: auth.status || 401,
      headers: corsHeaders,
    });
  }

  try {
    console.log('[Sync OS] Iniciando processo de sincronização de Ordens de Serviço...');

    // 1. Consultar webhook do n8n
    console.log(`[Sync OS] Chamando webhook n8n: ${N8N_WEBHOOK_URL}`);
    const n8nResponse = await fetch(N8N_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      }
    });

    if (!n8nResponse.ok) {
      throw new Error(`Erro ao consultar o n8n: HTTP ${n8nResponse.status} - ${n8nResponse.statusText}`);
    }

    const responseText = await n8nResponse.text();
    console.log(`[Sync OS] Resposta do webhook recebida. Comprimento do corpo: ${responseText.length} bytes.`);

    if (!responseText || responseText.trim() === '') {
      console.log('[Sync OS] Webhook do n8n retornou resposta vazia. Sincronização ignorada.');
      return new Response(
        JSON.stringify({
          success: true,
          message: 'Webhook do n8n retornou resposta vazia. Nenhuma ordem de serviço sincronizada.',
          upserted: 0
        }),
        { status: 200, headers: corsHeaders }
      );
    }

    let rawData;
    try {
      rawData = JSON.parse(responseText);
    } catch (e) {
      throw new Error(`A resposta do n8n não é um JSON válido: ${responseText.substring(0, 200)}`);
    }

    console.log(`[Sync OS] Webhook analisado com sucesso. Dados obtidos: ${Array.isArray(rawData) ? rawData.length : 0} registros.`);

    if (!Array.isArray(rawData)) {
      throw new Error('A resposta do n8n não retornou um array válido de ordens de serviço.');
    }

    // 2. Inicializar o cliente do Supabase
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error('Variáveis de ambiente do Supabase (URL/SERVICE_ROLE_KEY) não estão configuradas.');
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // 3. Mapear os dados para a estrutura do banco de dados
    const recordsToInsert: DBOrdemServico[] = [];
    const deletedSequences = new Set<number>();

    for (const item of rawData) {
      if (item.NR_SEQUENCIA === undefined || item.NR_SEQUENCIA === null) {
        continue;
      }

      // Validar o grupo de planejamento (apenas grupo 22 - TI)
      const nrGrupoPlanej = item.NR_GRUPO_PLANEJ !== undefined && item.NR_GRUPO_PLANEJ !== null ? Number(item.NR_GRUPO_PLANEJ) : null;

      // Validar se o grupo de destino pertence à Manutenção (fallback secundário)
      const dsGrupo = item.DS_GRUPO_DES ? String(item.DS_GRUPO_DES).trim() : '';
      const isManutencao = dsGrupo.toLowerCase().includes('manuten');

      // Se a OS não for do grupo de planejamento 22 (TI) ou for identificada como manutenção, remove do banco
      if ((nrGrupoPlanej !== null && nrGrupoPlanej !== 22) || isManutencao) {
        const nrSeq = Number(item.NR_SEQUENCIA);
        console.log(`[Sync OS] OS #${nrSeq} fora do grupo de TI (Grupo Planejamento: ${nrGrupoPlanej}). Executando DELETE se existir...`);
        const { error: deleteError } = await supabase
          .from('ordem_servico')
          .delete()
          .eq('nr_sequencia', nrSeq);
        if (deleteError) {
          console.error(`[Sync OS] Erro ao deletar OS ${nrSeq}:`, deleteError.message);
        } else {
          deletedSequences.add(nrSeq);
        }
        continue; // Ignora upsert
      }

      const mappedRecord: DBOrdemServico = {
        nr_sequencia: Number(item.NR_SEQUENCIA),
        ds_grupo_des: dsGrupo !== '' ? dsGrupo : null,
        nr_seq_localizacao: item.NR_SEQ_LOCALIZACAO ? Number(item.NR_SEQ_LOCALIZACAO) : null,
        ds_localizacao: item.DS_LOCALIZACAO ? String(item.DS_LOCALIZACAO).trim() : null,
        nr_seq_equipamento: item.NR_SEQ_EQUIPAMENTO ? Number(item.NR_SEQ_EQUIPAMENTO) : null,
        ds_equipamento: item.DS_EQUIPAMENTO ? String(item.DS_EQUIPAMENTO).trim() : null,
        nm_solicitante: item.NM_SOLICITANTE ? String(item.NM_SOLICITANTE).trim() : null,
        telefone_solicitante: item.TELEFONE_SOLICITANTE ? String(item.TELEFONE_SOLICITANTE).trim() : null,
        nm_executor: item.NM_Executor ? String(item.NM_Executor).trim() : null,
        nm_usuario_encer: item.NM_USUARIO_ENCER ? String(item.NM_USUARIO_ENCER).trim() : null,
        nm_usuario: item.NM_USUARIO ? String(item.NM_USUARIO).trim() : null,
        dt_ordem_servico: item.DT_ORDEM_SERVICO ? new Date(item.DT_ORDEM_SERVICO).toISOString() : null,
        dt_atualizacao: item.DT_ATUALIZACAO ? new Date(item.DT_ATUALIZACAO).toISOString() : null,
        minutos_atualiza: item.MINUTOS_ATUALIZA ? Number(item.MINUTOS_ATUALIZA) : null,
        ds_estagio: item.DS_ESTAGIO ? String(item.DS_ESTAGIO).trim() : null,
        ie_status_ordem: item.IE_STATUS_ORDEM ? String(item.IE_STATUS_ORDEM).trim() : null,
        ie_prioridade: item.IE_PRIORIDADE ? String(item.IE_PRIORIDADE).trim() : null,
        ds_prioridade: item.DS_PRIORIDADE ? String(item.DS_PRIORIDADE).trim() : null,
        ie_parado: item.IE_PARADO ? String(item.IE_PARADO).trim() : null,
        ds_dano_breve: item.DS_DANO_BREVE ? cleanHTML(item.DS_DANO_BREVE) : null,
        ds_dano: item.DS_DANO ? cleanHTML(item.DS_DANO) : null,
        nr_seq_estagio: item.NR_SEQ_ESTAGIO ? Number(item.NR_SEQ_ESTAGIO) : null,
        ds_situacao: item.DS_SITUACAO ? String(item.DS_SITUACAO).trim() : null,
        ds_solucao: item.DS_SOLUCAO ? cleanHTML(item.DS_SOLUCAO) : null,
        ds_relat_tecnico: (item.HISTORICO || item.DS_RELAT_TECNICO) ? cleanHTML(item.HISTORICO || item.DS_RELAT_TECNICO) : null,
        nr_grupo_planej: nrGrupoPlanej,
      };

      recordsToInsert.push(mappedRecord);
    }

    console.log(`[Sync OS] Mapeamento concluído. ${recordsToInsert.length} ordens de serviço prontas para persistência.`);

    if (recordsToInsert.length === 0) {
      return new Response(
        JSON.stringify({
          success: true,
          message: 'Nenhuma ordem de serviço válida de TI encontrada para sincronizar.',
          upserted: 0,
          deleted: deletedSequences.size
        }),
        { status: 200, headers: corsHeaders }
      );
    }

    // 4. Comparar com registros existentes e executar UPSERT apenas nos alterados/novos
    //    Evita milhões de UPDATEs redundantes e rajadas de WAL/Realtime no PostgreSQL.
    const sameVal = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
    const sameDate = (a: string | null, b: string | null) => {
      if (!a && !b) return true;
      if (!a || !b) return false;
      const ta = Date.parse(a);
      const tb = Date.parse(b);
      return Number.isNaN(ta) || Number.isNaN(tb) ? a === b : ta === tb;
    };

    const incomingSeqs = recordsToInsert.map(r => r.nr_sequencia);
    const existingMap = new Map<number, DBOrdemServico>();
    const FETCH_CHUNK = 500;

    for (let i = 0; i < incomingSeqs.length; i += FETCH_CHUNK) {
      const chunk = incomingSeqs.slice(i, i + FETCH_CHUNK);
      const { data: existingRows, error: fetchError } = await supabase
        .from('ordem_servico')
        .select(
          'nr_sequencia, ds_grupo_des, nr_seq_localizacao, ds_localizacao, nr_seq_equipamento, ds_equipamento, nm_solicitante, telefone_solicitante, nm_executor, nm_usuario_encer, nm_usuario, dt_ordem_servico, dt_atualizacao, minutos_atualiza, ds_estagio, ie_status_ordem, ie_prioridade, ds_prioridade, ie_parado, ds_dano_breve, ds_dano, nr_seq_estagio, ds_situacao, ds_solucao, ds_relat_tecnico, nr_grupo_planej'
        )
        .in('nr_sequencia', chunk);

      if (fetchError) {
        console.warn('[Sync OS] Falha ao buscar OS existentes para diff (seguindo com upsert completo do lote):', fetchError.message);
        existingMap.clear();
        break;
      }

      for (const row of existingRows ?? []) {
        existingMap.set(Number(row.nr_sequencia), row as DBOrdemServico);
      }
    }

    const recordsChanged = existingMap.size === 0
      ? recordsToInsert
      : recordsToInsert.filter((rec) => {
          const cur = existingMap.get(rec.nr_sequencia);
          if (!cur) return true;
          return !(
            sameVal(cur.ds_grupo_des, rec.ds_grupo_des) &&
            sameVal(cur.nr_seq_localizacao, rec.nr_seq_localizacao) &&
            sameVal(cur.ds_localizacao, rec.ds_localizacao) &&
            sameVal(cur.nr_seq_equipamento, rec.nr_seq_equipamento) &&
            sameVal(cur.ds_equipamento, rec.ds_equipamento) &&
            sameVal(cur.nm_solicitante, rec.nm_solicitante) &&
            sameVal(cur.telefone_solicitante, rec.telefone_solicitante) &&
            sameVal(cur.nm_executor, rec.nm_executor) &&
            sameVal(cur.nm_usuario_encer, rec.nm_usuario_encer) &&
            sameVal(cur.nm_usuario, rec.nm_usuario) &&
            sameDate(cur.dt_ordem_servico, rec.dt_ordem_servico) &&
            sameDate(cur.dt_atualizacao, rec.dt_atualizacao) &&
            sameVal(cur.minutos_atualiza, rec.minutos_atualiza) &&
            sameVal(cur.ds_estagio, rec.ds_estagio) &&
            sameVal(cur.ie_status_ordem, rec.ie_status_ordem) &&
            sameVal(cur.ie_prioridade, rec.ie_prioridade) &&
            sameVal(cur.ds_prioridade, rec.ds_prioridade) &&
            sameVal(cur.ie_parado, rec.ie_parado) &&
            sameVal(cur.ds_dano_breve, rec.ds_dano_breve) &&
            sameVal(cur.ds_dano, rec.ds_dano) &&
            sameVal(cur.nr_seq_estagio, rec.nr_seq_estagio) &&
            sameVal(cur.ds_situacao, rec.ds_situacao) &&
            sameVal(cur.ds_solucao, rec.ds_solucao) &&
            sameVal(cur.ds_relat_tecnico, rec.ds_relat_tecnico) &&
            sameVal(cur.nr_grupo_planej, rec.nr_grupo_planej)
          );
        });

    console.log(`[Sync OS] Diff concluído: ${recordsChanged.length} alteradas/novas de ${recordsToInsert.length} recebidas.`);

    for (let i = 0; i < recordsChanged.length; i += FETCH_CHUNK) {
      const batch = recordsChanged.slice(i, i + FETCH_CHUNK);
      const { error: upsertError } = await supabase
        .from('ordem_servico')
        .upsert(batch, { onConflict: 'nr_sequencia' });

      if (upsertError) {
        throw new Error(`Erro ao realizar o UPSERT no Supabase (ordem_servico): ${upsertError.message}`);
      }
    }

    // 5. Salvar histórico de relatos técnicos sem duplicar
    console.log('[Sync OS] Iniciando processamento do histórico de relatos técnicos...');
    const nrSequenciasSincronizadas = recordsToInsert.map(r => r.nr_sequencia);

    // Buscar o último relato inserido para cada uma das OSs sincronizadas em lotes (evita limite max_rows=1000)
    const existingRelatos: Array<{ nr_sequencia: number; ds_relat_tecnico: string | null; dt_historico: string | null; created_at: string }> = [];
    let queryError: { message: string } | null = null;
    for (let i = 0; i < nrSequenciasSincronizadas.length; i += 200) {
      const chunk = nrSequenciasSincronizadas.slice(i, i + 200);
      const { data: chunkRelatos, error: chunkErr } = await supabase
        .from('historico_ordem_servico')
        .select('nr_sequencia, ds_relat_tecnico, dt_historico, created_at')
        .in('nr_sequencia', chunk)
        .order('dt_historico', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1000);
      if (chunkErr) {
        queryError = chunkErr;
        break;
      }
      if (chunkRelatos) existingRelatos.push(...chunkRelatos);
    }

    if (queryError) {
      console.error('[Sync OS] Erro ao consultar historico_ordem_servico. A tabela já foi criada no banco?', queryError.message);
    } else {
      // Mapear o último relato gravado no banco para cada nr_sequencia
      const latestRelatoMap = new Map<number, { text: string; date: string | null }>();
      if (existingRelatos && existingRelatos.length > 0) {
        for (const r of existingRelatos) {
          if (!latestRelatoMap.has(r.nr_sequencia)) {
            latestRelatoMap.set(r.nr_sequencia, {
              text: (r.ds_relat_tecnico || '').trim(),
              date: r.dt_historico ? new Date(r.dt_historico).toISOString() : null
            });
          }
        }
      }

      // Preparar os relatos a serem inseridos
      const relatosToInsert: Array<{
        nr_sequencia: number;
        ds_relat_tecnico: string;
        dt_historico: string | null;
        nm_usuario: string | null;
      }> = [];

      for (const item of rawData) {
        if (item.NR_SEQUENCIA === undefined || item.NR_SEQUENCIA === null) {
          continue;
        }

        const nrSeq = Number(item.NR_SEQUENCIA);
        const novoRelato = (item.HISTORICO || item.DS_RELAT_TECNICO) ? cleanHTML(item.HISTORICO || item.DS_RELAT_TECNICO) : '';
        const novaDataStr = item.DT_HISTORICO ? new Date(item.DT_HISTORICO).toISOString() : null;

        // Só insere se houver relato técnico não nulo/vazio e for diferente do último gravado
        if (novoRelato !== '') {
          const ultimoGravado = latestRelatoMap.get(nrSeq);
          
          let isDifferent = true;
          if (ultimoGravado) {
            const dateChanged = novaDataStr && ultimoGravado.date
              ? new Date(novaDataStr).getTime() !== new Date(ultimoGravado.date).getTime()
              : false;
            const textChanged = novoRelato !== ultimoGravado.text;
            isDifferent = dateChanged || textChanged;
          }

          if (isDifferent) {
            relatosToInsert.push({
              nr_sequencia: nrSeq,
              ds_relat_tecnico: novoRelato,
              dt_historico: novaDataStr,
              nm_usuario: item.NM_USUARIO ? String(item.NM_USUARIO).trim() : null
            });
            latestRelatoMap.set(nrSeq, {
              text: novoRelato,
              date: novaDataStr
            });
          }
        }
      }

      if (relatosToInsert.length > 0) {
        console.log(`[Sync OS] Inserindo ${relatosToInsert.length} novos relatos no histórico...`);
        const { error: insertRelatoError } = await supabase
          .from('historico_ordem_servico')
          .insert(relatosToInsert);

        if (insertRelatoError) {
          console.error('[Sync OS] Erro ao inserir relatos na tabela historico_ordem_servico:', insertRelatoError.message);
        } else {
          console.log('[Sync OS] Histórico de relatos técnicos atualizado com sucesso.');
        }
      } else {
        console.log('[Sync OS] Nenhum relato técnico novo ou diferente detectado.');
      }
    }

    console.log(`[Sync OS] Sincronização realizada com sucesso! ${recordsChanged.length} registros inseridos/atualizados de ${recordsToInsert.length} recebidos.`);

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Sincronização de ordens de serviço concluída com sucesso.',
        upserted: recordsChanged.length,
        total_received: recordsToInsert.length
      }),
      { status: 200, headers: corsHeaders }
    );

  } catch (error: any) {
    console.error('[Sync OS] Falha no fluxo:', error);
    return new Response(
      JSON.stringify({
        success: false,
        error: error.message || 'Erro desconhecido na sincronização de ordens de serviço.'
      }),
      { status: 500, headers: corsHeaders }
    );
  }
});
