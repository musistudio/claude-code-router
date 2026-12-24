import type { HTMLAttributes, ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

export const motionEase = [0.22, 1, 0.36, 1] as const;
export const motionEaseSharp = [0.2, 0, 0, 1] as const;
export const reducedMotionTransition = { duration: 0.06, ease: "easeOut" } as const;
export const listSpringTransition = { duration: 0.13, ease: motionEase } as const;
export const disclosureSpringTransition = { duration: 0.13, ease: motionEase } as const;
export const fastExitTransition = { duration: 0.055, ease: motionEaseSharp } as const;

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
  const y = placement === "above" ? 3 : -3;

  return (
    <motion.div
      animate={shouldReduceMotion
        ? { opacity: 1, transition: reducedMotionTransition }
        : { opacity: 1, scale: 1, y: 0, transition: { duration: 0.1, ease: motionEase } }}
      className={className}
      exit={shouldReduceMotion
        ? { opacity: 0, transition: fastExitTransition }
        : { opacity: 0, scale: 0.98, y, transition: fastExitTransition }}
      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y }}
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
          animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
          className="inline-flex items-center justify-center"
          exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.88 }}
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.88 }}
          key={String(iconKey)}
          transition={shouldReduceMotion ? reducedMotionTransition : { duration: 0.1, ease: "easeOut" }}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
