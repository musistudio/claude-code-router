import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** Embedded controls inherit their surrounding surface's layout and focus styles. */
  unstyled?: boolean;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, unstyled, ...props }, ref) => (
    <input
      className={unstyled ? className : cn(
        type === "radio" ? "size-4 shrink-0 cursor-pointer accent-primary focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-45" :
        type === "range" ? "min-w-0 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-45" :
        "flex h-8 w-full min-w-0 rounded-md border-[0.5px] bg-surface-subtle px-2.5 text-[13px] leading-4 text-foreground outline-none transition-[background-color,border-color,box-shadow,color] duration-(--ui-duration-feedback) placeholder:text-muted-foreground/75 hover:border-input focus:border-ring/75 focus:bg-card focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-45 read-only:opacity-80",
        className
      )}
      ref={ref}
      {...props}
      type={type}
    />
  )
);

Input.displayName = "Input";

export { Input };
