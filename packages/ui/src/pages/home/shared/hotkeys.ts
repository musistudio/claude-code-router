import { useEffect, useRef } from "react";

export type DesktopHotkeysHandlers = {
  enabled: boolean;
  hasOpenDialog: boolean;
  isMac: boolean;
  onFocusSearch: () => void;
  onSelectIndex: (index: number) => void;
  onToggleCommandPalette: () => void;
  onToggleSettings: () => void;
  onToggleSidebar: () => void;
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function useDesktopHotkeys(handlers: DesktopHotkeysHandlers) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const current = ref.current;
      if (!current.enabled) {
        return;
      }

      const mod = current.isMac ? event.metaKey : event.ctrlKey;
      const key = event.key.toLowerCase();

      if (mod && !event.altKey && !event.shiftKey && key === "k") {
        event.preventDefault();
        current.onToggleCommandPalette();
        return;
      }

      if (mod && !event.altKey && !event.shiftKey && event.key === ",") {
        event.preventDefault();
        current.onToggleSettings();
        return;
      }

      if (current.hasOpenDialog) {
        return;
      }

      if (mod && !event.altKey && !event.shiftKey && (event.key === "\\" || key === "b") && !isEditableTarget(event.target)) {
        event.preventDefault();
        current.onToggleSidebar();
        return;
      }

      if (mod && !event.altKey && !event.shiftKey && event.key >= "1" && event.key <= "9" && !isEditableTarget(event.target)) {
        const index = Number(event.key) - 1;
        event.preventDefault();
        current.onSelectIndex(index);
        return;
      }

      if (!mod && !event.ctrlKey && !event.metaKey && !event.altKey && event.key === "/" && !isEditableTarget(event.target)) {
        event.preventDefault();
        current.onFocusSearch();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
