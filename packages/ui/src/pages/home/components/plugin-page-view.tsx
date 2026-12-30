import { useState } from "react";
import { Inbox, Puzzle } from "lucide-react";
import type { GatewayPluginPage } from "@miwu/core/contracts/app";
import type { PluginPageBlock, PluginPageSection, PluginPageTable } from "@miwu/core/contracts/plugin-page";
import { Badge, Button, Card, CardContent, cn, Tabs, TabsList, TabsTrigger } from "../shared/index";
import { Tooltip } from "@/components/ui/tooltip";
import { DiagnosticsAlertBanner, DiagnosticsCopyButton, DiagnosticsEmptyState, DiagnosticsJsonTree,
  DiagnosticsSkeletonRows } from "./diagnostics-primitives";
import { OverviewCardHeading } from "./overview-cards";
import type { WorkspacePage } from "./plugin-pages";
import { PageContext, pageIcons, usePageKit } from "./plugin-page-kit";
import { PageChart, PageMetrics, PageProgress, PageTable } from "./plugin-page-data";
import { PageActions, PageButton, PageForm } from "./plugin-page-controls";

function PageSections({ items, master, full }: { items: PluginPageSection[]; master?: boolean; full?: boolean }) {
  const { t, tr } = usePageKit();
  const [selected, select] = useState("");
  const active = items.find(item => item.id === selected) ?? items[0];
  if (!active) return null;
  const label = tr("页面分区","Page sections");
  const content = <div key={active.id} className="min-w-0 flex-1 space-y-3">
    {active.description && <p className="text-muted-foreground">{t(active.description)}</p>}
    <PageBlocks blocks={active.blocks} />
  </div>;
  if (master) return <div className="grid min-w-0 items-start gap-4 md:grid-cols-[minmax(150px,24%)_minmax(0,1fr)]">
    <nav aria-label={label} className="flex gap-1 overflow-auto rounded-xl border bg-surface-subtle p-2 md:max-h-[70vh] md:flex-col">
      {items.map(item => <Button key={item.id} variant={item === active ? "outline" : "ghost"}
        aria-current={item === active ? "true" : undefined} className="justify-start" onClick={() => select(item.id)}>
        <span className="truncate">{t(item.title)}</span>
      </Button>)}
    </nav>
    {content}
  </div>;
  const tabs = <Tabs className="min-w-0 overflow-x-auto" value={active.id} onValueChange={select}>
    <TabsList aria-label={label}>
      {items.map(item => <TabsTrigger key={item.id} className="gap-1.5" value={item.id}>
        {t(item.title)}
        {item.blocks.length === 1 && item.blocks[0].type === "table" &&
          <span aria-hidden="true" className="font-mono text-[10px] opacity-60">{item.blocks[0].rows.length}</span>}
      </TabsTrigger>)}
    </TabsList>
  </Tabs>;
  if (!active.description && active.blocks.length === 1 && active.blocks[0].type === "table")
    return <PageTable key={active.id} table={active.blocks[0]} full={full} tabs={tabs} />;
  return <div className="min-w-0 space-y-3">{tabs}{content}</div>;
}

function PageBlock({ block, full }: { block: PluginPageBlock; full?: boolean }) {
  const { t, tr, format } = usePageKit();
  switch (block.type) {
    case "text": case "heading": case "label": {
      const Tag = block.type === "heading" ? "h2" : block.type === "label" ? "span" : "p";
      const line = <Tag className={cn("break-words leading-5", block.type === "heading" && "text-[13px] font-semibold",
        block.type === "label" && "text-[11px] font-medium text-muted-foreground")}>{t(block.text)}</Tag>;
      return block.tooltip ? <Tooltip content={t(block.tooltip)}>{line}</Tooltip> : line;
    }
    case "code": case "json": return <div className="relative min-w-0 overflow-auto rounded-lg border bg-surface-subtle">
      {block.copyable !== false && <div className="absolute right-2 top-2"><DiagnosticsCopyButton text={block.value}/></div>}
      {block.type === "code" ? <pre className="p-3 pr-10 font-mono text-[11px]">{block.value}</pre>
        : <DiagnosticsJsonTree value={JSON.parse(block.value)} className="max-h-80 pr-10" />}
    </div>;
    case "badge": return <div><Badge variant={block.tone ?? "secondary"}>{t(block.label)}</Badge></div>;
    case "divider": return <hr />;
    case "alert": return <DiagnosticsAlertBanner variant={block.variant ?? "info"}>{t(block.text)}</DiagnosticsAlertBanner>;
    case "loading": return <div className="overflow-hidden"><DiagnosticsSkeletonRows label={tr("正在加载","Loading")} rows={3} /></div>;
    case "empty": {
      const Icon = block.icon ? pageIcons[block.icon] : Inbox;
      return <DiagnosticsEmptyState icon={<Icon size={16}/>} title={t(block.title)} description={block.description && t(block.description)} />;
    }
    case "progress": return <div className="space-y-1.5">
      <p className="text-muted-foreground">{t(block.label)}</p><PageProgress label={t(block.label)} value={block.value} />
    </div>;
    case "metrics": return <PageMetrics items={block.items} />;
    case "chart": return <PageChart chart={block} />;
    case "list": return <dl className="divide-y divide-border/60">{block.items.map((item,i) =>
      <div className="flex flex-wrap items-center justify-between gap-2 py-2" key={i}>
        <dt className="text-muted-foreground">{t(item.label)}</dt>
        <dd className="flex items-center gap-2 break-all tabular-nums">{format(item.value)}
          {item.badge && <Badge variant={item.badge.tone ?? "secondary"}>{t(item.badge.label)}</Badge>}
        </dd>
      </div>)}</dl>;
    case "card": return <Card className="min-w-0">
      <OverviewCardHeading title={t(block.title)} icon={pageIcons[block.icon ?? "panel"]}/>
      <CardContent className="space-y-3">
        {block.description && <p className="text-muted-foreground">{t(block.description)}</p>}
        <PageBlocks blocks={block.blocks} />
      </CardContent>
    </Card>;
    case "stack": case "grid": return <PageBlocks blocks={block.blocks} grid={block.type === "grid"} />;
    case "actions": return <PageActions items={block.items} />;
    case "button": return <div><PageButton action={block.action} /></div>;
    case "form": return <PageForm key={block.submit.id} form={block}/>;
    case "tabs": case "master-detail":
      return <PageSections items={block.items} master={block.type === "master-detail"} full={full} />;
    case "table": return <PageTable table={block} full={full} />;
  }
}

function PageBlocks({ blocks, grid, full }: { blocks: PluginPageBlock[]; grid?: boolean; full?: boolean }) {
  const elements = blocks.map((block,i) => <PageBlock key={block.type+i} block={block} full={full && i === blocks.length - 1} />);
  if (full) return <>{elements}</>;
  return <div className={cn("min-w-0 gap-3", grid
    ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] items-start"
    : "flex flex-col")}>{elements}</div>;
}

// Preserve the existing sections contract, including search on short lists.
function legacyBlocks(page: GatewayPluginPage): PluginPageBlock[] {
  const sections = (page.sections ?? []).map((section, i) => {
    const table: PluginPageTable = {
      type: "table", title: section.title, empty: section.empty, search: true,
      columns: section.columns.map((label,j) => ({ key: String(j), label })),
      rows: section.rows.map(row => Object.fromEntries(row.map((value,j) => [String(j),value])))
    };
    return { id: String(i), title: section.title, blocks: [table] };
  });
  if (!sections.length) return [];
  return sections.length === 1 ? sections[0].blocks : [{ type: "tabs", items: sections }];
}

function contentBlocks(content: GatewayPluginPage): PluginPageBlock[] {
  const blocks = [...legacyBlocks(content), ...content.blocks ?? []];
  if (content.layout !== "master-detail" || blocks[0]?.type === "master-detail") return blocks;
  return [{ type: "master-detail", items: blocks.map((block,i) => ({
    id: String(i), title: ("title" in block && block.title) || String(i+1), blocks: [block]
  })) }];
}

export function PluginPageView({ entry }: { entry: WorkspacePage }) {
  const { page: content, invoke } = entry;
  const { t } = usePageKit();
  const Icon = entry.icon;
  const layout = content.layout ?? (content.blocks ? "dashboard" : "data-table");
  return <PageContext.Provider value={{ invoke, render: blocks => <PageBlocks blocks={blocks} /> }}>
    <section data-plugin-page={entry.id} data-plugin-layout={layout}
      className={cn("flex min-w-0 flex-col gap-4 text-xs", layout === "data-table" && "h-full min-h-[420px]",
        layout === "settings" && "mx-auto max-w-3xl")}>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-2">
            <span aria-hidden="true" className="overview-heading-icon" data-tone="purple"><Icon size={16}/></span>
            <h1 className="min-w-0 truncate text-[14px] font-semibold">{entry.label}</h1>
            <Badge variant="secondary" className="max-w-48" title={entry.pluginId}>
              <Puzzle size={11} className="shrink-0"/><span className="truncate">{entry.pluginId}</span>
            </Badge>
            {content.badge && <Badge variant={content.badge.tone ?? "secondary"}>{t(content.badge.label)}</Badge>}
          </div>
          {content.description && <p className="mt-1.5 break-words leading-5 text-muted-foreground">{t(content.description)}</p>}
        </div>
        <PageActions items={content.actions}/>
      </header>
      {!!content.metrics?.length && <PageMetrics items={content.metrics} />}
      <PageBlocks blocks={contentBlocks(content)} grid={layout === "card-grid"} full={layout === "data-table"}/>
      {content.footer && <footer className="text-[11px] text-muted-foreground">{t(content.footer)}</footer>}
    </section>
  </PageContext.Provider>;
}
