// src/components/PermissionGuard.tsx
// Componente de proteção de rota/conteúdo baseado em permissão do perfil

import React from 'react';
import { ShieldOff } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { PermissionKey } from '../types/permissions';

interface PermissionGuardProps {
  permission?: PermissionKey;
  /** Slug(s) de módulo exigido(s) (basta ter acesso a um deles ou ser admin) */
  moduleSlug?: string | string[];
  /** Permite contas dedicadas de terminal/TV já redirecionadas pelo PrivateRoute */
  allowTerminal?: 'pa' | 'tv_pa' | 'posto_internacao';
  children: React.ReactNode;
  /** Conteúdo alternativo — se não fornecido, exibe tela padrão de acesso negado */
  fallback?: React.ReactNode;
}

const AccessDenied: React.FC = () => (
  <div className="flex flex-1 flex-col items-center justify-center min-h-[60vh] gap-6 p-8">
    <div className="flex items-center justify-center h-20 w-20 rounded-full bg-destructive/10 text-destructive">
      <ShieldOff className="h-10 w-10" />
    </div>
    <div className="text-center max-w-sm">
      <h2 className="text-xl font-bold text-foreground mb-2">Acesso Restrito</h2>
      <p className="text-muted-foreground text-sm leading-relaxed">
        Você não tem permissão para acessar esta área.
        Entre em contato com o administrador do sistema para solicitar acesso.
      </p>
    </div>
  </div>
);

const ProfileLoading: React.FC = () => (
  <div className="flex flex-1 flex-col items-center justify-center min-h-[60vh] gap-4">
    <div className="h-8 w-8 rounded-full border-4 border-primary border-t-transparent animate-spin" />
    <p className="text-sm text-muted-foreground font-medium">Carregando permissões...</p>
  </div>
);

const PermissionGuard: React.FC<PermissionGuardProps> = ({
  permission,
  moduleSlug,
  allowTerminal,
  children,
  fallback,
}) => {
  const { profileLoaded, profile, session } = useAuth();
  const { can, canAccess, isAdmin } = usePermissions();

  // Aguarda o perfil ser carregado antes de julgar permissões
  // Evita exibir "Acesso Negado" durante a inicialização do auth
  if (!profileLoaded) {
    return <ProfileLoading />;
  }

  // Bloqueio defensivo no cliente caso usuário esteja bloqueado
  if (profile?.is_blocked) {
    return fallback ? <>{fallback}</> : <AccessDenied />;
  }

  // Libera terminais dedicados quando explicitamente autorizados para esta rota
  if (allowTerminal) {
    const userEmail = (session?.user?.email || profile?.email || '').toLowerCase();
    const roleSlug = profile?.roles?.slug?.toLowerCase() || '';
    if (allowTerminal === 'pa' && (roleSlug === 'enfermagem_pa' || userEmail === 'pa@email.com')) {
      return <>{children}</>;
    }
    if (allowTerminal === 'tv_pa' && (roleSlug === 'tv_pa' || userEmail === 'tvpa@email.com')) {
      return <>{children}</>;
    }
    if (allowTerminal === 'posto_internacao' && Boolean(profile?.setor_usuarios)) {
      return <>{children}</>;
    }
  }

  if (permission && !can(permission)) {
    return fallback ? <>{fallback}</> : <AccessDenied />;
  }

  if (moduleSlug && !isAdmin) {
    const slugs = Array.isArray(moduleSlug) ? moduleSlug : [moduleSlug];
    const hasAnyModule = slugs.some((s) => canAccess(s));
    if (!hasAnyModule) {
      return fallback ? <>{fallback}</> : <AccessDenied />;
    }
  }

  return <>{children}</>;
};

export default PermissionGuard;
