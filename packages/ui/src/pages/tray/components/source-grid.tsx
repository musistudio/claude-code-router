import { Button } from "@/components/ui/button";
import { useEffect, useRef } from "react";
import { CircleHelp, Layers3 } from "lucide-react";
import {
  SourceTab, useState, useTrayText
} from "../shared";

function SourceTabIcon({ tab }: { tab: SourceTab }) {
  const [failedIconUrl, setFailedIconUrl] = useState("");
  const isAll = !tab.provider;
  const showProviderIcon = Boolean(tab.iconUrl && tab.iconUrl !== failedIconUrl);

  return (
    <span
      aria-hidden="true"
      className="tray-source-icon flex h-3.5 w-3.5 shrink-0 items-center justify-center"
      data-icon-kind={isAll ? "all" : showProviderIcon ? "provider" : "fallback"}
    >
      {isAll ? (
        <Layers3 size={11} strokeWidth={1.85} />
      ) : showProviderIcon ? (
        <img
          alt=""
          className="h-3.5 w-3.5 rounded-[3px] object-contain"
          src={tab.iconUrl}
          onError={() => setFailedIconUrl(tab.iconUrl ?? "")}
        />
      ) : (
        <CircleHelp size={11} strokeWidth={1.85} />
      )}
    </span>
  );
}

export function SourceGrid({
  selectedProvider,
  tabs,
  onSelect
}: {
  selectedProvider?: string;
  tabs: SourceTab[];
  onSelect: (provider?: string) => void;
}) {
  const t = useTrayText();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;

    // Let the popover scroll normally once the strip reaches either end.
    function scrollHorizontally(event: WheelEvent) {
      if (!list || event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return;
      const previous = list.scrollLeft;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? list.clientWidth : 1;
      list.scrollLeft += event.deltaY * unit;
      if (list.scrollLeft !== previous) event.preventDefault();
    }

    list.addEventListener("wheel", scrollHorizontally, { passive: false });
    return () => list.removeEventListener("wheel", scrollHorizontally);
  }, []);

  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector('[aria-pressed="true"]');
    if (!list || !active) return;
    const bounds = list.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.left < bounds.left) list.scrollLeft += tab.left - bounds.left;
    else if (tab.right > bounds.right) list.scrollLeft += tab.right - bounds.right;
  }, [selectedProvider, tabs.length]);

  return (
    <div ref={listRef} className="tray-panel-subtle tray-sources flex min-w-0 flex-nowrap gap-1 overflow-x-auto p-1">
      {tabs.map((tab) => {
        const active = tab.provider === selectedProvider || (!tab.provider && !selectedProvider);
        return (
          <Button unstyled
            aria-pressed={active}
            className="tray-source-tab tray-focusable flex h-7 min-w-0 max-w-full grow shrink-0 items-center justify-center gap-1.5 px-2 text-center text-[11px] font-medium"
            data-active={active}
            key={tab.id}
            title={tab.provider ?? t(tab.label)}
            type="button"
            onClick={() => onSelect(tab.provider)}
          >
            <SourceTabIcon tab={tab} />
            <span className="min-w-0 truncate">{t(tab.label)}</span>
          </Button>
        );
      })}
    </div>
  );
}
