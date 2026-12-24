import * as React from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

type MotionSafeDivAttributes = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onAnimationStart" | "onDrag" | "onDragCapture" | "onDragEnd" | "onDragEndCapture" | "onDragStart" | "onDragStartCapture"
>;

type MotionSafeSectionAttributes = Omit<
  React.HTMLAttributes<HTMLElement>,
  "onAnimationStart" | "onDrag" | "onDragCapture" | "onDragEnd" | "onDragEndCapture" | "onDragStart" | "onDragStartCapture"
>;

const DialogStackContext = React.createContext(0);
export const DialogScopeContext = React.createContext<{ id: string; titleId: string } | null>(null);
const dialogRootSelector = "[data-ui-dialog-root]";

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit"
]);

const SHARP_EASE = [0.165, 0.84, 0.44, 1] as const;

function dialogFocusTargets(root: HTMLElement): HTMLElement[] {
  const portals = Array.from(root.ownerDocument.querySelectorAll<HTMLElement>("[data-ui-dialog-owner]"))
    .filter((portal) => portal.dataset.uiDialogOwner === root.id);
  return [root, ...portals].flatMap((scope) => Array.from(scope.querySelectorAll<HTMLElement>(
    'button, a[href], input, select, textarea, summary, [tabindex], [contenteditable="true"]'
  ))).filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") &&
    !element.closest('[inert], [aria-hidden="true"]') && element.getClientRects().length > 0);
}

function isEditableFocusTarget(element: HTMLElement): boolean {
  if (element.localName === "textarea") {
    return !(element as HTMLTextAreaElement).readOnly;
  }
  if (element.localName === "input") {
    const input = element as HTMLInputElement;
    return !input.readOnly && !NON_TEXT_INPUT_TYPES.has(input.type);
  }
  if (element.isContentEditable) {
    return true;
  }
  const role = element.getAttribute("role");
  return role === "textbox" || role === "searchbox" || role === "spinbutton";
}

function findInitialDialogFocusTarget(root: HTMLElement): HTMLElement | null {
  const targets = dialogFocusTargets(root);
  const autoFocusedEditable = targets.find((el) => el.hasAttribute("autofocus") && isEditableFocusTarget(el));
  if (autoFocusedEditable) {
    return autoFocusedEditable;
  }
  const firstEditable = targets.find((el) => isEditableFocusTarget(el));
  if (firstEditable) {
    return firstEditable;
  }
  return root.querySelector<HTMLElement>('[role="dialog"]') ?? targets[0] ?? null;
}

function dialogOwnsElement(root: HTMLElement, element: Element | null): boolean {
  return Boolean(element && (root.contains(element) || element.closest<HTMLElement>("[data-ui-dialog-owner]")?.dataset.uiDialogOwner === root.id));
}

function isTopMostDialogRoot(dialogElement: HTMLElement | null | undefined): boolean {
  if (!dialogElement) {
    return false;
  }

  const dialogRoots = Array.from(dialogElement.ownerDocument.querySelectorAll<HTMLElement>(dialogRootSelector));
  return dialogRoots[dialogRoots.length - 1] === dialogElement;
}

function DialogStackLayer({
  children,
  depth = 0
}: {
  children: React.ReactNode;
  depth?: number;
}) {
  return <DialogStackContext.Provider value={depth}>{children}</DialogStackContext.Provider>;
}

export interface DialogProps extends MotionSafeDivAttributes {
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
}

function Dialog({
  children,
  className,
  onClick,
  onMouseDown,
  onOpenChange,
  open = true,
  ...props
}: DialogProps) {
  const shouldReduceMotion = useReducedMotion();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const pointerDownOnBackdropRef = React.useRef(false);
  const id = React.useId();
  const scope = React.useMemo(() => ({ id, titleId: `${id}-title` }), [id]);
  const onOpenChangeRef = React.useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  React.useEffect(() => {
    if (!open) {
      return;
    }

    const dialogElement = rootRef.current;
    const ownerDocument = dialogElement?.ownerDocument ?? (typeof document === "undefined" ? undefined : document);
    if (!ownerDocument || !dialogElement) {
      return;
    }

    const previousFocus = ownerDocument.activeElement instanceof HTMLElement ? ownerDocument.activeElement : null;
    const focusInitial = () => {
      const target = findInitialDialogFocusTarget(dialogElement);
      target?.focus({ preventScroll: true });
    };
    if (isTopMostDialogRoot(dialogElement) && !dialogOwnsElement(dialogElement, ownerDocument.activeElement)) {
      focusInitial();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isTopMostDialogRoot(dialogElement)) {
        return;
      }
      if (event.key === "Escape") {
        // Portalled menus handle Escape themselves before their owning dialog.
        if (Array.from(ownerDocument.querySelectorAll<HTMLElement>("[data-ui-dialog-owner]"))
          .some((portal) => portal.dataset.uiDialogOwner === dialogElement.id && portal.childElementCount > 0)) {
          return;
        }
        event.preventDefault();
        onOpenChangeRef.current?.(false);
      } else if (event.key === "Tab") {
        const targets = dialogFocusTargets(dialogElement);
        const index = targets.indexOf(ownerDocument.activeElement as HTMLElement);
        if (targets.length === 0) {
          event.preventDefault();
          focusInitial();
        } else if (index < 0 || (event.shiftKey ? index === 0 : index === targets.length - 1)) {
          event.preventDefault();
          targets[event.shiftKey ? targets.length - 1 : 0].focus();
        }
      }
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (isTopMostDialogRoot(dialogElement) && !dialogOwnsElement(dialogElement, event.target as Element)) {
        focusInitial();
      }
    };

    ownerDocument.addEventListener("keydown", handleKeyDown);
    ownerDocument.addEventListener("focusin", handleFocusIn);
    return () => {
      ownerDocument.removeEventListener("keydown", handleKeyDown);
      ownerDocument.removeEventListener("focusin", handleFocusIn);
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const overlay = (
    <DialogScopeContext.Provider value={scope}>
      <motion.div
        animate={{ opacity: 1, transition: shouldReduceMotion ? { duration: 0.08, ease: "easeOut" } : { duration: 0.16, ease: SHARP_EASE } }}
        className={cn(
          "ui-dialog-backdrop fixed inset-0 z-[100] flex items-center justify-center overflow-hidden p-4 sm:p-6",
          className
        )}
        data-ui-dialog-root=""
        exit={{ opacity: 0, transition: { duration: 0.08, ease: "easeOut" } }}
        id={id}
        initial={{ opacity: 0 }}
        onClick={(event) => {
          onClick?.(event);
          const startedOnBackdrop = pointerDownOnBackdropRef.current;
          pointerDownOnBackdropRef.current = false;
          if (!event.defaultPrevented && startedOnBackdrop && event.target === event.currentTarget) {
            onOpenChange?.(false);
          }
        }}
        onMouseDown={(event) => {
          pointerDownOnBackdropRef.current = event.target === event.currentTarget;
          onMouseDown?.(event);
        }}
        ref={rootRef}
        {...props}
      >
        {children}
      </motion.div>
    </DialogScopeContext.Provider>
  );

  const portalTarget =
    typeof document !== "undefined" &&
    typeof HTMLElement !== "undefined" &&
    document.body instanceof HTMLElement
      ? document.body
      : null;

  if (portalTarget) {
    return createPortal(overlay, portalTarget);
  }

  return overlay;
}

const DIALOG_SIZE_CLASSES = {
  sm: "max-w-[380px]",
  md: "max-w-[440px]",
  lg: "max-w-[560px]",
  xl: "max-w-[900px]"
} as const;

export type DialogSize = keyof typeof DIALOG_SIZE_CLASSES;

export interface DialogContentProps extends MotionSafeSectionAttributes {
  size?: DialogSize;
}

const DialogContent = React.forwardRef<HTMLElement, DialogContentProps>(
  ({ className, size, ...props }, ref) => {
    const shouldReduceMotion = useReducedMotion();
    const stackDepth = React.useContext(DialogStackContext);
    const scope = React.useContext(DialogScopeContext);
    const stackedScale = Math.max(0.96, 1 - stackDepth * 0.015);

    return (
      <motion.section
        animate={shouldReduceMotion
          ? { opacity: 1, transition: { duration: 0.08, ease: "easeOut" } }
          : {
              opacity: 1,
              scale: stackDepth > 0 ? stackedScale : 1,
              transition: { duration: 0.18, ease: SHARP_EASE }
            }}
        aria-hidden={stackDepth > 0 ? true : undefined}
        aria-labelledby={props["aria-label"] ? undefined : scope?.titleId}
        aria-modal={stackDepth > 0 ? undefined : true}
        className={cn(
          "flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden rounded-[18px] border-0 bg-card text-foreground shadow-modal outline-none",
          size ? DIALOG_SIZE_CLASSES[size] : "max-w-[600px]",
          className
        )}
        exit={shouldReduceMotion
          ? { opacity: 0, transition: { duration: 0.06 } }
          : { opacity: 0, scale: 0.975, transition: { duration: 0.075, ease: [0.2, 0, 0, 1] } }}
        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
        ref={ref}
        role="dialog"
        tabIndex={-1}
        {...props}
      />
    );
  }
);

DialogContent.displayName = "DialogContent";

export interface DialogHeaderProps extends React.HTMLAttributes<HTMLElement> {
  divider?: boolean;
}

const DialogHeader = React.forwardRef<HTMLElement, DialogHeaderProps>(
  ({ className, divider = false, ...props }, ref) => (
    <header
      className={cn(
        "flex shrink-0 items-center justify-between gap-4 px-5",
        divider ? "border-b border-border/60 py-3.5" : "pt-5 pb-3",
        className
      )}
      ref={ref}
      {...props}
    />
  )
);

DialogHeader.displayName = "DialogHeader";

const DialogBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, onScroll, ...props }, ref) => {
    const innerRef = React.useRef<HTMLDivElement | null>(null);
    const [fade, setFade] = React.useState<{ top: boolean; bottom: boolean }>({ top: false, bottom: false });

    const setRefs = React.useCallback(
      (node: HTMLDivElement | null) => {
        innerRef.current = node;
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref]
    );

    const updateScrollFade = React.useCallback(() => {
      const el = innerRef.current;
      if (!el) return;
      const overflowStyle = el.ownerDocument.defaultView?.getComputedStyle(el).overflowY;
      if (overflowStyle === "hidden" || overflowStyle === "clip") {
        setFade((prev) => (prev.top || prev.bottom ? { top: false, bottom: false } : prev));
        return;
      }
      const overflowY = el.scrollHeight - el.clientHeight;
      if (overflowY <= 2) {
        setFade((prev) => (prev.top || prev.bottom ? { top: false, bottom: false } : prev));
        return;
      }
      const nextTop = el.scrollTop > 2;
      const nextBottom = el.scrollTop < overflowY - 2;
      setFade((prev) => (prev.top === nextTop && prev.bottom === nextBottom ? prev : { top: nextTop, bottom: nextBottom }));
    }, []);

    React.useEffect(() => {
      const el = innerRef.current;
      if (!el) return;
      updateScrollFade();
      let rafId = 0;
      const schedule = () => {
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          updateScrollFade();
        });
      };
      const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
      resizeObserver?.observe(el);
      const mutationObserver = typeof MutationObserver !== "undefined" ? new MutationObserver(schedule) : null;
      mutationObserver?.observe(el, { childList: true, subtree: true });
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        resizeObserver?.disconnect();
        mutationObserver?.disconnect();
      };
    }, [updateScrollFade]);

    return (
      <div
        className={cn("ui-dialog-body min-h-0 flex-1 overflow-auto px-5 py-2", className)}
        data-scroll-fade-bottom={fade.bottom ? "true" : undefined}
        data-scroll-fade-top={fade.top ? "true" : undefined}
        onScroll={(event) => {
          updateScrollFade();
          onScroll?.(event);
        }}
        ref={setRefs}
        {...props}
      />
    );
  }
);

DialogBody.displayName = "DialogBody";

export interface DialogFooterProps extends React.HTMLAttributes<HTMLElement> {
  divider?: boolean;
}

const DialogFooter = React.forwardRef<HTMLElement, DialogFooterProps>(
  ({ className, divider = false, ...props }, ref) => (
    <footer
      className={cn(
        "flex shrink-0 flex-wrap items-center justify-end gap-2 px-5",
        divider ? "border-t border-border/60 py-3.5" : "pt-3 pb-5",
        className
      )}
      ref={ref}
      {...props}
    />
  )
);

DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => {
    const scope = React.useContext(DialogScopeContext);
    return (
      <h2
        className={cn("truncate text-[15px] font-semibold leading-snug tracking-[-0.015em] text-foreground", className)}
        id={scope?.titleId}
        ref={ref}
        {...props}
      />
    );
  }
);

DialogTitle.displayName = "DialogTitle";

const DialogDescription = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      className={cn("mt-0.5 flex min-w-0 flex-wrap items-center gap-2 text-[12px] leading-relaxed text-muted-foreground", className)}
      ref={ref}
      {...props}
    />
  )
);

DialogDescription.displayName = "DialogDescription";

export {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogStackLayer,
  DialogTitle
};
