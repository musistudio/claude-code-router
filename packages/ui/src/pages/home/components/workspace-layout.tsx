import type { ReactNode } from "react";
import { MorphIcon } from "@musistudio/lucide-morph-react";
import { collapseSidebarToExpandInspectorMorph } from "@/lib/morph-icon";
import {
  AnimatePresence,
  AppCopy,
  Button,
  cn,
  listSpringTransition,
  LucideIcon,
  motion,
  motionEase,
  NavigationId,
  reducedMotionTransition,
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
  footer: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
}) {
  const navigationGroups = groupSidebarNavigation(visibleNavigation);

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
          className="app-sidebar-toggle inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent bg-transparent p-0 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25"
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
            duration={300}
            size={16}
            strokeWidth={2}
          />
        </Button>
        {controls}
      </div>

      <motion.aside
        animate={{
          width: sidebarOpen ? (compactLayout ? "100%" : 248) : 0
        }}
        aria-hidden={!sidebarOpen}
        className={cn(
          "app-sidebar flex min-h-0 shrink-0 flex-col overflow-hidden bg-sidebar/95 max-[720px]:h-auto",
          sidebarOpen && compactLayout && "border-b border-border"
        )}
        id="primary-sidebar"
        initial={false}
        style={{ pointerEvents: sidebarOpen ? "auto" : "none" }}
        transition={shouldReduceMotion ? reducedMotionTransition : { duration: 0.3, ease: motionEase }}
      >
        <AnimatePresence initial={false}>
          {sidebarOpen ? (
            <motion.div
              animate={{ opacity: 1 }}
              className="flex min-h-0 w-[248px] flex-1 flex-col max-[720px]:w-full"
              exit={{ opacity: 0 }}
              initial={{ opacity: 0 }}
              transition={shouldReduceMotion ? reducedMotionTransition : { duration: 0.3, ease: motionEase }}
            >
              <div className="flex h-14 shrink-0 max-[720px]:h-12">
                <div className="app-no-drag shrink-0" style={{ width: windowControlSafeAreaWidth }} />
                <div className="app-drag min-w-0 flex-1" />
              </div>

              <nav
                className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 py-3 max-[720px]:flex-none max-[720px]:flex-row max-[720px]:gap-1 max-[720px]:overflow-x-auto max-[720px]:overflow-y-hidden max-[720px]:py-2"
                aria-label={copy.sidebar.primaryNavigation}
              >
                {navigationGroups.map((group) => (
                  <div className="grid min-w-0 gap-1 max-[720px]:contents" key={group.id}>
                    <div className="px-2 text-[13px] font-medium text-muted-foreground max-[720px]:hidden">
                      {copy.text[group.label] ?? group.label}
                    </div>
                    <div className="grid min-w-0 gap-1 max-[720px]:contents">
                      {group.items.map((item) => (
                        <SidebarNavigationButton
                          active={activeView === item.id}
                          item={item}
                          key={item.id}
                          label={copy.navigation[item.id]}
                          onClick={() => onSelectNavigationItem(item.id)}
                          shouldReduceMotion={shouldReduceMotion}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </nav>

              <div className="grid shrink-0 gap-1 border-t border-border/60 p-2 max-[720px]:border-t max-[720px]:pt-2">
                {footer}
              </div>

              <div className="h-3 shrink-0 max-[720px]:hidden" />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </motion.aside>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          className="app-drag relative flex h-12 shrink-0 items-center bg-background/95 px-5 max-[720px]:h-auto max-[720px]:px-3 max-[720px]:py-2"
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
            "min-h-0 flex-1 px-5 pb-5 pt-5 max-[720px]:px-3 max-[720px]:pb-3 max-[720px]:pt-3",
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
  onClick,
  shouldReduceMotion
}: {
  active: boolean;
  item: MainNavigationItem;
  label: string;
  onClick: () => void;
  shouldReduceMotion: boolean | null;
}) {
  return (
    <Button
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-9 min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px] font-medium text-muted-foreground transition-all duration-150 max-[720px]:min-w-[118px]",
        active
          ? "bg-card text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.06)]"
          : "hover:bg-muted/80 hover:text-foreground"
      )}
      onClick={onClick}
      type="button"
      unstyled
    >
      <motion.span
        className={cn(
          "flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors",
          active && "bg-primary/10 text-primary"
        )}
        layout="position"
        transition={shouldReduceMotion ? reducedMotionTransition : listSpringTransition}
      >
        <item.icon className="h-3.5 w-3.5" />
      </motion.span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </Button>
  );
}
