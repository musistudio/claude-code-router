import * as React from "react";
import { cn } from "@/lib/utils";

type ButtonVariant = "default" | "destructive" | "ghost" | "outline" | "secondary" | "subtle";
type ButtonSize = "default" | "icon" | "iconSm" | "sm";

export interface ButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "color" | "size"> {
  size?: ButtonSize;
  unstyled?: boolean;
  variant?: ButtonVariant;
}

function buttonVariants({
  className,
  size = "default",
  variant = "default"
}: {
  className?: string;
  size?: ButtonSize;
  variant?: ButtonVariant;
}) {
  return cn(
    "inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md border text-[13px] font-medium leading-4 outline-none transition-[background-color,border-color,color,opacity,scale] duration-(--ui-duration-press) active:scale-(--ui-press-scale) focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-40",
    variant === "default" && "border-transparent bg-primary text-primary-foreground hover:opacity-90 active:opacity-80",
    variant === "secondary" && "border-transparent bg-secondary text-secondary-foreground hover:bg-accent",
    variant === "ghost" && "border-transparent bg-transparent text-muted-foreground hover:bg-secondary hover:text-foreground active:bg-accent",
    variant === "outline" && "border-[0.5px] border-input bg-card text-foreground shadow-keycap hover:bg-surface-subtle",
    variant === "destructive" && "border-transparent bg-destructive text-destructive-foreground hover:opacity-90 active:opacity-80",
    variant === "subtle" && "border-transparent bg-muted text-muted-foreground hover:bg-secondary hover:text-foreground",
    size === "sm" && "h-7 px-2.5 text-[12px]",
    size === "default" && "h-8 px-3",
    size === "icon" && "h-8 w-8 px-0",
    size === "iconSm" && "h-7 w-7 px-0",
    className
  );
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ children, className, size = "default", type, unstyled = false, variant = "default", ...props }, ref) => {
    if (unstyled) {
      return <button className={className} ref={ref} type={type ?? "button"} {...props}>{children}</button>;
    }

    return (
      <button
        data-button={`${!variant || variant === "default" ? "primary" : variant}${size?.startsWith("icon") ? " icon" : ""}`}
        className={buttonVariants({ className, size, variant })}
        ref={ref}
        type={type ?? "button"}
        {...props}
      >
        {children}
      </button>
    );
  }
);

Button.displayName = "Button";

export { Button, buttonVariants };
