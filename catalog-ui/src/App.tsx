import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiClientError,
  fetchCapabilities,
  fetchCategories,
} from './frontend/api/capabilitiesApi.ts';
import { CapabilitiesView } from './frontend/components/CapabilitiesView.tsx';
import { CapabilityDetailView } from './frontend/components/CapabilityDetailView.tsx';
import { CompareView } from './frontend/components/CompareView.tsx';
import { ContributeView } from './frontend/components/ContributeView.tsx';
import { HomeView } from './frontend/components/HomeView.tsx';
import {
  BellIcon,
  CompareIcon,
  ContributeIcon,
  GridIcon,
  HomeIcon,
  RadarIcon,
  SavedIcon,
} from './frontend/components/Icons.tsx';
import { Modal } from './frontend/components/Modal.tsx';
import { NotificationsDrawer } from './frontend/components/NotificationsDrawer.tsx';
import { RadarView } from './frontend/components/RadarView.tsx';
import { SavedItemsView } from './frontend/components/SavedItemsView.tsx';
import { Toast } from './frontend/components/Toast.tsx';
import type {
  Capability,
  CapabilityTypeTab,
  CategoriesPayload,
  NotificationItem,
  PageName,
} from './frontend/types.ts';

const SAVED_STORAGE_KEY = 'cdw_capability_hub_saved_ids';

const NAV_PAGES: Array<{ page: PageName; icon: () => React.JSX.Element }> = [
  { page: 'Home', icon: HomeIcon },
  { page: 'Capabilities', icon: GridIcon },
  { page: 'AI Capability Radar', icon: RadarIcon },
  { page: 'Compare', icon: CompareIcon },
  { page: 'Saved Items', icon: SavedIcon },
  { page: 'Contribute', icon: ContributeIcon },
];

const INITIAL_NOTIFICATIONS: NotificationItem[] = [
  {
    id: 1,
    title: 'SQL Review updated',
    item: 'SQL Review · Skill',
    body: 'The SQL Review skill has refreshed information from its connected sources.',
    time: '10 min ago',
    unread: true,
    targetCapabilityId: 'ai-platform/sql-review',
  },
  {
    id: 2,
    title: 'Capability details updated',
    item: 'GitHub MCP Server · MCP Server',
    body: 'New information is available in the capability details.',
    time: 'Yesterday',
    unread: true,
    targetCapabilityId: 'github/github-mcp-server',
  },
];

function loadSavedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(SAVED_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
    return [];
  } catch {
    return [];
  }
}

export default function App() {
  const [page, setPage] = useState<PageName>('Home');
  const [activeType, setActiveType] = useState<CapabilityTypeTab>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [detailId, setDetailId] = useState<string>('ai-platform/sql-review');

  const [savedIds, setSavedIds] = useState<string[]>(() => loadSavedIds());
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [catalogById, setCatalogById] = useState<Record<string, Capability>>({});

  const [categories, setCategories] = useState<CategoriesPayload | null>(null);
  const [categoriesLoading, setCategoriesLoading] = useState<boolean>(true);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [categoriesReloadNonce, setCategoriesReloadNonce] = useState<number>(0);

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>(
    INITIAL_NOTIFICATIONS,
  );

  const [modalState, setModalState] = useState<{
    open: boolean;
    title: string;
    message: string;
  }>({ open: false, title: '', message: '' });

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [contextMenu, setContextMenu] = useState<{
    open: boolean;
    x: number;
    y: number;
  }>({ open: false, x: 0, y: 0 });

  useEffect(() => {
    document.title = 'CDW | AI Capability Hub';
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedIds));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }, [savedIds]);

  // Load categories for Home counts
  useEffect(() => {
    const controller = new AbortController();
    setCategoriesLoading(true);
    setCategoriesError(null);

    fetchCategories(controller.signal)
      .then((res) => {
        setCategories(res.data);
        setCategoriesError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to reach the capability catalogue API.';
        setCategoriesError(message);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCategoriesLoading(false);
        }
      });

    return () => controller.abort();
  }, [categoriesReloadNonce]);

  // Hydrate catalog map for Saved Items and Compare views
  useEffect(() => {
    const controller = new AbortController();
    fetchCapabilities({}, controller.signal)
      .then((res) => {
        const nextMap: Record<string, Capability> = {};
        for (const item of res.data) {
          nextMap[item.id] = item;
        }
        setCatalogById(nextMap);
      })
      .catch(() => {
        // Non-fatal: active views surface their own errors
      });

    return () => controller.abort();
  }, []);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2200);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
        setModalState((prev) => ({ ...prev, open: false }));
        setContextMenu((prev) => ({ ...prev, open: false }));
      }
    };

    const handleGlobalClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('#contextMenu')) {
        setContextMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('click', handleGlobalClick);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('click', handleGlobalClick);
    };
  }, []);

  const navigateTo = useCallback((nextPage: PageName) => {
    setPage(nextPage);
    setContextMenu((prev) => ({ ...prev, open: false }));
  }, []);

  const handleSelectCategoryTab = useCallback((tab: CapabilityTypeTab) => {
    setActiveType(tab);
    setSearchQuery('');
    setPage('Capabilities');
  }, []);

  const handleOpenDetail = useCallback((id: string) => {
    setDetailId(id);
    setPage('Capability Details');
  }, []);

  const handleToggleSave = useCallback((id: string) => {
    setSavedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }, []);

  const handleAddToCompare = useCallback(
    (capability: Capability) => {
      setCatalogById((prev) => ({ ...prev, [capability.id]: capability }));

      if (compareIds.includes(capability.id)) return;

      if (compareIds.length > 0) {
        const firstItem = catalogById[compareIds[0]];
        if (firstItem && firstItem.capabilityType !== capability.capabilityType) {
          setModalState({
            open: true,
            title: 'Different types selected',
            message:
              'You can compare capabilities only when they belong to the same type. Remove the current selection to start a new comparison.',
          });
          return;
        }
      }

      if (compareIds.length >= 3) {
        setModalState({
          open: true,
          title: 'Comparison limit reached',
          message: 'You can compare a maximum of three capabilities at a time.',
        });
        return;
      }

      setCompareIds((prev) => [...prev, capability.id]);
      showToast('Added to Compare');
    },
    [catalogById, compareIds, showToast],
  );

  const handleRemoveCompare = useCallback((id: string) => {
    setCompareIds((prev) => prev.filter((item) => item !== id));
  }, []);

  const handleClearCompare = useCallback(() => {
    setCompareIds([]);
  }, []);

  const handleOpenDrawer = useCallback(() => {
    setDrawerOpen(true);
    setNotifications((prev) => prev.map((item) => ({ ...item, unread: false })));
  }, []);

  const handleClearNotification = useCallback(
    (id: number) => {
      setNotifications((prev) => prev.filter((item) => item.id !== id));
      showToast('Notification cleared');
    },
    [showToast],
  );

  const handleClearAllNotifications = useCallback(() => {
    setNotifications([]);
    showToast('All notifications cleared');
  }, [showToast]);

  const savedCapabilities = useMemo(
    () =>
      savedIds
        .map((id) => catalogById[id])
        .filter((item): item is Capability => Boolean(item)),
    [catalogById, savedIds],
  );

  const compareCapabilities = useMemo(
    () =>
      compareIds
        .map((id) => catalogById[id])
        .filter((item): item is Capability => Boolean(item)),
    [catalogById, compareIds],
  );

  const hasUnreadNotifications = notifications.some((item) => item.unread);
  const breadcrumb = page === 'Capability Details' ? 'Capabilities / Details' : page;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">CDW</div>
        <div className="nav-label">Workspace</div>
        <nav className="nav" aria-label="Workspace navigation">
          {NAV_PAGES.map(({ page: navPage, icon: IconComponent }) => (
            <button
              key={navPage}
              type="button"
              className={page === navPage ? 'active' : ''}
              data-page={navPage}
              onClick={() => navigateTo(navPage)}
              onContextMenu={
                navPage === 'Contribute'
                  ? (event) => {
                      event.preventDefault();
                      setContextMenu({
                        open: true,
                        x: Math.min(event.clientX, window.innerWidth - 180),
                        y: Math.min(event.clientY, window.innerHeight - 100),
                      });
                    }
                  : undefined
              }
            >
              <span className="ico">
                <IconComponent />
              </span>
              <span>{navPage}</span>
            </button>
          ))}
        </nav>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="crumb">
            CDW <span style={{ color: '#c0c5ce' }}>/</span> <span>{breadcrumb}</span>
          </div>
          <div className="top-actions">
            <button
              type="button"
              className="icon-btn"
              aria-label="Open notifications"
              title="Notifications"
              onClick={handleOpenDrawer}
            >
              <BellIcon />
              {hasUnreadNotifications ? <span className="dot" /> : null}
            </button>
            <div className="avatar" title="User">
              U
            </div>
          </div>
        </header>

        <div className="content">
          {page === 'Home' ? (
            <HomeView
              categories={categories}
              loading={categoriesLoading}
              error={categoriesError}
              onRetry={() => setCategoriesReloadNonce((n) => n + 1)}
              onNavigate={navigateTo}
              onSelectCategoryTab={handleSelectCategoryTab}
            />
          ) : null}

          {page === 'Capabilities' ? (
            <CapabilitiesView
              activeType={activeType}
              searchQuery={searchQuery}
              savedIds={savedIds}
              compareIds={compareIds}
              onSelectType={handleSelectCategoryTab}
              onSearchChange={setSearchQuery}
              onToggleSave={handleToggleSave}
              onAddToCompare={handleAddToCompare}
              onOpenDetail={handleOpenDetail}
            />
          ) : null}

          {page === 'Capability Details' ? (
            <CapabilityDetailView
              capabilityId={detailId}
              isSaved={savedIds.includes(detailId)}
              isInCompare={compareIds.includes(detailId)}
              onBack={() => navigateTo('Capabilities')}
              onToggleSave={handleToggleSave}
              onAddToCompare={handleAddToCompare}
            />
          ) : null}

          {page === 'Compare' ? (
            <CompareView
              selectedCapabilities={compareCapabilities}
              onRemoveCompare={handleRemoveCompare}
              onClearCompare={handleClearCompare}
              onBrowseCapabilities={() => navigateTo('Capabilities')}
            />
          ) : null}

          {page === 'Saved Items' ? (
            <SavedItemsView
              savedCapabilities={savedCapabilities}
              savedIds={savedIds}
              compareIds={compareIds}
              onToggleSave={handleToggleSave}
              onAddToCompare={handleAddToCompare}
              onOpenDetail={handleOpenDetail}
              onExploreCapabilities={() => navigateTo('Capabilities')}
            />
          ) : null}

          {page === 'AI Capability Radar' ? <RadarView /> : null}

          {page === 'Contribute' ? <ContributeView /> : null}
        </div>
      </main>

      <NotificationsDrawer
        open={drawerOpen}
        notifications={notifications}
        onClose={() => setDrawerOpen(false)}
        onClearAll={handleClearAllNotifications}
        onClearOne={handleClearNotification}
        onViewCapability={(capId) => {
          setDrawerOpen(false);
          handleOpenDetail(capId);
        }}
      />

      {contextMenu.open ? (
        <div
          id="contextMenu"
          className="context"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            type="button"
            onClick={() => {
              navigateTo('Contribute');
            }}
          >
            Open Contribute
          </button>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText('Contribute');
              setContextMenu((prev) => ({ ...prev, open: false }));
              showToast('Copied');
            }}
          >
            Copy section name
          </button>
        </div>
      ) : null}

      <Toast message={toastMessage} />

      <Modal
        open={modalState.open}
        title={modalState.title}
        message={modalState.message}
        onClose={() => setModalState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
