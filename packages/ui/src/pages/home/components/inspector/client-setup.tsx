import { agentCatalog, isManagedAgent } from "@ccr/core/contracts/agent-catalog";
import type { ProfileConfig } from "@ccr/core/contracts/app";
import { Button, useAppText, useState } from "../../shared/index";

export function ClientSetup({ profile }: { profile: ProfileConfig }) {
  const t = useAppText();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  if (!isManagedAgent(profile.agent)) return null;
  async function retry() {
    if (!window.ccr || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const gateway = await window.ccr.getGatewayStatus();
      if (gateway.state !== "running" && gateway.state !== "starting") {
        const status = await window.ccr.startGateway();
        if (status.state === "error") {
          setNotice(status.lastError || t("Configuration write failed"));
          return;
        }
      }
      const result = await window.ccr.applyProfile(profile.id);
      const row = result.clients.find(item => item.profileId === profile.id);
      setNotice(!row?.ok ? row?.message || t("Configuration write failed")
        : t(row.awaitingApproval ? "Waiting for approval in the client." : "Client configured"));
    } catch {
      setNotice(t("Configuration write failed"));
    } finally { setBusy(false); }
  }
  return <div className="space-y-2 text-xs text-muted-foreground">
    <div className="flex items-center gap-2">
      <span>{t("Automatic setup")}</span><span>{agentCatalog[profile.agent].protocol}</span>
      <Button type="button" size="sm" variant="outline" disabled={!profile.enabled || busy} onClick={retry}>
        {t("Retry automatic setup")}
      </Button>
    </div>
    {notice && <p role="status">{notice}</p>}
  </div>;
}
