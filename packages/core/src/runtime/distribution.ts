/** Optional compile-time settings for applications embedding the miwu runtime. */
export type RuntimeDistribution = {
  name: string;
  storageName: string;
  cliCommand: string;
  bundleCliTools?: boolean;
  devTools?: boolean;
};

declare const __CCR_DISTRIBUTION__: RuntimeDistribution | undefined;
export const distribution = typeof __CCR_DISTRIBUTION__ === "undefined" ? undefined : __CCR_DISTRIBUTION__;
