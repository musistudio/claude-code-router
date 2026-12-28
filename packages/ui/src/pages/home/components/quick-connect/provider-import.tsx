import type { ProviderImportSource } from "@miwu/core/contracts/management";
import type { ProviderImportPreview } from "@miwu/core/providers/import";
import { ArrowLeft, FileInput, LoaderCircle, RefreshCw } from "lucide-react";
import { Button, Checkbox, translatedProviderProtocolLabel, useAppErrorText, useAppText, useEffect, useState } from "../../shared/index";
import type { QuickConnectProviderResult } from "./connect-provider-sheet";

export const importSources = { "cc-switch": "CC Switch", magpie: "Magpie" };

export function ProviderImportPanel({ source, onBack, onConnect }: {
  source: ProviderImportSource;
  onBack: () => void;
  onConnect: (result: QuickConnectProviderResult) => Promise<boolean>;
}) {
  const t = useAppText();
  const formatError = useAppErrorText();
  const [preview, setPreview] = useState<ProviderImportPreview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<"reading" | "saving" | undefined>("reading");
  const [error, setError] = useState("");
  const rows = preview?.candidates ?? [];

  async function read(chooseFile: boolean) {
    setBusy("reading");
    setError("");
    try {
      const next = await window.miwu!.previewProviderImport!(source, chooseFile);
      if (next) {
        setSelected([]);
        setPreview(next);
      }
    } catch (err) {
      setPreview(undefined);
      setSelected([]);
      setError(formatError(err));
    } finally {
      setBusy(undefined);
    }
  }
  useEffect(() => { void read(false); }, [source]);

  async function save() {
    setBusy("saving");
    setError("");
    try {
      const ids = rows.filter(row => selected.includes(row.id)).map(row => row.id);
      const [provider, ...additionalProviders] = await window.miwu!.resolveProviderImport!({ ids });
      await onConnect({ provider, additionalProviders, providerPlugins: [] });
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="space-y-3 text-[12px]">
      <div className="flex items-center gap-2">
        <Button aria-label={t("Back")} disabled={busy === "saving"} onClick={onBack} size="iconSm" type="button" variant="ghost">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <h3 className="flex-1 text-[14px] font-semibold">{importSources[source]}</h3>
        <Button disabled={!!busy} onClick={() => void read(false)} size="sm" type="button" variant="ghost">
          <RefreshCw className="h-3.5 w-3.5" />{t("Read local config")}
        </Button>
        <Button disabled={!!busy} onClick={() => void read(true)} size="sm" type="button" variant="outline">
          <FileInput className="h-3.5 w-3.5" />{t("Choose file")}
        </Button>
      </div>
      <div className="space-y-1 leading-5 text-muted-foreground">
        <p>{t("Import selected providers, models and API keys. Existing providers and routes stay unchanged.")}</p>
        <p className="font-mono text-[11px]">{source === "cc-switch" ? "cc-switch.db · .sql · .json" : "providers.json"}</p>
      </div>
      {busy === "reading" ? (
        <div className="flex items-center gap-2" role="status">
          <LoaderCircle className="h-4 w-4 animate-spin" />{t("Loading")}
        </div>
      ) : preview ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
            {rows.length > 0 ? (
              <label className="flex cursor-pointer items-center gap-2 text-foreground">
                <Checkbox checked={selected.length === rows.length} disabled={!!busy}
                  onCheckedChange={checked => setSelected(checked ? rows.map(row => row.id) : [])} />
                {t("Select all")} ({rows.length})
              </label>
            ) : <span>{t("No new providers to import.")}</span>}
            <span>{t("Duplicates")} {preview.duplicates} · {t("Unsupported or invalid")} {preview.skipped}</span>
          </div>
          {rows.length > 0 && (
            <div className="max-h-[42vh] divide-y overflow-y-auto rounded-lg border">
              {rows.map(row => (
                <label key={row.id} className="flex cursor-pointer items-start gap-3 p-3 hover:bg-muted/50 has-checked:bg-primary/5">
                  <Checkbox checked={selected.includes(row.id)} className="mt-0.5" disabled={!!busy}
                    onCheckedChange={checked => setSelected(prev => checked ? [...prev, row.id] : prev.filter(id => id !== row.id))} />
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex items-center justify-between gap-2">
                      <strong className="break-all font-semibold">{row.name}</strong>
                      <span className="shrink-0 text-muted-foreground">{t("API keys")} × {row.credentialCount}</span>
                    </span>
                    {row.endpoints.map(ep => (
                      <span className="block break-all text-muted-foreground" key={ep.type}>
                        {translatedProviderProtocolLabel(ep.type, t)} · <span className="font-mono text-[11px]">{ep.baseUrl}</span>
                      </span>
                    ))}
                    {row.models.length
                      ? <span className="block truncate text-[11px]" title={row.models.join(", ")}>{row.models.join(" · ")}</span>
                      : <span className="block text-amber-600">{t("Refresh or add models after import.")}</span>}
                  </span>
                </label>
              ))}
            </div>
          )}
        </>
      ) : null}
      {error && <p className="break-words text-destructive" role="alert">{error}</p>}
      {rows.length > 0 && (
        <div className="flex justify-end">
          <Button disabled={!!busy || !selected.length} onClick={() => void save()} type="button">
            {busy === "saving" && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
            {t("Import selected")} ({selected.length})
          </Button>
        </div>
      )}
    </div>
  );
}
