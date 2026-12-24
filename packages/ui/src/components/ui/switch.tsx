import * as React from "react";
import { cn } from "@/lib/utils";

export interface SwitchProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  onCheckedChange?: (checked: boolean) => void;
}

const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ checked = false, className, disabled, onChange, onCheckedChange, title, ...props }, ref) => (
    <span className={cn("relative inline-flex h-5 w-9 shrink-0", className)} title={title}>
      <input
        aria-checked={checked}
        checked={checked}
        className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        disabled={disabled}
        onChange={(event) => {
          onChange?.(event);
          onCheckedChange?.(event.target.checked);
        }}
        ref={ref}
        role="switch"
        title={title}
        type="checkbox"
        {...props}
      />
      <span
        aria-hidden="true"
        className={cn(
          "flex h-full w-full items-center rounded-full border p-[2px] transition-[background-color,border-color] duration-120 peer-focus-visible:ring-2 peer-focus-visible:ring-ring/35 peer-disabled:opacity-45",
          checked
            ? "border-transparent bg-primary"
            : "border-transparent bg-accent peer-hover:bg-input"
        )}
      >
        <span
          className={cn(
            "h-3.5 w-3.5 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.22)] transition-transform duration-120 ease-[cubic-bezier(0.22,1,0.36,1)] peer-active:scale-95",
            checked ? "translate-x-[16px] bg-primary-foreground" : "bg-card dark:bg-foreground/90"
          )}
        />
      </span>
    </span>
  )
);

Switch.displayName = "Switch";

export { Switch };
