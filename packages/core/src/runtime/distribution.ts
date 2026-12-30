/** Optional compile-time settings for applications embedding the miwu runtime. */
export type RuntimeDistribution = {
  name: string;
  storageName: string;
  cliCommand: string;
  bundleCliTools?: boolean;
  devTools?: boolean;
};

declare const __MIWU_DISTRIBUTION__: RuntimeDistribution | undefined;
export const distribution = typeof __MIWU_DISTRIBUTION__ === "undefined" ? undefined : __MIWU_DISTRIBUTION__;
export const desktopCliCommandName = distribution?.cliCommand ?? "miwu-app";
