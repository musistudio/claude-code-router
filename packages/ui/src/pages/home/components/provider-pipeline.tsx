import { AnimatePresence } from "motion/react";
import { DirectAccountsButton } from "./scheduler-accounts";
import { schedulerModelOptions } from "@miwu/core/contracts/account-scheduler";
import { RecipeLibrary, RouteSimulation } from "./recipe-library";
import {
  type AppConfig,
  type GatewayProviderConfig,
  type ProfileConfig,
  type ProfileOpenSurface,
  type ProviderAccountSnapshot,
  type RoutingLogEntry,
  type RouterFallbackConfig
} from "@miwu/core/contracts/app";
import type { ComponentProps } from "react";
import { AlertTriangle } from "lucide-react";
import {
  Badge,
  buildPipelineBindingGraph,
  Button,
  ChevronLeft,
  cn,
  extractModelDiagnosticsFromLogs,
  Route,
  useAppText,
  useEffect,
  useMemo,
  useState,
  type ProfileRuntimeStatus
} from "../shared/index";
import { RoutingView } from "./routing";
import { ProviderSankeyCanvas } from "./provider-sankey";
import { AgentInspector } from "./inspector/agent-inspector";
import { ProviderInspector } from "./inspector/provider-inspector";
import { ModelInspector } from "./inspector/model-inspector";

export type PipelineInspectorTarget =
  | { kind: "agent"; profileIndex: number }
  | { kind: "provider"; providerIndex: number }
  | { kind: "model"; model: string; providerIndex: number };

export type ProviderPipelineWorkspaceProps = {
  accountSnapshots: ProviderAccountSnapshot[];
  config: AppConfig;
  dirty?: boolean;
  externalInspect?: { key: number; target: PipelineInspectorTarget };
  notify: (message: string) => void;
  onAddProfile: () => void;
  onAddProvider: () => void;
  onAddVirtualModel: (prefillBaseModel?: string, tool?: string, routeId?: string) => void;
  onCreateBot?: () => void;
  onEditRule: (ruleIndex: number) => void;
  onEditVirtualModel: (virtualModelIndex: number, tool?: string, routeId?: string) => void;
  onProfileAction?: (profileIndex: number, surface: ProfileOpenSurface, action: "launch" | "stop" | "copy", previewCommand?: string) => void;
  profileActionBusy?: { profileId: string; surface: ProfileOpenSurface };
  onRecoverGlobalProfile?: (profileIndex: number) => void;
  onRemoveProfile?: (profileIndex: number) => void;
  onRemoveProvider: (providerIndex: number) => void;
  onRenameProvider?: (providerIndex: number, nextName: string) => void;
  onSaveProfile: (profileIndex: number, nextProfile: ProfileConfig) => void;
  onSetProviderEnabled: (providerIndex: number, enabled: boolean) => void;
  onUndo?: () => void;
  onUpdateFallback: (fallback: RouterFallbackConfig) => void;
  onUpdateProfile: (profileIndex: number, patch: Partial<ProfileConfig>) => void;
  onUpdateProvider: (providerIndex: number, updater: (provider: GatewayProviderConfig) => GatewayProviderConfig) => void;
  profileRuntimeStatus?: ProfileRuntimeStatus;
  recentLogs?: RoutingLogEntry[];
  refreshRecipes?: () => Promise<void>;
  routingManager?: ComponentProps<typeof RoutingView>;
};

export function ProviderPipelineWorkspace({
  accountSnapshots,
  config,
  dirty = false,
  externalInspect,
  notify,
  onAddProfile,
  onAddProvider,
  onAddVirtualModel,
  onCreateBot,
  onEditRule,
  onEditVirtualModel,
  onProfileAction,
  profileActionBusy,
  onRecoverGlobalProfile,
  onRemoveProfile,
  onRemoveProvider,
  onRenameProvider,
  onSaveProfile,
  onSetProviderEnabled,
  onUndo,
  onUpdateFallback,
  onUpdateProfile,
  onUpdateProvider,
  profileRuntimeStatus,
  recentLogs,
  refreshRecipes,
  routingManager
}: ProviderPipelineWorkspaceProps) {
  const t = useAppText();
  const [panel, setPanel] = useState<"routing" | "recipes" | "preview">();
  const [focusedId, setFocusedId] = useState<string>();
  const [inspector, setInspector] = useState<PipelineInspectorTarget | undefined>();

  const profiles = config.profile.profiles;
  const providers = config.Providers;

  useEffect(() => {
    if (externalInspect) {
      setPanel(undefined);
      setInspector(externalInspect.target);
    }
  }, [externalInspect?.key]);

  const graph = useMemo(() => (inspector ? buildPipelineBindingGraph(config) : undefined), [config, inspector]);
  const focused = profiles.find((profile) => profile.id === focusedId);
  useEffect(() => {
    if (!focused) setFocusedId(undefined);
  }, [focused]);

  useEffect(() => {
    if (!inspector) return;
    if (inspector.kind === "agent") {
      if (!profiles[inspector.profileIndex]) setInspector(undefined);
      return;
    }
    const provider = providers[inspector.providerIndex];
    if (!provider) {
      setInspector(undefined);
      return;
    }
    if (inspector.kind === "model" && !provider.models.includes(inspector.model)) {
      setInspector({ kind: "provider", providerIndex: inspector.providerIndex });
    }
  }, [inspector, profiles, providers]);

  const diagnosticsByKey = useMemo(
    () => extractModelDiagnosticsFromLogs(recentLogs ?? [], providers),
    [providers, recentLogs]
  );

  const accountByProvider = useMemo(() => {
    const map = new Map<string, ProviderAccountSnapshot[]>();
    for (const snap of accountSnapshots) {
      const list = map.get(snap.provider) ?? [];
      list.push(snap);
      map.set(snap.provider, list);
    }
    return map;
  }, [accountSnapshots]);

  function showPanel(next?: typeof panel) {
    setInspector(undefined);
    setPanel(next);
  }

  const inspectorProvider =
    inspector && (inspector.kind === "provider" || inspector.kind === "model")
      ? providers[inspector.providerIndex]
      : undefined;
  const inspectorProfile =
    inspector?.kind === "agent" ? profiles[inspector.profileIndex] : undefined;

  const actions = (
    <>
      <DirectAccountsButton config={config} />
      {onUndo ? <Button type="button" size="sm" variant="ghost" onClick={onUndo}>{t("Undo last edit")}</Button> : null}
      {!panel && !recentLogs?.length ? (
        <span className="text-xs text-muted-foreground">{t(recentLogs ? "No request logs yet." : "Request logs are off")}</span>
      ) : null}
      {diagnosticsByKey.size > 0 ? (
        <Badge className="gap-1" variant="warning">
          <AlertTriangle className="h-3 w-3" />
          {diagnosticsByKey.size} {t("model issue(s)")}
        </Badge>
      ) : null}
      <Button
        aria-pressed={panel === "preview"}
        onClick={() => showPanel(panel === "preview" ? undefined : "preview")}
        size="sm"
        type="button"
        variant={panel === "preview" ? "secondary" : "ghost"}
      >
        {t("Route preview")}
      </Button>
      {refreshRecipes ? (
        <Button
          aria-pressed={panel === "recipes"}
          onClick={() => showPanel(panel === "recipes" ? undefined : "recipes")}
          size="sm"
          type="button"
          variant={panel === "recipes" ? "secondary" : "ghost"}
        >
          {t("Recipes")}
        </Button>
      ) : null}
      <Button
        aria-pressed={panel === "routing"}
        className={cn("rounded-md px-2.5", panel === "routing" && "bg-card text-foreground shadow-keycap")}
        onClick={() => showPanel(panel === "routing" ? undefined : "routing")}
        size="sm"
        type="button"
        variant="ghost"
      >
        <Route className="h-3.5 w-3.5" />
        {t("Global rules")}
      </Button>
    </>
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-3">
      {panel ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button className="mr-auto" onClick={() => showPanel()} size="sm" type="button" variant="ghost">
            <ChevronLeft className="h-4 w-4" />
            {t("Back to connections")}
          </Button>
          {actions}
        </div>
      ) : null}

      <div data-connection-canvas="" className="relative flex min-h-0 flex-1 gap-3 overflow-hidden">
        <div className={cn("min-h-0 min-w-0 flex-1", panel && "hidden")} hidden={Boolean(panel)}>
          <ProviderSankeyCanvas
            accountByProvider={accountByProvider}
            config={config}
            diagnosticsByKey={diagnosticsByKey}
            focusedId={focused?.id}
            onAddProfile={onAddProfile}
            onAddProvider={onAddProvider}
            onAddVirtualModel={onAddVirtualModel}
            onEditRule={onEditRule}
            onEditVirtualModel={onEditVirtualModel}
            onFocusAgent={(id) => {
              setFocusedId(id);
              setInspector(undefined);
            }}
            onInspect={setInspector}
            onProfileAction={onProfileAction}
            profileActionBusy={profileActionBusy}
            profileRuntimeStatus={profileRuntimeStatus}
            onOpenRules={() => showPanel("routing")}
            onRemoveProfile={onRemoveProfile}
            onUpdateFallback={onUpdateFallback}
            onUpdateProfile={onUpdateProfile}
            onUpdateRule={routingManager?.updateRule}
            routingActions={actions}
          />
        </div>

        {panel === "preview" ? (
          <div className="min-h-0 min-w-0 flex-1 overflow-auto">
            <RouteSimulation
              disabled={dirty}
              key={config.configRevision}
              profiles={profiles.filter((p) => p.enabled)}
            />
          </div>
        ) : null}

        {panel === "recipes" && refreshRecipes ? (
          <div className="min-h-0 min-w-0 flex-1 overflow-auto">
            <RecipeLibrary dirty={dirty} refresh={refreshRecipes} profiles={profiles} />
          </div>
        ) : null}

        {panel === "routing" && routingManager ? (
          <div className="min-h-0 min-w-0 flex-1" data-view="routing">
            <RoutingView {...routingManager} />
          </div>
        ) : null}

        <AnimatePresence>
          {inspector && graph && (
            inspector.kind === "agent" && inspectorProfile ? (
              <AgentInspector
                config={config}
                allProfiles={profiles}
                bindings={(graph.bindingsByProfileIndex.get(inspector.profileIndex) ?? []).filter((item) => item.role !== "allowlist")}
                botConfigs={config.botConfigs}
                diagnosticsByKey={diagnosticsByKey}
                onClose={() => setInspector(undefined)}
                onCreateBot={onCreateBot}
                onProfileAction={onProfileAction ? (...args) => onProfileAction(inspector.profileIndex, ...args) : undefined}
                onRecoverGlobal={onRecoverGlobalProfile ? () => onRecoverGlobalProfile(inspector.profileIndex) : undefined}
                onRemove={onRemoveProfile ? () => {
                  onRemoveProfile(inspector.profileIndex);
                  setInspector(undefined);
                } : undefined}
                onSaveProfile={(nextProfile) => onSaveProfile(inspector.profileIndex, nextProfile)}
                onSelectModel={(providerIndex, model) => setInspector({ kind: "model", model, providerIndex })}
                profile={inspectorProfile}
                profileActionBusy={profileActionBusy}
                profileRuntimeStatus={profileRuntimeStatus}
                providers={schedulerModelOptions(config)}
                virtualModelProfiles={config.virtualModelProfiles ?? []}
              />
            ) : inspector.kind === "provider" && inspectorProvider ? (
              <ProviderInspector
                providerPlugins={config.providerPlugins}
                allProviders={providers}
                diagnosticsByKey={diagnosticsByKey}
                notify={notify}
                onClose={() => setInspector(undefined)}
                onRemove={() => {
                  onRemoveProvider(inspector.providerIndex);
                  setInspector(undefined);
                }}
                onRenameProvider={onRenameProvider ? (nextName) => onRenameProvider(inspector.providerIndex, nextName) : undefined}
                onSelectModel={(model) => setInspector({ kind: "model", model, providerIndex: inspector.providerIndex })}
                onSetEnabled={(nextEnabled) => onSetProviderEnabled(inspector.providerIndex, nextEnabled)}
                onUpdateProvider={(updater) => onUpdateProvider(inspector.providerIndex, updater)}
                provider={inspectorProvider}
              />
            ) : inspector.kind === "model" && inspectorProvider ? (
              <ModelInspector
                providerPlugins={config.providerPlugins}
                allProviders={providers}
                diagnostic={diagnosticsByKey.get(`${inspectorProvider.name}/${inspector.model}`)}
                model={inspector.model}
                notify={notify}
                onBack={() => setInspector({ kind: "provider", providerIndex: inspector.providerIndex })}
                onClose={() => setInspector(undefined)}
                onCreateFusionVision={() => onAddVirtualModel(`${inspectorProvider.name}/${inspector.model}`)}
                onUpdateProvider={(updater) => onUpdateProvider(inspector.providerIndex, updater)}
                provider={inspectorProvider}
                providerIndex={inspector.providerIndex}
                references={graph.agentsByModelKey.get(`${inspectorProvider.name}/${inspector.model}`) ?? []}
              />
            ) : null
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
