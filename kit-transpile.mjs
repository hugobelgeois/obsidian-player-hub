/**
 * Turns a kit script written in TypeScript (src/kit/lib, actions, blocks) into the JavaScript the
 * plugin ships as an editable starter: types stripped, comments kept, ES imports/exports turned into
 * `require("name")` and `exports` (a module is named by its file name: "./money" -> "money").
 * Used by esbuild (`import code from "./x.ts?script"`) and by the tests (vitest.config.ts).
 */
import ts from "typescript";

const moduleName = (spec) => spec.split("/").pop().replace(/\.(ts|js)$/, "");

export function kitToJs(source, fileName = "script.ts") {
  let out = ts.transpileModule(source, {
    fileName,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, removeComments: false, isolatedModules: true },
  }).outputText;
  const names = [];
  out = out.replace(/^import\s+\*\s+as\s+(\w+)\s+from\s+["']([^"']+)["'];?[ \t]*$/gm, (_m, name, spec) => `const ${name} = require("${moduleName(spec)}");`);
  out = out.replace(/^import\s+\{([^}]*)\}\s+from\s+["']([^"']+)["'];?[ \t]*$/gm, (_m, list, spec) => {
    const parts = list
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => s.replace(/^(\w+)\s+as\s+(\w+)$/, "$1: $2"));
    return parts.length ? `const { ${parts.join(", ")} } = require("${moduleName(spec)}");` : "";
  });
  out = out.replace(/^export\s+((?:async\s+)?function\*?|class|const|let|var)\s+(\w+)/gm, (_m, kw, name) => {
    names.push(name);
    return `${kw} ${name}`;
  });
  out = out.replace(/^export\s*\{([^}]*)\};?[ \t]*$/gm, (_m, list) => {
    for (const s of list.split(",").map((x) => x.trim()).filter(Boolean)) names.push(s);
    return "";
  });
  const left = /^\s*(import|export)\b.*$/m.exec(out);
  if (left) throw new Error(`${fileName}: unsupported module syntax for a kit script: ${left[0].trim()}`);
  out = out.replace(/\n{3,}/g, "\n\n").trim() + "\n";
  if (names.length) out += `\nObject.assign(exports, { ${[...new Set(names)].join(", ")} });\n`;
  return out;
}
