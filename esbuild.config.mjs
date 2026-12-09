import esbuild from "esbuild";
import process from "process";
import { builtinModules } from "node:module";
import sveltePlugin from "esbuild-svelte";
import path from "node:path";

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
  plugins: [webappPlugin],
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
