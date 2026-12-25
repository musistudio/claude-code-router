import type { GatewayProviderConfig } from "@ccr/core/contracts/app";
import { cn, Globe, providerDisplayIcon, providerPresetIconUrls, useEffect, useState } from "../shared/index";

export function providerAvatarUrl(provider: GatewayProviderConfig) {
  const preset = provider.name?.trim().toLowerCase() ?? "";
  return providerDisplayIcon(provider) || (Object.hasOwn(providerPresetIconUrls, preset) ? providerPresetIconUrls[preset] : "");
}

export function ProviderAvatar({ className, provider }: { className?: string; provider: GatewayProviderConfig }) {
  const iconUrl = providerAvatarUrl(provider);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [iconUrl]);
  if (iconUrl && !failed) {
    return (
      <span className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-background", className)}>
        <img alt="" className="h-full w-full object-cover" draggable={false} onError={() => setFailed(true)} src={iconUrl} />
      </span>
    );
  }
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-md border border-border bg-muted text-[11px] font-semibold text-muted-foreground", className)}>
      {provider.name?.trim().slice(0, 1).toUpperCase() || <Globe className="h-3.5 w-3.5" />}
    </span>
  );
}
