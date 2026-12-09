import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { kitToJs } from "./kit-transpile.mjs";

const PREFIX = "\0script:";

/** `?script` imports: a kit script as the JavaScript the plugin ships (as esbuild.config.mjs does). */
const scriptPlugin = {
  name: "kit-script",
  enforce: "pre" as const,
  resolveId(id: string, importer?: string) {
    if (!id.endsWith("?script")) return null;
    return PREFIX + path.resolve(path.dirname(importer ?? ""), id.slice(0, -"?script".length));
  },
  load(id: string) {
    if (!id.startsWith(PREFIX)) return null;
    const file = id.slice(PREFIX.length);
    return `export default ${JSON.stringify(kitToJs(fs.readFileSync(file, "utf8"), path.basename(file)))};`;
  },
};

const RAW = "\0raw:";

/** `?raw` imports: the file's text, whatever it is (Vite's own leaves .css empty in tests). */
const rawPlugin = {
  name: "raw-text",
  enforce: "pre" as const,
  resolveId(id: string, importer?: string) {
    if (!id.endsWith("?raw")) return null;
    // Not ending in .css: Vite's CSS plugin would make it empty.
    return RAW + path.resolve(path.dirname(importer ?? ""), id.slice(0, -"?raw".length)) + "#text";
  },
  load(id: string) {
    if (!id.startsWith(RAW)) return null;
    return `export default ${JSON.stringify(fs.readFileSync(id.slice(RAW.length, -"#text".length), "utf8"))};`;
  },
};

export default defineConfig({
  plugins: [scriptPlugin, rawPlugin],
  resolve: { alias: { obsidian: fileURLToPath(new URL("./tests/mocks/obsidian.ts", import.meta.url)) } },
  test: { include: ["tests/**/*.test.ts"] },
});
