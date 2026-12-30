import { Button } from "@/components/ui/button";
import { profileScopeSupport } from "@miwu/core/contracts/agent-catalog";
import type { ProfileConfig, ProfileScope } from "@miwu/core/contracts/app";
import { cn, profileScopeOptions, useAppText } from "../shared/index";

function scopeReason(agent: ProfileConfig["agent"]) {
  switch (agent) {
    case "air":
      return "Standalone Air requires macOS or Linux for isolated ACP settings.";
    case "openpencil":
    case "nextai-translator":
      return "Windows may ignore the isolated configuration directory.";
    case "raycast":
      return "Raycast watches the shared providers.yaml file. A private path cannot be verified.";
    case "aionui":
    case "nowledge-mem":
    case "cindy":
    case "cherrystudio":
      return "Private launch requires macOS process and file protection.";
    case "dim":
      return "Global setup requires a Dim daemon on macOS or Linux.";
    case "claude-design":
      return "This integration relies on the launch environment provided by miwu.";
  }
}

export function ProfileScopePicker({ agent, scope, onChange }: {
  agent: ProfileConfig["agent"];
  scope: ProfileScope;
  onChange: (value: ProfileScope) => void;
}) {
  const t = useAppText();
  const support = profileScopeSupport(agent);
  const reason = (!support.miwu || !support.global) && scopeReason(agent);
  return <div className="space-y-2">
    <div role="group" aria-label={t("Effect scope")} className="grid grid-cols-2 gap-1 rounded-lg border bg-background p-0.5">
      {profileScopeOptions.map(({ value, label }) => (
        <Button unstyled key={value} type="button" aria-pressed={scope === value}
          disabled={value === "miwu" ? !support.miwu : !support.global}
          className={cn("rounded-md px-2.5 py-1.5 text-[11.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45",
            scope === value ? "bg-primary/12 text-primary shadow-keycap" : "text-muted-foreground enabled:hover:bg-muted")}
          onClick={() => { if (value !== scope) onChange(value); }}>
          {t(label)}
        </Button>
      ))}
    </div>
    {agent === "dim" && scope === "global" && support.global && <p className="text-xs text-muted-foreground">{t("Start the Dim daemon before applying global settings.")}</p>}
    {agent === "cindy" && scope === "miwu" && support.miwu && <div className="text-xs text-muted-foreground">{t("Private launch requires Cindy CN with a local database. Cindy Global redirects its data directory.")}</div>}
    {reason && <p className="text-xs text-muted-foreground">{t(reason)}</p>}
  </div>;
}
