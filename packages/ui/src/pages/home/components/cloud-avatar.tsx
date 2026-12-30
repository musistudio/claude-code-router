import { ThemeContext } from "@/theme/session";
import { PopoverContent, PopoverPortal } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { LogOut, MoreHorizontal, UserCog, UserRound } from "lucide-react";
import type { CloudUser } from "@miwu/core/contracts/cloud";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useCloudLabel } from "../shared/cloud";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function CloudAvatarButton({ user, active, onClick, onManageAccount, onSignOut, iconOnly = false }: {
  user?: CloudUser;
  active: boolean;
  onClick: () => void;
  onManageAccount?: () => void;
  onSignOut?: () => void | Promise<void>;
  iconOnly?: boolean;
}) {
  const l = useCloudLabel();
  const inRail = !!useContext(ThemeContext)?.iconSidebar && !iconOnly;
  const [failedImage, setFailedImage] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const hasMenu = Boolean(user && (onManageAccount || onSignOut));
  const label = user ? "miwu Cloud · " + user.email : l("登录 miwu Cloud", "Sign in to miwu Cloud");
  const name = user?.name?.trim() || user?.email.split("@")[0] || user?.email;
  const initials = Array.from(name ?? "").slice(0, 2).join("").toUpperCase();

  useEffect(() => {
    if (!hasMenu) setMenuOpen(false);
  }, [hasMenu]);

  useIsomorphicLayoutEffect(() => {
    if (!menuOpen) {
      setMenuStyle(undefined);
      return;
    }
    const updatePosition = () => {
      const anchor = (iconOnly || inRail ? triggerRef.current : containerRef.current) ?? triggerRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      if (iconOnly) {
        setMenuStyle({
          position: "fixed",
          top: rect.bottom + 6,
          right: Math.max(8, window.innerWidth - rect.right),
          minWidth: 216,
          zIndex: 120
        });
      } else if (inRail) {
        setMenuStyle({
          position: "fixed",
          bottom: Math.max(8, window.innerHeight - rect.bottom),
          left: rect.right + 8,
          minWidth: 216,
          zIndex: 120
        });
      } else {
        setMenuStyle({
          position: "fixed",
          bottom: Math.max(8, window.innerHeight - rect.top + 6),
          left: Math.max(8, rect.left),
          minWidth: Math.max(rect.width, 216),
          zIndex: 120
        });
      }
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [menuOpen, iconOnly, inRail]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || containerRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setMenuOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuOpen]);

  const avatarGlyph = (
    <span className={cn(
      "grid shrink-0 place-items-center overflow-hidden rounded-full",
      iconOnly || inRail ? "size-8 text-xs" : "size-5 text-[9px]",
      user && "bg-primary font-medium text-primary-foreground"
    )}>
      {user?.avatar && failedImage !== user.avatar
        ? <img src={user.avatar} alt="" draggable={false} className="size-full object-cover" onError={() => setFailedImage(user.avatar)} />
        : user ? initials : <UserRound className="size-[18px]" aria-hidden />}
    </span>
  );

  const menu = hasMenu && menuOpen && menuStyle ? (
    <PopoverPortal open>
      <PopoverContent
        ref={menuRef}
        role="menu"
        aria-label={l("账户菜单", "Account menu")}
        style={menuStyle}
        className="max-w-[260px] border border-border/70 p-1.5"
      >
        <div className="px-2.5 py-1.5">
          {name && <p className="truncate text-[13px] font-medium text-foreground">{name}</p>}
          <p className="truncate text-xs text-muted-foreground" title={user?.email}>{user?.email}</p>
        </div>
        <div className="my-1 border-t border-border/70" />
        {onManageAccount && (
          <Button
            unstyled
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onManageAccount();
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-foreground outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
          >
            <UserCog className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{l("账户与设备", "Account & devices")}</span>
          </Button>
        )}
        {onSignOut && (
          <Button
            unstyled
            type="button"
            role="menuitem"
            disabled={signingOut}
            onClick={async () => {
              if (signingOut) return;
              setSigningOut(true);
              setMenuOpen(false);
              try {
                await onSignOut();
              } finally {
                setSigningOut(false);
              }
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-destructive outline-none transition-colors hover:bg-destructive/10 focus-visible:bg-destructive/10 disabled:opacity-50"
          >
            <LogOut className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{l("退出登录", "Sign out")}</span>
          </Button>
        )}
      </PopoverContent>
    </PopoverPortal>
  ) : null;

  if (iconOnly || inRail) {
    const button = (
      <Button
        ref={triggerRef}
        unstyled
        type="button"
        title={inRail ? undefined : label}
        aria-label={label}
        aria-pressed={active}
        aria-haspopup={active && hasMenu ? "menu" : undefined}
        aria-expanded={active && hasMenu ? menuOpen : undefined}
        data-testid="cloud-avatar"
        onClick={() => {
          if (active && hasMenu) setMenuOpen(open => !open);
          else onClick();
        }}
        className={cn(
          "app-no-drag flex min-w-0 cursor-pointer items-center text-muted-foreground outline-none transition-colors hover:bg-sidebar-active hover:text-foreground focus-visible:bg-sidebar-active focus-visible:text-foreground",
          iconOnly ? "absolute right-5 top-2 z-[90] size-8 justify-center rounded-full bg-secondary"
            : "h-9 w-full justify-center rounded-md",
          active && "bg-sidebar-active text-foreground"
        )}
      >
        {avatarGlyph}
      </Button>
    );
    return <>
      {inRail ? (
        <Tooltip side="right" gap={16} className="w-full justify-center" content={label} contentClassName="sidebar-icon-tooltip">
          {button}
        </Tooltip>
      ) : button}
      {menu}
    </>;
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "app-no-drag flex h-9 w-full min-w-0 items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-active hover:text-foreground",
        (active || menuOpen) && "bg-sidebar-active text-foreground"
      )}
    >
      <Button
        unstyled
        type="button"
        title={label}
        aria-label={label}
        aria-pressed={active}
        data-testid="cloud-avatar"
        onClick={() => {
          setMenuOpen(false);
          onClick();
        }}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2.5 text-left text-[13px] outline-none focus-visible:bg-sidebar-active focus-visible:text-foreground"
      >
        {avatarGlyph}
        <span className="truncate">{name || l("登录", "Sign in")}</span>
      </Button>
      {hasMenu && (
        <Button
          ref={triggerRef}
          unstyled
          type="button"
          title={l("账户菜单", "Account menu")}
          aria-label={l("账户菜单", "Account menu")}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-testid="cloud-account-menu"
          onClick={() => setMenuOpen(open => !open)}
          className="mr-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-background/70 hover:text-foreground focus-visible:bg-background/70 focus-visible:text-foreground"
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </Button>
      )}
      {menu}
    </div>
  );
}
