import { scheduledLogins } from "@miwu/core/contracts/account-pools";
import { useEffect, useMemo } from "react";
import { pageIcons, pageText, type InvokePageAction } from "./plugin-page-kit";
import type { AppConfig, GatewayPluginConfig, RegisteredPluginPage } from "@miwu/core/contracts/app";
import type { PluginPageHandler } from "@miwu/core/contracts/plugin-page";
import { hasLivePages, createPageRegistry, type PageHost } from "@miwu/core/plugins/pages";
import type { GatewayStatus, LucideIcon, PluginPageId, ResolvedLanguage } from "../shared/index";
import { usePolledState } from "../shared/use-polled-state";
import { startVisiblePolling } from "../shared/polling";

export type WorkspacePage = RegisteredPluginPage & {
  id: PluginPageId;
  label: string;
  icon: LucideIcon;
  invoke?: InvokePageAction;
};

export function registeredPluginPages(plugins: GatewayPluginConfig[], language: ResolvedLanguage, live?: RegisteredPluginPage[],
  host: Omit<PageHost, "live" | "readScheduler"> = { accounts: [], state: "stopped" }) {
  const pages: WorkspacePage[] = [];
  const seen = new Set<string>();
  for (const plugin of plugins) {
    const pluginId = plugin.id;
    if (plugin.enabled === false || seen.has(pluginId)) continue;
    seen.add(pluginId);
    try {
      const registry = createPageRegistry(plugin, plugins, { ...host, live });
      for (const { page, interactive } of registry.snapshot()) {
        const id: PluginPageId = page.id === "main" ? `plugin:${pluginId}` : `plugin:${pluginId}/${page.id}`;
        const remote = !!plugin.module && live?.some(item => item.pluginId === pluginId && item.page.id === page.id && item.interactive);
        pages.push({
          pluginId, page, id, label: pageText(page.name, language), icon: pageIcons[page.icon ?? "panel"],
          interactive: interactive || remote,
          invoke: interactive ? async event => { await registry.invoke({ ...event, pluginId, pageId: page.id }); } : undefined
        });
      }
    } catch { continue; } // Isolate malformed contributions from the rest of the workspace.
  }
  return pages;
}

export function usePluginPages({ plugins, Providers }: AppConfig, language: ResolvedLanguage, state: GatewayStatus["state"],
  onSchedulerAction: PluginPageHandler) {
  const [live, setLive] = usePolledState<RegisteredPluginPage[] | undefined>(undefined);
  const [failed, setFailed] = usePolledState(false);
  const running = state === "running" && plugins.some(hasLivePages);
  useEffect(() => {
    if (!running || !window.miwu?.getPluginPages) {
      setLive(undefined);
      setFailed(false);
      return;
    }
    let closed = false;
    const poll = startVisiblePolling(async () => {
      try {
        const next = await window.miwu!.getPluginPages();
        if (closed) return;
        setLive(next);
        setFailed(false);
      } catch {
        if (!closed) setFailed(true);
      }
    }, 3000);
    return () => { closed = true; poll.stop(); };
  }, [running, plugins]);
  return useMemo(() => {
    const pages = registeredPluginPages(plugins, language, running ? live : undefined, {
      accounts: scheduledLogins(Providers), onSchedulerAction, state, failed: running && failed
    });
    for (const entry of pages) {
      if (!entry.interactive || entry.invoke) continue;
      const { pluginId, page: { id: pageId } } = entry;
      entry.invoke = async event => {
        const page = await window.miwu!.invokePluginPageAction({ ...event, pluginId, pageId });
        setLive(current => current?.map(item => item.pluginId === pluginId && item.page.id === pageId
          ? { ...item, page } : item));
      };
    }
    return pages;
  }, [plugins, Providers, language, running, state, live, failed, onSchedulerAction]);
}
