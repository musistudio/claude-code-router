import * as React from "react";
import { cn } from "@/lib/utils";

const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div data-ui-card=""
      className={cn("overflow-hidden rounded-xl border-[0.5px] bg-card text-card-foreground shadow-card transition-[border-color,box-shadow] duration-(--ui-duration-popover)", className)}
      ref={ref}
      {...props}
    />
  )
);
Card.displayName = "Card";

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div data-ui-card-header="" className={cn("flex min-h-11 flex-col justify-center border-b border-border/75 px-4 py-2.5", className)} ref={ref} {...props} />
  )
);
CardHeader.displayName = "CardHeader";

const CardTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h2 data-ui-card-title="" className={cn("truncate text-[13px] font-semibold leading-5 tracking-[-0.01em]", className)} ref={ref} {...props} />
  )
);
CardTitle.displayName = "CardTitle";

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div data-ui-card-content="" className={cn("p-4", className)} ref={ref} {...props} />
  )
);
CardContent.displayName = "CardContent";

export { Card, CardContent, CardHeader, CardTitle };
