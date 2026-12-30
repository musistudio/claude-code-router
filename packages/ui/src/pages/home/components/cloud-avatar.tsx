import { ThemeContext } from "@/theme/session";
import { Tooltip } from "@/components/ui/tooltip";
import { useContext, useState } from "react";
import { UserRound } from "lucide-react";
import type { CloudUser } from "@miwu/core/contracts/cloud";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useCloudLabel } from "../shared/cloud";

export function CloudAvatarButton({ user, active, onClick, iconOnly = false }: {
  user?: CloudUser;
  active: boolean;
  onClick: () => void;
  iconOnly?: boolean;
}) {
  const l = useCloudLabel();
  const inRail = !!useContext(ThemeContext)?.iconSidebar && !iconOnly;
  const [failedImage, setFailedImage] = useState<string>();
  const label = user ? "miwu Cloud · " + user.email : l("登录 miwu Cloud", "Sign in to miwu Cloud");
  const name = user?.name?.trim() || user?.email.split("@")[0] || user?.email;
  const initials = Array.from(name ?? "").slice(0, 2).join("").toUpperCase();
  const button = (
    <Button
      unstyled
      type="button"
      title={inRail ? undefined : label}
      aria-label={label}
      aria-pressed={active}
      data-testid="cloud-avatar"
      onClick={onClick}
      className={cn(
        "app-no-drag flex min-w-0 cursor-pointer items-center text-muted-foreground outline-none transition-colors hover:bg-sidebar-active hover:text-foreground focus-visible:bg-sidebar-active focus-visible:text-foreground",
        iconOnly ? "absolute right-5 top-2 z-[90] size-8 justify-center rounded-full bg-secondary"
          : "h-9 w-full gap-2 rounded-md px-2.5 text-left text-[13px]",
        active && "bg-sidebar-active text-foreground"
      )}
    >
      <span className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full",
        iconOnly || inRail ? "size-8 text-xs" : "size-5 text-[9px]",
        user && "bg-primary font-medium text-primary-foreground"
      )}>
        {user?.avatar && failedImage !== user.avatar
          ? <img src={user.avatar} alt="" draggable={false} className="size-full object-cover" onError={() => setFailedImage(user.avatar)} />
          : user ? initials : <UserRound className="size-[18px]" aria-hidden />}
      </span>
      {!iconOnly && !inRail && <span className="truncate">{name || l("登录", "Sign in")}</span>}
    </Button>
  );
  return inRail ? (
    <Tooltip side="right" gap={16} className="w-full justify-center" content={label} contentClassName="sidebar-icon-tooltip">
      {button}
    </Tooltip>
  ) : button;
}
