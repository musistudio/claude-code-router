import { reportError } from "./cli-error";
import { watch } from "node:fs";
import path from "node:path";
import { redact } from "./inputs";

export const watchFinished = Symbol("watchFinished");

export async function watchPlugin(directory: string, run: (signal: AbortSignal) => Promise<object>) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: NodeJS.Timeout | undefined;
  let active: Promise<void> | undefined;
  let pending = false;

  async function execute() {
    do {
      pending = false;
      try {
        const result = await run(signal);
        if (!signal.aborted) process.stdout.write(JSON.stringify(redact(result)) + "\n");
      } catch (error) {
        if (signal.aborted) return;
        reportError(error, process.argv.includes("--json"));
      }
    } while (pending && !signal.aborted);
  }

  function schedule() {
    if (active) pending = true;
    else active = execute().finally(() => { active = undefined; });
  }

  const watcher = watch(directory, { recursive: true }, (_, filename) => {
    if (filename?.split(path.sep).some(part => part === "node_modules" || part === ".git")) return;
    clearTimeout(timer);
    timer = setTimeout(schedule, 150);
  });
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await new Promise<void>((resolve, reject) => {
      watcher.once("error", reject);
      signal.addEventListener("abort", () => resolve(), { once: true });
      if (!process.argv.includes("--json")) process.stderr.write("Watching " + directory + " (Ctrl+C to stop)\n");
      schedule();
    });
  } finally {
    stop();
    watcher.close();
    clearTimeout(timer);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await active;
  }
  return watchFinished;
}
