import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  LayoutDashboard, Building2, Truck, CheckSquare, Wrench,
  FileText, IdCard, Receipt, KeyRound, LogOut, Menu, X, Eye, ArrowLeft, Gauge,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { formatCnpj } from './ui';
import { NotificationBell } from '../../components/NotificationBell';
import { GESTAO_VEICULOS_SUBMENU } from './gestaoVeiculos/util';

type ItemMenu = { to: string; label: string; icon: typeof Truck; end?: boolean; filhos?: { to: string; label: string; end?: boolean }[] };

const MENU: ItemMenu[] = [
  { to: '/portal', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/portal/empresa', label: 'Cadastro da Empresa', icon: Building2 },
  { to: '/portal/veiculos', label: 'Meus Veículos', icon: Truck },
  { to: '/portal/gestao-veiculos', label: 'Gestão de Veículos', icon: Gauge, filhos: GESTAO_VEICULOS_SUBMENU },
  { to: '/portal/ordens-servico', label: 'Ordens de Serviço', icon: CheckSquare },
  { to: '/portal/manutencao', label: 'Manutenção', icon: Wrench },
  { to: '/portal/documentos', label: 'Nota Fiscal', icon: FileText },
  { to: '/portal/financeiro', label: 'Financeiro', icon: Receipt },
  { to: '/portal/motoristas', label: 'Motoristas', icon: IdCard },
  { to: '/portal/meu-acesso', label: 'Meu Acesso', icon: KeyRound },
];

/** Layout exclusivo do Portal do Gestor de Frota (cliente PJ). */
export function PortalLayout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const empresa = user?.cliente?.empresa || user?.cliente?.nome || user?.nome;
  const impersonating = !!user?.impersonatedBy;

  const nav = (
    <nav aria-label="Portal do Gestor de Frota" className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-4">
      {MENU.map(({ to, label, icon: Icon, end, filhos }) => (
        <div key={to}>
          <NavLink
            to={to}
            end={end}
            onClick={() => setOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                isActive && !filhos ? 'bg-primary/10 text-link' : isActive ? 'text-link' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
          >
            <Icon size={17} aria-hidden="true" />
            {label}
          </NavLink>
          {filhos && (
            <div className="mb-1 ml-[1.35rem] mt-0.5 flex flex-col gap-0.5 border-l border-border pl-3">
              {filhos.map(f => (
                <NavLink
                  key={f.to}
                  to={f.to}
                  end={f.end}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    `rounded-md px-2 py-1.5 text-[13px] transition-colors ${
                      isActive ? 'bg-primary/10 font-medium text-link' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                >
                  {f.label}
                </NavLink>
              ))}
            </div>
          )}
        </div>
      ))}
    </nav>
  );

  const brand = (
    <div className="border-b border-border px-5 py-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-link">Portal do Gestor de Frota</p>
        <NotificationBell basePath="/portal-gestor/notificacoes" align="left" className="-mr-2 -mt-2 hidden lg:block" />
      </div>
      <p className="mt-1 truncate text-sm font-semibold text-foreground" title={empresa}>{empresa}</p>
      <p className="text-xs text-muted-foreground">{formatCnpj(user?.cliente?.cnpj)}</p>
      {user?.oficina?.nome && <p className="mt-2 truncate text-xs text-muted-foreground">Oficina: {user.oficina.nome}</p>}
    </div>
  );

  const footer = (
    <div className="border-t border-border p-3">
      <button
        type="button"
        onClick={() => logout()}
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        {impersonating
          ? <><ArrowLeft size={17} aria-hidden="true" /> Fechar visualização</>
          : <><LogOut size={17} aria-hidden="true" /> Sair</>}
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      {impersonating && (
        <div role="status" className="sticky top-0 z-40 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-amber-500/40 bg-amber-100 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100 lg:pl-64">
          <span className="inline-flex items-center gap-2">
            <Eye size={16} aria-hidden="true" />
            Você está visualizando o portal como <strong>{empresa}</strong> (somente leitura).
          </span>
          <button type="button" onClick={() => logout()} className="inline-flex items-center gap-1 rounded-md border border-amber-600/40 px-2 py-0.5 font-medium hover:bg-amber-200 dark:hover:bg-amber-900">
            <ArrowLeft size={14} aria-hidden="true" /> Fechar visualização
          </button>
        </div>
      )}
      {/* Sidebar desktop */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-border bg-card lg:flex">
        {brand}
        {nav}
        {footer}
      </aside>

      {/* Topbar mobile */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-card px-4 py-3 lg:hidden">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-link">Portal do Gestor</p>
          <p className="truncate text-sm font-semibold">{empresa}</p>
        </div>
        <div className="flex items-center gap-1">
          <NotificationBell basePath="/portal-gestor/notificacoes" />
          <button type="button" aria-label={open ? 'Fechar menu' : 'Abrir menu'} onClick={() => setOpen(!open)} className="rounded-lg p-2 hover:bg-muted">
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-card shadow-xl">
            {brand}
            {nav}
            {footer}
          </aside>
        </div>
      )}

      <div className="flex min-h-[calc(100vh-57px)] flex-col lg:ml-64 lg:min-h-screen">
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mx-auto max-w-7xl">
            <Outlet />
          </div>
        </main>
        <footer className="border-t border-border px-4 py-4 text-center text-xs tracking-wide text-muted-foreground sm:px-6 lg:px-8">
          Desenvolvido por <span className="font-semibold text-foreground">Suzano IT</span>
        </footer>
      </div>
    </div>
  );
}
