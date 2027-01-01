import type { RouteId } from '../types/navigation';

interface IconProps {
  size?: number;
  className?: string;
}

function SvgBase({
  size = 18,
  className,
  children,
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      className="brand-icon"
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="cl-brand-grad" x1="0" y1="0" x2="28" y2="28">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="100%" stopColor="#0ea5e9" />
        </linearGradient>
      </defs>
      <rect width="28" height="28" rx="8" fill="url(#cl-brand-grad)" />
      <circle cx="12.5" cy="12.5" r="5" stroke="#eff6ff" strokeWidth="2.1" />
      <path
        d="M16.4 16.4L20.8 20.8"
        stroke="#a5f3fc"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="12.5" cy="12.5" r="1.5" fill="#a5f3fc" />
    </svg>
  );
}

export function IconDashboard(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </SvgBase>
  );
}

export function IconCode(props: IconProps) {
  return (
    <SvgBase {...props}>
      <polyline points="8 7 3 12 8 17" />
      <polyline points="16 7 21 12 16 17" />
      <line x1="14" y1="5" x2="10" y2="19" />
    </SvgBase>
  );
}

export function IconDsa(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle cx="12" cy="5" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M10.8 7.2L7.2 15.8" />
      <path d="M13.2 7.2L16.8 15.8" />
    </SvgBase>
  );
}

export function IconFlowchart(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect x="8" y="3" width="8" height="4.5" rx="1" />
      <polygon points="12 10 17 14 12 18 7 14" />
      <path d="M12 7.5V10" />
      <path d="M12 18V21" />
      <path d="M7 14H4V21H12" />
    </SvgBase>
  );
}

export function IconSpark(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 17l.7 1.8L21.5 19.5l-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z" />
    </SvgBase>
  );
}

export function IconFolder(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </SvgBase>
  );
}

export function IconHistory(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <polyline points="3 3 3 8 8 8" />
      <path d="M12 7v5l3 2" />
    </SvgBase>
  );
}

export function IconSettings(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </SvgBase>
  );
}

export function IconMenu(props: IconProps) {
  return (
    <SvgBase {...props}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="18" x2="20" y2="18" />
    </SvgBase>
  );
}

export function IconClose(props: IconProps) {
  return (
    <SvgBase {...props}>
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </SvgBase>
  );
}

export function IconPanelCollapse({
  collapsed,
  size = 17,
}: {
  collapsed: boolean;
  size?: number;
}) {
  return (
    <SvgBase size={size}>
      {collapsed ? (
        <polyline points="9 6 15 12 9 18" />
      ) : (
        <polyline points="15 6 9 12 15 18" />
      )}
    </SvgBase>
  );
}

export function IconRefresh(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
      <polyline points="21 3 21 8 16 8" />
    </SvgBase>
  );
}

export function IconPlay(props: IconProps) {
  return (
    <SvgBase {...props}>
      <polygon points="7 4 20 12 7 20 7 4" />
    </SvgBase>
  );
}

export function IconBug(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect x="8" y="8" width="8" height="10" rx="4" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
      <path d="M4 13h4M16 13h4M5 8l3 2M19 8l-3 2M5 18l3-2M19 18l-3-2" />
    </SvgBase>
  );
}

export function IconArrowRight(props: IconProps) {
  return (
    <SvgBase {...props}>
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="13 6 19 12 13 18" />
    </SvgBase>
  );
}

export function IconShield(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
      <polyline points="9.5 12 11.2 13.7 14.8 10" />
    </SvgBase>
  );
}

export function IconInfo(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <line x1="12" y1="11" x2="12" y2="16" />
      <circle cx="12" cy="8" r="0.6" fill="currentColor" stroke="none" />
    </SvgBase>
  );
}

export function IconMic(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0" />
      <line x1="12" y1="17" x2="12" y2="22" />
      <line x1="8" y1="22" x2="16" y2="22" />
    </SvgBase>
  );
}

export function IconSend(props: IconProps) {
  return (
    <SvgBase {...props}>
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </SvgBase>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <SvgBase {...props}>
      <polyline points="20 6 9 17 4 12" />
    </SvgBase>
  );
}

export function RouteIcon({
  route,
  size = 18,
}: {
  route: RouteId;
  size?: number;
}) {
  switch (route) {
    case 'dashboard':
      return <IconDashboard size={size} />;
    case 'studio':
      return <IconCode size={size} />;
    case 'dsa':
      return <IconDsa size={size} />;
    case 'flowchart':
      return <IconFlowchart size={size} />;
    case 'ai':
      return <IconSpark size={size} />;
    case 'explorer':
      return <IconFolder size={size} />;
    case 'history':
      return <IconHistory size={size} />;
    case 'settings':
      return <IconSettings size={size} />;
  }
}
