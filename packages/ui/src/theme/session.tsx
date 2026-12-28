import { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { defaultAppearance, type Appearance, type Scheme } from "@miwu/core/theme/contracts";
import { themeProvider } from "@miwu/core/theme/plugins";
import { themeSource, validateAppearance } from "@miwu/core/theme/resolver";
import { applyAppearance } from "./runtime";

type Preference = Scheme | "system";
export type Preview = { value: Appearance; mode: Preference };
export function useAppearanceSession(
  preference: Preference,
  system: Scheme,
  setMode: (mode: Preference) => void,
  onError: (message: string) => void
) {
  const [value, setValue] = useState(defaultAppearance);
  const [preview, setPreview] = useState<Preview>();
  const [ready, setReady] = useState(false);
  const request = useRef(0);
  const pendingSaves = useRef(0);
  const changeMode = useRef(setMode);
  changeMode.current = setMode;
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const id = ++request.current;
      try {
        const current = await window.miwu?.getAppearance?.();
        if (!cancelled && id === request.current && current) setValue(validateAppearance(current));
      } catch (err) {
        if (!cancelled) onError(String(err));
      } finally {
        if (!cancelled) setReady(true);
      }
    };
    void load();
    const cancelPreview = () => window.miwu?.previewAppearance?.(null);
    window.addEventListener("pagehide", cancelPreview);
    const channel =
      typeof BroadcastChannel !== "undefined" && !window.miwu?.previewAppearance
        ? new BroadcastChannel("miwu-appearance")
        : undefined;
    if (channel)
      channel.onmessage = (event) => {
        if (["system", "dark", "light"].includes(event.data)) changeMode.current(event.data);
        void load();
      };
    return () => {
      cancelled = true;
      channel?.close();
      window.removeEventListener("pagehide", cancelPreview);
    };
  }, [onError]);

  const mode = preview?.mode ?? preference;
  const scheme = mode === "system" ? system : mode;
  const shown = preview?.value ?? value;
  const iconSidebar = !!themeProvider(shown, themeSource(shown, shown[scheme]).base)?.renderer.iconSidebar;
  useEffect(() => applyAppearance(document, shown, scheme, "home"), [shown, scheme]);
  useEffect(() => {
    if (!preview || !window.miwu?.previewAppearance) return;
    const timer = setTimeout(() => {
      if (!pendingSaves.current) window.miwu?.previewAppearance?.(preview.value, scheme);
    }, 60);
    return () => clearTimeout(timer);
  }, [preview, scheme]);
  const clear = useCallback(() => {
    // Closing Quick jump also cleans up its preview. During a save, keep the
    // selected renderer mounted so the sidebar does not lose keyboard focus.
    if (pendingSaves.current) return;
    setPreview(undefined);
    window.miwu?.previewAppearance?.(null);
  }, []);
  const commit = useCallback(
    async (next: Preview) => {
      pendingSaves.current++;
      try {
        if (!window.miwu?.saveAppearance) throw Error("Appearance service unavailable");
        request.current++;
        const saved = await window.miwu.saveAppearance(
          validateAppearance(next.value),
          preference === next.mode ? undefined : next.mode
        );
        setValue(saved);
        if (preference !== next.mode) changeMode.current(next.mode);
        setPreview(undefined);
        if (!window.miwu.previewAppearance && typeof BroadcastChannel !== "undefined") {
          const c = new BroadcastChannel("miwu-appearance");
          c.postMessage(next.mode);
          c.close();
        }
        return true;
      } catch (error) {
        setPreview(undefined);
        window.miwu?.previewAppearance?.(null);
        onError(String(error));
        return false;
      } finally {
        pendingSaves.current--;
      }
    },
    [preference, onError]
  );
  return useMemo(
    () => ({ value, preference, system, scheme, iconSidebar, ready, preview: setPreview, clear, commit }),
    [value, preference, system, scheme, iconSidebar, ready, clear, commit]
  );
}
export const ThemeContext = createContext<ReturnType<typeof useAppearanceSession> | null>(null);

type Bridge = Pick<NonNullable<Window["miwu"]>, "getAppearance" | "onAppearanceChanged">;
export function useWindowAppearance(bridge: Bridge | undefined, surface: "browser" | "tray") {
  useEffect(() => {
    if (!bridge?.getAppearance) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    let current: Appearance | undefined,
      forced: Scheme | undefined,
      closed = false;
    const apply = () => {
      if (current) applyAppearance(document, current, forced ?? (media.matches ? "dark" : "light"), surface);
    };
    const stop = bridge.onAppearanceChanged?.((value, scheme) => {
      current = value;
      forced = scheme;
      apply();
    });
    void bridge
      .getAppearance()
      .then((a) => {
        if (!closed && !current) {
          current = a;
          apply();
        }
      })
      .catch(console.warn);
    media.addEventListener("change", apply);
    return () => {
      closed = true;
      stop?.();
      media.removeEventListener("change", apply);
    };
  }, [bridge, surface]);
}
