import { redact } from "./inputs";

export class CliError extends Error {
  constructor(readonly code: string, message: string, readonly details?: object) {
    super(message);
  }
}

const recovery: Record<string, string[]> = {
  REVISION_CONFLICT: ["config", "get", "configRevision"],
  RUNTIME_UNAVAILABLE: ["doctor"],
  DESKTOP_REQUIRED: ["doctor"],
  PLUGIN_FAILED: ["help", "plugin", "debug"],
  TEST_FAILED: ["help", "plugin", "test"],
  PROFILE_APPLY_INCOMPLETE: ["agent", "list"],
  INVALID_PLAN: ["help", "batch"]
};

// Keep the original string field for integrations that already parse stderr.
// Remote bridge and legacy commands may only supply a message.
function legacyCode(message: string) {
  if (/^Configuration changed/.test(message)) return "REVISION_CONFLICT";
  if (/^Open miwu Desktop or run/.test(message)) return "RUNTIME_UNAVAILABLE";
  if (/^Open miwu Desktop/.test(message)) return "DESKTOP_REQUIRED";
  if (/pass --confirm|repeat with --confirm/i.test(message)) return "CONFIRMATION_REQUIRED";
  if (/^Unknown (plugin|provider|model|profile|agent|rule)\.|^Plugin directory not found|^ENOENT:/.test(message)) return "RESOURCE_NOT_FOUND";
  if (/^Syntax check failed|^Invalid JSON|^Unknown field |^Expected a JSON/.test(message)) return "VALIDATION_FAILED";
  if (/^Unknown |^Use |^Invalid |^Missing |^Expected |^Supply |^Provide /.test(message)) return "INVALID_ARGUMENT";
  if (/^(?:Request timed out|The operation was aborted)/.test(message)) return "TIMEOUT";
  return "COMMAND_FAILED";
}

export function diagnostic(error: unknown) {
  const message = String(redact(error instanceof Error ? error.message : String(error)));
  const code = error instanceof CliError ? error.code : legacyCode(message);
  return { ok: false, error: message, code, help: recovery[code],
    ...(code === "CONFIRMATION_REQUIRED" ? { requiredFlags: ["--confirm"] } : {}),
    ...(error instanceof CliError && error.details ? { details: redact(error.details) } : {}) };
}

export function reportError(error: unknown, json: boolean) {
  const result = diagnostic(error);
  process.stderr.write((json ? JSON.stringify(result) : result.error) + "\n");
}
