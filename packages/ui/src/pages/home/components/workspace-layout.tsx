import { interaction, motionMs } from "@/motion/tokens";
import { useEffect, useRef, type ReactNode } from "react";
import { SidebarHighlight } from "./sidebar-highlight";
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
  { id: "workspace", itemIds: ["overview", "providers", "logs"], label: "Workspace" },
  { id: "advanced", itemIds: ["api-keys", "extensions"], label: "Advanced" }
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

const sidebarWidth = 160;

// Both desktop distributions share navigation, window chrome and scrolling.
// Service controls, settings and the page tree belong to the caller.
export function WorkspaceLayout({
  activeView,
  compactLayout,
  copy,
  isMac,
  onSelectNavigationItem,
  shouldReduceMotion,
  sidebarAccount,
  sidebarOpen,
  visibleNavigation,
  windowControlSafeAreaWidth,
  controls,
  titleBar,
  reserveTitleBarEnd,
  banner,
  children
}: {
  activeView: ViewId;
  compactLayout: boolean;
  copy: AppCopy;
  isMac: boolean;
  onSelectNavigationItem: (id: NavigationId) => void;
  shouldReduceMotion: boolean | null;
  sidebarAccount?: ReactNode;
  sidebarOpen: boolean;
  visibleNavigation: MainNavigationItem[];
  windowControlSafeAreaWidth: number;
  controls?: ReactNode;
  titleBar: ReactNode;
  reserveTitleBarEnd?: boolean;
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
    }, shouldReduceMotion || compactLayout ? 0 : motionMs.panel + interaction.settleBuffer);
    return () => {
      window.clearTimeout(timer);
      delete document.documentElement.dataset.sidebarAnimating;
    };
  }, [sidebarOpen, shouldReduceMotion, compactLayout]);

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 bg-sidebar pt-12 max-[720px]:flex-col max-[620px]:pt-[88px]">
      <div
        className={cn(
          "app-no-drag app-window-controls pointer-events-auto absolute top-2 z-[90] flex items-center",
          isMac ? "left-[84px] gap-0.5" : "left-3 gap-1"
        )}
      >
        {controls}
      </div>

      <div
        className="absolute inset-x-0 top-0 z-40 flex h-12 items-center justify-center px-[var(--title-inset)] max-[620px]:top-11 max-[620px]:h-10 max-[620px]:px-3"
        style={{ "--title-inset": `${windowControlSafeAreaWidth + 12}px` } as React.CSSProperties}
      >
        <div className="app-drag h-full flex-1" />
        {titleBar}
        <div className="app-drag h-full flex-1" />
        <div
          className="app-drag absolute inset-y-0 right-0 max-[620px]:hidden"
          style={{ width: windowControlSafeAreaWidth + 12 - (reserveTitleBarEnd ? 64 : 0), right: reserveTitleBarEnd ? 64 : 0 }}
        />
      </div>

      <aside
        aria-hidden={!sidebarOpen}
        className={cn(
          "app-sidebar flex min-h-0 shrink-0 flex-col overflow-hidden bg-sidebar transition-[width] duration-(--ui-duration-panel) motion-reduce:transition-none max-[720px]:h-auto max-[720px]:transition-none",
          sidebarOpen && compactLayout && "border-b border-border"
        )}
        id="primary-sidebar"
        style={{ width: sidebarOpen ? (compactLayout ? "100%" : sidebarWidth) : 0, pointerEvents: sidebarOpen ? "auto" : "none" }}
      >
        <div
          style={{ width: compactLayout ? "100%" : sidebarWidth }}
          className={cn(
            "flex min-h-0 flex-1 flex-col transition-opacity duration-(--ui-duration-press) motion-reduce:transition-none",
            sidebarOpen ? "opacity-100" : "opacity-0"
          )}
        >
          <nav
            className="relative flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-2 py-2 max-[720px]:flex-none max-[720px]:flex-row max-[720px]:gap-1 max-[720px]:overflow-x-auto max-[720px]:overflow-y-hidden max-[720px]:py-2"
            aria-label={copy.sidebar.primaryNavigation}
            data-sliding-ready={navIndicator.ready ? "true" : undefined}
            ref={navRef}
          >
            <SidebarHighlight />
            {navIndicator.ready && navIndicator.indicatorStyle ? (
              <span
                aria-hidden="true"
                className="ui-sliding-pill rounded-[8px] bg-sidebar-active"
                data-animate={navIndicator.animate ? "true" : undefined}
                style={navIndicator.indicatorStyle}
              />
            ) : null}
            {navigationGroups.map((group) => (
              <div className="grid min-w-0 gap-0.5 max-[720px]:contents" key={group.id}>
                <div className="mb-0.5 px-2.5 text-[11px] font-medium text-muted-foreground/75 max-[720px]:hidden">
                  {copy.text[group.label] ?? group.label}
                </div>
                <div className="grid min-w-0 gap-1 max-[720px]:contents">
                  {group.items.map((item) => (
                    <SidebarNavigationButton
                      active={activeView === item.id || (activeView === "observability" && item.id === "logs")}
                      item={item}
                      key={item.id}
                      label={item.id === "logs" ? (copy.text["Diagnostics"] ?? "Diagnostics") : copy.navigation[item.id]}
                      onClick={() => onSelectNavigationItem(item.id)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </nav>
          {sidebarAccount && <div className="shrink-0 px-2 pb-2 pt-1">{sidebarAccount}</div>}
        </div>
      </aside>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-sidebar">
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col overflow-hidden bg-background",
            !compactLayout && "mb-2 mr-2 rounded-[12px] ring-1 ring-border-subtle",
            !compactLayout && !sidebarOpen && "ml-2"
          )}
        >
          {banner}
          <div
            className={cn(
              "min-h-0 flex-1 px-6 pb-6 pt-5 max-[720px]:px-3 max-[720px]:pb-3 max-[720px]:pt-2",
              viewUsesInternalScroll(activeView) ? "overflow-hidden" : "overflow-auto"
            )}
          >
            {children}
          </div>
        </div>
      </main>
    </div>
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
        "group relative z-[1] flex h-8 min-w-0 cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13px] font-medium outline-none transition-[background-color,color,transform] duration-(--ui-duration-feedback) focus-visible:ring-2 focus-visible:ring-ring/35 max-[720px]:min-w-[116px]",
        active
          ? "bg-sidebar-active text-foreground"
          : "text-muted-foreground hover:text-foreground"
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
          "h-4 w-4 shrink-0 transition-colors duration-(--ui-duration-feedback)",
          active ? "text-foreground" : "text-muted-foreground/85 group-hover:text-foreground"
        )}
        strokeWidth={active ? 2 : 1.75}
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </Button>
  );
}
