import { useRouteWire, wireCurve } from "./use-route-wire";
import type { ProviderAccountSnapshot, RouterRule } from "@ccr/core/contracts/app";
import { LoaderCircle, Play, Square, Terminal, AlertTriangle, ArrowRightLeft, Bot, Box, CornerDownRight, Layers, Unplug, Route, Sparkles, ChevronLeft, ChevronRight, Eye, Film, GitBranch, Globe, Image, Plug, Search, SlidersHorizontal, Trash2, Wrench, X } from "lucide-react";
import {
  BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME, BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME,
  BUILTIN_FUSION_VISION_TOOL_NAME, BUILTIN_FUSION_WEB_SEARCH_TOOL_NAME
} from "@ccr/core/contracts/app";
import {
  AgentLogo, Button, ChevronDown, cn, compareProviderAccountSnapshots, formatProviderAccountMeterValue,
  Pencil, Plus, primaryProviderAccountMeter, profileAgentLabel, profileAgentLogoUrl, profileOpenSurfaces, providerModelDisplayName, Toggle, useAppText, useEffect, useLayoutEffect, useMemo, useRef, useState,
  buildRouteSources, canBindRoute, canUseRouteProvider, computePipelineSankeyLayout, modelUsageByTarget, replaceFallbackModel, replaceRuleModel, roleModelPatch, routerRuleRewritesFromRule,
  customFusionToolName, isBuiltInFusionToolName, selectedFusionToolNamesFromProfile, type ProviderCatalog,
  type ModelDiagnostic, type RouteBinding, type RouteDestination, type RouteSource, type RouteUsage
} from "../shared/index";
import type { CSSProperties, ReactNode } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { providerAvatarUrl } from "./provider-avatar";
import type { PipelineInspectorTarget, ProviderPipelineWorkspaceProps } from "./provider-pipeline";
import { ProfileRuleDialog } from "./profiles";
import { RouteModelLibrary } from "./route-model-library";

type Props = Pick<ProviderPipelineWorkspaceProps,
  "config" | "onAddProfile" | "onEditRule" | "onEditVirtualModel" | "onAddProvider" | "onUpdateProfile" | "onUpdateFallback"
> & Partial<Pick<ProviderPipelineWorkspaceProps, "onAddVirtualModel" | "onRemoveProfile" | "onProfileAction" | "profileActionBusy" | "profileRuntimeStatus">> & {
  accountByProvider: Map<string, ProviderAccountSnapshot[]>;
  diagnosticsByKey: Map<string, ModelDiagnostic>;
  focusedId?: string;
  routingActions?: ReactNode;
  onFocusAgent: (id?: string) => void;
  onInspect: (target: PipelineInspectorTarget) => void;
  onOpenRules: () => void;
  onUpdateRule?: (index: number, patch: Partial<RouterRule>) => void;
};

type Port =
  | { kind: "agent"; source: RouteSource }
  | { kind: "route"; route: RouteBinding }
  | { kind: "provider"; index: number }
  | { kind: "model"; target: RouteDestination }
  | { kind: "tool"; name: string }
  | { kind: "directory" }
  | { kind: "newRule" };
type Highlight = { group?: RouteBinding[]; source?: string; route?: string; model?: string; owner?: string; provider?: string; tool?: string };
type Profiles = Props["config"]["profile"]["profiles"];
type UsageTarget = { model: string } | { provider: string };

const toolOptions = [
  { name: BUILTIN_FUSION_VISION_TOOL_NAME, label: "Image recognition", Icon: Eye, color: "var(--map-violet)" },
  { name: BUILTIN_FUSION_WEB_SEARCH_TOOL_NAME, label: "Web search", Icon: Globe, color: "var(--map-blue)" },
  { name: BUILTIN_FUSION_IMAGE_GENERATION_TOOL_NAME, label: "Image generation", Icon: Image, color: "var(--map-teal)" },
  { name: BUILTIN_FUSION_VIDEO_GENERATION_TOOL_NAME, label: "Video generation", Icon: Film, color: "var(--map-amber)" },
  { name: customFusionToolName, label: "Custom MCP", Icon: Plug, color: "var(--muted-foreground)" }
];
const toolHeight = toolOptions.length * 62;
const headingHeight = 50;
const useClientLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// Use the same coordinates for DOM nodes and SVG endpoints.
function column(start: number, end: number) {
  return { start, end, style: { left: start / 10 + "%", width: (end - start) / 10 + "%" } };
}
const agents = column(16, 176), routes = column(211, 374), vendors = column(409, 577);
const models = column(612, 808), tools = column(843, 984);
const dragClass = "select-none touch-none cursor-grab active:cursor-grabbing";
const dot = "route-port";
const pathColor = (color?: string) => ({ "--path-color": color } as CSSProperties);
const maxOwnerIcons = 4;

function OwnerIcon({ source, profiles }: { source: RouteSource; profiles: Profiles }) {
  const profile = source.profileIndex === undefined ? undefined : profiles[source.profileIndex];
  const src = profile && profileAgentLogoUrl(profile.agent);
  const [broken, setBroken] = useState<string>();
  if (!profile) return <GitBranch aria-label={source.name} className="size-3.5" />;
  return src && broken !== src
    ? <img src={src} alt={source.name} draggable={false} onError={() => setBroken(src)} />
    : <span aria-label={source.name}>{Array.from(source.name)[0]}</span>;
}

function OwnerStack({ target, profiles, users, activeOwners, onHover }: {
  target: UsageTarget;
  profiles: Profiles;
  users: RouteUsage[];
  activeOwners: Set<RouteSource>;
  onHover: (highlight: Highlight) => void;
}) {
  if (!users.length) return null;
  return (
    <span className="route-model-owners">
      {users.slice(0, maxOwnerIcons).map(({ source }) =>
        <span key={source.id} data-model-owner={"model" in target ? source.id : undefined}
          data-provider-owner={"provider" in target ? source.id : undefined} style={pathColor(source.color)}
          onMouseEnter={() => onHover({ ...target, owner: source.id })}
          onMouseLeave={() => onHover(target)}
          className={cn("route-model-owner", activeOwners.size > 0 && !activeOwners.has(source) && "opacity-50")}>
          <OwnerIcon source={source} profiles={profiles} />
        </span>)}
      {users.length > maxOwnerIcons && <span className="route-owner-more">+{users.length - maxOwnerIcons}</span>}
    </span>
  );
}

function UsageDetails({ target, path, profiles, users, hovered, modelLabel }: {
  target: UsageTarget;
  path: string;
  profiles: Profiles;
  users: RouteUsage[];
  hovered?: string;
  modelLabel?: (target: RouteDestination) => string;
}) {
  const entries = "provider" in target && hovered ? users.filter(user => user.source.id === hovered) : users;
  return (
    <div data-model-usage={"model" in target ? target.model : undefined}
      data-provider-usage={"provider" in target ? target.provider : undefined}>
      <div className="break-words border-b border-border px-3 py-2 text-[11px] text-muted-foreground">{path}</div>
      <div className="p-1.5">
        {entries.map(({ source, routes }) =>
          <div key={source.id} data-usage-source={source.id} data-highlighted={hovered === source.id || undefined}
            className="route-usage-row flex items-start gap-2 rounded-lg p-1.5" style={pathColor(source.color)}>
            <span className="route-model-owner" aria-hidden="true">
              <OwnerIcon source={source} profiles={profiles} />
            </span>
            <div className="min-w-0 flex-1 break-words">
              <div className="text-xs font-semibold">{source.name}</div>
              {modelLabel ? <div className="mt-1.5 space-y-1.5">
                {routes.map(route => route.target && (
                  <div key={route.id} data-usage-route={route.id}
                    className="grid grid-cols-[minmax(0,1fr)_12px_minmax(0,1.65fr)] items-baseline gap-1 [overflow-wrap:anywhere]">
                    <span className="font-normal text-muted-foreground">{route.label}</span>
                    <span className="text-muted-foreground" aria-hidden="true">→</span>
                    <span>{modelLabel(route.target)}</span>
                  </div>
                ))}
              </div> : <div className="mt-0.5 font-normal text-muted-foreground">{routes.map(route => route.label).join(" · ")}</div>}
            </div>
          </div>)}
      </div>
    </div>
  );
}

function RouteBrand({ src, name }: { src: string; name: string }) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const icon = src && src !== failedSrc ? src : undefined;
  const initial = Array.from(name.trim())[0]?.toUpperCase() || "·";
  return (
    <>
      <span className="route-brand-art" aria-hidden="true">
        {icon && <>
          <img className="route-brand-glow" src={icon} alt="" draggable={false} />
          <img className="route-brand-watermark" src={icon} alt="" draggable={false} />
        </>}
      </span>
      <span className="route-brand-icon" aria-hidden="true">
        {icon ? <img src={icon} alt="" draggable={false} onError={() => setFailedSrc(src)} /> : initial}
      </span>
    </>
  );
}

export function ProviderSankeyCanvas({
  onProfileAction, profileActionBusy, profileRuntimeStatus,
  accountByProvider, config, diagnosticsByKey, focusedId, routingActions, onFocusAgent, onInspect, onAddProfile,
  onEditRule, onAddVirtualModel, onEditVirtualModel, onAddProvider, onOpenRules, onRemoveProfile, onUpdateProfile, onUpdateFallback, onUpdateRule
}: Props) {
  const t = useAppText();
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<{ route: string } | { provider: string } | { model: string }>();
  const selectedId = selection && "route" in selection ? selection.route : undefined;
  const [pageRoute, setPageRoute] = useState<string>();
  const pendingGroup = useRef<string>();
  const [disconnectId, setDisconnectId] = useState<string>();
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showSavedModels, setShowSavedModels] = useState(false);
  const [hover, setHover] = useState<Highlight>();
  const [picker, setPicker] = useState<{ routeId: string; provider?: string; changeProvider?: boolean }>();
  const [search, setSearch] = useState("");
  const [showOtherProviders, setShowOtherProviders] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [modelChoice, setModelChoice] = useState<string>();
  const [catalog, setCatalog] = useState<ProviderCatalog>();
  const [toolChoice, setToolChoice] = useState<string>();
  const [recent, setRecent] = useState<string[]>([]);
  const [ruleEditor, setRuleEditor] = useState<{ profileId: string; index?: number; template?: RouterRule }>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const toolColumn = useRef<HTMLDivElement>(null);
  const profiles = config.profile.profiles;
  const sources = useMemo(() => buildRouteSources(config, t), [config, t]);
  const usage = useMemo(() => modelUsageByTarget(sources), [sources]);
  const providerUsage = useMemo(() => modelUsageByTarget(sources, "providerName"), [sources]);
  const focused = focusedId ? sources.find(source => source.id === `agent:${focusedId}`) : undefined;
  const profileIndex = focused?.profileIndex;
  const profile = profileIndex === undefined ? undefined : profiles[profileIndex];
  const layout = useMemo(() => computePipelineSankeyLayout(sources, focused?.id, expanded, selectedId ?? pageRoute,
    config.Providers, search, catalog, config.virtualModelProfiles, showOtherProviders, showSavedModels),
    [sources, focused, expanded, selectedId, pageRoute, config.Providers, search, catalog, config.virtualModelProfiles, showOtherProviders, showSavedModels]);
  const { catalogPage, otherProviders } = layout;
  const armedModel = layout.modelNodes.find(node => node.target.key === modelChoice)?.target;
  const emptyTop = Math.min(148, layout.links[0]?.y ?? 148);
  const height = Math.max(layout.height, toolHeight);
  const [toolOffset, setToolOffset] = useState(0);
  useClientLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || !catalogPage) return;
    const top = catalogPage.top;
    if (top < scroll.scrollTop || top > scroll.scrollTop + scroll.clientHeight - 172) {
      scroll.scrollTop = Math.max(0, top - 80);
    }
  }, [catalogPage?.top, catalog?.provider]);

  const mounted = useMemo(() => (config.virtualModelProfiles ?? []).map(vm => {
    const names = selectedFusionToolNamesFromProfile(vm.tools ?? [], vm);
    return {
      ports: new Set(names.map(name => isBuiltInFusionToolName(name) ? name : customFusionToolName)),
      labels: names.map(name => {
        const tool = toolOptions.find(option => option.name === name);
        return tool ? t(tool.label) : name;
      }).join(" · ")
    };
  }), [config.virtualModelProfiles, t]);
  const hasTool = (target: RouteDestination, tool: string) => target.virtualModelIndex !== undefined &&
    mounted[target.virtualModelIndex]?.ports.has(tool);
  function routePath(target: RouteDestination) {
    if (target.virtualModelIndex === undefined) return target.providerName + " › " + target.model;
    const base = config.virtualModelProfiles?.[target.virtualModelIndex]?.baseModel?.fixedModel;
    return [base && target.providerIndex !== undefined ? target.providerName + " › " + target.model : base || target.key, mounted[target.virtualModelIndex]?.labels].filter(Boolean).join(" › ");
  }
  function providerModelLabel(target: RouteDestination) {
    const provider = target.providerIndex === undefined ? undefined : config.Providers[target.providerIndex];
    const display = provider ? providerModelDisplayName(provider, target.model) : target.model;
    const tools = target.virtualModelIndex === undefined ? undefined : mounted[target.virtualModelIndex]?.labels;
    return [display, display !== target.model && target.model, tools].filter(Boolean).join(" · ");
  }
  const selectedLink = layout.links.find(link => link.route.id === selectedId);
  const selectedModel = selection && "model" in selection ? layout.modelNodes.find(node => node.target.key === selection.model) : undefined;
  const selectedProvider = selection && "provider" in selection ? layout.providerNodes.find(node => node.name === selection.provider) : undefined;
  const showCatalog = (provider: string) => {
    setCatalog(current => current?.provider === provider ? undefined : { provider, query: "", page: 0 });
    selectNode({ provider });
  };
  const selected = selectedLink?.route;
  const selectedTarget = selected?.target;
  const modelUsers = selectedModel && usage.get(selectedModel.target.key);
  const ruleOwner = selectedLink?.source.profileIndex;
  const selectedRule = selected?.ruleIndex === undefined ? undefined :
    (ruleOwner === undefined ? config.Router : profiles[ruleOwner].routing)?.rules[selected.ruleIndex];
  const willDisable = selectedRule && selected?.rewriteIndex !== undefined && routerRuleRewritesFromRule(selectedRule).length <= 1;
  const library = picker && sources.flatMap(source => source.routes).find(row => row.id === picker.routeId);
  const librarySource = library && sources.find(source => source.id === library.sourceId);
  const pinned = selected || selectedModel || selectedProvider ? selection : undefined;
  // A focused map has no wires for the other agents listed on a shared provider.
  const hoverTrace = focused && hover?.provider && hover.owner && hover.owner !== focused.id ? undefined : hover;
  const highlight: Highlight | undefined = armedModel ? { model: armedModel.key } : toolChoice ? { tool: toolChoice } : pinned ?? hoverTrace;
  const related = ({ route, source }: Pick<typeof layout.links[number], "route" | "source">) => !highlight ||
    source.id === highlight.source || route.id === highlight.route || highlight.group?.includes(route) ||
    (!!route.target && (((route.target.key === highlight.model || route.target.providerName === highlight.provider) &&
      (!highlight.owner || !!focused || source.id === highlight.owner)) ||
      !!(highlight.tool && hasTool(route.target, highlight.tool))));
  const modelActive = (node: typeof layout.modelNodes[number]) => !highlight || node.links.some(related) ||
    highlight.model === node.target.key || (!highlight.owner && highlight.provider === node.target.providerName) ||
    !!(highlight.tool && hasTool(node.target, highlight.tool));
  function orderedOwners(users: RouteUsage[], activeOwners: Set<RouteSource>) {
    // Keep the stack stationary while the pointer moves between icons.
    if (users.length <= maxOwnerIcons || !activeOwners.size || activeOwners.size === users.length ||
      (highlight?.owner && !focused)) return users;
    return [...users].sort((a, b) => Number(activeOwners.has(b.source)) - Number(activeOwners.has(a.source)));
  }
  function modelColor(node: typeof layout.modelNodes[number]) {
    const source = node.links.find(related)?.source;
    if (!source || node.links.some(link => link.source !== source && related(link))) return "var(--muted-foreground)";
    return source.color;
  }
  const hasUnused = focused?.routes.some(row => row.role && row.role !== "model" && row.role !== "codexNativeImageModel" && !row.value);

  useEffect(() => {
    setExpanded(false);
    setShowOtherProviders(false);
    setModelChoice(undefined);
    setSelection(undefined);
    setDisconnectId(undefined);
    setPageRoute(pendingGroup.current);
    pendingGroup.current = undefined;
    setToolsOpen(false);
    setShowSavedModels(false);
    setSearch("");
    setCatalog(undefined);
    setToolChoice(undefined);
    setHover(undefined);
    setPicker(undefined);
    setRuleEditor(undefined);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [focusedId]);

  function selectNode(next?: typeof selection) {
    setHover(undefined);
    setDisconnectId(undefined);
    setToolChoice(undefined);
    setModelChoice(undefined);
    setSelection(next);
    if (next && "route" in next) setPageRoute(next.route);
  }

  function exitSelection() {
    if (disconnectId) setDisconnectId(undefined);
    else if (toolChoice || modelChoice) { setToolChoice(undefined); setModelChoice(undefined); }
    else if (selection || search || catalog || toolsOpen) {
      selectNode();
      setSearch("");
      setCatalog(undefined);
      setToolsOpen(false);
    } else if (showSavedModels) setShowSavedModels(false);
    else if (focused) focus();
  }

  function focus(source?: RouteSource, groupRoute?: string) {
    const index = source?.profileIndex;
    pendingGroup.current = groupRoute;
    selectNode();
    setExpanded(false);
    setHover(undefined);
    onFocusAgent(index === undefined ? undefined : profiles[index].id);
  }

  function editRule(source: RouteSource, index?: number, template?: RouterRule) {
    if (source.profileIndex !== undefined) {
      setRuleEditor({ profileId: profiles[source.profileIndex].id, index, template });
    } else if (index !== undefined) {
      onEditRule(index);
    } else {
      onOpenRules();
    }
  }

  function change(route: RouteBinding, value: string) {
    const source = sources.find(item => item.id === route.sourceId);
    if (!source || !canBindRoute(route)) return;
    const index = source.profileIndex;
    const agent = index === undefined ? undefined : profiles[index];
    if (route.role && agent && index !== undefined) {
      onUpdateProfile(index, roleModelPatch(agent, route.role, value));
    } else if (route.ruleIndex !== undefined) {
      const ruleIndex = route.ruleIndex;
      if (index !== undefined && agent?.routing) {
        const rules = agent.routing.rules.map((rule, i) => i === ruleIndex ? replaceRuleModel(rule, route, value) : rule);
        onUpdateProfile(index, { routing: { ...agent.routing, rules } });
      } else if (!agent) {
        onUpdateRule?.(ruleIndex, replaceRuleModel(config.Router.rules[ruleIndex], route, value));
      }
    } else if (route.fallbackIndex !== undefined) {
      onUpdateFallback(replaceFallbackModel(config.Router.fallback, route.fallbackIndex, value));
    }
    if (value) setRecent(items => [value, ...items.filter(item => item !== value)].slice(0, 3));
    selectNode(value ? { route: route.id } : undefined);
    if (!value) setPageRoute(undefined);
    setPicker(undefined);
    setSearch("");
    setCatalog(undefined);
    setShowOtherProviders(false);
    const scroll = scrollRef.current;
    if (scroll) {
      const y = layout.links.find(link => link.route.id === route.id)?.y;
      if (y !== undefined && (y < scroll.scrollTop + 30 || y > scroll.scrollTop + scroll.clientHeight - 92)) {
        scroll.scrollTop = Math.max(0, y - scroll.clientHeight / 2);
      }
    }
  }

  function chooseModel(route: RouteBinding, provider?: string, changeProvider = false) {
    selectNode({ route: route.id });
    setPicker({ routeId: route.id, provider, changeProvider });
  }

  function attach(target: RouteDestination, tool?: string) {
    setHover(undefined);
    setToolChoice(undefined);
    setModelChoice(undefined);
    const routeId = selectedTarget?.key === target.key && selected?.role !== "codexNativeImageModel" ? selectedId : undefined;
    if (target.virtualModelIndex !== undefined) onEditVirtualModel(target.virtualModelIndex, tool, routeId);
    else if (target.available) onAddVirtualModel?.(target.key, tool, routeId);
  }

  // A route belongs to one profile. Connecting an Agent directly to a provider
  // edits only its primary route, never another profile's roles or conditions.
  function connection(a: Port, b: Port): (() => void) | undefined {
    const tool = a.kind === "tool" ? a : b.kind === "tool" ? b : undefined;
    if (tool) {
      const model = a.kind === "model" ? a : b.kind === "model" ? b : undefined;
      if (model?.target.available && (onAddVirtualModel || model.target.virtualModelIndex !== undefined)) {
        return () => attach(model.target, tool.name);
      }
      return;
    }
    const agent = a.kind === "agent" ? a.source : b.kind === "agent" ? b.source : undefined;
    const row = a.kind === "route" ? a.route : b.kind === "route" ? b.route : undefined;
    if (agent && agent.profileIndex !== undefined) {
      if (row?.sourceId === agent.id) {
        if (canBindRoute(row)) return () => chooseModel(row);
        if (row.ruleIndex !== undefined) return () => editRule(agent, row.ruleIndex);
      }
      const routing = profiles[agent.profileIndex].routing;
      if (routing?.enabled !== false || !routing.rules.length) {
        if (a.kind === "newRule" || b.kind === "newRule") return () => editRule(agent);
        if (row?.ruleIndex !== undefined && row.fallbackIndex === undefined) {
          const owner = sources.find(item => item.id === row.sourceId);
          const router = owner?.profileIndex === undefined ? config.Router : profiles[owner.profileIndex].routing;
          const rule = router?.rules[row.ruleIndex];
          if (rule?.type === "condition") return () => editRule(agent, undefined, rule);
        }
      }
      if (row) return;
    }
    const route = row ?? agent?.routes.find(item => item.role === "model");
    if (!route || !canBindRoute(route)) return;
    const dest = a.kind === "route" || a.kind === "agent" ? b : a;
    if (dest.kind === "directory") return () => chooseModel(route);
    if (dest.kind === "provider") {
      const provider = config.Providers[dest.index];
      if (provider && canUseRouteProvider(route, provider)) return () => chooseModel(route, provider.name);
    }
    if (dest.kind === "model" && dest.target.available && dest.target.key !== route.target?.key) {
      const index = dest.target.providerIndex;
      if (route.role === "codexNativeImageModel" && (index === undefined || dest.target.virtualModelIndex !== undefined ||
        !canUseRouteProvider(route, config.Providers[index]))) return;
      return () => change(route, dest.target.key);
    }
  }

  const wire = useRouteWire<Port>(scrollRef, connection);
  const { port } = wire;
  const showTools = !!(focused || toolsOpen || armedModel || toolChoice || selectedModel || selected || wire.origin?.kind === "model");
  const linkedTools = toolOptions.filter(option => layout.modelNodes.some(node => hasTool(node.target, option.name)));
  const visibleTools = showTools ? [...linkedTools, ...toolOptions.filter(tool => !linkedTools.includes(tool))] : linkedTools;
  const toolNodes = visibleTools.map((tool, i) => ({ ...tool, y: 31 + i * 62 }));
  const [pinTools, setPinTools] = useState(false);
  useClientLayoutEffect(() => {
    const grid = scrollRef.current;
    if (!grid) return;
    const measure = () => setPinTools(grid.clientHeight >= headingHeight + toolHeight + 32);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);
  // The browser pins the controls. Only the SVG ends of existing links need scroll updates.
  useClientLayoutEffect(() => {
    const grid = scrollRef.current;
    const column = toolColumn.current;
    const diagram = content.current;
    if (!grid || !column || !diagram || !pinTools || !linkedTools.length) {
      setToolOffset(0);
      return;
    }
    const align = () => setToolOffset(column.getBoundingClientRect().top - diagram.getBoundingClientRect().top);
    align();
    grid.addEventListener("scroll", align, { passive: true });
    return () => grid.removeEventListener("scroll", align);
  }, [height, pinTools, linkedTools.length]);
  const trace = !!highlight && !wire.origin;
  const pathState = (active: boolean) => ({
    "data-active": (trace && active) || undefined,
    "data-muted": (trace && !active && !toolChoice && !armedModel) || undefined
  });
  const headingRef = useRef<HTMLDivElement>(null);
  const actionAnchor = useRef<HTMLButtonElement>(null);
  const actionPanel = useRef<HTMLDivElement>(null);
  const choosingTool = !!(toolChoice || armedModel);
  const showActions = !wire.origin && (choosingTool || selected || selectedProvider?.providerIndex !== undefined || selectedModel);
  useClientLayoutEffect(() => {
    const anchor = actionAnchor.current;
    const panel = actionPanel.current;
    const grid = scrollRef.current;
    const heading = headingRef.current;
    if (!panel) return;
    if (!anchor || !grid || !heading) {
      panel.style.visibility = "hidden";
      return;
    }

    const place = () => {
      const box = anchor.getBoundingClientRect();
      const viewport = grid.getBoundingClientRect();
      const headerBottom = heading.getBoundingClientRect().bottom;
      const right = viewport.left + grid.clientWidth;
      const bottom = viewport.top + grid.clientHeight;
      const visible = box.bottom > headerBottom && box.top < bottom && box.right > viewport.left && box.left < right;
      panel.style.visibility = visible ? "visible" : "hidden";
      if (!visible) return;

      const gap = 8;
      const width = panel.offsetWidth;
      const above = box.top - headerBottom - gap * 2;
      const below = bottom - box.bottom - gap * 2;
      // Keep neighboring routes clickable, including after a model change.
      const canUseRight = right - box.right >= width + gap * 2;
      const canUseLeft = box.left - viewport.left >= width + gap * 2;
      const preferredHeight = panel.scrollHeight + 2;
      const flip = below < preferredHeight && above > below;
      const blocksRoute = !choosingTool && selectedLink && layout.routeRows.some(row => {
        const distance = (row.y - selectedLink.y) * (flip ? -1 : 1);
        return distance > 0 && distance < box.height + gap + preferredHeight;
      });
      const beside = (blocksRoute || Math.max(above, below) < preferredHeight) && (canUseRight || canUseLeft);
      let left, top;
      if (beside) {
        panel.style.maxHeight = Math.max(0, bottom - headerBottom - gap * 2) + "px";
        left = canUseRight ? box.right + gap : box.left - gap - width;
        const center = box.top + (box.height - panel.offsetHeight) / 2;
        top = Math.max(headerBottom + gap, Math.min(center, bottom - gap - panel.offsetHeight));
      } else {
        panel.style.maxHeight = Math.max(0, flip ? above : below) + "px";
        const center = box.left + (box.width - width) / 2;
        left = Math.max(viewport.left + gap, Math.min(center, right - gap - width));
        top = flip ? box.top - gap - panel.offsetHeight : box.bottom + gap;
      }
      panel.style.left = left - viewport.left + "px";
      panel.style.top = top - viewport.top + grid.offsetTop + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(grid);
    observer.observe(panel);
    observer.observe(anchor);
    grid.addEventListener("scroll", place, { passive: true });
    return () => {
      observer.disconnect();
      grid.removeEventListener("scroll", place);
    };
  }, [showActions, selectedLink, selectedProvider, selectedModel, choosingTool, toolChoice, armedModel, disconnectId, layout]);
  useEffect(() => { if (!wire.origin) setHover(undefined); }, [wire.origin]);

  useEffect(() => {
    if (!focused || profileIndex === undefined || !onRemoveProfile || library || ruleEditor) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key !== "Backspace" && event.key !== "Delete") return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) {
        return;
      }
      if (document.querySelector('[role="dialog"], aside[data-inspector-open="true"]')) {
        return;
      }
      event.preventDefault();
      onRemoveProfile?.(profileIndex!);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [focused, library, onRemoveProfile, profileIndex, ruleEditor]);

  const editingSource = ruleEditor && sources.find(item => item.id === `agent:${ruleEditor.profileId}`);
  const editingIndex = editingSource?.profileIndex;
  const editing = editingIndex === undefined ? undefined : profiles[editingIndex];
  const refs = selected?.target ? sources.flatMap(source => source.routes
    .filter(row => row.id !== selected.id && row.target?.key === selected.target?.key)
    .map(row => `${source.name} · ${row.label}`)) : [];

  return (
    <section className="route-map relative flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-border-strong bg-card"
      onPointerDownCapture={wire.onPointerDownCapture} onClickCapture={wire.onClickCapture}
      onDragStart={event => event.preventDefault()}
      aria-label={t("Agent to provider model flow diagram")} data-route-focus={profile?.id ?? "global"}
      onKeyDown={event => {
        if (event.key !== "Escape" || library || ruleEditor) return;
        exitSelection();
      }}>
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 h-full w-full">
        <path data-wire-preview="" ref={wire.preview} fill="none" stroke="var(--map-blue)" strokeWidth={2.5} strokeLinecap="round" strokeDasharray="6 4" />
      </svg>
      {focused && profile && profileIndex !== undefined &&
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <AgentLogo agent={profile.agent} className="h-5 w-5" />
          <span className="mr-auto truncate text-xs font-semibold">{t("Agent routes")} · {layout.routeCount}</span>
          {profile.agent === "codex" && <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Toggle ariaLabel={t("Native image generation")} checked={!!profile.codexNativeImageGeneration}
              onChange={codexNativeImageGeneration => onUpdateProfile(profileIndex, { codexNativeImageGeneration })} />
            {t("Native image generation")}
          </label>}
          {hasUnused && <Button type="button" variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <ChevronDown className={cn("h-3.5 w-3.5", expanded && "rotate-180")} />{t(expanded ? "Hide unused roles" : "More roles")}
          </Button>}
          {profile.routing?.enabled === false && profile.routing.rules.length ? (
            <Button type="button" variant="outline" size="sm" onClick={() => onInspect({ kind: "agent", profileIndex })}>
              {t("Profile routing")} · {t("Disabled")}
            </Button>
          ) : (
            <Button type="button" variant="outline" size="sm" onClick={() => editRule(focused)}>
              <Plus className="h-3.5 w-3.5" />{t("Add routing rule")}
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => onInspect({ kind: "agent", profileIndex })}>
            <SlidersHorizontal className="h-3.5 w-3.5" />{t("Agent details")}
          </Button>
          {onRemoveProfile && (
            <Button
              aria-label={t("Remove profile")}
              className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              onClick={() => onRemoveProfile(profileIndex)}
              size="iconSm"
              title={t("Remove profile")}
              type="button"
              variant="ghost"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>}
      {layout.pages.length > 0 && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-3 py-1.5">
          {layout.pages.map(({ label, rows }) => {
            const sameType = layout.pages.filter(item => item.label === label);
            const index = sameType.findIndex(item => item.rows === rows);
            return <Button type="button" size="sm" key={rows[0].id} aria-pressed={layout.page?.rows === rows}
              variant={layout.page?.rows === rows ? "secondary" : "ghost"} title={rows.map(row => row.label).join("\n")}
              onClick={() => {
                selectNode({ route: rows[0].id });
                if (scrollRef.current) scrollRef.current.scrollTop = 0;
              }}>
              {t(label)} {sameType.length > 1 ? `${index + 1}/${sameType.length}` : `· ${rows.length}`}
            </Button>;
          })}
        </div>
      )}
      <div ref={scrollRef} className="route-map-grid min-h-0 flex-1 overflow-auto"
        onClick={event => {
          if ((event.target as Element).closest("button,label,input,[data-wire-port]")) return;
          if (selection || toolChoice || modelChoice || catalog || toolsOpen || search) exitSelection();
        }}>
        <div className="flex min-h-full w-full flex-col">
          <div ref={headingRef} className="sticky top-0 z-10 shrink-0 border-b border-border bg-card/95 backdrop-blur"
            style={{ height: headingHeight }}>
            <div className="route-heading-track relative h-full w-full">
              <div style={agents.style} className="route-map-heading">
                <span className="route-heading-title"><Bot className="size-4 text-[var(--map-blue)]" />Agent</span>
                <span className="route-map-count">{profiles.length}</span>
                {layout.sourceNodes.length > 0 && <button className="route-action ml-auto" type="button" aria-label={t("Add agent")} title={t("Add agent")} onClick={() => onAddProfile()}>
                  <Plus className="size-4" />
                </button>}
              </div>
              <div style={routes.style} className={cn("route-map-heading select-none rounded-lg",
                wire.origin?.kind === "agent" && "my-1.5 justify-center border border-dashed border-blue-500 bg-blue-500/10 text-[var(--map-blue)]")}
                {...port("new-rule", { kind: "newRule" }, false)}>
                {wire.origin?.kind === "agent" ? <><Plus className="size-3.5" />{t("Drop to add a rule")}</> :
                  <><span className="route-heading-title"><Route className="size-4 text-[var(--map-blue)]" />{t("Routes")}</span> <span className="route-map-count">{layout.links.length}</span></>}
                {routingActions && !wire.origin && (
                  <div className="relative ml-auto" onBlur={event => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
                  }} onKeyDown={event => {
                    if (event.key === "Escape" && menuOpen) {
                      event.stopPropagation();
                      setMenuOpen(false);
                      event.currentTarget.querySelector("button")?.focus();
                    }
                  }}>
                    <button type="button" className="route-action" title={t("Routing menu")} aria-label={t("Routing menu")}
                      aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
                      <ChevronDown className="size-4" />
                    </button>
                    {menuOpen && <div className="absolute left-0 top-full z-20 mt-1 flex w-max flex-col gap-1 rounded-lg border border-border bg-card p-1 shadow-lg [&_button]:justify-start"
                      onClick={() => setMenuOpen(false)}>
                      {routingActions}
                    </div>}
                  </div>
                )}
              </div>
              <div style={vendors.style} className="route-map-heading group">
                {!search && <>
                  <span className="route-heading-title group-has-[input:focus]:hidden"><Layers className="size-4 text-[var(--map-teal)]" />{t("Providers")}</span>
                  <span className="route-map-count group-has-[input:focus]:hidden">{config.Providers.length}</span>
                </>}
                {config.Providers.length > 0 && <label className={cn("relative ml-auto flex h-7 min-w-0 items-center rounded-md text-muted-foreground hover:bg-muted focus-within:ring-1 focus-within:ring-ring",
                  search ? "flex-1" : "w-6 focus-within:flex-1")}>
                  <Search className="pointer-events-none absolute left-1 size-3.5" />
                  <input className="h-full min-w-0 flex-1 rounded-md bg-transparent pl-6 text-[11px] font-normal text-foreground outline-none placeholder:text-transparent focus:placeholder:text-muted-foreground" type="text"
                    placeholder={t("Search")} aria-label={t("Search providers")} title={t("Search providers")} value={search}
                    onChange={event => { setSearch(event.target.value); setCatalog(undefined); selectNode(); if (scrollRef.current) scrollRef.current.scrollTop = 0; }} />
                  {search && <button type="button" className="px-1" aria-label={t("Clear")} onClick={() => { setSearch(""); setCatalog(undefined); selectNode(); }}><X className="size-3.5" /></button>}
                </label>}
                <button className={cn("route-action", !config.Providers.length && "ml-auto")} type="button" aria-label={t("Add provider")} title={t("Add provider")} onClick={onAddProvider}>
                  <Plus className="size-4" />
                </button>
              </div>
              <div style={models.style} className="route-map-heading">
                {!catalog ? <>
                  <span className="route-heading-title"><Box className="size-4 text-[var(--map-violet)]" />{t("Models")}</span> <span className="route-map-count">{layout.modelNodes.length}</span>
                  {layout.savedModelCount > 0 && <button type="button" aria-label={t("Saved models with tools")}
                    title={t("Saved models with tools")} aria-pressed={showSavedModels}
                    className="route-action route-saved-models ml-auto gap-1 px-1.5" onClick={() => { selectNode(); setShowSavedModels(!showSavedModels); }}>
                    <Wrench className="size-3.5" /><span className="text-[11px]">{layout.savedModelCount}</span>
                  </button>}
                </> :
                <label className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-border bg-background px-2 py-1.5 focus-within:border-ring">
                  <Search className="size-3.5 shrink-0 text-muted-foreground" />
                  <input type="search" className="min-w-0 flex-1 bg-transparent text-[11px] font-normal outline-none"
                    placeholder={t("Search models")} aria-label={t("Search models")} value={catalog.query}
                    onChange={event => setCatalog({ ...catalog, query: event.target.value, page: 0 })} />
                  <button type="button" aria-label={t("Collapse models")} onClick={() => setCatalog(undefined)}><X className="size-3.5" /></button>
                </label>}
              </div>
              <div style={tools.style} className="route-map-heading">
                <span className="route-heading-title"><Wrench className="size-4 text-[var(--map-amber)]" />{t("Tools")}</span>
                <span className="route-map-count">{toolNodes.length}</span>
                {!focused && linkedTools.length < toolOptions.length && !selected && !selectedModel && !armedModel && !toolChoice &&
                  <button type="button" className="route-action ml-auto" aria-expanded={toolsOpen}
                    aria-label={t(toolsOpen ? "Collapse tools" : "Show all tools")} title={t(toolsOpen ? "Collapse tools" : "Show all tools")}
                    onClick={() => setToolsOpen(value => !value)}>
                    <ChevronDown className={cn("size-4", toolsOpen && "rotate-180")} />
                  </button>}
              </div>
            </div>
          </div>
          <div className="my-auto w-full shrink-0 py-4">
          <div ref={content} className="relative" style={{ height }}>
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 1000 ${height}`} preserveAspectRatio="none">
              {layout.links.map(link => {
                const row = link.route;
                const active = related(link);
                const dashed = !row.target?.available;
                const path = wireCurve(agents.end, link.sourceY, routes.start, link.y)
                  + (link.targetY === undefined ? "" : " " + wireCurve(routes.end, link.y, vendors.start, link.targetY));
                return (
                  <g key={row.id} fill="none" stroke={link.source.color} className="transition-opacity" opacity={!trace || active ? 1 : 0.12}>
                    {!dashed && <path d={path} vectorEffect="non-scaling-stroke" strokeWidth={trace && active ? 11 : 9} opacity={trace && active ? .23 : .15} />}
                    <path d={path} vectorEffect="non-scaling-stroke" strokeDasharray={dashed ? "4 4" : undefined}
                      strokeWidth={trace && active ? 2.4 : 1.45} opacity={trace && active ? 1 : 0.65} />
                  </g>
                );
              })}
              {layout.modelNodes.map(node => {
                const color = modelColor(node);
                const active = modelActive(node);
                const dashed = !node.target.available || !node.links.length;
                const path = wireCurve(vendors.end, node.providerY, models.start, node.y);
                const lit = trace && active;
                return (
                  <g key={node.target.key} data-provider-model-wire={node.target.key} fill="none" stroke={color}
                    opacity={!trace || active ? 1 : 0.12} className="transition-opacity">
                    {!dashed && <path d={path} vectorEffect="non-scaling-stroke" strokeWidth={lit ? 11 : 9} opacity={lit ? .23 : .15} />}
                    <path d={path} vectorEffect="non-scaling-stroke" strokeWidth={lit ? 2.4 : 1.45}
                      strokeDasharray={dashed ? "4 4" : undefined} opacity={lit ? 1 : .65} />
                    {toolNodes.filter(tool => hasTool(node.target, tool.name)).map(tool =>
                      <g key={tool.name} opacity={highlight?.tool && highlight.tool !== tool.name ? 0.12 : 1}>
                        {node.target.available && <path d={wireCurve(models.end, node.y, tools.start, tool.y + toolOffset)}
                          vectorEffect="non-scaling-stroke" strokeWidth={9} opacity={trace && active ? .23 : .15} />}
                        <path data-model-tool-wire={tool.name} d={wireCurve(models.end, node.y, tools.start, tool.y + toolOffset)}
                          vectorEffect="non-scaling-stroke" strokeWidth={trace && active ? 2.4 : 1.45}
                          strokeDasharray={!node.target.available ? "4 4" : undefined} opacity={trace && active ? 1 : .65} />
                      </g>)}
                  </g>
                );
              })}
            </svg>
            {!layout.sourceNodes.length && <button type="button" style={{ ...agents.style, top: emptyTop }} data-idle className="route-node h-16 justify-center gap-1.5 font-medium text-[var(--map-blue)]" onClick={() => onAddProfile()}>
              <Plus className="size-4" />{t("Add agent")}
            </button>}
            {layout.sourceNodes.map(({ source, y }) => {
              const index = source.profileIndex;
              const agent = index === undefined ? undefined : profiles[index];
              const active = source === focused;
              const canDrag = !!agent && source.routes.some(row => row.role === "model");
              const count = source.routes.filter(row => row.value).length;
              return (
                <div key={source.id} data-sankey-node={agent ? "agent" : "gateway"} data-agent-id={agent?.id}
                  className={cn("route-node h-[66px]", agent && "route-brand", focused && !active && "opacity-60 hover:opacity-100")}
                  {...pathState(highlight?.source === source.id || layout.links.some(link => link.source === source && related(link)))}
                  style={{ ...agents.style, top: y, ...pathColor(source.color), borderColor: active ? source.color : undefined }}
                  onMouseEnter={() => { if (!focused || active) setHover({ source: source.id }); }} onMouseLeave={() => setHover(undefined)}>
                  <button type="button" aria-pressed={active} title={source.name}
                    className={cn("flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-[inherit] px-3 text-left", canDrag && dragClass)}
                    {...(canDrag ? port(source.id, { kind: "agent", source }) : {})}
                    onClick={() => agent ? focus(active ? undefined : source) : onOpenRules()}>
                    {agent ? <RouteBrand src={profileAgentLogoUrl(agent.agent)} name={profileAgentLabel(agent.agent)} /> : <GitBranch className="h-5 w-5 shrink-0" />}
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold">{source.name}</span>
                      <span className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                        {agent && <span className={cn("size-1.5 shrink-0 rounded-full", agent.enabled ? "bg-emerald-500" : "bg-zinc-400")}
                          aria-label={t(agent.enabled ? "Enabled" : "Disabled")} title={t(agent.enabled ? "Enabled" : "Disabled")} />}
                        <span className="truncate">
                        {count ? `${count} ${t(count === 1 ? "binding" : "bindings")}` : t(agent?.agent === "claude-design" ? "Follows gateway default" : "No bound models")}</span>
                      </span>
                    </span>
                    {(canDrag || count > 0) && <span className={cn(dot, "-right-[5px]")} style={{ backgroundColor: source.color }} />}
                  </button>
                  {agent && index !== undefined && !wire.origin && (
                    <div className="route-agent-actions" role="group" aria-label={source.name}>
                      {onProfileAction && (["app", "cli"] as const).map(surface => {
                        const running = profileRuntimeStatus?.profiles.some(entry =>
                          entry.profileId === agent.id && entry.surface === surface && entry.state === "running");
                        if (!running && !profileOpenSurfaces(agent).includes(surface)) return null;
                        const busy = profileActionBusy?.profileId === agent.id && profileActionBusy.surface === surface;
                        const label = surface === "app" ? t(running ? "Stop App" : "Launch App") : t(running ? "Stop CLI" : "Launch CLI");
                        const Icon = busy ? LoaderCircle : running ? Square : surface === "app" ? Play : Terminal;
                        return <button key={surface} type="button" title={label} aria-label={label} aria-busy={busy}
                          disabled={!!profileActionBusy || (!agent.enabled && !running)}
                          onClick={() => onProfileAction(index, surface, running ? "stop" : "launch")}>
                          <Icon className={cn("size-3.5", busy && "animate-spin", running && !busy && "fill-current text-destructive")} />
                          {running && <span className="text-[9px]">{surface === "app" ? "App" : "CLI"}</span>}
                        </button>;
                      })}
                      <button type="button" title={t("Agent details")} aria-label={t("Agent details")}
                        onClick={() => onInspect({ kind: "agent", profileIndex: index })}>
                        <SlidersHorizontal className="size-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {!layout.links.length && <div style={{ ...routes.style, top: emptyTop }} className="absolute -translate-y-1/2 px-2 text-center text-xs leading-5 text-muted-foreground">
              {profile?.agent === "claude-design" ? <Button type="button" size="sm" variant="outline" onClick={onOpenRules}>
                <GitBranch className="h-3.5 w-3.5" />{t("Follow gateway rules")}
              </Button> : t(profiles.length ? "No bound models" : "Routes appear after you add an agent")}
            </div>}
            {layout.routeRows.map(({ source, bindings, y }) => {
              const row = bindings[0];
              if (bindings.length > 1) {
                const labels = bindings.map(route => route.label).join(" · ");
                return <button type="button" key={row.id} data-route-group={source.id}
                  title={source.name + " · " + labels} className="route-node h-[58px] gap-2 px-2.5"
                  style={{ ...routes.style, top: y, ...pathColor(source.color) }}
                  {...pathState(bindings.some(route => related({ source, route })))}
                  onMouseEnter={() => setHover({ group: bindings })} onMouseLeave={() => setHover(undefined)}
                  onClick={() => focus(source, row.id)}>
                  <span className={cn(dot, "-left-[5px]")} />
                  <Layers className="size-3.5 shrink-0" style={{ color: source.color }} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{t("{count} routes").replace("{count}", String(bindings.length))}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{labels}</span>
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                  {bindings.some(route => route.target) && <span className={cn(dot, "-right-[5px]")} />}
                </button>;
              }
              const active = selectedId === row.id;
              const unavailable = !!row.value && !row.target?.available;
              const provider = row.target?.providerIndex === undefined ? undefined : config.Providers[row.target.providerIndex];
              const model = provider && row.target ? providerModelDisplayName(provider, row.target.model) : row.target?.model;
              const detail = model || row.value || row.detail || row.defaultOption || t("Bind model");
              const bindable = canBindRoute(row);
              const Icon = row.fallbackIndex !== undefined ? CornerDownRight : row.ruleIndex !== undefined ? GitBranch :
                row.role === "codexNativeImageModel" ? Image : row.role === "model" ? Sparkles : Route;
              const action = t(!row.value ? "Bind model" : "Change model");
              return (
                <div key={row.id} className="route-node group h-[58px]" data-idle={!row.value && row.role ? true : undefined}
                  {...pathState(related({ source, route: row }))}
                  style={{ ...routes.style, top: y, ...pathColor(source.color) }}
                  onMouseEnter={() => setHover({ route: row.id })} onMouseLeave={() => setHover(undefined)}>
                  <button type="button" data-route-role={row.role} data-route-id={row.id}
                    title={[source.name, row.label, row.detail, row.value || row.defaultOption].filter(Boolean).join("\n")}
                    aria-pressed={active} ref={active && !choosingTool ? actionAnchor : undefined}
                    className={cn("flex h-full w-full min-w-0 items-center gap-2 rounded-xl px-2.5 text-left", bindable && dragClass)}
                    {...(bindable || row.ruleIndex !== undefined ? port(row.id, { kind: "route", route: row }) : {})}
                    onClick={() => selectNode(active ? undefined : { route: row.id })}>
                    <span className={cn(dot, "-left-[5px]")} />
                    <Icon className="size-3.5 shrink-0" style={{ color: source.color }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{row.label}</span>
                      <span className={cn("mt-0.5 block truncate text-[11px] text-muted-foreground", !row.value && bindable && "text-[var(--map-blue)]")}>{detail}</span>
                    </span>
                    {(!unavailable && row.target?.virtualModelIndex !== undefined) && <Wrench className="size-3.5 shrink-0 text-muted-foreground" />}
                    {unavailable && <AlertTriangle className="size-3.5 shrink-0 text-amber-500" aria-label={t("Unavailable")} />}
                    {bindable && <span className={cn(dot, "-right-[5px]", !row.target && "bg-card")} />}
                  </button>
                  {bindable && !wire.origin && <button type="button" className="route-shortcut" title={action}
                    aria-label={[action, source.name, row.label].join(" · ")} onClick={() => chooseModel(row)}>
                    <ArrowRightLeft className="size-3.5" />
                  </button>}
                </div>
              );
            })}
            {!layout.providerNodes.length && <div style={{ ...vendors.style, top: emptyTop }} className="absolute -translate-y-1/2 text-center text-xs text-muted-foreground">
              {search ? t("No providers found") : <button type="button" className="flex h-16 w-full items-center justify-center gap-1 rounded-xl border border-dashed border-border-strong bg-card px-2 font-medium text-[var(--map-teal)] hover:border-current" onClick={onAddProvider}>
                <Plus className="size-4" />{t("Connect a new provider")}
              </button>}
            </div>}
            {otherProviders && <button type="button" aria-expanded={showOtherProviders}
              style={{ ...vendors.style, top: otherProviders.top + 4 }}
              className="absolute flex h-9 items-center justify-center gap-1 rounded-lg border border-dashed border-border-strong bg-card/80 px-2 text-[11px] font-medium text-muted-foreground hover:border-ring hover:text-foreground"
              {...port("directory", { kind: "directory" }, false)}
              onClick={() => { setShowOtherProviders(value => !value); setCatalog(undefined); }}>
              <ChevronDown className={cn("size-3.5 shrink-0", showOtherProviders && "rotate-180")} />
              <span className="truncate">{t(showOtherProviders ? "Collapse providers" : "More providers")}</span>
              <span className="tabular-nums">{otherProviders.count}</span>
            </button>}
            {layout.providerNodes.map(group => {
              const index = group.providerIndex;
              const provider = index === undefined ? undefined : config.Providers[index];
              const account = [...(accountByProvider.get(group.name) ?? [])].sort(compareProviderAccountSnapshots)[0];
              const meter = account && primaryProviderAccountMeter(account);
              const enabled = !!provider && provider.enabled !== false && provider.models.some(Boolean);
              const open = catalog?.provider === group.name;
              const activeModel = group.models.find(modelActive);
              const active = highlight?.provider === group.name || !!activeModel;
              const attached = group.models.some(node => node.links.length || node.target.virtualModelIndex !== undefined);
              const owners = new Set(group.models.flatMap(node => node.links.filter(related).map(link => link.source)));
              const users = orderedOwners(providerUsage.get(group.name) ?? [], owners);
              const hoveredOwner = hover?.provider === group.name ? hover.owner : undefined;
              const portColor = owners.size === 1 ? [...owners][0].color : "var(--map-teal)";
              const count = provider?.enabled === false ? t("Disabled") : provider
                ? t(provider.models.length === 1 ? "{count} model" : "{count} models").replace("{count}", String(provider.models.length)) : t("Tool models");
              const meterValue = meter && formatProviderAccountMeterValue(meter);
              const summary = [group.name, count, meterValue].filter(Boolean).join(" · ");
              const descriptions = users.map(({ source, routes }) => [source.name, ...routes.map(route =>
                route.target && route.label + " → " + providerModelLabel(route.target))].join(" · "));
              return (
                <div key={group.name} data-sankey-node="provider" data-provider-name={group.name}
                  className={cn("route-node group h-[58px]", provider && "route-brand", provider?.enabled === false && "opacity-60")}
                  data-idle={!attached && !open || undefined} {...pathState(active)}
                  onMouseEnter={() => setHover({ provider: group.name })} onMouseLeave={() => setHover(undefined)}
                  style={{ ...vendors.style, top: group.y, ...pathColor(portColor),
                    borderColor: open ? "var(--map-teal)" : undefined }}>
                  <Tooltip className="h-full w-full min-w-0" disabled={!!wire.origin || selectedProvider === group || !users.length}
                    interactive={users.length > 2 || users.some(user => user.routes.length > 3)}
                    contentClassName="w-[310px] max-w-[calc(100vw-24px)] max-h-[min(340px,45vh)] overflow-y-auto rounded-xl border border-border bg-popover p-0"
                    content={<UsageDetails target={{ provider: group.name }} path={hoveredOwner ? group.name : summary} users={users}
                      profiles={profiles} hovered={hoveredOwner} modelLabel={providerModelLabel} />}>
                    <button type="button" disabled={index === undefined} aria-pressed={selectedProvider === group}
                      ref={selectedProvider === group && !choosingTool ? actionAnchor : undefined}
                      title={users.length ? undefined : summary} aria-description={descriptions.join("\n") || undefined}
                      data-drop-provider={enabled ? group.name : undefined}
                      {...(index !== undefined && enabled ? port("provider:" + index, { kind: "provider", index }) : {})}
                      className={cn("route-provider-content flex h-full w-full min-w-0 items-center gap-2 rounded-xl py-1 pl-2.5 pr-2 text-left", enabled && dragClass)}
                      onClick={() => selectNode(selectedProvider === group ? undefined : { provider: group.name })}>
                      {provider && <RouteBrand src={providerAvatarUrl(provider)} name={group.name} />}
                      <span className="min-w-0 flex-1">
                        <span className="route-provider-name block truncate text-[13px] font-semibold">{group.name}</span>
                        <span className="mt-0.5 flex h-5 flex-wrap items-center gap-x-1.5 overflow-hidden text-[11px] text-muted-foreground">
                          <OwnerStack target={{ provider: group.name }} users={users} profiles={profiles}
                            activeOwners={owners} onHover={setHover} />
                          <span className="shrink-0 leading-5">{count}</span>
                          {meterValue && <span className="shrink-0 leading-5">· {meterValue}</span>}
                        </span>
                      </span>
                      <span className={cn(dot, "-left-[5px]")} />
                      <span className={cn(dot, "-right-[5px]")} />
                    </button>
                  </Tooltip>
                  {index !== undefined && !wire.origin && <button type="button" aria-label={t("Provider settings") + " · " + group.name}
                    title={t("Provider settings")} className="route-shortcut"
                    onClick={() => onInspect({ kind: "provider", providerIndex: index })}>
                    <SlidersHorizontal className="size-3.5" />
                  </button>}
                </div>
              );
            })}
            {catalog && catalogPage && <div style={{ ...models.style, top: catalogPage.top }}
              className="absolute flex h-9 items-center gap-1 text-[11px] text-muted-foreground">
              <span className="min-w-0 flex-1 truncate" title={catalog.provider}>
                {catalogPage.total ? `${t("More models")} · ${catalogPage.total}` : t(catalog.query ? "No matching models" : "No more models")}
              </span>
              {catalogPage.pages > 1 && <>
                <button type="button" className="rounded p-1 hover:bg-muted disabled:opacity-35" aria-label={t("Previous page")}
                  disabled={!catalogPage.page} onClick={() => setCatalog({ ...catalog, page: catalogPage.page - 1 })}><ChevronLeft className="size-3.5" /></button>
                {catalogPage.page + 1}/{catalogPage.pages}
                <button type="button" className="rounded p-1 hover:bg-muted disabled:opacity-35" aria-label={t("Next page")}
                  disabled={catalogPage.page === catalogPage.pages - 1} onClick={() => setCatalog({ ...catalog, page: catalogPage.page + 1 })}><ChevronRight className="size-3.5" /></button>
              </>}
            </div>}
            {!layout.modelNodes.length && !catalog && !search && <span className="absolute -translate-y-1/2 px-2 text-center text-xs leading-5 text-muted-foreground" style={{ ...models.style, top: emptyTop }}>
              {t(config.Providers.length ? "Select a provider to see its models" : "Connect a provider to see its models")}
            </span>}
            {layout.modelNodes.map(node => {
              const { target, links, y } = node;
              const index = target.providerIndex;
              const provider = index === undefined ? undefined : config.Providers[index];
              const vm = target.virtualModelIndex === undefined ? undefined : config.virtualModelProfiles?.[target.virtualModelIndex];
              const name = provider ? providerModelDisplayName(provider, target.model) : target.model;
              const warning = !target.available || diagnosticsByKey.has(target.key);
              const color = modelColor(node);
              const bindTool = toolChoice && target.available;
              const alias = vm?.match.exactAliases?.[0] || vm?.key;
              const toolLabels = target.virtualModelIndex === undefined ? "" : mounted[target.virtualModelIndex]?.labels;
              const users = usage.get(target.key) ?? [];
              const activeOwners = new Set(links.filter(related).map(link => link.source));
              const visibleUsers = orderedOwners(users, activeOwners);
              const routeCount = users.reduce((count, user) => count + user.routes.length, 0);
              const descriptions = users.map(({ source, routes }) => source.name + " › " + routes.map(route => route.label).join(" · "));
              const detail = vm ? (vm.enabled === false ? t("Disabled") + " · " : "") +
                (toolLabels && /^fusion-\d+$/.test(alias ?? "") ? toolLabels : alias)
                : !routeCount ? target.providerName : routeCount === 1 ? users[0].routes[0].label
                : t("{count} routes").replace("{count}", String(routeCount));
              return (
                <div key={target.key} style={{ ...models.style, top: y, ...pathColor(color) }}
                  className={cn("route-node group h-[58px]", bindTool && "ring-2 ring-blue-500/40")}
                  data-idle={!links.length || undefined} {...pathState(modelActive(node))}
                  onMouseEnter={() => setHover({ model: target.key })} onMouseLeave={() => setHover(undefined)}>
                  <Tooltip className="h-full w-full min-w-0" disabled={!!wire.origin || selectedModel === node || armedModel === target || !users.length}
                    interactive={users.length > maxOwnerIcons || routeCount > 6}
                    contentClassName="w-[240px] max-h-[min(320px,45vh)] overflow-y-auto rounded-xl border border-border bg-popover p-0"
                    content={<UsageDetails target={{ model: target.key }} path={routePath(target)} users={visibleUsers}
                      profiles={profiles} hovered={hover?.model === target.key ? hover.owner : undefined} />}>
                    <button type="button" data-sankey-node="model" aria-pressed={selectedModel === node} data-drop-model={target.key}
                      ref={(armedModel === target || (!choosingTool && selectedModel === node)) ? actionAnchor : undefined}
                      data-model-provider={target.providerName} data-drag-model={target.available ? target.key : undefined}
                      title={users.length ? undefined : routePath(target)}
                      aria-description={[target.key, vm?.baseModel?.fixedModel, toolLabels, ...descriptions].filter(Boolean).join("\n")}
                      className={cn("flex h-full w-full min-w-0 items-center gap-2 rounded-xl px-3 text-left", target.available && dragClass)}
                      {...(target.available ? port("model:" + target.key, { kind: "model", target }) : {})}
                      onClick={() => {
                        if (bindTool) attach(target, toolChoice);
                        else if (armedModel) setModelChoice(armedModel === target ? undefined : target.available ? target.key : undefined);
                        else selectNode(selectedModel === node ? undefined : { model: target.key });
                      }}>
                      <span className={cn(dot, "-left-[5px]")} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 font-semibold">
                          <span className="truncate">{name}</span>
                          {vm && <Wrench className="size-3 shrink-0 text-[var(--map-violet)]" />}
                        </span>
                        <span className="mt-1 flex min-w-0 items-center gap-2 text-[11px]">
                          <OwnerStack target={{ model: target.key }} users={visibleUsers} profiles={profiles}
                            activeOwners={activeOwners} onHover={setHover} />
                          <span className={cn("truncate", vm ? "text-[var(--map-violet)]" : "text-muted-foreground")}>{detail}</span>
                        </span>
                      </span>
                      {warning && <AlertTriangle className="size-3.5 shrink-0 text-amber-500" />}
                      {target.available && <span className={cn(dot, "-right-[5px]")} />}
                    </button>
                  </Tooltip>
                  {!wire.origin && !toolChoice && target.available && (onAddVirtualModel || vm) &&
                    <button type="button" className="route-shortcut" aria-pressed={armedModel === target}
                      aria-label={t("Attach tools") + " · " + target.key} title={t("Attach tools")}
                      onClick={() => setModelChoice(armedModel === target ? undefined : target.key)}>
                      <Plus className="size-4" />
                    </button>}
                </div>
              );
            })}
            <div ref={toolColumn} className="pointer-events-none [&>button]:pointer-events-auto"
              style={{ position: pinTools ? "sticky" : "relative", top: pinTools ? headingHeight + 16 : 0, height: toolHeight }}>
              {!showTools && linkedTools.length < toolOptions.length && <button type="button"
                className="absolute flex h-9 items-center justify-center gap-1 rounded-lg border border-dashed border-border-strong bg-card/80 text-[11px] font-medium text-muted-foreground hover:border-ring hover:text-foreground"
                style={{ ...tools.style, top: toolNodes.length ? toolNodes.length * 62 + 8 : emptyTop - 18 }}
                onClick={() => setToolsOpen(true)}>
                <Plus className="size-3.5" />{t("All tools")} · {toolOptions.length}
              </button>}
              {toolNodes.map(({ name, label, Icon, y, color }) => {
                const linked = layout.modelNodes.filter(node => hasTool(node.target, name));
                const active = highlight?.tool === name || (!highlight?.tool && linked.some(modelActive));
                const title = t(label);
                const linkedColor = linked.find(modelActive) ?? linked[0];
                return (
                  <button key={name} data-sankey-node="tool" data-tool-name={name} type="button"
                    ref={toolChoice === name ? actionAnchor : undefined}
                    aria-pressed={toolChoice === name} aria-label={title} data-idle={!linked.length && !wire.origin && !armedModel || undefined}
                    title={[title + " · " + t("Drag to a model to attach"), ...linked.map(node => routePath(node.target))].join("\n")}
                    style={{ ...tools.style, top: y, ...pathColor(linkedColor ? modelColor(linkedColor) : color) }}
                    {...pathState(active)}
                    className={cn("route-node h-[48px] gap-2 px-2.5 font-medium", dragClass,
                      armedModel && "ring-2 ring-blue-500/40")}
                    {...port("tool:" + name, { kind: "tool", name })}
                    onMouseEnter={() => setHover({ tool: name })} onMouseLeave={() => setHover(undefined)}
                    onClick={() => armedModel ? attach(armedModel, name) : setToolChoice(toolChoice === name ? undefined : name)}>
                    <span className={cn(dot, "-left-[5px]")} style={linked.length ? undefined : { background: "var(--map-line)" }} />
                    <span className="route-glyph" style={{ color }}><Icon className="size-3.5" /></span>
                    <span className="min-w-0 flex-1 leading-tight">{title}</span>
                    {linked.length > 1 && <span className="text-[10px] text-muted-foreground">{linked.length}</span>}
                  </button>
                );
              })}
            </div>
          </div>
          </div>
        </div>
      </div>
      {wire.origin && <span role="status" className="sr-only">
        {wire.origin.kind === "agent" ? t("Connect to a provider for the primary model or to a condition to copy it")
          : t("Drop on a highlighted port or press Esc to cancel")}
      </span>}
      {showActions && <div ref={actionPanel} data-node-actions="" role="group"
        className={cn("absolute z-20 flex max-w-[calc(100%-16px)] flex-wrap items-center gap-1.5 overflow-y-auto rounded-xl border border-border-strong bg-card p-2 text-xs shadow-lg [&>button]:grow",
          choosingTool ? "w-52" : "w-[308px]")}>
        {choosingTool ? <>
          <div role="status" className="flex w-full flex-wrap items-center gap-1.5 text-[var(--map-blue)]">
            <Wrench className="size-4 shrink-0" />
            <span className="truncate font-semibold">{armedModel?.model || t(toolOptions.find(tool => tool.name === toolChoice)?.label ?? "")}</span>
            <span className="w-full text-muted-foreground">{t(armedModel ? "Choose a tool to attach" : "Select a model to attach this tool")}</span>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => { setToolChoice(undefined); setModelChoice(undefined); }}>{t("Cancel")}</Button>
        </> : selected && selectedLink ? <>
          <div className="w-full px-1 py-0.5" aria-live="polite">
            <div className="truncate font-medium" title={[selectedLink.source.name, selected.label, selected.target ? routePath(selected.target) : selected.value].join(" › ")}>
              {selectedLink.source.name} › {selected.label} {selected.value && `› ${selected.target ? routePath(selected.target) : selected.value}`}
            </div>
            {(refs.length > 0 || selected.detail || (!selected.value && selected.defaultOption)) && <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={refs.join("\n")}>
              {refs.length ? `${t("Also used by")} ${refs.join(" · ")}` : selected.detail || selected.defaultOption}
            </div>}
          </div>
          {disconnectId === selected.id ? <>
            <span role="alert" className="text-xs text-amber-700 dark:text-amber-400">
              {willDisable ? t("Disconnecting will disable this rule.") : selected.defaultOption || t("Remove this model assignment?")}
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => setDisconnectId(undefined)}>{t("Cancel")}</Button>
            <Button type="button" size="sm" onClick={() => change(selected, "")}>{t("Confirm disconnect")}</Button>
          </> : <>
            {selected.ruleIndex !== undefined && <Button type="button" size="sm" variant="outline"
              onClick={() => editRule(selectedLink.source, selected.ruleIndex)}><Pencil className="size-3.5" />{t("Edit rule")}</Button>}
            {canBindRoute(selected) && <>
              {selected.value && <Button type="button" size="sm" variant="outline" onClick={() => chooseModel(selected, undefined, true)}>
                <Layers className="size-3.5" />{t("Change provider")}
              </Button>}
              <Button type="button" size="sm" onClick={() => chooseModel(selected, selectedTarget?.available && selectedTarget.virtualModelIndex === undefined ? selectedTarget.providerName : undefined)}>
                <ArrowRightLeft className="size-3.5" />{t(selected.value ? "Change model" : "Bind model")}
              </Button>
              {selectedTarget && selected.role !== "codexNativeImageModel" && (selectedTarget.virtualModelIndex !== undefined || (onAddVirtualModel && selectedTarget.available)) &&
                <Button type="button" size="sm" variant="outline" onClick={() => attach(selectedTarget)}>
                  <Wrench className="size-3.5" />{t(selectedTarget.virtualModelIndex !== undefined ? "Manage model tools" : "Attach tools")}
                </Button>}
              {selected.value && <Button type="button" size="sm" variant="ghost" disabled={!!selected.role && !selected.defaultOption}
                title={t(selected.role && !selected.defaultOption ? "A primary model is required" : "Disconnect")}
                onClick={() => setDisconnectId(selected.id)}>
                <Unplug className="size-3.5" />{t("Disconnect")}
              </Button>}
            </>}
          </>}
        </> : selectedProvider && selectedProvider.providerIndex !== undefined ? <>
          <div className="w-full truncate px-1 py-0.5 font-medium">{selectedProvider.name}</div>
          <Button type="button" size="sm" variant="outline"
            onClick={() => onInspect({ kind: "provider", providerIndex: selectedProvider.providerIndex! })}>
            <SlidersHorizontal className="size-3.5" />{t("Provider settings")}
          </Button>
          <Button type="button" size="sm" aria-expanded={catalog?.provider === selectedProvider.name}
            onClick={() => showCatalog(selectedProvider.name)}>
            <Box className="size-3.5" />{t(catalog?.provider === selectedProvider.name ? "Collapse models" : "Show models")}
          </Button>
        </> : selectedModel ? <>
          <div className="w-full px-1 py-0.5" aria-live="polite">
            <div className="truncate font-medium" title={selectedModel.target.key}>{routePath(selectedModel.target)}</div>
            {modelUsers && <div className="mt-1 flex max-h-20 flex-wrap gap-x-4 gap-y-1 overflow-y-auto text-[11px]">
              {modelUsers.map(({ source, routes }) => <span key={source.id} className="flex min-w-0 items-baseline gap-1.5">
                <span className="size-1.5 shrink-0 self-start mt-1.5 rounded-full" style={{ background: source.color }} />
                <span className="break-words"><span className="font-medium">{source.name}</span>
                  <span className="text-muted-foreground"> › {routes.map(route => route.label).join(" · ")}</span>
                </span>
              </span>)}
            </div>}
          </div>
          {selectedModel.target.providerIndex !== undefined && config.Providers[selectedModel.target.providerIndex]?.models.includes(selectedModel.target.model) &&
            <Button type="button" size="sm" variant="outline"
              onClick={() => onInspect({ kind: "model", providerIndex: selectedModel.target.providerIndex!, model: selectedModel.target.model })}>
              <SlidersHorizontal className="size-3.5" />{t("Model settings")}
            </Button>}
          {(selectedModel.target.virtualModelIndex !== undefined || (onAddVirtualModel && selectedModel.target.available)) &&
            <Button type="button" size="sm" onClick={() => attach(selectedModel.target)}>
              <Wrench className="size-3.5" />{t(selectedModel.target.virtualModelIndex !== undefined ? "Manage model tools" : "Attach tools")}
            </Button>}
        </> : null}
      </div>}
      {library && librarySource && <RouteModelLibrary key={library.id} route={library} sourceName={librarySource.name} initialProvider={picker?.provider} changeProvider={picker?.changeProvider} recent={recent}
        config={config} onClose={() => setPicker(undefined)} onAddProvider={onAddProvider} onChoose={value => change(library, value)} />}
      {ruleEditor && editing && editingIndex !== undefined && (
        <ProfileRuleDialog index={ruleEditor.index} rules={editing.routing?.rules ?? []} providers={config.Providers}
          template={ruleEditor.template} destination={editingSource?.name}
          onClose={() => setRuleEditor(undefined)}
          onSave={rules => onUpdateProfile(editingIndex, {
            routing: { enhancedRoute: true, ...editing.routing, enabled: true, rules }
          })} />
      )}
    </section>
  );
}
