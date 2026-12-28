export type ConnectionState = 'checking' | 'connected' | 'disconnected';

interface StatusBadgeProps {
  state: ConnectionState;
}

const STATUS_LABELS: Record<ConnectionState, string> = {
  checking: 'Checking backend…',
  connected: 'Backend connected',
  disconnected: 'Backend offline',
};

export function StatusBadge({ state }: StatusBadgeProps) {
  return (
    <span className={`status-badge status-badge--${state}`} role="status">
      <span className="status-dot" aria-hidden="true" />
      <span>{STATUS_LABELS[state]}</span>
    </span>
  );
}
