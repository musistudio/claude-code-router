import type { UsageStatsRange } from "@miwu/core/contracts/app";

export type TrayUsageRevision = {
  range: UsageStatsRange;
  provider?: string;
  revision?: string;
};

export async function readTrayUsage(
  miwu: Pick<NonNullable<Window["miwu"]>, "getUsageStats" | "pollUsageStats">,
  range: UsageStatsRange,
  provider: string | undefined,
  previous?: TrayUsageRevision
) {
  const filter = provider ? { provider } : { includeProxy: true };
  const revision = previous?.range === range && previous.provider === provider ? previous.revision : undefined;
  if (miwu.pollUsageStats) {
    const result = await miwu.pollUsageStats(range, filter, revision);
    if (result.snapshot || (revision && revision === result.revision)) {
      return { snapshot: result.snapshot, generatedAt: result.generatedAt, cursor: { range, provider, revision: result.revision } };
    }
  }
  const snapshot = await miwu.getUsageStats(range, filter);
  return { snapshot, generatedAt: snapshot.generatedAt, cursor: { range, provider, revision: undefined } };
}
