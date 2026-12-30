import { lazy, Suspense, type ComponentProps, type ReactElement } from "react";
import { AnimatePresence, DialogStackLayer } from "../shared/index";
import { UpdateDialog } from "./update";

const AddApiKeyDialog = lazy(async () => ({ default: (await import("./api-keys.js")).AddApiKeyDialog }));
const ApiKeyCreatedDialog = lazy(async () => ({ default: (await import("./api-keys.js")).ApiKeyCreatedDialog }));
const EditApiKeyDialog = lazy(async () => ({ default: (await import("./api-keys.js")).EditApiKeyDialog }));
const DeleteExtensionDialog = lazy(async () => ({ default: (await import("./extensions.js")).DeleteExtensionDialog }));
const PluginSettingsDialog = lazy(async () => ({ default: (await import("./extensions.js")).PluginSettingsDialog }));
const DeleteProfileDialog = lazy(async () => ({ default: (await import("./profiles.js")).DeleteProfileDialog }));
const ProfileOpenDialog = lazy(async () => ({ default: (await import("./profiles.js")).ProfileOpenDialog }));
const DeleteProviderDialog = lazy(async () => ({ default: (await import("./providers.js")).DeleteProviderDialog }));
const ProviderDeepLinkDialog = lazy(async () => ({ default: (await import("./providers.js")).ProviderDeepLinkDialog }));
const ConnectAgentDialog = lazy(async () => ({ default: (await import("./quick-connect/connect-agent-sheet.js")).ConnectAgentDialog }));
const ConnectProviderDialog = lazy(async () => ({ default: (await import("./quick-connect/connect-provider-sheet.js")).ConnectProviderDialog }));
const AddRoutingRuleDialog = lazy(async () => ({ default: (await import("./routing.js")).AddRoutingRuleDialog }));
const DeleteRoutingRuleDialog = lazy(async () => ({ default: (await import("./routing.js")).DeleteRoutingRuleDialog }));

const VirtualModelDialog = lazy(async () => ({ default: (await import("./virtual-models.js")).VirtualModelDialog }));
const InstallExtensionDialog = lazy(async () => ({ default: (await import("./extension-install.js")).InstallExtensionDialog }));
const AppSettingsDialog = lazy(async () => ({ default: (await import("./settings.js")).AppSettingsDialog }));

export function AppDialogStack({
  agentConnect,
  apiKeyAdd,
  apiKeyCreated,
  apiKeyEdit,
  extensionDelete,
  extensionInstall,
  extensionSettings,
  profileDelete,
  profileOpen,
  providerConnect,
  providerDeepLink,
  providerDelete,
  routingDelete,
  routingUpsert,
  settings,
  update,
  virtualModelUpsert
}: {
  agentConnect?: ComponentProps<typeof ConnectAgentDialog>;
  apiKeyAdd?: ComponentProps<typeof AddApiKeyDialog>;
  apiKeyCreated?: ComponentProps<typeof ApiKeyCreatedDialog>;
  apiKeyEdit?: ComponentProps<typeof EditApiKeyDialog>;
  extensionDelete?: ComponentProps<typeof DeleteExtensionDialog>;
  extensionInstall?: ComponentProps<typeof InstallExtensionDialog>;
  extensionSettings?: ComponentProps<typeof PluginSettingsDialog>;
  profileDelete?: ComponentProps<typeof DeleteProfileDialog>;
  profileOpen?: ComponentProps<typeof ProfileOpenDialog>;
  providerConnect?: ComponentProps<typeof ConnectProviderDialog>;
  providerDeepLink?: ComponentProps<typeof ProviderDeepLinkDialog>;
  providerDelete?: ComponentProps<typeof DeleteProviderDialog>;
  routingDelete?: ComponentProps<typeof DeleteRoutingRuleDialog>;
  routingUpsert?: ComponentProps<typeof AddRoutingRuleDialog>;
  settings?: ComponentProps<typeof AppSettingsDialog>;
  update?: ComponentProps<typeof UpdateDialog>;
  virtualModelUpsert?: ComponentProps<typeof VirtualModelDialog>;
}) {
  const dialogs = [
    apiKeyAdd ? { key: "api-key-add", node: <AddApiKeyDialog {...apiKeyAdd} /> } : null,
    apiKeyCreated ? { key: "api-key-created", node: <ApiKeyCreatedDialog {...apiKeyCreated} /> } : null,
    agentConnect ? { key: "agent-connect", node: <ConnectAgentDialog {...agentConnect} /> } : null,
    profileOpen ? { key: "profile-open", node: <ProfileOpenDialog {...profileOpen} /> } : null,
    profileDelete ? { key: "profile-delete", node: <DeleteProfileDialog {...profileDelete} /> } : null,
    apiKeyEdit ? { key: "api-key-edit", node: <EditApiKeyDialog {...apiKeyEdit} /> } : null,
    providerDeepLink ? { key: "provider-deep-link", node: <ProviderDeepLinkDialog {...providerDeepLink} /> } : null,
    providerConnect ? { key: "provider-connect", node: <ConnectProviderDialog {...providerConnect} /> } : null,
    providerDelete ? { key: "provider-delete", node: <DeleteProviderDialog {...providerDelete} /> } : null,
    routingUpsert ? { key: "routing-upsert", node: <AddRoutingRuleDialog {...routingUpsert} /> } : null,
    routingDelete ? { key: "routing-delete", node: <DeleteRoutingRuleDialog {...routingDelete} /> } : null,
    virtualModelUpsert ? { key: "virtual-model-upsert", node: <VirtualModelDialog {...virtualModelUpsert} /> } : null,
    extensionInstall ? { key: "extension-install", node: <InstallExtensionDialog {...extensionInstall} /> } : null,
    extensionDelete ? { key: "extension-delete", node: <DeleteExtensionDialog {...extensionDelete} /> } : null,
    extensionSettings ? { key: "extension-settings", node: <PluginSettingsDialog {...extensionSettings} /> } : null,
    settings ? { key: "settings", node: <AppSettingsDialog {...settings} /> } : null,
    update ? { key: "update", node: <UpdateDialog {...update} /> } : null
  ].filter((dialog): dialog is { key: string; node: ReactElement } => Boolean(dialog));

  return (
    <AnimatePresence initial={false}>
      {dialogs.map((dialog, index) => (
        <DialogStackLayer depth={dialogs.length - index - 1} key={dialog.key}>
          <Suspense fallback={null}>{dialog.node}</Suspense>
        </DialogStackLayer>
      ))}
    </AnimatePresence>
  );
}
