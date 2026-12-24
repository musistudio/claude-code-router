import { memo, useEffect, useState, type ComponentProps } from "react";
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
  ViewId,
  useAppText
} from "../shared/index";
import { CloudView } from "./cloud";
import { ApiKeysView } from "./api-keys";
import { AgentAnalysisView, OverviewView } from "./dashboard";
import { ExtensionsView } from "./extensions";
import { LogsView } from "./network-logs";
import { OnboardingView } from "./onboarding";
import { ProfileView } from "./profiles";
import { ModelsView, ProvidersView } from "./providers";
import { RoutingView } from "./routing";
import { VirtualModelsView } from "./virtual-models";

import { WorkspaceLayout, type MainNavigationItem } from "./workspace-layout";
export { groupSidebarNavigation, type MainNavigationItem, type SidebarNavigationGroup } from "./workspace-layout";

type MainViewProps = {
  cloud: ComponentProps<typeof CloudView>;
  apiKeys: ComponentProps<typeof ApiKeysView>;
  extensions: ComponentProps<typeof ExtensionsView>;
  logs: ComponentProps<typeof LogsView>;
  models: ComponentProps<typeof ModelsView>;
  observability: ComponentProps<typeof AgentAnalysisView>;
  overview: ComponentProps<typeof OverviewView>;
  profile: ComponentProps<typeof ProfileView>;
  providers: ComponentProps<typeof ProvidersView>;
  routing: ComponentProps<typeof RoutingView>;
  virtualModels: ComponentProps<typeof VirtualModelsView>;
};

export function OnboardingLayout({
  gatewayStartupError,
  loaded,
  onboarding
}: {
  gatewayStartupError?: string;
  loaded: boolean;
  onboarding: ComponentProps<typeof OnboardingView>;
}) {
  return (
    <main className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
      <div className={cn("app-drag absolute left-0 top-0 z-10 h-10", onboarding.onOpenCloud ? "right-16" : "right-0")} />
      <div className="pointer-events-none absolute inset-x-0 top-12 z-30 px-5 max-[720px]:top-10 max-[720px]:px-3">
        <GatewayStartupErrorBanner
          className="pointer-events-auto mx-auto max-w-2xl shadow-lg"
          message={gatewayStartupError}
        />
      </div>
      {loaded ? <OnboardingView {...onboarding} /> : null}
    </main>
  );
}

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
  needsTrafficLightSafeArea,
  onOpenCommandPalette,
  onOpenUpdate,
  onOpenServerSettings,
  onOpenSettings,
  onSelectNavigationItem,
  onToggleSidebar,
  shouldReduceMotion,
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
  needsTrafficLightSafeArea: boolean;
  onOpenCommandPalette?: () => void;
  onOpenUpdate: () => void;
  onOpenServerSettings: () => void;
  onOpenSettings: () => void;
  onSelectNavigationItem: (id: NavigationId) => void;
  onToggleSidebar: () => void;
  shouldReduceMotion: boolean | null;
  sidebarOpen: boolean;
  toggleGatewayService: () => void;
  updateActionBusy: boolean;
  updateStatus: AppUpdateStatus;
  viewProps: MainViewProps;
  visibleNavigation: MainNavigationItem[];
}) {
  const showUpdateButton = updateStatus.supported;
  const hasCloudAvatar = typeof window !== "undefined" && !!window.ccr?.cloud;
  const windowControlSafeAreaWidth = showUpdateButton ? (isMac ? 188 : 124) : isMac ? 152 : 88;
  return (
    <WorkspaceLayout
      activeView={activeView}
      compactLayout={compactLayout}
      copy={copy}
      isMac={isMac}
      needsTrafficLightSafeArea={needsTrafficLightSafeArea}
      onSelectNavigationItem={onSelectNavigationItem}
      onToggleSidebar={onToggleSidebar}
      shouldReduceMotion={shouldReduceMotion}
      sidebarOpen={sidebarOpen}
      visibleNavigation={visibleNavigation}
      windowControlSafeAreaWidth={windowControlSafeAreaWidth}
      controls={
        <>
          <ServiceControlButton
            busy={gatewayActionBusy}
            onClick={toggleGatewayService}
            state={gatewayStatus.state}
            targetActive={gatewayTargetActive}
          />
          {showUpdateButton ? (
            <UpdateEntryButton
              actionBusy={updateActionBusy}
              copy={copy}
              onOpen={onOpenUpdate}
              status={updateStatus}
            />
          ) : null}
        </>
      }
      footer={
        <>
          {onOpenCommandPalette ? (
            <Button
              className="flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-[7px] border border-transparent px-2 text-left text-[12px] font-medium text-muted-foreground outline-none transition-[background-color,color,transform] duration-100 hover:bg-muted/85 hover:text-foreground active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-ring/30"
              onClick={onOpenCommandPalette}
              title={copy.text["Command palette"] ?? "Command palette"}
              type="button"
              unstyled
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px]">
                <Search className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate">{copy.text["Quick jump"] ?? "Quick jump"}</span>
              <kbd className="shrink-0 rounded border border-border/80 bg-background/70 px-1 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                {isMac ? "⌘K" : "Ctrl+K"}
              </kbd>
            </Button>
          ) : null}
          <Button
            className="flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-[7px] border border-transparent px-2 text-left text-[13px] font-medium text-muted-foreground outline-none transition-[background-color,color,transform] duration-100 hover:bg-muted/85 hover:text-foreground active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-ring/30"
            onClick={onOpenSettings}
            title={copy.settings.title}
            type="button"
            unstyled
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px]">
              <Settings className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1 truncate">{copy.settings.button}</span>
            <kbd className="shrink-0 rounded border border-border/80 bg-background/70 px-1 py-0.5 font-mono text-[10px] leading-none text-muted-foreground opacity-75">
              {isMac ? "⌘," : "Ctrl+,"}
            </kbd>
          </Button>
        </>
      }
      reserveTitleBarEnd={hasCloudAvatar}
      titleBar={
        <div className={cn("min-w-0 flex-1", hasCloudAvatar && "pl-11")}>
          <EndpointTitleBar config={config} endpoint={gatewayEndpoint} gatewayStatus={gatewayStatus} />
        </div>
      }
      banner={
        <GatewayStartupErrorBanner
          className="mx-5 mt-3 max-[720px]:mx-3"
          message={gatewayStartupError}
          onOpenServerSettings={onOpenServerSettings}
        />
      }
    >
      <MainViewSwitch activeView={activeView} viewProps={viewProps} />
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
          className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-amber-500 ring-2 ring-background"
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
const ProfilePage = memo(ProfileView);
const LogsPage = memo(LogsView);
const ProvidersPage = memo(ProvidersView);
const ModelsPage = memo(ModelsView);
const RoutingPage = memo(RoutingView);
const VirtualModelsPage = memo(VirtualModelsView);
const ExtensionsPage = memo(ExtensionsView);

const keepAliveViews = new Set<ViewId>(["overview", "providers", "logs"]);

function MainViewSwitch({ activeView, viewProps }: { activeView: ViewId; viewProps: MainViewProps }) {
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
    <div className="h-full min-h-0">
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
      {mountLogs ? (
        <div
          aria-hidden={activeView !== "logs" ? true : undefined}
          className={activeView === "logs" ? "ui-view-enter h-full min-h-0" : "hidden h-full min-h-0"}
          data-view="logs"
          hidden={activeView !== "logs"}
        >
          <LogsPage {...viewProps.logs} />
        </div>
      ) : null}
      {!keepAliveViews.has(activeView) ? (
        <div className="ui-view-enter h-full min-h-0" data-view={activeView} key={activeView}>
          {activeView === "cloud" ? <CloudPage {...viewProps.cloud} /> : null}
          {activeView === "observability" ? <AgentAnalysisPage {...viewProps.observability} /> : null}
          {activeView === "api-keys" ? <ApiKeysPage {...viewProps.apiKeys} /> : null}
          {activeView === "profile" ? <ProfilePage {...viewProps.profile} /> : null}
          {activeView === "models" ? <ModelsPage {...viewProps.models} /> : null}
          {activeView === "routing" ? <RoutingPage {...viewProps.routing} /> : null}
          {activeView === "virtual-models" ? <VirtualModelsPage {...viewProps.virtualModels} /> : null}
          {activeView === "extensions" ? <ExtensionsPage {...viewProps.extensions} /> : null}
        </div>
      ) : null}
    </div>
  );
}
