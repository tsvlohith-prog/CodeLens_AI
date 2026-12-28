import { useEffect, useState, type ReactNode } from 'react';
import {
  BrandMark,
  IconClose,
  IconMenu,
  IconPanelCollapse,
  IconRefresh,
  RouteIcon,
} from '../components/Icons';
import { StatusBadge } from '../components/StatusBadge';
import type { BackendHealthSnapshot } from '../hooks/useBackendHealth';
import {
  getNavItem,
  NAV_GROUPS,
  NAV_ITEMS,
  type RouteId,
} from '../types/navigation';

interface AppShellProps {
  activeRoute: RouteId;
  onNavigate: (route: RouteId) => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  backend: BackendHealthSnapshot;
  children: ReactNode;
}

export function AppShell({
  activeRoute,
  onNavigate,
  sidebarCollapsed,
  onToggleSidebar,
  backend,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const currentNav = getNavItem(activeRoute);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [activeRoute]);

  // Always reset mobile drawer when crossing the desktop/mobile breakpoint
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(max-width: 900px)');
    const handleChange = () => {
      setMobileMenuOpen(false);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  const handleSelectRoute = (route: RouteId) => {
    onNavigate(route);
    setMobileMenuOpen(false);
  };

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop${mobileMenuOpen ? ' sidebar-backdrop--open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={[
          'sidebar',
          sidebarCollapsed ? 'sidebar--collapsed' : '',
          mobileMenuOpen ? 'sidebar--mobile-open' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-label="Primary navigation"
      >
        <div className="sidebar-brand">
          <a
            href="#dashboard"
            className="brand-link"
            onClick={(event) => {
              event.preventDefault();
              handleSelectRoute('dashboard');
            }}
            aria-label="CodeLens AI Dashboard"
          >
            <BrandMark size={28} />
            <span className="brand-text">
              <span className="brand-name">CodeLens AI</span>
              <span className="brand-tag">IDE Workspace</span>
            </span>
          </a>

          <button
            type="button"
            className="btn btn--ghost btn--icon sidebar-close-btn"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
          >
            <IconClose size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => {
            const items = NAV_ITEMS.filter((item) => item.group === group.id);
            return (
              <div className="nav-group" key={group.id}>
                <span className="nav-group-label">{group.label}</span>
                {items.map((item) => {
                  const isActive = item.id === activeRoute;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`nav-item${isActive ? ' nav-item--active' : ''}`}
                      onClick={() => handleSelectRoute(item.id)}
                      aria-current={isActive ? 'page' : undefined}
                      title={sidebarCollapsed ? item.label : undefined}
                    >
                      <span className="nav-item-icon">
                        <RouteIcon route={item.id} size={18} />
                      </span>
                      <span className="nav-item-label">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-footer-meta">
            <span>Phase 1 Shell</span>
            <span className="mono">
              {backend.health ? `v${backend.health.version}` : 'API —'}
            </span>
          </div>
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onToggleSidebar}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <IconPanelCollapse collapsed={sidebarCollapsed} />
            {!sidebarCollapsed ? <span>Collapse</span> : null}
          </button>
        </div>
      </aside>

      <div
        className={`app-main${sidebarCollapsed ? ' app-main--collapsed' : ''}`}
      >
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="btn btn--ghost btn--icon mobile-menu-btn"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
            >
              <IconMenu size={19} />
            </button>

            <div className="topbar-breadcrumb">
              <span className="breadcrumb-root">CodeLens AI</span>
              <span className="breadcrumb-sep" aria-hidden="true">
                /
              </span>
              <span className="breadcrumb-current">{currentNav.label}</span>
            </div>
          </div>

          <div className="topbar-right">
            <StatusBadge state={backend.state} />
            <button
              type="button"
              className="btn btn--sm"
              onClick={backend.retry}
              disabled={backend.state === 'checking'}
              aria-label="Retry backend health check"
              title="Re-check backend health"
            >
              <IconRefresh size={14} />
              <span className="topbar-retry-label">Retry</span>
            </button>
          </div>
        </header>

        <main className="page-viewport page-enter" key={activeRoute}>
          {children}
        </main>
      </div>
    </div>
  );
}
