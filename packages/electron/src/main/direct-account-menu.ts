import type { MenuItemConstructorOptions } from "electron";
import type { DirectSelection, SchedulerAccount, SchedulerVendor } from "@miwu/core/contracts/app";

export function directAccountMenu(
  zh: boolean,
  logins: Pick<SchedulerAccount, "vendor" | "id" | "label">[],
  { defaults, revision }: DirectSelection,
  select: (vendor: SchedulerVendor, id: string | null, revision: number) => void
): MenuItemConstructorOptions[] {
  const follow = zh ? "跟随系统" : "Follow system";
  const escape = (label: string) => label.replaceAll("&", "&&");
  return (["claude-code", "codex"] as const).flatMap(vendor => {
    const entries = logins.filter(item => item.vendor === vendor);
    if (!entries.length && !defaults[vendor]) return [];
    const name = vendor === "codex" ? "Codex" : "Claude Code";
    const active = entries.find(item => item.id === defaults[vendor]);
    const label = active ? escape(active.label) : defaults[vendor] ? (zh ? "不可用" : "Unavailable") : follow;
    return [{
      label: name + " · " + label,
      submenu: [
        { label: follow, type: "radio" as const, checked: !defaults[vendor], click: () => select(vendor, null, revision) },
        ...entries.map(({ id, label }) => ({
          label: escape(label), type: "radio" as const, checked: id === defaults[vendor], click: () => select(vendor, id, revision)
        }))
      ]
    }];
  });
}
