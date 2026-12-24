import type { ComponentProps } from "react";
import {
  AnimatePresence,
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
  ServiceControlButton,
  Settings,
  ViewId,
  useAppText,
  ViewMotionShell
} from "../shared/index";
import { ApiKeysView } from "./api-keys";
import { AgentAnalysisView, OverviewView } from "./dashboard";
import { ExtensionsView } from "./extensions";
import { LogsView, NetworkingView } from "./network-logs";
import { OnboardingView } from "./onboarding";
import { ProfileView } from "./profiles";
import { ModelsView, ProvidersView } from "./providers";
import { RoutingView } from "./routing";
import { VirtualModelsView } from "./virtual-models";

import { WorkspaceLayout, type MainNavigationItem } from "./workspace-layout";
export { groupSidebarNavigation, type MainNavigationItem, type SidebarNavigationGroup } from "./workspace-layout";

type MainViewProps = {
  apiKeys: ComponentProps<typeof ApiKeysView>;
  extensions: ComponentProps<typeof ExtensionsView>;
  logs: ComponentProps<typeof LogsView>;
  models: ComponentProps<typeof ModelsView>;
  networking: ComponentProps<typeof NetworkingView>;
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
      <div className="app-drag absolute inset-x-0 top-0 z-10 h-10" />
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

export function MainLayout({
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
  agentAnalysisEnabled,
  networkCaptureEnabled,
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
  agentAnalysisEnabled: boolean;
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
  networkCaptureEnabled: boolean;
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
  requestLogsEnabled: boolean;
  visibleNavigation: MainNavigationItem[];
}) {
  const showUpdateButton = updateStatus.supported;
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
        <Button
          className="flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px] font-medium text-muted-foreground transition-all duration-150 hover:bg-muted/80 hover:text-foreground"
          onClick={onOpenSettings}
          title={copy.settings.title}
          type="button"
          unstyled
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md">
            <Settings className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 flex-1 truncate">{copy.settings.button}</span>
        </Button>
      }
      titleBar={<EndpointTitleBar config={config} endpoint={gatewayEndpoint} gatewayStatus={gatewayStatus} />}
      banner={
        <GatewayStartupErrorBanner
          className="mx-5 mt-3 max-[720px]:mx-3"
          message={gatewayStartupError}
          onOpenServerSettings={onOpenServerSettings}
        />
      }
    >
      <MainViewSwitch activeView={activeView} agentAnalysisEnabled={agentAnalysisEnabled} networkCaptureEnabled={networkCaptureEnabled} viewProps={viewProps} />
    </WorkspaceLayout>
  );
}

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

function MainViewSwitch({
  activeView,
  agentAnalysisEnabled,
  networkCaptureEnabled,
  viewProps
}: {
  activeView: ViewId;
  agentAnalysisEnabled: boolean;
  networkCaptureEnabled: boolean;
  viewProps: MainViewProps;
}) {
  return (
    <AnimatePresence initial={false} mode="wait">
      <ViewMotionShell key={activeView} view={activeView}>
        {activeView === "overview" ? <OverviewView {...viewProps.overview} /> : null}
        {activeView === "observability" && agentAnalysisEnabled ? <AgentAnalysisView {...viewProps.observability} /> : null}
        {activeView === "api-keys" ? <ApiKeysView {...viewProps.apiKeys} /> : null}
        {activeView === "profile" ? <ProfileView {...viewProps.profile} /> : null}
        {activeView === "networking" && networkCaptureEnabled ? <NetworkingView {...viewProps.networking} /> : null}
        {activeView === "logs" ? <LogsView {...viewProps.logs} /> : null}
        {activeView === "providers" ? <ProvidersView {...viewProps.providers} /> : null}
        {activeView === "models" ? <ModelsView {...viewProps.models} /> : null}
        {activeView === "routing" ? <RoutingView {...viewProps.routing} /> : null}
        {activeView === "virtual-models" ? <VirtualModelsView {...viewProps.virtualModels} /> : null}
        {activeView === "extensions" ? <ExtensionsView {...viewProps.extensions} /> : null}
      </ViewMotionShell>
    </AnimatePresence>
  );
}
