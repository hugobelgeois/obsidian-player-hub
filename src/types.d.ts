declare module "virtual:webapp" {
  export const WEB_JS: string;
  export const WEB_CSS: string;
}

declare module "*.svelte" {
  import type { Component } from "svelte";
  const component: Component<Record<string, unknown>>;
  export default component;
}
