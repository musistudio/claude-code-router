import { Button } from "@/components/ui/button";
import { ArrowUpRight } from "lucide-react";
import {
  appLogoUrl, formatCompactNumber, LoaderCircle, Power, type UsageStatsRange, useTrayText
} from "../shared";

export function TrayStatusStrip({
  loading = false,
  totalTokens
}: {
  loading?: boolean;
  range?: UsageStatsRange;
  totalTokens: number;
}) {
  const t = useTrayText();

  return (
    <div className="tray-status-strip flex shrink-0 min-w-0 items-center justify-between gap-2 px-3 py-2">
      <Button unstyled
        aria-label={t("Open miwu")}
        className="tray-header-action tray-focusable group -ml-1.5 flex min-w-0 items-center gap-2 px-1.5 py-1 text-left"
        title={t("Open miwu")}
        type="button"
        onClick={() => void window.miwu?.showMainWindow()}
      >
        <img alt="" className="h-5 w-5 shrink-0 rounded-sm object-contain" src={appLogoUrl} />
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="tray-text shrink-0 text-[12.5px] font-semibold tracking-[-0.01em]">miwu</span>
          <span aria-hidden="true" className="tray-text-muted text-[11px]">·</span>
          <span className="tray-num tray-text-secondary truncate text-[11px] font-medium">
            {formatCompactNumber(totalTokens)} {t("tokens")}
          </span>
        </div>
        <ArrowUpRight className="tray-text-muted h-3 w-3 shrink-0 opacity-0 transition-all group-hover:translate-x-px group-hover:-translate-y-px group-hover:opacity-100" />
      </Button>

      <div className="flex shrink-0 items-center gap-0.5">
        {loading ? (
          <span
            aria-label={t("Syncing usage...")}
            className="tray-text-muted inline-flex h-6 w-6 items-center justify-center"
            title={t("Syncing usage...")}
          >
            <LoaderCircle className="h-3 w-3 animate-spin" />
          </span>
        ) : null}
        <Button unstyled
          aria-label={t("Quit")}
          className="tray-icon-button tray-focusable flex h-6 w-6 shrink-0 items-center justify-center"
          data-tone="danger"
          title={t("Quit")}
          type="button"
          onClick={() => void window.miwu?.quitApp()}
        >
          <Power className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
