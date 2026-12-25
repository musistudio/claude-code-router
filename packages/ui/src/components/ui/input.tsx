import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => (
    <input
      className={cn(
        "flex h-8 w-full min-w-0 rounded-[8px] border-[0.5px] border-border bg-surface-subtle px-2.5 text-[13px] leading-4 text-foreground outline-none transition-[background-color,border-color,box-shadow,color] duration-(--ui-duration-feedback) placeholder:text-muted-foreground/75 hover:border-input focus:border-ring/75 focus:bg-card focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-45 read-only:opacity-80",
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
