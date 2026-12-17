import { GripVertical, KeyRound, Trash2, TriangleAlert } from "lucide-react";
import {
  AnimatedListItem,
  ApiKeyListItem,
  AppConfig,
  AnimatePresence,
  arrayMove,
  Button,
  Card,
  CardContent,
  CardHeader,
  CircleAlert,
  cn,
  closestCenter,
  copyTextToClipboard,
  createRouteModelOptions,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  motion,
  PointerSensor,
  rectSortingStrategy,
  SelectControl,
  sortableKeyboardCoordinates,
  SortableContext,
  Toggle,
  useAppText,
  useSensor,
  useSensors,
  useSortable,
  useMemo,
  useState,
  X
} from "../shared/index";
import {
  applyScenarioChainToRules,
  buildScenarioRows,
  findOrphanScenarioRules,
  removeScenarioRulesForDeletedKeys,
  type ScenarioRow
} from "../shared/scenarios";
import { CSS } from "@dnd-kit/utilities";

export function ScenariosView({
  apiKeys,
  config,
  notify,
  updateConfig
}: {
  apiKeys: ApiKeyListItem[];
  config: AppConfig;
  notify: (message: string) => void;
  updateConfig: (mutator: (config: AppConfig) => AppConfig) => void;
}) {
  const t = useAppText();
  const modelOptions = useMemo(() => createRouteModelOptions(config.Providers), [config.Providers]);
  const labelByModel = useMemo(
    () => new Map(modelOptions.map((option) => [option.value, option.label])),
    [modelOptions]
  );
  const rows = useMemo(
    () => buildScenarioRows(config, apiKeys.map((apiKey) => ({ id: apiKey.key.id, name: apiKey.name }))),
    [apiKeys, config]
  );
  const knownApiKeyIds = useMemo(() => new Set(rows.map((row) => row.apiKeyId)), [rows]);
  const orphans = useMemo(() => findOrphanScenarioRules(config, knownApiKeyIds), [config, knownApiKeyIds]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  function applyChain(apiKeyId: string, apiKeyName: string, chain: string[], enabled: boolean) {
    updateConfig((next) => {
      next.Router.rules = applyScenarioChainToRules(next.Router.rules, apiKeyId, apiKeyName, chain, enabled);
      return next;
    });
  }

  function cleanupOrphans() {
    updateConfig((next) => {
      next.Router.rules = removeScenarioRulesForDeletedKeys(next.Router.rules, knownApiKeyIds);
      return next;
    });
    notify(t("Stale scenario rules removed"));
  }

  return (
    <motion.div
      animate={{ opacity: 1 }}
      className="flex h-full min-h-0 min-w-0 flex-col"
      initial={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
    >
      <div className="min-h-0 flex-1 overflow-auto">
        <Card className="mb-4">
          <CardContent className="flex items-start gap-2.5 text-[12px] leading-relaxed text-muted-foreground">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div>{t("Each API key is one scenario. Drag models to set the priority order: the top model is used by default, and on an upstream failure the gateway walks down the chain.")}</div>
              <div className="mt-1">{t("Changes are saved to Global Routing rules and take effect immediately.")}</div>
            </div>
          </CardContent>
        </Card>
        {orphans.length > 0 ? (
          <Card className="mb-4 border-amber-500/40">
            <CardContent className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div className="flex items-start gap-2">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                <div>
                  <div className="font-medium">{t("Stale scenario rules")}</div>
                  <div className="text-muted-foreground">
                    {orphans.map((orphan) => orphan.ruleName).join(", ")}
                  </div>
                </div>
              </div>
              <Button onClick={cleanupOrphans} type="button" variant="outline">
                <Trash2 className="h-3.5 w-3.5" />
                {t("Remove stale rules")}
              </Button>
            </CardContent>
          </Card>
        ) : null}
        {rows.length === 0 ? (
          <Card>
            <CardContent className="px-3 py-10 text-center text-[12px] text-muted-foreground">
              <KeyRound className="mx-auto mb-2 h-7 w-7 text-muted-foreground/40" />
              <div>{t("No API keys yet")}</div>
              <div className="mt-1 text-[11px] text-muted-foreground/60">
                {t("Create keys on the API Keys page first: one key per scenario.")}
              </div>
            </CardContent>
          </Card>
        ) : null}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {rows.map((row) => (
            <ScenarioColumn
              apiKey={apiKeys.find((apiKey) => apiKey.key.id === row.apiKeyId)}
              key={row.apiKeyId}
              labelByModel={labelByModel}
              modelOptions={modelOptions}
              row={row}
              sensors={sensors}
              onApplyChain={applyChain}
              t={t}
            />
          ))}
        </div>
      </div>
    </motion.div>
  );
}

function ScenarioColumn({
  apiKey,
  labelByModel,
  modelOptions,
  row,
  sensors,
  onApplyChain,
  t
}: {
  apiKey?: ApiKeyListItem;
  labelByModel: Map<string, string>;
  modelOptions: Array<{ label: string; value: string }>;
  row: ScenarioRow;
  sensors: ReturnType<typeof useSensors>;
  onApplyChain: (apiKeyId: string, apiKeyName: string, chain: string[], enabled: boolean) => void;
  t: (value: string) => string;
}) {
  const [addValue, setAddValue] = useState("");
  const chainOptions = modelOptions.filter((option) => !row.chain.includes(option.value));
  const addOptions = [
    { label: t("Add model to chain"), value: "" },
    ...chainOptions
  ];

  function handleDragEnd(event: DragEndEvent) {
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : "";
    const from = row.chain.indexOf(activeId);
    const to = row.chain.indexOf(overId);
    if (from < 0 || to < 0 || from === to) {
      return;
    }
    onApplyChain(row.apiKeyId, row.name, arrayMove(row.chain, from, to), row.enabled);
  }

  function addModel(value: string) {
    setAddValue("");
    if (!value) {
      return;
    }
    onApplyChain(row.apiKeyId, row.name, [...row.chain, value], row.enabled);
  }

  return (
    <Card className={cn("flex min-w-0 flex-col", !row.enabled && "opacity-90")}>
      <CardHeader className="flex-row items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">{row.name}</div>
          <button
            className="truncate font-mono text-[11px] text-muted-foreground hover:text-foreground"
            onClick={async () => {
              if (apiKey) {
                await copyTextToClipboard(apiKey.keyValue);
              }
            }}
            title={t("Copy API key")}
            type="button"
          >
            {apiKey?.masked ?? row.apiKeyId}
          </button>
        </div>
        <Toggle
          aria-label={t("Enabled")}
          checked={row.enabled}
          onChange={(enabled) => onApplyChain(row.apiKeyId, row.name, row.chain, enabled)}
        />
      </CardHeader>
      <CardContent className="min-w-0 space-y-3">
        {row.chain.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-muted/30 px-3 py-6 text-center text-[12px] text-muted-foreground">
            {t("No models in this chain yet. Requests with this key follow the global routing.")}
          </div>
        ) : (
          <DndContext collisionDetection={closestCenter} onDragEnd={handleDragEnd} sensors={sensors}>
            <SortableContext items={row.chain} strategy={rectSortingStrategy}>
              <div className="space-y-1.5">
                <AnimatePresence initial={false}>
                  {row.chain.map((model, index) => (
                    <SortableChainChip
                      index={index}
                      key={model}
                      label={labelByModel.get(model) ?? model}
                      model={model}
                      onRemove={() =>
                        onApplyChain(row.apiKeyId, row.name, row.chain.filter((item) => item !== model), row.enabled)
                      }
                      t={t}
                    />
                  ))}
                </AnimatePresence>
              </div>
            </SortableContext>
          </DndContext>
        )}
        {row.enabled && row.chain.length > 0 ? (
          <div className="text-[11px] text-muted-foreground/70">{t("Default model: ") + (labelByModel.get(row.chain[0]) ?? row.chain[0])}</div>
        ) : null}
        {!row.enabled ? (
          <div className="text-[11px] text-muted-foreground/70">{t("Chain disabled - requests with this key follow the global routing.")}</div>
        ) : null}
        <SelectControl
          onChange={addModel}
          options={addOptions}
          value={addValue}
        />
        {row.shadowingRuleNames.length > 0 ? (
          <div className="flex items-start gap-1.5 text-[11px] text-amber-500">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {t("Other routing rules also match this key and may take precedence: ") + row.shadowingRuleNames.join(", ")}
            </span>
          </div>
        ) : null}
        {modelOptions.length === 0 ? (
          <div className="text-[11px] text-muted-foreground/70">{t("No models available. Configure providers first.")}</div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function SortableChainChip({
  index,
  label,
  model,
  onRemove,
  t
}: {
  index: number;
  label: string;
  model: string;
  onRemove: () => void;
  t: (value: string) => string;
}) {
  const {
    attributes,
    isDragging,
    listeners,
    setNodeRef,
    transform,
    transition
  } = useSortable({ id: model });

  return (
    <AnimatedListItem initial={false}>
      <div
        className={cn(
          "flex min-w-0 items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5",
          isDragging && "relative z-20 border-primary/40 opacity-80 shadow-md"
        )}
        ref={setNodeRef}
        style={{ transform: CSS.Transform.toString(transform), transition }}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab touch-none text-muted-foreground/60" />
        <span
          className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-semibold",
            index === 0 ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
          )}
        >
          {index + 1}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={model}>
          {label}
        </span>
        <Button
          aria-label={`${t("Remove")} ${model}`}
          onClick={onRemove}
          size="iconSm"
          title={t("Remove")}
          type="button"
          variant="ghost"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    </AnimatedListItem>
  );
}
