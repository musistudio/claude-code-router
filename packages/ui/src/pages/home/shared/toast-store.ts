import { useSyncExternalStore } from "react";
import type { AppToast } from "./types";

type ToastListener = () => void;

const listeners = new Set<ToastListener>();
let currentToast: AppToast | undefined;
let clearTimer: number | undefined;
let nextToastId = 1;

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function publishAppToast(message: string, durationMs = 1800): void {
  if (typeof window !== "undefined" && clearTimer !== undefined) {
    window.clearTimeout(clearTimer);
    clearTimer = undefined;
  }
  currentToast = { id: Date.now() * 1000 + (nextToastId++ % 1000), message };
  emit();
  if (typeof window !== "undefined") {
    clearTimer = window.setTimeout(() => {
      clearTimer = undefined;
      currentToast = undefined;
      emit();
    }, durationMs);
  }
}

export function clearAppToast(): void {
  if (typeof window !== "undefined" && clearTimer !== undefined) {
    window.clearTimeout(clearTimer);
    clearTimer = undefined;
  }
  if (currentToast !== undefined) {
    currentToast = undefined;
    emit();
  }
}

function subscribe(listener: ToastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): AppToast | undefined {
  return currentToast;
}

export function useAppToast(): AppToast | undefined {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
