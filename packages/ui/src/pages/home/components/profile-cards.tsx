import {
  AgentLogo,
  AnimatedIconSwap,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Check,
  cn,
  LoaderCircle,
  Play,
  Power,
  type ProfileConfig,
  type ReactNode,
  Terminal,
  useAppText
} from "../shared/index";
import { Tooltip } from "@/components/ui/tooltip";

export function ProfileGrid({
  title,
  description,
  actions,
  children,
  error
}: {
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  error?: string;
}) {
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <Card className="flex h-full min-h-0 min-w-0 flex-col border-0 bg-transparent" style={{ boxShadow: "none" }}>
        <CardHeader className="border-0 px-0 pb-4 pt-0">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="text-[18px] font-semibold tracking-[-0.02em]">{title}</CardTitle>
              <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">{actions}</div>
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          <div className="grid min-w-0 gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr))] max-[720px]:gap-2.5">
            {children}
          </div>

          {error ? (
            <div className="whitespace-pre-wrap rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
              {error}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
export function ProfileTile({
  profile,
  control,
  children,
  extra,
  actions
}: {
  profile: Pick<ProfileConfig, "name" | "agent" | "enabled">;
  control?: ReactNode;
  children: ReactNode;
  extra?: ReactNode;
  actions: ReactNode;
}) {
  const t = useAppText();
  return (
    <div
      className={cn(
        "flex min-h-[220px] min-w-0 flex-col rounded-[12px] border p-4 transition-[background-color,border-color] duration-100",
        profile.enabled
          ? "border-border/60 bg-surface-subtle hover:border-border"
          : "border-transparent bg-muted/40 opacity-65"
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <AgentLogo agent={profile.agent} />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold">{profile.name || t("Unnamed")}</div>
          </div>
        </div>
        {control}
      </div>
      <div className="mt-3 min-w-0 flex-1 space-y-1.5 border-t border-border/60 pt-2">{children}</div>
      {extra}
      <div
        aria-label={`${profile.name || t("Profile")} ${t("Profile actions")}`}
        className="mt-3 flex min-w-0 items-center justify-between gap-2 border-t border-border/60 pt-2"
        role="group"
      >
        {actions}
      </div>
    </div>
  );
}
export function ProfileLaunchActions({
  name,
  cliActionTooltip,
  appActionTooltip,
  onCopy,
  onApp,
  profileActionDisabled,
  appDisabled,
  appRunning,
  cliBusy,
  appBusy,
  copied
}: {
  name: string;
  cliActionTooltip: string;
  appActionTooltip: string;
  onCopy?: () => void;
  onApp?: () => void;
  profileActionDisabled: boolean;
  appDisabled?: boolean;
  appRunning: boolean;
  cliBusy?: boolean;
  appBusy?: boolean;
  copied?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      {onCopy ? (
        <ProfileActionTooltip label={cliActionTooltip}>
          <Button
            aria-label={`${cliActionTooltip} ${name}`}
            disabled={profileActionDisabled}
            onClick={onCopy}
            size="iconSm"
            type="button"
            variant="subtle"
          >
            <AnimatedIconSwap iconKey={cliBusy ? "busy" : copied ? "copied" : "terminal"}>
              {cliBusy ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              ) : copied ? (
                <Check className="h-3.5 w-3.5 text-primary" />
              ) : (
                <Terminal className="h-3.5 w-3.5" />
              )}
            </AnimatedIconSwap>
          </Button>
        </ProfileActionTooltip>
      ) : null}
      {onApp ? (
        <ProfileActionTooltip label={appActionTooltip}>
          <Button
            aria-label={`${appActionTooltip} ${name}`}
            disabled={profileActionDisabled || appDisabled}
            onClick={onApp}
            size="iconSm"
            type="button"
            variant={appRunning ? "outline" : "subtle"}
          >
            <AnimatedIconSwap iconKey={appBusy ? "busy" : appRunning ? "stop" : "play"}>
              {appBusy ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              ) : appRunning ? (
                <Power className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
            </AnimatedIconSwap>
          </Button>
        </ProfileActionTooltip>
      ) : null}
    </div>
  );
}
export function ProfileActionTooltip({ children, label }: { children: ReactNode; label: string }) {
  return (
    <Tooltip
      content={<span className="block truncate whitespace-nowrap">{label}</span>}
      contentClassName="max-w-[180px]"
      side="top"
    >
      {children}
    </Tooltip>
  );
}
