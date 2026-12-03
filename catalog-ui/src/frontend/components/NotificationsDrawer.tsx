import type { NotificationItem } from '../types.ts';

interface NotificationsDrawerProps {
  open: boolean;
  notifications: NotificationItem[];
  onClose: () => void;
  onClearAll: () => void;
  onClearOne: (id: number) => void;
  onViewCapability: (capabilityId: string) => void;
}

export function NotificationsDrawer({
  open,
  notifications,
  onClose,
  onClearAll,
  onClearOne,
  onViewCapability,
}: NotificationsDrawerProps) {
  return (
    <>
      <div
        className={`drawer-backdrop ${open ? 'open' : ''}`}
        onClick={onClose}
        aria-hidden={!open}
      />
      <aside className={`drawer ${open ? 'open' : ''}`} aria-label="Notifications">
        <div className="drawer-head">
          <div>
            <h2 style={{ margin: 0 }}>Notifications</h2>
            <div className="muted small">
              {notifications.length > 0
                ? `${notifications.length} notification${notifications.length === 1 ? '' : 's'}`
                : 'All caught up'}
            </div>
          </div>
          <div className="row">
            {notifications.length > 0 ? (
              <button type="button" className="text-btn" onClick={onClearAll}>
                Clear all
              </button>
            ) : null}
            <button
              type="button"
              className="icon-btn"
              aria-label="Close notifications"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </div>

        <div className="drawer-list">
          {notifications.length > 0 ? (
            notifications.map((notif) => (
              <article key={notif.id} className="notification">
                <div className="notification-top">
                  <div>
                    <strong>{notif.title}</strong>
                    <div className="muted small">{notif.item}</div>
                  </div>
                  <small>{notif.time}</small>
                </div>
                <p>{notif.body}</p>
                <div className="notification-actions">
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => onViewCapability(notif.targetCapabilityId)}
                  >
                    View details
                  </button>
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => onClearOne(notif.id)}
                  >
                    Clear
                  </button>
                </div>
              </article>
            ))
          ) : (
            <div className="blank">
              <div className="symbol">✓</div>
              <h3>No notifications</h3>
              <p className="muted">You're all caught up.</p>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
