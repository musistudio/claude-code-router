export const MIWU_DESKTOP_APP_ENV = "MIWU_DESKTOP_APP";

export function markDesktopAppRuntime(): void {
  process.env[MIWU_DESKTOP_APP_ENV] = "1";
}

export function isDesktopAppRuntime(): boolean {
  return process.env[MIWU_DESKTOP_APP_ENV] === "1" && Boolean((process.versions as NodeJS.ProcessVersions & { electron?: string }).electron);
}
