import { iconMotion, popoverMotion } from "@/motion/presets";
import type { HTMLAttributes, ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

export type MotionSafeDivAttributes = Omit<
  HTMLAttributes<HTMLDivElement>,
  "onAnimationStart" | "onDrag" | "onDragCapture" | "onDragEnd" | "onDragEndCapture" | "onDragStart" | "onDragStartCapture"
>;

export function AnimatedListItem({ children, className, ...props }: MotionSafeDivAttributes) {
  return (
    <div className={className} {...props}>
      {children}
    </div>
  );
}

export function AnimatedDisclosure({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("ui-disclosure-enter overflow-hidden", className)}>
      {children}
    </div>
  );
}

export function AnimatedFieldSlot({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={className}>{children}</div>;
}

export function AnimatedPopover({
  children,
  className,
  placement = "below",
  ...props
}: MotionSafeDivAttributes & { placement?: "above" | "below" }) {
  const shouldReduceMotion = useReducedMotion();

  return (
    <motion.div
      {...popoverMotion(shouldReduceMotion, placement)}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

export function AnimatedIconSwap({
  children,
  className,
  iconKey
}: {
  children: ReactNode;
  className?: string;
  iconKey: string | number | boolean;
}) {
  const shouldReduceMotion = useReducedMotion();

  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center", className)}>
      <AnimatePresence initial={false} mode="wait">
        <motion.span
          {...iconMotion(shouldReduceMotion)}
          className="inline-flex items-center justify-center"
          key={String(iconKey)}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
