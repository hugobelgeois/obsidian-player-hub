import type { HubApi } from "../scripts/api";

/** Kit scripts run with `hub`, the plugin's API (src/scripts/api.ts). */
declare global {
  const hub: HubApi;
}
export {};
