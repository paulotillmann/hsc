-- =====================================================================
-- MIGRATION: PERMITIR EDIÇÃO DE pa_tv_* EM app_settings PARA MÓDULO PA
-- DATA: 08/12/2026
-- DESCRITIVO: Permite que usuários do módulo Pronto Atendimento e
--             terminais PA (pa@email.com / tvpa@email.com) atualizem
--             exclusivamente as chaves pa_tv_video_url e pa_tv_ticker_text
--             em public.app_settings, mantendo todas as demais chaves
--             (SMTP, RH, sessão) estritamente bloqueadas.
-- =====================================================================

DROP POLICY IF EXISTS "app_settings_pa_tv_manage" ON public.app_settings;

CREATE POLICY "app_settings_pa_tv_manage"
ON public.app_settings
FOR ALL
TO authenticated
USING (
  key IN ('pa_tv_video_url', 'pa_tv_ticker_text')
  AND (
    public.user_has_module('pronto-atendimento')
    OR public.user_has_module('painel-pa')
    OR public.user_is_pa_terminal()
  )
)
WITH CHECK (
  key IN ('pa_tv_video_url', 'pa_tv_ticker_text')
  AND (
    public.user_has_module('pronto-atendimento')
    OR public.user_has_module('painel-pa')
    OR public.user_is_pa_terminal()
  )
);
