import * as React from "react";
import { cn } from "@/lib/utils";

type BadgeVariant = "danger" | "default" | "outline" | "secondary" | "success" | "warning";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

function badgeVariants({ className, variant = "default" }: { className?: string; variant?: BadgeVariant }) {
  return cn(
    "inline-flex min-w-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-4 tracking-[-0.005em]",
    variant === "default" && "border-primary/20 bg-primary/10 text-primary",
    variant === "secondary" && "border-border/80 bg-secondary text-secondary-foreground",
    variant === "success" && "border-success/25 bg-success/10 text-success",
    variant === "warning" && "border-warning/25 bg-warning/10 text-warning",
    variant === "danger" && "border-danger/25 bg-danger/10 text-danger",
    variant === "outline" && "bg-background/80 text-muted-foreground",
    className
  );
}

const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, variant, ...props }, ref) => (
    <span data-ui-badge="" className={badgeVariants({ className, variant })} ref={ref} {...props} />
  )
);
Badge.displayName = "Badge";

export { Badge, badgeVariants };
