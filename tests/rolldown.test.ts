import { describe, expect, it } from "vitest";
import { classArrowMethodsLoosening } from "../src/rolldown.ts";

type TransformReturn = { code: string; map: unknown } | null;

async function callTransform(
  plugin: ReturnType<typeof classArrowMethodsLoosening>,
  code: string,
  id: string,
): Promise<TransformReturn> {
  const result = await plugin.transform.call(undefined, code, id);
  return result as TransformReturn;
}

describe("rolldown plugin", () => {
  it("transforms a .ts file", async () => {
    const plugin = classArrowMethodsLoosening();
    const out = await callTransform(plugin, `class Foo { bar = (): number => 1 }`, "src/foo.ts");
    expect(out).not.toBeNull();
    expect(out!.code).toContain("this.bar = this.bar.bind(this)");
    expect(out!.code).toContain("bar()");
  });

  it("transforms a .tsx file", async () => {
    const plugin = classArrowMethodsLoosening();
    const out = await callTransform(plugin, `class Foo { bar = () => 1 }`, "src/foo.tsx");
    expect(out).not.toBeNull();
    expect(out!.code).toContain("this.bar = this.bar.bind(this)");
  });

  it("transforms a .js file", async () => {
    const plugin = classArrowMethodsLoosening();
    const out = await callTransform(plugin, `class Foo { bar = () => 1 }`, "src/foo.js");
    expect(out).not.toBeNull();
    expect(out!.code).toContain("this.bar = this.bar.bind(this)");
  });

  it("skips node_modules by default", async () => {
    const plugin = classArrowMethodsLoosening();
    const out = await callTransform(plugin, `class Foo { bar = () => 1 }`, "node_modules/x/foo.js");
    expect(out).toBeNull();
  });

  it("skips files that have no arrow-field hint without going through Babel", async () => {
    const plugin = classArrowMethodsLoosening();
    const out = await callTransform(plugin, `export const x = 1;`, "src/plain.ts");
    expect(out).toBeNull();
  });

  it("strips Vite query suffix when matching id", async () => {
    const plugin = classArrowMethodsLoosening();
    const out = await callTransform(
      plugin,
      `class Foo { bar = () => 1 }`,
      "src/foo.ts?vue&type=script",
    );
    expect(out).not.toBeNull();
    expect(out!.code).toContain("this.bar = this.bar.bind(this)");
  });

  it("emits a sourcemap", async () => {
    const plugin = classArrowMethodsLoosening();
    const out = await callTransform(plugin, `class Foo {\n  bar = () => 1;\n}`, "src/foo.ts");
    expect(out!.map).not.toBeNull();
  });

  it("runs decorator transform out-of-the-box (no @ in output)", async () => {
    const plugin = classArrowMethodsLoosening();
    const out = await callTransform(
      plugin,
      `
        const dec = (m, _ctx) => m;
        class Foo {
          @dec
          bar = () => 1;
        }
      `,
      "src/foo.ts",
    );
    expect(out).not.toBeNull();
    expect(out!.code).not.toMatch(/@dec\b/);
    expect(out!.code).toContain("this.bar = this.bar.bind(this)");
  });

  it("respects transformDecorators: false (leaves @ in source, just adds syntax support)", async () => {
    const plugin = classArrowMethodsLoosening({ transformDecorators: false });
    const out = await callTransform(
      plugin,
      `
        const dec = (m) => m;
        class Foo {
          @dec
          bar = () => 1;
        }
      `,
      "src/foo.ts",
    );
    expect(out).not.toBeNull();
    expect(out!.code).toMatch(/@dec/);
  });
});
