import type { MouseEvent as ReactMouseEvent } from "react";
import {
  AnimatedPopover,
  AnimatePresence,
  Badge,
  Button,
  Check,
  Checkbox,
  ChevronDown,
  cn,
  GatewayProviderConfig,
  Input,
  Label,
  normalizeProviderModelSelector,
  parseProfileModelValue,
  PopoverContent,
  profileModelDisplayValue,
  profileModelMatchesQuery,
  profileModelOptionDisplayName,
  profileModelProviderMatchesQuery,
  profileModelProviderOptions,
  Search,
  useAppText,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  X,
  type VirtualModelProfileConfig
} from "../shared/index";
import { useWindowedRows } from "../shared/use-windowed-rows";
import { PopoverPortal } from "@/components/ui/popover";

const useClientLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const noVirtualModels: VirtualModelProfileConfig[] = [];

export function ModelSelector({
  ariaLabel,
  clearable = true,
  onAddProvider,
  recentModels,
  defaultOption,
  onChange,
  placeholder,
  providers,
  value,
  valueUnavailable = false,
  virtualModelProfiles = noVirtualModels
}: {
  ariaLabel?: string;
  clearable?: boolean;
  onAddProvider?: () => void;
  recentModels?: string[];
  defaultOption?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  providers: GatewayProviderConfig[];
  value: string;
  valueUnavailable?: boolean;
  virtualModelProfiles?: VirtualModelProfileConfig[];
}) {
  const t = useAppText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [popoverLayout, setPopoverLayout] = useState<{
    gridHeight: number;
    left: number;
    maxHeight: number;
    offset: number;
    placement: "above" | "below";
    width: number;
  }>();
  const parsedValue = useMemo(() => parseProfileModelValue(value, providers, virtualModelProfiles), [providers, value, virtualModelProfiles]);
  const providerOptions = useMemo(() => profileModelProviderOptions(providers, virtualModelProfiles), [providers, virtualModelProfiles]);
  const filteredProviders = useMemo(
    () => providerOptions.filter((provider) => profileModelProviderMatchesQuery(provider, query)),
    [providerOptions, query]
  );
  const [activeProviderName, setActiveProviderName] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const activeProvider =
    filteredProviders.find((provider) => provider.name === activeProviderName) ??
    filteredProviders.find((provider) => provider.name === parsedValue.provider) ??
    filteredProviders[0];
  const filteredModels = useMemo(() => {
    if (!open || !activeProvider) return [];
    if (!query.trim()) return activeProvider.models;
    return activeProvider.models.filter((model) =>
      profileModelMatchesQuery(activeProvider.name, model, query, profileModelOptionDisplayName(activeProvider, model))
    );
  }, [activeProvider, open, query]);
  const displayValue = useMemo(
    () => profileModelDisplayValue(value, parsedValue, providers, defaultOption ?? placeholder, virtualModelProfiles),
    [value, parsedValue, providers, defaultOption, placeholder, virtualModelProfiles]
  );
  const displayLabel = valueUnavailable ? `${displayValue} (${t("Unavailable")})` : displayValue;
  const recent = open && !query.trim() ? recentModels?.filter(key =>
    providerOptions.some(p => p.models.some(m => `${p.name}/${m}` === key))) : undefined;
  const extraHeight = (onAddProvider ? 36 : 0) + (recent?.length ? 36 : 0);
  const selectedProvider = onAddProvider && providerOptions.find(p => p.name === parsedValue.provider);
  const showDefaultOption = defaultOption?.toLowerCase().includes(query.trim().toLowerCase());

  useClientLayoutEffect(() => {
    if (!open) {
      setPopoverLayout(undefined);
      return;
    }

    function updatePopoverLayout(event?: Event) {
      if (event?.target instanceof Node && panelRef.current?.contains(event.target)) return;
      const root = rootRef.current;
      if (!root) {
        return;
      }
      const anchor = root.getBoundingClientRect();
      const margin = 12;
      const gap = 6;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const availableWidth = Math.max(240, viewportWidth - margin * 2);
      const width = Math.min(560, availableWidth);
      const left = Math.min(Math.max(margin, anchor.left), viewportWidth - margin - width);
      const below = Math.max(0, viewportHeight - anchor.bottom - margin - gap);
      const above = Math.max(0, anchor.top - margin - gap);
      const placement = below < 240 && above > below ? "above" : "below";
      const availableHeight = Math.max(144, placement === "above" ? above : below);
      const maxHeight = Math.min(360 + extraHeight, availableHeight);
      const gridHeight = Math.max(showDefaultOption ? 72 : 128, Math.min(280, maxHeight - extraHeight - (showDefaultOption ? 98 : 58)));
      setPopoverLayout({
        gridHeight,
        left,
        maxHeight,
        offset: placement === "above" ? viewportHeight - anchor.top + gap : anchor.bottom + gap,
        placement,
        width
      });
    }

    updatePopoverLayout();
    window.addEventListener("resize", updatePopoverLayout);
    window.addEventListener("scroll", updatePopoverLayout, true);
    return () => {
      window.removeEventListener("resize", updatePopoverLayout);
      window.removeEventListener("scroll", updatePopoverLayout, true);
    };
  }, [open, showDefaultOption, extraHeight]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        rootRef.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus({ preventScroll: true });
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (activeProviderName && filteredProviders.some((provider) => provider.name === activeProviderName)) {
      return;
    }
    setActiveProviderName(parsedValue.provider || filteredProviders[0]?.name || "");
  }, [activeProviderName, filteredProviders, open, parsedValue.provider]);

  function chooseModel(providerName: string, model: string) {
    onChange(`${providerName}/${model}`);
    setOpen(false);
    setQuery("");
    setActiveProviderName(providerName);
    rootRef.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus({ preventScroll: true });
  }

  function toggleSelector() {
    setOpen(!open);
    setQuery("");
    setActiveProviderName(parsedValue.provider || providerOptions[0]?.name || "");
  }

  function clearValue(event: ReactMouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    onChange("");
    setOpen(false);
    setQuery("");
  }

  return (
    <div className="relative min-w-0" ref={rootRef}>
      <div
        className={cn(
          "flex h-8 w-full min-w-0 items-center gap-1.5 rounded-[8px] border-0 bg-card px-2.5 text-left text-[13px] shadow-control outline-none transition-[background-color,box-shadow,color] duration-(--ui-duration-feedback) hover:bg-surface-subtle focus-within:ring-2 focus-within:ring-ring/35",
          open && "bg-surface-subtle",
          !value.trim() && "text-muted-foreground"
        )}
      >
        <button
          aria-description={ariaLabel ? displayLabel : undefined}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={ariaLabel}
          className="min-w-0 flex-1 cursor-pointer truncate text-left outline-none"
          onPointerDown={(event) => {
            if (event.button === 0) {
              event.preventDefault();
              toggleSelector();
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              toggleSelector();
            }
          }}
          type="button"
        >
          {selectedProvider && !valueUnavailable ? (
            <span className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{profileModelOptionDisplayName(selectedProvider, parsedValue.model)}</span>
              <span className="max-w-[40%] truncate text-[11px] text-muted-foreground">{parsedValue.provider}</span>
            </span>
          ) : displayLabel}
        </button>
        {clearable && value.trim() ? (
          <button
            aria-label={t("Clear")}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25"
            onClick={clearValue}
            title={t("Clear")}
            type="button"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
        <button
          aria-label={open ? t("Collapse") : t("Expand")}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25"
          onClick={toggleSelector}
          title={open ? t("Collapse") : t("Expand")}
          type="button"
        >
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-(--ui-duration-popover)", open && "rotate-180")} />
        </button>
      </div>

      <PopoverPortal open={open && Boolean(popoverLayout)}>
        <AnimatePresence initial={false}>
          {open && popoverLayout ? (
            <AnimatedPopover
              className="fixed z-[140]"
              placement={popoverLayout.placement}
              style={{
                left: `${popoverLayout.left}px`,
                maxHeight: `${popoverLayout.maxHeight}px`,
                width: `${popoverLayout.width}px`,
                ...(popoverLayout.placement === "above"
                  ? { bottom: `${popoverLayout.offset}px` }
                  : { top: `${popoverLayout.offset}px` })
              }}
            >
              <PopoverContent aria-label={ariaLabel ?? t("Search models")} className="w-full overflow-y-auto p-2" style={{ maxHeight: popoverLayout.maxHeight }} ref={panelRef} role="dialog">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    autoFocus
                    aria-label={t("Search models")}
                    className="h-9 pl-8"
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t("Search providers or models")}
                    value={query}
                  />
                </div>

                {!!recent?.length && (
                  <div className="mt-2 flex h-7 items-center gap-1 text-[11px] text-muted-foreground">
                    <span className="shrink-0">{t("Recently selected")}</span>
                    {recent.map(key => (
                      <button type="button" key={key} title={key} className="min-w-0 truncate rounded-md bg-muted px-2 py-1 text-foreground hover:bg-primary/10"
                        onClick={() => { onChange(key); setOpen(false); setQuery(""); }}>
                        {key}
                      </button>
                    ))}
                  </div>
                )}
                {showDefaultOption ? (
                  <button
                    className={cn(
                      "mt-2 flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md px-2 text-left text-[12px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/25",
                      !value && "bg-primary/10 text-primary"
                    )}
                    onClick={() => {
                      onChange("");
                      setOpen(false);
                      rootRef.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus({ preventScroll: true });
                    }}
                    type="button"
                  >
                    <span className="truncate">{defaultOption}</span>
                    {!value ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                  </button>
                ) : null}

                {providerOptions.length === 0 ? (
                  <div className="mt-2 rounded-md border border-dashed border-border bg-muted/30 px-3 py-8 text-center text-[12px] text-muted-foreground">
                    {t("No models configured")}
                  </div>
                ) : (
                  <div
                    className="mt-2 grid grid-cols-[minmax(112px,0.38fr)_minmax(0,1fr)] overflow-hidden rounded-md border border-border"
                    style={{ height: `${popoverLayout?.gridHeight ?? 220}px` }}
                  >
                    <div className="min-w-0 overflow-auto border-r border-border bg-muted/30 p-1">
                      {filteredProviders.length === 0 ? (
                        <div className="px-2 py-6 text-center text-[11px] text-muted-foreground">{t("No matching providers")}</div>
                      ) : null}
                      {filteredProviders.map((provider) => {
                        const active = provider.name === activeProvider?.name;
                        return (
                          <button
                            className={cn(
                              "flex h-9 w-full min-w-0 items-center gap-2 rounded-[5px] px-2 text-left text-[12px] outline-none transition-colors hover:bg-background focus-visible:ring-2 focus-visible:ring-ring/25",
                              active && "bg-background text-primary"
                            )}
                            key={provider.name}
                            onClick={() => setActiveProviderName(provider.name)}
                            type="button"
                          >
                            <span className="min-w-0 flex-1 truncate">{provider.name}</span>
                            <Badge className="shrink-0" variant="outline">{provider.models.length}</Badge>
                          </button>
                        );
                      })}
                    </div>
                    <ModelChoices
                      key={activeProvider?.name}
                      models={filteredModels}
                      query={query}
                      selected={parsedValue.provider === activeProvider?.name ? parsedValue.model : undefined}
                      displayName={(model) => profileModelOptionDisplayName(activeProvider, model)}
                      onSelect={(model) => { if (activeProvider) chooseModel(activeProvider.name, model); }}
                    />
                  </div>
                )}
                {onAddProvider && (
                  <Button type="button" className="mt-2 h-7" size="sm" variant="ghost"
                    onClick={() => { setOpen(false); onAddProvider(); }}>
                    + {t("Connect a new provider")}
                  </Button>
                )}
              </PopoverContent>
            </AnimatedPopover>
          ) : null}
        </AnimatePresence>
      </PopoverPortal>
    </div>
  );
}

function ModelChoices({ models, query, selected, displayName, onSelect }: {
  models: string[];
  query: string;
  selected?: string;
  displayName: (model: string) => string;
  onSelect: (model: string) => void;
}) {
  const t = useAppText();
  const { listRef, onScroll, start, end, padding } = useWindowedRows(models.length, 36, query);
  return (
    <div className="min-w-0 overflow-auto bg-background p-1" ref={listRef} onScroll={onScroll}>
      {!models.length ? <div className="px-2 py-10 text-center text-[12px] text-muted-foreground">{t("No matching models")}</div> : null}
      <div style={padding}>
        {models.slice(start, end).map((model) => {
          const label = displayName(model);
          return (
            <button
              className={cn(
                "flex h-[36px] w-full min-w-0 items-center gap-2 rounded-[5px] px-2 text-left text-[12px] outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/25",
                selected === model && "bg-primary/10 text-primary"
              )}
              key={model}
              onClick={() => onSelect(model)}
              type="button"
            >
              <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
              {selected === model ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ModelMultiSelector({
  hasExplicitSelection = true,
  onChange,
  providers,
  requiredValues = [],
  value,
  virtualModelProfiles = noVirtualModels
}: {
  hasExplicitSelection?: boolean;
  onChange: (value: string[]) => void;
  providers: GatewayProviderConfig[];
  requiredValues?: string[];
  value: string[];
  virtualModelProfiles?: VirtualModelProfileConfig[];
}) {
  const t = useAppText();
  const [query, setQuery] = useState("");
  const providerOptions = useMemo(
    () => profileModelProviderOptions(providers, virtualModelProfiles),
    [providers, virtualModelProfiles]
  );
  const allModels = useMemo(() => providerOptions.flatMap((provider) => provider.models.map((model) => ({
    displayName: profileModelOptionDisplayName(provider, model),
    provider: provider.name,
    value: `${provider.name}/${model}`
  }))), [providerOptions]);
  const configuredValues = useMemo(() => new Set(allModels.map(model => modelSelectionKey(model.value))), [allModels]);
  const unavailable = value.filter(model => !configuredValues.has(modelSelectionKey(model)));
  const normalizedQuery = query.trim().toLowerCase();
  const models = useMemo(() => !normalizedQuery ? allModels : allModels.filter((model) =>
    model.value.toLowerCase().includes(normalizedQuery) ||
    model.displayName.toLowerCase().includes(normalizedQuery)
  ), [allModels, normalizedQuery]);
  const [columns, setColumns] = useState(2);
  useClientLayoutEffect(() => {
    const wide = window.matchMedia("(min-width: 40rem)");
    const resize = () => setColumns(wide.matches ? 2 : 1);
    resize();
    wide.addEventListener("change", resize);
    return () => wide.removeEventListener("change", resize);
  }, []);
  const { listRef, onScroll, start, end, padding } = useWindowedRows(models.length, 44, normalizedQuery, columns);
  const required = new Set(requiredValues.map(modelSelectionKey).filter(Boolean));
  const selected = new Set([...value, ...requiredValues].map(modelSelectionKey).filter(Boolean));
  const canClearSelection = hasExplicitSelection && Array.from(selected).some((key) => !required.has(key));

  function toggleModel(model: string) {
    const key = modelSelectionKey(model);
    if (required.has(key) && selected.has(key)) {
      return;
    }
    onChange(selected.has(key)
      ? value.filter((candidate) => modelSelectionKey(candidate) !== key)
      : [...value, model]);
  }

  function selectVisibleModels() {
    onChange(Array.from(new Set([
      ...requiredValues.map(normalizeProviderModelSelector).filter(Boolean),
      ...value.map(normalizeProviderModelSelector).filter(Boolean),
      ...models.map((model) => model.value)
    ])));
  }

  function clearOptionalModels() {
    onChange(requiredValues.map(normalizeProviderModelSelector).filter(Boolean));
  }

  return (
    <div className="rounded-md border border-input bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={t("Search models")}
            className="pl-8"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search providers or models")}
            value={query}
          />
        </div>
        <Button disabled={models.length === 0} onClick={selectVisibleModels} size="sm" type="button" variant="outline">
          {t("All")}
        </Button>
        <Button disabled={!canClearSelection} onClick={clearOptionalModels} size="sm" type="button" variant="outline">
          {t("Clear")}
        </Button>
      </div>
      {unavailable.length > 0 ? (
        <div className="border-b border-border p-2 text-[12px]">
          <p className="text-destructive">{t("Unavailable selected models")}</p>
          {unavailable.map(model => (
            <div className="flex items-center gap-2 py-1" key={model}>
              <span className="min-w-0 flex-1 truncate" title={model}>{model}</span>
              <Button size="sm" type="button" variant="outline" onClick={() => onChange(value.filter(candidate => candidate !== model))}>
                {t("Remove")}
              </Button>
            </div>
          ))}
        </div>
      ) : null}
      <div className="max-h-[220px] overflow-auto p-2" ref={listRef} onScroll={onScroll}>
        {models.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-muted/30 px-3 py-6 text-center text-[12px] text-muted-foreground">
            {t(providerOptions.length === 0 ? "No models configured" : "No matching models")}
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-[8px] sm:grid-cols-2" style={padding}>
          {models.slice(start, end).map((model) => {
            const key = modelSelectionKey(model.value);
            const checked = selected.has(key);
            const locked = checked && required.has(key);
            return (
              <Label
                className={cn(
                  "flex h-[36px] min-w-0 cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-2 text-left text-[12px] transition-colors hover:bg-muted",
                  checked && "border-primary bg-accent",
                  locked && "cursor-not-allowed opacity-75 hover:bg-accent"
                )}
                key={model.value}
                title={`${model.provider}/${model.displayName}`}
              >
                <Checkbox checked={checked} disabled={locked} onCheckedChange={() => toggleModel(model.value)} />
                <span className="min-w-0 flex-1 truncate">{model.provider} / {model.displayName}</span>
              </Label>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function modelSelectionKey(value: string): string {
  return normalizeProviderModelSelector(value).toLowerCase();
}
