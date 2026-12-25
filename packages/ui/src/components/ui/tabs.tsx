import * as React from "react";
import { cn } from "@/lib/utils";
import { useSlidingIndicator } from "./sliding-indicator";

type TabsContextValue = {
  onValueChange?: (value: string) => void;
  value?: string;
};

const TabsContext = React.createContext<TabsContextValue | undefined>(undefined);

export interface TabsProps extends React.HTMLAttributes<HTMLDivElement> {
  onValueChange?: (value: string) => void;
  value?: string;
}

const Tabs = React.forwardRef<HTMLDivElement, TabsProps>(
  ({ children, className, onValueChange, value, ...props }, ref) => (
    <TabsContext.Provider value={{ onValueChange, value }}>
      <div className={cn("min-w-0", className)} ref={ref} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  )
);

Tabs.displayName = "Tabs";

const TabsList = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ children, className, ...props }, ref) => {
    const context = React.useContext(TabsContext);
    const localRef = React.useRef<HTMLDivElement | null>(null);
    const setRefs = React.useCallback(
      (node: HTMLDivElement | null) => {
        localRef.current = node;
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref]
    );
    const { animate, indicatorStyle, ready } = useSlidingIndicator(
      localRef,
      '[role="tab"][data-state="active"]',
      context?.value
    );

    return (
      <div
        className={cn(
          "relative inline-flex min-w-0 items-center gap-0.5 rounded-[8px] bg-muted p-0.5 text-muted-foreground",
          className
        )}
        data-sliding-ready={ready ? "true" : undefined}
        ref={setRefs}
        role="tablist"
        {...props}
      >
        {ready && indicatorStyle ? (
          <span
            aria-hidden="true"
            className="ui-sliding-pill rounded-[6px] bg-card shadow-[0_1px_2px_var(--shadow-key)] ring-1 ring-inset ring-border/40"
            data-animate={animate ? "true" : undefined}
            style={indicatorStyle}
          />
        ) : null}
        {children}
      </div>
    );
  }
);

TabsList.displayName = "TabsList";

export interface TabsTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

const TabsTrigger = React.forwardRef<HTMLButtonElement, TabsTriggerProps>(
  ({ className, onClick, value, ...props }, ref) => {
    const context = React.useContext(TabsContext);
    const selected = context?.value === value;

    return (
      <button
        aria-selected={selected}
        className={cn(
          "relative z-[1] inline-flex min-w-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-[6px] px-2.5 py-1 text-[12px] font-medium outline-none transition-colors duration-(--ui-duration-feedback) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/35 disabled:pointer-events-none disabled:opacity-45 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_2px_var(--shadow-key)]",
          className
        )}
        data-state={selected ? "active" : "inactive"}
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented) {
            context?.onValueChange?.(value);
          }
        }}
        ref={ref}
        role="tab"
        type="button"
        {...props}
      />
    );
  }
);

TabsTrigger.displayName = "TabsTrigger";

export interface TabsContentProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
}

const TabsContent = React.forwardRef<HTMLDivElement, TabsContentProps>(
  ({ className, value, ...props }, ref) => {
    const context = React.useContext(TabsContext);
    const selected = context?.value === value;

    return (
      <div
        className={cn("min-w-0 outline-none", className)}
        data-state={selected ? "active" : "inactive"}
        hidden={!selected}
        ref={ref}
        role="tabpanel"
        {...props}
      />
    );
  }
);

TabsContent.displayName = "TabsContent";

export { Tabs, TabsContent, TabsList, TabsTrigger };
