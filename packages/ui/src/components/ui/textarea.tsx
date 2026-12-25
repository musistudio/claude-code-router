import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <textarea
      className={cn(
        "block min-h-[80px] w-full min-w-0 resize-y rounded-[8px] border-[0.5px] border-border bg-surface-subtle px-2.5 py-2 text-[13px] leading-5 text-foreground outline-none transition-[background-color,border-color,box-shadow,color] duration-(--ui-duration-feedback) placeholder:text-muted-foreground/75 hover:border-input focus:border-ring/75 focus:bg-card focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-45",
        className
      )}
      ref={ref}
      {...props}
    />
  )
);

Textarea.displayName = "Textarea";

export { Textarea };
