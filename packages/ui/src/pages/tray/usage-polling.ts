import type { UsageStatsRange } from "@ccr/core/contracts/app";

export type TrayUsageRevision = {
  range: UsageStatsRange;
  provider?: string;
  revision?: string;
};

export async function readTrayUsage(
  ccr: Pick<NonNullable<Window["ccr"]>, "getUsageStats" | "pollUsageStats">,
  range: UsageStatsRange,
  provider: string | undefined,
  previous?: TrayUsageRevision
) {
  const filter = provider ? { provider } : { includeProxy: true };
  const revision = previous?.range === range && previous.provider === provider ? previous.revision : undefined;
  if (ccr.pollUsageStats) {
    const result = await ccr.pollUsageStats(range, filter, revision);
    if (result.snapshot || (revision && revision === result.revision)) {
      return { snapshot: result.snapshot, generatedAt: result.generatedAt, cursor: { range, provider, revision: result.revision } };
    }
  }
  const snapshot = await ccr.getUsageStats(range, filter);
  return { snapshot, generatedAt: snapshot.generatedAt, cursor: { range, provider, revision: undefined } };
}
