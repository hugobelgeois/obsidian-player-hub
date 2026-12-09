import esbuild from "esbuild";
import process from "process";
import { builtinModules } from "node:module";
import sveltePlugin from "esbuild-svelte";
import path from "node:path";
import fs from "node:fs/promises";
import { kitToJs } from "./kit-transpile.mjs";

const prod = process.argv[2] === "production";

/** Builds the phone app (Svelte) in memory and exposes it to the plugin as `virtual:webapp`. */
const webappPlugin = {
  name: "webapp",
  setup(build) {
    build.onResolve({ filter: /^virtual:webapp$/ }, () => ({ path: "webapp", namespace: "webapp" }));
    build.onLoad({ filter: /.*/, namespace: "webapp" }, async () => {
      const result = await esbuild.build({
        entryPoints: ["src/web/main.ts"],
        bundle: true,
        write: false,
        format: "iife",
        target: "es2020",
        minify: prod,
        outdir: "web-dist",
        metafile: true,
        conditions: ["svelte", "browser"],
        mainFields: ["svelte", "browser", "module", "main"],
        plugins: [sveltePlugin({ compilerOptions: { css: "injected" } })],
        logLevel: "warning",
      });
      const js = result.outputFiles.find((f) => f.path.endsWith(".js"))?.text ?? "";
      const css = result.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
      return {
        contents: `export const WEB_JS = ${JSON.stringify(js)}; export const WEB_CSS = ${JSON.stringify(css)};`,
        loader: "js",
        watchFiles: Object.keys(result.metafile.inputs).map((p) => path.resolve(p)),
      };
    });
  },
};

/** `import x from "./file.js?raw"`: the file's text, as a string (as Vite does for the tests). */
const rawPlugin = {
  name: "raw",
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, (args) => ({ path: path.resolve(args.resolveDir, args.path.replace(/\?raw$/, "")), namespace: "raw" }));
    build.onLoad({ filter: /.*/, namespace: "raw" }, async (args) => ({ contents: await fs.readFile(args.path, "utf8"), loader: "text", watchFiles: [args.path] }));
  },
};

/** `import x from "./kit/lib/money.ts?script"`: a kit script as the editable JavaScript the plugin ships. */
const scriptPlugin = {
  name: "script",
  setup(build) {
    build.onResolve({ filter: /\?script$/ }, (args) => ({ path: path.resolve(args.resolveDir, args.path.replace(/\?script$/, "")), namespace: "script" }));
    build.onLoad({ filter: /.*/, namespace: "script" }, async (args) => ({
      contents: kitToJs(await fs.readFile(args.path, "utf8"), path.basename(args.path)),
      loader: "text",
      watchFiles: [args.path],
    }));
  },
};

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", ...builtinModules],
  format: "cjs",
  target: "es2022",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  platform: "browser",
  plugins: [webappPlugin, rawPlugin, scriptPlugin],
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
