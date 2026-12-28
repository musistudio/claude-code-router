import type { ReactNode } from "react";
import { Dialog, DialogBody, DialogContent, Tabs, TabsList, TabsTrigger } from "../shared/index";

export const drawerHeader = "shrink-0 border-b border-border/80 bg-surface-subtle/60 px-4 py-3";
export const drawerTabBar = "flex shrink-0 items-center gap-2 overflow-x-auto border-b border-border/80 bg-surface-subtle/40 px-4 py-1.5";
export const drawerTab = "h-6 px-2.5 text-[11px]";

type DrawerProps = {
  children: ReactNode;
  label: string;
  onClose: () => void;
};

export function RightDrawer({ children, label, onClose }: DrawerProps) {
  return (
    <Dialog className="justify-end p-2 sm:p-3" onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent
        aria-label={label}
        className="h-full max-h-full max-w-[min(960px,72vw)] bg-background max-[960px]:max-w-full"
        placement="right"
      >
        <DialogBody className="flex min-h-0 flex-1 flex-col overflow-hidden p-0">
          {children}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export function InspectorDrawer({ children, ...props }: DrawerProps) {
  return (
    <RightDrawer {...props}>
      <aside className="flex min-h-0 flex-1 flex-col overflow-hidden" data-inspector-open="true">
        {children}
      </aside>
    </RightDrawer>
  );
}

export function DrawerTabs<T extends string>({ label, tabs, value, onChange }: {
  label: string;
  tabs: Array<{ id: T; label: string; dot?: boolean }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className={drawerTabBar}>
      <Tabs value={value} onValueChange={next => onChange(next as T)}>
        <TabsList aria-label={label}>
          {tabs.map(item => (
            <TabsTrigger className={drawerTab} key={item.id} value={item.id}>
              {item.label}
              {item.dot && <span className="ml-1.5 size-1.5 rounded-full bg-warning" />}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  );
}
