import { useRef, type ReactNode } from "react";
import { useSlidingIndicator } from "@/components/ui/sliding-indicator";

export function TrayMiniSwitch({ children, value }: { children: ReactNode; value: string }) {
  const group = useRef<HTMLDivElement>(null);
  const { animate, ready, indicatorStyle } = useSlidingIndicator(group, '[aria-pressed="true"]', value);
  return (
    <div className="tray-mini-switch shrink-0" role="group" ref={group} data-ready={ready}>
      {ready && <span aria-hidden="true" className="ui-sliding-pill" data-animate={animate} style={indicatorStyle} />}
      {children}
    </div>
  );
}
