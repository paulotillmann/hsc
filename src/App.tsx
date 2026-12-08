import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import SessionTimeoutManager from './components/SessionTimeoutManager';
import PrivateRoute from './components/PrivateRoute';
import PermissionGuard from './components/PermissionGuard';
import DynamicRoute from './components/DynamicRoute';
import Layout from './components/Layout';
import Login from './pages/Login';

// Code splitting real: evita arrastar recharts, jspdf, pdfjs e framer-motion para o bundle inicial
const UpdatePassword = lazy(() => import('./pages/UpdatePassword'));
const Perfil = lazy(() => import('./pages/Perfil'));
const EtiquetaVisita = lazy(() => import('./pages/Recepcao/EtiquetaVisita'));
const Totem = lazy(() => import('./pages/Senhas/Totem'));
const PainelTV = lazy(() => import('./pages/Senhas/PainelTV'));
const PainelAtendente = lazy(() => import('./pages/Senhas/PainelAtendente'));
const PacientesInternados = lazy(() => import('./pages/PacientesInternados'));
const CentroCirurgico = lazy(() => import('./pages/CentroCirurgico'));
const OrdemServico = lazy(() => import('./pages/OrdemServico'));
const OrdemServicoMobile = lazy(() => import('./pages/OrdemServicoMobile'));
const ProntoAtendimento = lazy(() => import('./pages/ProntoAtendimento'));
const PainelTVPA = lazy(() => import('./pages/ProntoAtendimento/PainelTVPA'));
const EscutaLanding = lazy(() => import('./pages/EscutaSantaCasa/EscutaLanding'));
const NovaDenuncia = lazy(() => import('./pages/EscutaSantaCasa/NovaDenuncia'));
const ConfirmarConsultaPublica = lazy(() => import('./pages/CentroMedico/ConfirmarConsultaPublica'));
const HomeHub = lazy(() => import('./pages/HomeHub'));

const PageLoader: React.FC = () => (
  <div className="flex min-h-[50vh] w-full items-center justify-center">
    <div className="h-8 w-8 rounded-full border-4 border-primary border-t-transparent animate-spin" />
  </div>
);

const App: React.FC = () => {
  return (
    <AuthProvider>
      <SessionTimeoutManager />
      <BrowserRouter>
        <Suspense fallback={<PageLoader />}>
          <Routes>
          {/* Rota pública: Login */}
          <Route path="/" element={<Login />} />
          <Route path="/update-password" element={<UpdatePassword />} />

          {/* Canal de Escuta Público e Formulário (Totalmente Públicos - Sem Login) */}
          <Route path="/escuta-santa-casa" element={<EscutaLanding />} />
          <Route path="/escuta-santa-casa/nova-denuncia" element={<NovaDenuncia />} />

          {/* Tela Pública e Independente de Confirmação de Consulta do Paciente */}
          <Route path="/confirmar-consulta" element={<ConfirmarConsultaPublica />} />
          <Route path="/confirmar-consulta/:id" element={<ConfirmarConsultaPublica />} />

          {/* Rotas protegidas — exigem sessão ativa */}
          <Route element={<PrivateRoute />}>

            {/* Hub Inicial Centralizado (Estilo Tasy) */}
            <Route path="/home" element={<HomeHub />} />

            {/* Rota de Impressão (Sem Layout da aplicação) */}
            <Route
              path="/imprimir/etiqueta/:id"
              element={
                <PermissionGuard moduleSlug={['recepcao', 'recepcao-visitantes', 'recepcao-visao-geral']}>
                  <EtiquetaVisita />
                </PermissionGuard>
              }
            />

            {/* Rotas de Senhas (Sem Layout) */}
            <Route
              path="/totem"
              element={
                <PermissionGuard moduleSlug={['senhas', 'senhas-atendente', 'totem', 'recepcao']}>
                  <Totem />
                </PermissionGuard>
              }
            />
            <Route
              path="/painel-tv"
              element={
                <PermissionGuard moduleSlug={['senhas', 'senhas-atendente', 'painel-tv', 'recepcao']}>
                  <PainelTV />
                </PermissionGuard>
              }
            />

            {/* Rota de Pacientes Internados (Sem Layout) */}
            <Route
              path="/pacientes-internados"
              element={
                <PermissionGuard moduleSlug={['pacientes-internados', 'internacao']} allowTerminal="posto_internacao">
                  <PacientesInternados />
                </PermissionGuard>
              }
            />

            {/* Rota de Centro Cirúrgico (Sem Layout) */}
            <Route
              path="/centro-cirurgico"
              element={
                <PermissionGuard moduleSlug="centro-cirurgico">
                  <CentroCirurgico />
                </PermissionGuard>
              }
            />

            {/* Rota de Ordem de Serviço (Sem Layout) */}
            <Route
              path="/ordem-servico"
              element={
                <PermissionGuard moduleSlug={['ordem-servico', 'ordem-servico-mobile']}>
                  <OrdemServico />
                </PermissionGuard>
              }
            />
            <Route
              path="/ordem-servico-mobile"
              element={
                <PermissionGuard moduleSlug={['ordem-servico', 'ordem-servico-mobile']}>
                  <OrdemServicoMobile />
                </PermissionGuard>
              }
            />

            {/* Rotas de Pronto Atendimento e Painel TV PA (Sem Layout) */}
            <Route
              path="/pronto-atendimento"
              element={
                <PermissionGuard moduleSlug="pronto-atendimento" allowTerminal="pa">
                  <ProntoAtendimento />
                </PermissionGuard>
              }
            />
            <Route
              path="/pronto-atendimento/tv"
              element={
                <PermissionGuard moduleSlug={['pronto-atendimento', 'painel-pa']} allowTerminal="tv_pa">
                  <PainelTVPA />
                </PermissionGuard>
              }
            />
            <Route
              path="/painel-pa"
              element={
                <PermissionGuard moduleSlug={['pronto-atendimento', 'painel-pa']} allowTerminal="tv_pa">
                  <PainelTVPA />
                </PermissionGuard>
              }
            />

            <Route element={<Layout />}>
              {/* Perfil: rota pública para qualquer usuário autenticado */}
              <Route path="/perfil" element={<Perfil />} />

              {/* Rota Painel Atendente de Senhas */}
              <Route
                path="/senhas-atendente"
                element={
                  <PermissionGuard moduleSlug={['senhas', 'senhas-atendente', 'recepcao']}>
                    <PainelAtendente />
                  </PermissionGuard>
                }
              />

              {/* Rota dinâmica: resolve qualquer módulo cadastrado no banco */}
              {/* A permissão e o componente são resolvidos em DynamicRoute */}
              <Route path="/:moduleSlug/*" element={<DynamicRoute />} />
            </Route>
          </Route>

          {/* Fallback: qualquer rota desconhecida vai para login */}
          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
};

export default App;