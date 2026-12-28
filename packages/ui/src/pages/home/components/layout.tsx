import { ListTree, MessagesSquare } from "lucide-react";
import { memo, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import {
  AppConfig,
  AppCopy,
  Button,
  Check,
  CircleAlert,
  cn,
  EndpointTitleBar,
  AppUpdateStatus,
  GatewayStatus,
  LoaderCircle,
  NavigationId,
  RefreshCw,
  Search,
  ServiceControlButton,
  Settings,
  Tabs,
  TabsList,
  TabsTrigger,
  ViewId,
  useAppText
} from "../shared/index";
import { CloudView } from "./cloud";
import { ProfileConnectionsContext } from "../shared/profile-connections";
import { ApiKeysView } from "./api-keys";
import { OverviewView } from "./dashboard";
import { AgentAnalysisView } from "./observability";
import { ExtensionsView } from "./extensions";
import { McpToolsView } from "./mcp-tools";
import { LogsView } from "./network-logs";
import { ProvidersView } from "./providers";

import { WorkspaceLayout, type MainNavigationItem } from "./workspace-layout";
export { groupSidebarNavigation, type MainNavigationItem, type SidebarNavigationGroup } from "./workspace-layout";

type MainViewProps = {
  cloud: ComponentProps<typeof CloudView>;
  apiKeys: ComponentProps<typeof ApiKeysView>;
  extensions: ComponentProps<typeof ExtensionsView>;
  toolhub: ComponentProps<typeof McpToolsView>;
  logs: ComponentProps<typeof LogsView>;
  observability: ComponentProps<typeof AgentAnalysisView>;
  overview: ComponentProps<typeof OverviewView>;
  providers: ComponentProps<typeof ProvidersView>;
};

export const MainLayout = memo(function MainLayout({
  activeView,
  compactLayout,
  config,
  copy,
  gatewayActionBusy,
  gatewayEndpoint,
  gatewayStartupError,
  gatewayStatus,
  gatewayTargetActive,
  isMac,
  onOpenCommandPalette,
  onOpenUpdate,
  onOpenServerSettings,
  onOpenSettings,
  onSelectNavigationItem,
  shouldReduceMotion,
  sidebarAccount,
  sidebarOpen,
  toggleGatewayService,
  updateActionBusy,
  updateStatus,
  viewProps,
  visibleNavigation
}: {
  activeView: ViewId;
  compactLayout: boolean;
  config: AppConfig;
  copy: AppCopy;
  gatewayActionBusy: boolean;
  gatewayEndpoint: string;
  gatewayStartupError?: string;
  gatewayStatus: GatewayStatus;
  gatewayTargetActive?: boolean;
  isMac: boolean;
  onOpenCommandPalette?: (query?: string) => void;
  onOpenUpdate: () => void;
  onOpenServerSettings: () => void;
  onOpenSettings: () => void;
  onSelectNavigationItem: (id: NavigationId) => void;
  shouldReduceMotion: boolean | null;
  sidebarAccount?: ReactNode;
  sidebarOpen: boolean;
  toggleGatewayService: () => void;
  updateActionBusy: boolean;
  updateStatus: AppUpdateStatus;
  viewProps: MainViewProps;
  visibleNavigation: MainNavigationItem[];
}) {
  const showUpdateButton = updateStatus.supported;
  const hasCloudAvatar = (compactLayout || !sidebarOpen) && typeof window !== "undefined" && !!window.miwu?.cloud;
  const quickJump = copy.text["Quick jump"] ?? "Quick jump";
  const shortcut = isMac ? "⌘K" : "Ctrl+K";
  return (
    <WorkspaceLayout
      activeView={activeView}
      compactLayout={compactLayout}
      copy={copy}
      isMac={isMac}
      onSelectNavigationItem={onSelectNavigationItem}
      shouldReduceMotion={shouldReduceMotion}
      sidebarAccount={sidebarAccount}
      sidebarOpen={sidebarOpen}
      visibleNavigation={visibleNavigation}
      controls={
        <>
          {showUpdateButton ? (
            <UpdateEntryButton
              actionBusy={updateActionBusy}
              copy={copy}
              onOpen={onOpenUpdate}
              status={updateStatus}
            />
          ) : null}
          {onOpenCommandPalette ? (
            <label
              data-quick-jump=""
              className="flex h-[30px] min-w-0 cursor-text items-center gap-2 rounded-full border border-border/70 bg-background/70 px-2.5 text-xs text-muted-foreground transition-colors hover:border-border focus-within:ring-2 focus-within:ring-ring/30"
              title={`${quickJump} (${shortcut})`}
            >
              <Search aria-hidden="true" className="size-3.5 shrink-0" />
              <input
                aria-label={quickJump}
                aria-haspopup="dialog"
                className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
                onClick={() => onOpenCommandPalette()}
                onChange={(event) => onOpenCommandPalette(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") onOpenCommandPalette();
                }}
                placeholder={copy.text["Search"] ?? "Search"}
                type="search"
                value=""
              />
              <kbd aria-hidden="true" className="shrink-0 font-sans text-[10px] max-[900px]:hidden">{shortcut}</kbd>
            </label>
          ) : null}
          <Button
            aria-label={copy.settings.button}
            onClick={onOpenSettings}
            size="icon"
            title={`${copy.settings.title} (${isMac ? "⌘," : "Ctrl+,"})`}
            variant="ghost"
          >
            <Settings aria-hidden="true" className="h-4 w-4" />
          </Button>
        </>
      }
      reserveTitleBarEnd={hasCloudAvatar}
      titleBar={
        <EndpointTitleBar config={config} endpoint={gatewayEndpoint} gatewayStatus={gatewayStatus}>
          <ServiceControlButton
            busy={gatewayActionBusy}
            onClick={toggleGatewayService}
            state={gatewayStatus.state}
            targetActive={gatewayTargetActive}
          />
        </EndpointTitleBar>
      }
      banner={
        <GatewayStartupErrorBanner
          className="mx-5 mt-3 max-[720px]:mx-3"
          message={gatewayStartupError}
          onOpenServerSettings={onOpenServerSettings}
        />
      }
    >
      <ProfileConnectionsContext.Provider value={gatewayStatus.state === "running" ? gatewayStatus.profileConnections : undefined}>
        <MainViewSwitch onSelect={onSelectNavigationItem} activeView={activeView} viewProps={viewProps} />
      </ProfileConnectionsContext.Provider>
    </WorkspaceLayout>
  );
});

export function UpdateEntryButton({
  actionBusy,
  copy,
  onOpen,
  status
}: {
  actionBusy: boolean;
  copy: AppCopy;
  onOpen: () => void;
  status: AppUpdateStatus;
}) {
  const busy =
    actionBusy || status.state === "checking" || status.state === "downloading" || status.state === "installing";
  const label =
    status.state === "downloaded"
      ? (copy.text["Update ready to install"] ?? "Update ready to install")
      : status.state === "downloading"
        ? (copy.text["Downloading update"] ?? "Downloading update")
        : status.state === "checking"
          ? (copy.text["Checking for updates"] ?? "Checking for updates")
          : status.state === "available"
            ? (copy.text["Update available"] ?? "Update available")
            : (copy.text["Online updates"] ?? "Online updates");

  return (
    <Button
      aria-label={label}
      className="app-no-drag relative inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent bg-transparent p-0 text-primary outline-none transition-colors hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/25"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={onOpen}
      title={label}
      type="button"
      unstyled
    >
      {busy ? (
        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
      ) : status.state === "downloaded" ? (
        <Check className="h-3.5 w-3.5" />
      ) : (
        <RefreshCw className="h-3.5 w-3.5" />
      )}
      {status.state === "available" ? (
        <span
          aria-hidden="true"
          className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-warning ring-2 ring-background"
          data-update-available-indicator
        />
      ) : null}
    </Button>
  );
}

export function GatewayStartupErrorBanner({
  className,
  message,
  onOpenServerSettings
}: {
  className?: string;
  message?: string;
  onOpenServerSettings?: () => void;
}) {
  const t = useAppText();
  const detail = message?.trim();
  if (!detail) {
    return null;
  }

  return (
    <div
      aria-live="assertive"
      className={cn(
        "app-no-drag flex min-w-0 items-start gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive",
        className
      )}
      role="alert"
    >
      <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{t("Service failed to start")}</div>
        <div className="mt-0.5 whitespace-pre-wrap break-words">{detail}</div>
      </div>
      {onOpenServerSettings ? (
        <Button
          className="shrink-0 border-destructive/30 bg-background/80 text-destructive hover:bg-destructive/10"
          onClick={onOpenServerSettings}
          size="sm"
          type="button"
          variant="outline"
        >
          <Settings className="h-3.5 w-3.5" />
          {t("Server")}
        </Button>
      ) : null}
    </div>
  );
}

const CloudPage = memo(CloudView);
const OverviewPage = memo(OverviewView);
const AgentAnalysisPage = memo(AgentAnalysisView);
const ApiKeysPage = memo(ApiKeysView);
const LogsPage = memo(LogsView);
const ProvidersPage = memo(ProvidersView);
const ExtensionsPage = memo(ExtensionsView);

const keepAliveViews = new Set<ViewId>(["overview", "providers", "logs"]);

function MainViewSwitch({ activeView, viewProps, onSelect }: { onSelect: (id: NavigationId) => void; activeView: ViewId; viewProps: MainViewProps }) {
  const t = useAppText();
  const [visitedKeepAlive, setVisitedKeepAlive] = useState<Set<ViewId>>(() =>
    keepAliveViews.has(activeView) ? new Set([activeView]) : new Set()
  );

  useEffect(() => {
    if (!keepAliveViews.has(activeView)) {
      return;
    }
    setVisitedKeepAlive((current) => {
      if (current.has(activeView)) {
        return current;
      }
      const next = new Set(current);
      next.add(activeView);
      return next;
    });
  }, [activeView]);

  const mountOverview = activeView === "overview" || visitedKeepAlive.has("overview");
  const mountProviders = activeView === "providers" || visitedKeepAlive.has("providers");
  const mountLogs = activeView === "logs" || visitedKeepAlive.has("logs");

  return (
    <div className="flex h-full min-h-0 flex-col">
      {(activeView === "logs" || activeView === "observability") && (
        <Tabs className="mb-3 flex shrink-0" value={activeView}>
          <TabsList aria-label={t("Diagnostics")}>
            {(["logs", "observability"] as const).map(id => {
              const Icon = id === "logs" ? ListTree : MessagesSquare;
              return (
                <TabsTrigger
                  key={id}
                  id={`diagnostics-tab-${id}`}
                  aria-controls={`diagnostics-panel-${id}`}
                  className="h-7 min-w-20 gap-1.5 px-3"
                  value={id}
                  tabIndex={activeView === id ? 0 : -1}
                  onClick={() => onSelect(id)}
                  onKeyDown={event => {
                    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                    event.preventDefault();
                    const next = event.key === "Home" ? "logs" : event.key === "End" ? "observability"
                      : id === "logs" ? "observability" : "logs";
                    document.getElementById(`diagnostics-tab-${next}`)?.focus();
                    onSelect(next);
                  }}
                >
                  <Icon aria-hidden="true" className="size-3.5" />
                  {t(id === "logs" ? "Requests" : "Sessions")}
                </TabsTrigger>
              );
            })}
          </TabsList>
        </Tabs>
      )}
      {mountOverview ? (
        <div
          aria-hidden={activeView !== "overview" ? true : undefined}
          className={activeView === "overview" ? "ui-view-enter h-full min-h-0" : "hidden h-full min-h-0"}
          data-view="overview"
          hidden={activeView !== "overview"}
        >
          <OverviewPage {...viewProps.overview} />
        </div>
      ) : null}
      {mountProviders ? (
        <div
          aria-hidden={activeView !== "providers" ? true : undefined}
          className={activeView === "providers" ? "ui-view-enter h-full min-h-0" : "hidden h-full min-h-0"}
          data-view="providers"
          hidden={activeView !== "providers"}
        >
          <ProvidersPage {...viewProps.providers} />
        </div>
      ) : null}
      {mountLogs || activeView === "observability" ? (
        <div
          aria-hidden={activeView !== "logs" ? true : undefined}
          className={activeView === "logs" ? "ui-view-enter h-full min-h-0" : "hidden h-full min-h-0"}
          data-view="logs"
          id="diagnostics-panel-logs"
          role="tabpanel"
          aria-labelledby="diagnostics-tab-logs"
          hidden={activeView !== "logs"}
        >
          {mountLogs ? <LogsPage {...viewProps.logs} /> : null}
        </div>
      ) : null}
      {(activeView === "logs" || activeView === "observability") && (
        <div
          id="diagnostics-panel-observability"
          role="tabpanel"
          aria-labelledby="diagnostics-tab-observability"
          className="ui-view-enter h-full min-h-0"
          data-view="observability"
          hidden={activeView !== "observability"}
        >
          {activeView === "observability" ? <AgentAnalysisPage {...viewProps.observability} /> : null}
        </div>
      )}
      {!keepAliveViews.has(activeView) && activeView !== "observability" ? (
        <div className="ui-view-enter h-full min-h-0" data-view={activeView} key={activeView}>
          {activeView === "cloud" ? <CloudPage {...viewProps.cloud} /> : null}
          {activeView === "api-keys" ? <ApiKeysPage {...viewProps.apiKeys} /> : null}
          {activeView === "toolhub" ? <McpToolsView {...viewProps.toolhub} /> : null}
          {activeView === "extensions" ? <ExtensionsPage {...viewProps.extensions} /> : null}
        </div>
      ) : null}
    </div>
  );
}
