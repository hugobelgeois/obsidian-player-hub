import { describe, expect, it } from "vitest";
import { parseLooseYaml } from "../src/vault/yaml";

describe("parseLooseYaml", () => {
  it("reads a lone dash in a flow list as text", () => {
    expect(parseLooseYaml("gem: [Simple, -, -, Air]\nb: [1, -]")).toEqual({ gem: ["Simple", "-", "-", "Air"], b: [1, "-"] });
  });
  it("reads a value starting with a wiki link as text", () => {
    expect(parseLooseYaml("name: A\nresistances:\n  - name: R\n    desc: [[Conditions]], Feu\ngem: [x, -]")).toEqual({
      name: "A",
      resistances: [{ name: "R", desc: "[[Conditions]], Feu" }],
      gem: ["x", "-"],
    });
  });
  it("keeps negative numbers and gives undefined for broken YAML", () => {
    expect(parseLooseYaml("gem: [-4, 8]")).toEqual({ gem: [-4, 8] });
    expect(parseLooseYaml("a: [b")).toBeUndefined();
  });
});
