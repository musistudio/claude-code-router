import type { AppConfig } from "@ccr/core/contracts/app";
import {
  Button, Check, cn, Dialog, DialogContent, DialogHeader, DialogTitle, Input, Plus, Search, SelectControl, X,
  profileModelMatchesQuery, profileModelOptionDisplayName, profileModelProviderOptions, useAppText, useMemo,
  useState, canUseRouteProvider, type RouteBinding
} from "../shared/index";
import { ProviderAvatar } from "./provider-avatar";
import { ChevronRight } from "lucide-react";
import { useWindowedRows } from "../shared/use-windowed-rows";

export function RouteModelLibrary({ config, sourceName, route, recent, initialProvider, changeProvider, onChoose, onClose, onAddProvider }: {
  config: AppConfig;
  sourceName: string;
  route: RouteBinding;
  recent: string[];
  initialProvider?: string;
  changeProvider?: boolean;
  onChoose: (value: string) => void;
  onClose: () => void;
  onAddProvider: () => void;
}) {
  const t = useAppText();
  const [query, setQuery] = useState("");
  const [providerName, setProviderName] = useState(initialProvider ?? "");
  const [pickProvider, setPickProvider] = useState(!!changeProvider);
  const current = route.target?.key || route.value;
  const image = route.role === "codexNativeImageModel";
  const providers = useMemo(() => profileModelProviderOptions(
    config.Providers.filter(p => canUseRouteProvider(route, p)),
    image ? [] : config.virtualModelProfiles
  ), [config.Providers, config.virtualModelProfiles, image, route]);
  const choices = useMemo(() => providers.flatMap(provider => provider.models.map(model => ({
    model, provider: provider.name, key: `${provider.name}/${model}`, name: profileModelOptionDisplayName(provider, model)
  }))), [providers]);
  const visible = useMemo(() => choices.filter(row => (!providerName || providerName === row.provider)
    && profileModelMatchesQuery(row.provider, row.model, query, row.name)), [query, providerName, choices]);
  const [selected, setSelected] = useState(() => initialProvider && visible.length === 1 ? visible[0].key : current);
  const { listRef, start, end, onScroll, padding } = useWindowedRows(visible.length, 54, JSON.stringify([query, providerName]));
  const recentKeys = !query ? recent.filter(key => visible.some(row => row.key === key)) : [];
  const valid = selected ? visible.some(row => row.key === selected) : !!route.defaultOption && !providerName && !query;
  const alternatives = pickProvider ? config.Providers.filter(p => p.name !== route.target?.providerName
    && canUseRouteProvider(route, p) && p.name.toLowerCase().includes(query.trim().toLowerCase())) : [];

  return (
    <Dialog className="justify-end p-3 sm:p-4" onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="h-full max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{t(pickProvider ? "Change provider" : "Model library")}</DialogTitle>
          <Button aria-label={t("Close dialog")} onClick={onClose} type="button" size="iconSm" variant="ghost"><X className="h-4 w-4" /></Button>
        </DialogHeader>
        <div className="space-y-3 px-5 pb-3">
          <div className="rounded-lg bg-muted/60 px-3 py-2 text-xs">
            <div className="truncate font-semibold">{sourceName} › {route.label}</div>
            <div className="mt-1 truncate text-muted-foreground" title={current}>{current || route.defaultOption || t("Bind model")}</div>
          </div>
          {pickProvider ? <Input autoFocus type="search" aria-label={t("Search providers")} placeholder={t("Search providers")}
            value={query} onChange={event => setQuery(event.target.value)} /> : <>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 z-10 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input autoFocus type="search" className="pl-8" aria-label={t("Search models")} placeholder={t("Search providers or models")}
              value={query} onChange={event => setQuery(event.target.value)} />
          </div>
          <SelectControl options={[{ label: `${t("All providers")} · ${providers.length}`, value: "" },
            ...providers.map(p => ({ label: `${p.name} · ${p.models.length}`, value: p.name }))]}
            value={providerName} onChange={setProviderName} />
          {recentKeys.length > 0 && <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <span className="shrink-0">{t("Recently selected")}</span>
            {recentKeys.map(key => <button key={key} type="button" onClick={() => setSelected(key)} title={key}
              className="truncate rounded-md bg-muted px-2 py-1 text-foreground hover:bg-primary/10">{key}</button>)}
          </div>}
          {route.defaultOption && !providerName && !query && <button type="button" aria-pressed={!selected}
            className="flex w-full items-center justify-between rounded-md border border-dashed border-border px-3 py-2 text-xs hover:bg-muted"
            onClick={() => setSelected("")}>{route.defaultOption}{!selected && <Check className="h-4 w-4" />}</button>}
          </>}
        </div>
        {pickProvider ? <div className="min-h-0 flex-1 overflow-y-auto border-y border-border p-3">
          {!alternatives.length && <div className="p-5 text-center text-xs text-muted-foreground">{t("No other providers found")}</div>}
          {alternatives.map(provider => <button key={provider.name} type="button"
            className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-xs hover:bg-muted"
            onClick={() => {
              setProviderName(provider.name);
              setSelected(provider.models.length === 1 ? provider.name + "/" + provider.models[0] : current);
              setQuery("");
              setPickProvider(false);
            }}>
            <ProviderAvatar provider={provider} className="size-7" />
            <span className="min-w-0 flex-1 truncate font-medium">{provider.name}</span>
            <span className="text-muted-foreground">{provider.models.length} {t("Models")}</span><ChevronRight className="size-4" />
          </button>)}
        </div> : <div ref={listRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto border-y border-border px-3">
          {!visible.length && <div className="p-6 text-center text-xs text-muted-foreground">{t(choices.length ? "No matching models" : "No models configured")}</div>}
          <div style={padding}>
            {visible.slice(start, end).map(row => (
              <button type="button" key={row.key} title={row.key} data-library-model={row.key} aria-pressed={selected === row.key}
                onClick={() => setSelected(row.key)}
                className={cn("flex h-[54px] w-full items-center gap-2 rounded-lg px-3 text-left text-xs hover:bg-muted",
                  selected === row.key && "bg-primary/10 text-primary")}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{row.name}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{row.provider}{row.name !== row.model && ` / ${row.model}`}</span>
                </span>
                {selected === row.key && <Check className="h-4 w-4" />}
              </button>
            ))}
          </div>
        </div>}
        {valid && selected && selected !== current && <div className="truncate px-5 pt-3 text-xs font-medium" title={selected}>→ {selected}</div>}
        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
          <Button type="button" size="sm" variant="ghost" onClick={() => { onClose(); onAddProvider(); }}>
            <Plus className="h-3.5 w-3.5" />{t("Connect a new provider")}
          </Button>
          {!pickProvider && <Button type="button" disabled={!valid || selected === current} onClick={() => onChoose(selected)}>
            {t(!current ? "Bind model" : selected ? "Change model" : "Clear")}
          </Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
