import { useEffect, useRef, type ReactNode } from "react";
import { MorphIcon } from "@musistudio/lucide-morph-react";
import { collapseSidebarToExpandInspectorMorph } from "@/lib/morph-icon";
import { useSlidingIndicator } from "@/components/ui/sliding-indicator";
import {
  AppCopy,
  Button,
  cn,
  LucideIcon,
  NavigationId,
  ViewId,
  viewUsesInternalScroll
} from "../shared/index";

export type MainNavigationItem = {
  icon: LucideIcon;
  id: NavigationId;
};

export type SidebarNavigationGroup = {
  id: "advanced" | "monitor" | "setup" | "workspace";
  items: MainNavigationItem[];
  label: string;
};

const sidebarNavigationGroupDefinitions: Array<{
  id: SidebarNavigationGroup["id"];
  itemIds: NavigationId[];
  label: string;
}> = [
  { id: "workspace", itemIds: ["overview"], label: "Workspace" },
  { id: "setup", itemIds: ["providers", "profile", "routing"], label: "Setup" },
  { id: "monitor", itemIds: ["logs", "observability"], label: "Monitor" },
  { id: "advanced", itemIds: ["virtual-models", "models", "api-keys", "extensions"], label: "Advanced" }
];

export function groupSidebarNavigation(visibleNavigation: MainNavigationItem[]): SidebarNavigationGroup[] {
  const navigationById = new Map(visibleNavigation.map((item) => [item.id, item]));
  return sidebarNavigationGroupDefinitions
    .map((group) => ({
      id: group.id,
      items: group.itemIds
        .map((id) => navigationById.get(id))
        .filter((item): item is MainNavigationItem => Boolean(item)),
      label: group.label
    }))
    .filter((group) => group.items.length > 0);
}

// Both desktop distributions share navigation, window chrome and scrolling.
// Service controls, settings and the page tree belong to the caller.
export function WorkspaceLayout({
  activeView,
  compactLayout,
  copy,
  isMac,
  needsTrafficLightSafeArea,
  onSelectNavigationItem,
  onToggleSidebar,
  shouldReduceMotion,
  sidebarOpen,
  visibleNavigation,
  windowControlSafeAreaWidth,
  controls,
  titleBar,
  reserveTitleBarEnd,
  footer,
  banner,
  children
}: {
  activeView: ViewId;
  compactLayout: boolean;
  copy: AppCopy;
  isMac: boolean;
  needsTrafficLightSafeArea: boolean;
  onSelectNavigationItem: (id: NavigationId) => void;
  onToggleSidebar: () => void;
  shouldReduceMotion: boolean | null;
  sidebarOpen: boolean;
  visibleNavigation: MainNavigationItem[];
  windowControlSafeAreaWidth: number;
  controls?: ReactNode;
  titleBar: ReactNode;
  reserveTitleBarEnd?: boolean;
  footer: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
}) {
  const navigationGroups = groupSidebarNavigation(visibleNavigation);
  const previousSidebarOpen = useRef(sidebarOpen);
  const navRef = useRef<HTMLElement>(null);
  const navIndicator = useSlidingIndicator(navRef, '[data-sliding-item="true"][aria-current="page"]', `${activeView}:${compactLayout}`);

  useEffect(() => {
    if (previousSidebarOpen.current === sidebarOpen) {
      return;
    }
    previousSidebarOpen.current = sidebarOpen;
    if (typeof document === "undefined") {
      return;
    }
    document.documentElement.dataset.sidebarAnimating = "true";
    const timer = window.setTimeout(() => {
      delete document.documentElement.dataset.sidebarAnimating;
      window.dispatchEvent(new Event("ccr:sidebar-settled"));
    }, 220);
    return () => {
      window.clearTimeout(timer);
      delete document.documentElement.dataset.sidebarAnimating;
    };
  }, [sidebarOpen]);

  return (
    <>
      <div
        className={cn(
          "app-no-drag app-window-controls pointer-events-auto absolute top-2 z-[90] flex items-center",
          isMac ? "left-[84px] gap-0.5" : "left-3 gap-1"
        )}
      >
        <Button
          aria-controls="primary-sidebar"
          aria-expanded={sidebarOpen}
          aria-label={sidebarOpen ? copy.sidebar.collapse : copy.sidebar.expand}
          className="app-sidebar-toggle inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent p-0 text-muted-foreground outline-none transition-[background-color,color,transform] duration-75 hover:bg-secondary hover:text-foreground active:scale-[0.95] focus-visible:ring-2 focus-visible:ring-ring/35"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={onToggleSidebar}
          title={sidebarOpen ? copy.sidebar.collapse : copy.sidebar.expand}
          type="button"
          unstyled
        >
          <MorphIcon
            active={!sidebarOpen}
            asset={collapseSidebarToExpandInspectorMorph}
            color="currentColor"
            duration={shouldReduceMotion ? 0 : 160}
            size={16}
            strokeWidth={2}
          />
        </Button>
        {controls}
      </div>

      <aside
        aria-hidden={!sidebarOpen}
        className={cn(
          "app-sidebar flex min-h-0 shrink-0 flex-col overflow-hidden bg-sidebar transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none max-[720px]:h-auto max-[720px]:transition-none",
          sidebarOpen && !compactLayout && "border-r border-border/60",
          sidebarOpen && compactLayout && "border-b border-border"
        )}
        id="primary-sidebar"
        style={{ width: sidebarOpen ? (compactLayout ? "100%" : 224) : 0, pointerEvents: sidebarOpen ? "auto" : "none" }}
      >
        <div
          className={cn(
            "flex min-h-0 w-[224px] flex-1 flex-col transition-opacity duration-120 ease-out motion-reduce:transition-none max-[720px]:w-full",
            sidebarOpen ? "opacity-100" : "opacity-0"
          )}
        >
          <div className="flex h-12 shrink-0 max-[720px]:h-12">
            <div className="app-no-drag shrink-0" style={{ width: windowControlSafeAreaWidth }} />
            <div className="app-drag min-w-0 flex-1" />
          </div>

          <nav
            className="relative flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-2 py-2 max-[720px]:flex-none max-[720px]:flex-row max-[720px]:gap-1 max-[720px]:overflow-x-auto max-[720px]:overflow-y-hidden max-[720px]:py-2"
            aria-label={copy.sidebar.primaryNavigation}
            data-sliding-ready={navIndicator.ready ? "true" : undefined}
            ref={navRef}
          >
            {navIndicator.ready && navIndicator.indicatorStyle ? (
              <span
                aria-hidden="true"
                className="ui-sliding-pill rounded-[7px] bg-accent"
                data-animate={navIndicator.animate ? "true" : undefined}
                style={navIndicator.indicatorStyle}
              />
            ) : null}
            {navigationGroups.map((group) => (
              <div className="grid min-w-0 gap-0.5 max-[720px]:contents" key={group.id}>
                <div className="mb-0.5 px-2.5 text-[11px] font-medium text-muted-foreground/75 max-[720px]:hidden">
                  {copy.text[group.label] ?? group.label}
                </div>
                <div className="grid min-w-0 gap-0.5 max-[720px]:contents">
                  {group.items.map((item) => (
                    <SidebarNavigationButton
                      active={activeView === item.id}
                      item={item}
                      key={item.id}
                      label={copy.navigation[item.id]}
                      onClick={() => onSelectNavigationItem(item.id)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </nav>

          <div className="grid shrink-0 gap-1 border-t border-border/60 p-2 max-[720px]:border-t max-[720px]:pt-2">
            {footer}
          </div>

          <div className="h-1.5 shrink-0 max-[720px]:hidden" />
        </div>
      </aside>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <div
          className={cn(
            "app-drag relative flex h-12 shrink-0 items-center bg-background pl-5 transition-[padding-left] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none max-[720px]:h-auto max-[720px]:pl-3 max-[720px]:py-2",
            // Electron can swallow native clicks when a drag region overlaps a sibling button.
            reserveTitleBarEnd ? "mr-16" : "pr-5 max-[720px]:pr-3"
          )}
          style={
            needsTrafficLightSafeArea || !sidebarOpen
              ? { paddingLeft: `${windowControlSafeAreaWidth + 12}px` }
              : undefined
          }
        >
          {needsTrafficLightSafeArea || !sidebarOpen ? (
            <div
              className="app-no-drag absolute left-0 top-0 h-full"
              style={{ width: windowControlSafeAreaWidth }}
            />
          ) : null}
          {titleBar}
        </div>
        {banner}
        <div
          className={cn(
            "min-h-0 flex-1 px-6 pb-6 pt-2 max-[720px]:px-3 max-[720px]:pb-3 max-[720px]:pt-2",
            viewUsesInternalScroll(activeView) ? "overflow-hidden" : "overflow-auto"
          )}
        >
          {children}
        </div>
      </main>
    </>
  );
}

function SidebarNavigationButton({
  active,
  item,
  label,
  onClick
}: {
  active: boolean;
  item: MainNavigationItem;
  label: string;
  onClick: () => void;
}) {
  const pointerSelectedRef = useRef(false);

  return (
    <Button
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative z-[1] flex h-8 min-w-0 cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[13px] font-medium outline-none transition-[background-color,color,transform] duration-75 active:scale-[0.985] focus-visible:ring-2 focus-visible:ring-ring/35 max-[720px]:min-w-[116px]",
        active
          ? "bg-accent text-foreground"
          : "text-muted-foreground hover:bg-secondary hover:text-foreground"
      )}
      data-sliding-item="true"
      onPointerDown={(event) => {
        if (event.button === 0) {
          pointerSelectedRef.current = true;
          onClick();
        }
      }}
      onClick={() => {
        if (pointerSelectedRef.current) {
          pointerSelectedRef.current = false;
          return;
        }
        onClick();
      }}
      type="button"
      unstyled
    >
      <item.icon
        className={cn(
          "h-4 w-4 shrink-0 transition-colors duration-75",
          active ? "text-foreground" : "text-muted-foreground/85 group-hover:text-foreground"
        )}
        strokeWidth={active ? 2 : 1.75}
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </Button>
  );
}
