import { ThemeContext } from "@/theme/session";
import { catalogClient } from "@miwu/core/contracts/agent-catalog";
import { availableThemes } from "@miwu/core/theme/plugins";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CornerDownLeft,
  Layers3,
  Monitor,
  Moon,
  Palette,
  PanelLeft,
  Play,
  Plus,
  Search,
  Settings,
  Square,
  Sun
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { AppConfig, AppCopy, GatewayProviderConfig, GatewayStatus, NavigationId, ProfileConfig, ProfileOpenSurface, ProfileRuntimeStatus } from "../shared/index";
import { AgentLogo, profileAgentLabel, profileOpenSurfaces, useAppText } from "../shared/index";
import type { MainNavigationItem } from "./workspace-layout";

type CommandItem = {
  agentNames?: string[];
  group: "actions" | "agents" | "navigation" | "providers" | "theme";
  icon: typeof Search | ProfileConfig["agent"];
  id: string;
  keywords?: string;
  label: string;
  meta?: string;
  onSelect: () => void;
  shortcut?: string;
};

type AgentCommands = {
  profiles: ProfileConfig[];
  runtime: ProfileRuntimeStatus;
  busy: boolean;
  onLaunch: (index: number, surface: ProfileOpenSurface) => void;
  onInspect: (index: number) => void;
};

export function buildAgentCommands(
  { profiles, runtime, busy, onLaunch, onInspect }: AgentCommands,
  t: ReturnType<typeof useAppText>
): CommandItem[] {
  const commands: CommandItem[] = [];
  profiles.forEach((profile, index) => {
    const agent = profileAgentLabel(profile.agent);
    const name = profile.name.trim() || profile.id;
    const label = name === agent ? name : `${name} · ${agent}`;
    const client = catalogClient(profile.agent);
    const agentNames = [name, agent, profile.agent, profile.id, client?.command ?? "", ...(client?.aliases ?? [])];
    const keywords = `agent ${agentNames.join(" ")}`;
    if (profile.enabled && !busy) {
      for (const surface of profileOpenSurfaces(profile)) {
        if (runtime.profiles.some(entry => entry.profileId === profile.id && entry.surface === surface && entry.state === "running")) continue;
        commands.push({
          agentNames,
          group: "agents",
          icon: profile.agent,
          id: `agent:${index}:${surface}`,
          keywords: `${keywords} open launch 启动 打开 ${surface}`,
          label,
          meta: t(surface === "app" ? "Launch App" : "Launch CLI"),
          onSelect: () => onLaunch(index, surface)
        });
      }
    }
    commands.push({
      agentNames,
      group: "agents",
      icon: profile.agent,
      id: `agent:${index}:settings`,
      keywords: `${keywords} settings config 配置 设置`,
      label,
      meta: t("Settings"),
      onSelect: () => onInspect(index)
    });
  });
  return commands;
}

export function filterCommands(items: CommandItem[], normalizedQuery: string) {
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  const matches = items.filter((item) => {
    const haystack = `${item.label} ${item.keywords ?? ""} ${item.meta ?? ""}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
  // A short agent name such as Pi can also match unrelated actions like API key.
  function rank(item: CommandItem) {
    if (item.group !== "agents") return 0;
    return item.agentNames?.some(name => name.toLowerCase() === normalizedQuery) ? 2 : 1;
  }
  if (matches.some(item => rank(item) === 2)) {
    matches.sort((a, b) => rank(b) - rank(a));
  }
  return matches;
}

export function CommandPaletteDialog({
  activeView,
  agents,
  copy,
  gatewayState,
  initialQuery = "",
  isMac,
  navigationItems,
  onAddApiKey,
  onAddProfile,
  onAddProvider,
  onAddRoutingRule,
  onChangeTheme,
  onClose,
  onEditProvider,
  onOpenAppearance,
  onOpenSettings,
  onSelectNavigation,
  onToggleGateway,
  onToggleSidebar,
  open,
  providers,
  themePreference
}: {
  activeView: string;
  agents: AgentCommands;
  copy: AppCopy;
  gatewayState: GatewayStatus["state"];
  initialQuery?: string;
  isMac: boolean;
  navigationItems: MainNavigationItem[];
  onAddApiKey: () => void;
  onAddProfile: () => void;
  onAddProvider: () => void;
  onAddRoutingRule: () => void;
  onChangeTheme: (theme: AppConfig["theme"]) => void;
  onClose: () => void;
  onEditProvider: (index: number) => void;
  onOpenAppearance?: () => void;
  onOpenSettings: () => void;
  onSelectNavigation: (id: NavigationId) => void;
  onToggleGateway: () => void;
  onToggleSidebar: () => void;
  open: boolean;
  providers: Array<{ index: number; provider: GatewayProviderConfig }>;
  themePreference: AppConfig["theme"];
}) {
  const t = useAppText();
  const themes = useContext(ThemeContext);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const modSymbol = isMac ? "⌘" : "Ctrl+";
  const running = gatewayState === "running" || gatewayState === "starting";

  // Reopening the palette must never expose the previous selection for a frame.
  useLayoutEffect(() => {
    setQuery(initialQuery);
    setActiveIndex(0);
  }, [initialQuery, open]);

  const items = useMemo<CommandItem[]>(() => {
    if (!open) return [];
    const navItems: CommandItem[] = navigationItems.map((item, idx) => ({
      group: "navigation",
      icon: item.icon,
      id: `nav:${item.id}`,
      keywords: `${item.id} ${copy.navigation[item.id]}${item.id === "providers" ? " agent profile routing 供应商 路由 配置档案" : ""}`,
      label: copy.navigation[item.id],
      meta: activeView === item.id ? t("Current") : undefined,
      onSelect: () => onSelectNavigation(item.id),
      shortcut: idx < 9 ? `${modSymbol}${idx + 1}` : undefined
    }));

    const actionItems: CommandItem[] = [
      {
        group: "actions",
        icon: running ? Square : Play,
        id: "action:toggle-gateway",
        keywords: "gateway service start pause stop toggle 服务 启动 暂停",
        label: running ? t("Pause service") : t("Start service"),
        onSelect: onToggleGateway
      },
      {
        group: "actions",
        icon: PanelLeft,
        id: "action:toggle-sidebar",
        keywords: "sidebar collapse expand 侧边栏 折叠 展开",
        label: copy.sidebar.collapse,
        onSelect: onToggleSidebar,
        shortcut: `${modSymbol}\\`
      },
      {
        group: "actions",
        icon: Settings,
        id: "action:open-settings",
        keywords: "settings preferences 设置 偏好",
        label: copy.settings.title,
        onSelect: onOpenSettings,
        shortcut: `${modSymbol},`
      },
      {
        group: "actions",
        icon: Plus,
        id: "action:add-provider",
        keywords: "add create provider 添加 供应商",
        label: t("Add provider"),
        onSelect: onAddProvider
      },
      {
        group: "actions",
        icon: Plus,
        id: "action:add-profile",
        keywords: "add create profile agent 添加 配置",
        label: t("Add profile"),
        onSelect: onAddProfile
      },
      {
        group: "actions",
        icon: Plus,
        id: "action:add-routing",
        keywords: "add create routing rule 添加 路由 规则",
        label: t("Add routing rule"),
        onSelect: onAddRoutingRule
      },
      {
        group: "actions",
        icon: Plus,
        id: "action:add-apikey",
        keywords: "add create api key 添加 密钥",
        label: t("Add API key"),
        onSelect: onAddApiKey
      }
    ];

    const providerItems: CommandItem[] = providers.slice(0, 24).map(({ index, provider }) => ({
      group: "providers",
      icon: Layers3,
      id: `provider:${index}:${provider.name}`,
      keywords: `${provider.name} ${provider.models.slice(0, 6).join(" ")}`,
      label: provider.name || t("Unnamed"),
      meta: `${provider.models.length} ${t("models")}`,
      onSelect: () => onEditProvider(index)
    }));

    const themeItems: CommandItem[] = [
      {
        group: "theme",
        icon: Monitor,
        id: "theme:system",
        keywords: "theme system auto 主题 跟随系统",
        label: `${t("Theme")}: ${t("System")}`,
        meta: themePreference === "system" ? t("Active") : undefined,
        onSelect: () => onChangeTheme("system")
      },
      {
        group: "theme",
        icon: Sun,
        id: "theme:light",
        keywords: "theme light 主题 浅色 亮色",
        label: `${t("Theme")}: ${t("Light")}`,
        meta: themePreference === "light" ? t("Active") : undefined,
        onSelect: () => onChangeTheme("light")
      },
      {
        group: "theme",
        icon: Moon,
        id: "theme:dark",
        keywords: "theme dark 主题 深色 暗色",
        label: `${t("Theme")}: ${t("Dark")}`,
        meta: themePreference === "dark" ? t("Active") : undefined,
        onSelect: () => onChangeTheme("dark")
      }
    ];

    if (onOpenAppearance) actionItems.push({
      group:"actions", icon:Palette, id:"appearance", label:copy.settings.appearance,
      keywords:"appearance color theme 颜色主题 外观", onSelect:onOpenAppearance
    });
    if (themes?.ready) {
      for (const [id, theme] of Object.entries(availableThemes(themes.value))) {
        const mode=theme.base.endsWith(".dark") ? "dark" : "light";
        themeItems.push({
          group:"theme", icon:Palette, id:"palette:"+id, label:theme.name,
          keywords:"theme color 主题 颜色 "+id, meta:themes.value[mode]===id ? t("Active") : t(mode==="light"?"Light":"Dark"),
          onSelect:()=>void themes.commit({value:{...themes.value,[mode]:id},mode})
        });
      }
    }
    return [...navItems, ...actionItems, ...buildAgentCommands(agents, t), ...providerItems, ...themeItems];
  }, [
    activeView,
    agents,
    themes, onOpenAppearance, copy.settings.appearance,
    copy.navigation,
    copy.settings.title,
    copy.sidebar.collapse,
    modSymbol,
    navigationItems,
    onAddApiKey,
    onAddProfile,
    onAddProvider,
    onAddRoutingRule,
    onChangeTheme,
    onEditProvider,
    onOpenSettings,
    onSelectNavigation,
    onToggleGateway,
    onToggleSidebar,
    open,
    providers,
    running,
    t,
    themePreference
  ]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    if (!normalizedQuery) {
      return items;
    }
    return filterCommands(items, normalizedQuery);
  }, [items, normalizedQuery]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const el = listRef.current?.querySelector<HTMLElement>(`[data-command-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const previewId = open ? filteredItems[activeIndex]?.id : undefined;
  const current=themes?.value, preview=themes?.preview, clear=themes?.clear;
  useEffect(()=>{
    if(!current || !preview || !previewId) return;
    if(previewId.startsWith("palette:")){
      const id=previewId.slice(8);
      const theme=availableThemes(current)[id];
      if (!theme) return;
      const mode=theme.base.endsWith(".dark") ? "dark" : "light";
      preview({value:{...current,[mode]:id},mode});
    } else if(previewId.startsWith("theme:")){
      preview({value:current,mode:previewId.slice(6) as AppConfig["theme"]});
    } else return;
    return clear;
  },[previewId,current,preview,clear]);

  if (!open) return null;

  function runItem(item: CommandItem | undefined) {
    if (!item) {
      return;
    }
    onClose();
    item.onSelect();
  }

  const groupLabels: Record<CommandItem["group"], string> = {
    actions: t("Quick actions"),
    agents: t("Open Agent"),
    navigation: t("Navigation"),
    providers: t("Providers"),
    theme: t("Appearance")
  };

  let runningFlatIndex = 0;
  const grouped = [...new Set(filteredItems.map(item => item.group))]
    .map((group) => ({
      group,
      items: filteredItems.filter((item) => item.group === group)
    }));

  return (
    <Dialog
      instant
      className="items-start pt-[12vh]"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent
        data-ui-command=""
        aria-label={t("Command palette")}
        className="max-h-[min(520px,74dvh)] max-w-[560px]"
      >
        <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border/80 px-3.5">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            aria-label={t("Search commands, pages, agents, or providers")}
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/75"
            onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((current) => (filteredItems.length === 0 ? 0 : (current + 1) % filteredItems.length));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((current) =>
                  filteredItems.length === 0 ? 0 : (current - 1 + filteredItems.length) % filteredItems.length
                );
              } else if (event.key === "Enter") {
                event.preventDefault();
                runItem(filteredItems[activeIndex]);
              }
            }}
            placeholder={t("Search commands, pages, agents, or providers...")}
            ref={inputRef}
            type="text"
            value={query}
          />
          <kbd className="rounded border bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
            ESC
          </kbd>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-1.5" ref={listRef} role="listbox">
          {filteredItems.length === 0 ? (
            <div className="px-3 py-10 text-center text-[12px] text-muted-foreground">
              {t("No matching commands")}
            </div>
          ) : (
            grouped.map(({ group, items: groupItems }) => (
              <div className="mb-1.5 last:mb-0" key={group}>
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-muted-foreground/80">
                  {groupLabels[group]}
                </div>
                <div className="space-y-0.5">
                  {groupItems.map((item) => {
                    const index = runningFlatIndex++;
                    const active = index === activeIndex;
                    const Icon = item.icon;
                    return (
                      <button
                        aria-selected={active}
                        className={cn(
                          "flex h-9 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] outline-none transition-colors duration-(--ui-duration-feedback)",
                          active ? "bg-muted text-foreground" : "text-foreground/85 hover:bg-muted/65"
                        )}
                        data-command-index={index}
                        data-highlighted={active ? "" : undefined}
                        key={item.id}
                        onClick={() => runItem(item)}
                        onMouseMove={() => setActiveIndex(index)}
                        role="option"
                        type="button"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "flex h-6 w-6 shrink-0 items-center justify-center rounded-sm",
                            active ? "bg-primary/12 text-primary" : "bg-muted/80 text-muted-foreground"
                          )}
                        >
                          {typeof Icon === "string" ? (
                            <AgentLogo agent={Icon} className="h-5 w-5" />
                          ) : (
                            <Icon className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                        {item.meta ? (
                          <span className="shrink-0 text-[11px] text-muted-foreground">{item.meta}</span>
                        ) : null}
                        {item.shortcut ? (
                          <kbd className="shrink-0 rounded border bg-background/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                            {item.shortcut}
                          </kbd>
                        ) : active ? (
                          <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
