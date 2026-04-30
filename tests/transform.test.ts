import { describe, expect, it } from "vitest";
import { transform } from "./helpers.ts";

const norm = (s: string) => s.replaceAll(/\s+/g, " ").trim();

describe("basic transform", () => {
  it("moves a non-static arrow field to a prototype method and binds in constructor", () => {
    const code = `
      class Foo {
        bar = () => this.x;
        x = 1;
      }
    `;
    const out = transform(code);
    expect(out).toContain("bar()");
    expect(out).toContain("this.bar = this.bar.bind(this)");
    expect(norm(out)).not.toMatch(/bar\s*=\s*\(\s*\)\s*=>/);
  });

  it("synthesizes a constructor when none exists", () => {
    const code = `class Foo { bar = () => 1; }`;
    const out = transform(code);
    expect(out).toMatch(/constructor\s*\(\s*\)/);
    expect(out).toContain("this.bar = this.bar.bind(this)");
  });

  it("synthesizes a (...args) => super(...args) constructor for derived classes", () => {
    const code = `class Foo extends Base { bar = () => 1; }`;
    const out = transform(code);
    expect(out).toMatch(/constructor\s*\(\s*\.\.\.args\s*\)/);
    expect(out).toMatch(/super\s*\(\s*\.\.\.args\s*\)/);
  });

  it("inserts the bind right after the existing super() call in derived classes", () => {
    const code = `
      class Foo extends Base {
        bar = () => 1;
        constructor(a) {
          super(a);
          this.a = a;
        }
      }
    `;
    const out = transform(code);
    const superIdx = out.indexOf("super(a)");
    const bindIdx = out.indexOf("this.bar = this.bar.bind(this)");
    const setIdx = out.indexOf("this.a = a");
    expect(superIdx).toBeGreaterThan(-1);
    expect(bindIdx).toBeGreaterThan(superIdx);
    expect(setIdx).toBeGreaterThan(bindIdx);
  });

  it("inserts the bind at the very start of a base-class constructor", () => {
    const code = `
      class Foo {
        bar = () => 1;
        constructor() {
          this.x = 2;
        }
      }
    `;
    const out = transform(code);
    const bindIdx = out.indexOf("this.bar = this.bar.bind(this)");
    const setIdx = out.indexOf("this.x = 2");
    expect(bindIdx).toBeLessThan(setIdx);
  });

  it("handles multiple arrow fields in declaration order", () => {
    const code = `
      class Foo {
        a = () => 'a';
        b = () => 'b';
        c = () => 'c';
      }
    `;
    const out = transform(code);
    const aIdx = out.indexOf("this.a = this.a.bind");
    const bIdx = out.indexOf("this.b = this.b.bind");
    const cIdx = out.indexOf("this.c = this.c.bind");
    expect(aIdx).toBeGreaterThan(-1);
    expect(bIdx).toBeGreaterThan(aIdx);
    expect(cIdx).toBeGreaterThan(bIdx);
  });

  it("preserves async arrows as async methods", () => {
    const code = `class Foo { bar = async () => 1; }`;
    const out = transform(code);
    expect(out).toMatch(/async\s+bar\s*\(/);
  });

  it("expands expression-bodied arrows into a return statement", () => {
    const code = `class Foo { bar = () => 1 + 2; }`;
    const out = transform(code);
    expect(out).toMatch(/bar\s*\(\s*\)\s*\{\s*return\s+1\s*\+\s*2/);
  });

  it("preserves block-bodied arrows verbatim", () => {
    const code = `class Foo { bar = () => { const x = 1; return x; }; }`;
    const out = transform(code);
    expect(out).toContain("const x = 1");
    expect(norm(out)).toMatch(/bar\s*\(\s*\)\s*\{\s*const x = 1; return x;\s*\}/);
  });

  it("preserves arrow parameter destructuring and defaults", () => {
    const code = `class Foo { bar = ({ a, b = 2 } = {}) => a + b; }`;
    const out = transform(code);
    expect(norm(out)).toMatch(/bar\s*\(\s*\{\s*a\s*,\s*b\s*=\s*2\s*\}\s*=\s*\{\s*\}\s*\)/);
  });
});

describe("bounded marker on prototype methods", () => {
  it("appends a static block that stamps each transformed method with the bounded marker", () => {
    const code = `class Foo { bar = () => 1; baz = () => 2; }`;
    const out = transform(code);
    expect(out).toMatch(/static\s*\{/);
    expect(out).toContain('Symbol.for("class-arrow-methods-loosening.bounded")');
    expect(out).toMatch(/Object\.defineProperty\(\s*this\.prototype\.bar\s*,/);
    expect(out).toMatch(/Object\.defineProperty\(\s*this\.prototype\.baz\s*,/);
    // Marker descriptor is non-enumerable (we don't set enumerable: true).
    expect(out).not.toMatch(/enumerable\s*:\s*true/);
  });

  it("uses computed access for string-literal keys in the marker block", () => {
    const code = `class Foo { 'weird-name' = () => 1; }`;
    const out = transform(code);
    expect(out).toMatch(/Object\.defineProperty\(\s*this\.prototype\['weird-name'\]\s*,/);
  });

  it("does not emit a static marker block when the class has no transformable fields", () => {
    const code = `class Foo { bar() { return 1; } }`;
    const out = transform(code);
    expect(out).not.toContain("class-arrow-methods-loosening.bounded");
    expect(out).not.toMatch(/static\s*\{/);
  });
});

describe("skipped (unaffected) cases", () => {
  it("leaves static arrow fields alone", () => {
    const code = `class Foo { static bar = () => 1; }`;
    const out = transform(code);
    expect(out).toMatch(/static\s+bar\s*=\s*\(\s*\)\s*=>/);
    expect(out).not.toContain("this.bar.bind");
  });

  it("leaves computed-key fields alone", () => {
    const code = `
      const KEY = 'bar';
      class Foo { [KEY] = () => 1; }
    `;
    const out = transform(code);
    expect(out).toMatch(/\[KEY\]\s*=\s*\(\s*\)\s*=>/);
    expect(out).not.toMatch(/\.bind\s*\(\s*this\s*\)/);
  });

  it("leaves private-name fields alone", () => {
    const code = `class Foo { #bar = () => 1; }`;
    const out = transform(code);
    expect(out).toContain("#bar = () =>");
    expect(out).not.toMatch(/this\.#bar\.bind/);
  });

  it("leaves non-arrow values alone", () => {
    const code = `class Foo { bar = function() { return 1; }; baz = 2; }`;
    const out = transform(code);
    expect(out).toContain("function");
    expect(out).not.toContain(".bind(this)");
  });

  it("leaves regular methods alone", () => {
    const code = `class Foo { bar() { return 1; } }`;
    const out = transform(code);
    expect(out).not.toContain(".bind(this)");
  });

  it("does not synthesize a constructor when the class has no transformable fields", () => {
    const code = `class Foo { bar() { return 1; } }`;
    const out = transform(code);
    expect(out).not.toMatch(/constructor\s*\(/);
  });
});

describe("TypeScript syntax support", () => {
  it("handles type annotation on the field (drops it)", () => {
    const code = `class Foo { bar: (n: number) => number = (n) => n + 1; }`;
    const out = transform(code);
    expect(out).toContain("bar(n)");
    expect(out).toContain("this.bar = this.bar.bind(this)");
  });

  it("preserves generic type parameters from arrow into method", () => {
    const code = `class Foo { id = <T>(x: T): T => x; }`;
    const out = transform(code);
    // After preset-typescript stripping, generics are gone but the method
    // should still be present and the bind statement emitted.
    expect(out).toContain("id(x)");
    expect(out).toContain("this.id = this.id.bind(this)");
  });

  it("handles TS access modifiers without breaking", () => {
    const code = `class Foo { public bar = () => 1; private baz = () => 2; }`;
    const out = transform(code);
    expect(out).toContain("this.bar = this.bar.bind(this)");
    expect(out).toContain("this.baz = this.baz.bind(this)");
  });
});

describe("decorator preservation", () => {
  it("moves decorators from the field onto the new method (TC39 stage 3)", () => {
    const code = `
      const dec = (m) => m;
      class Foo {
        @dec
        bar = () => 1;
      }
    `;
    const out = transform(code, { decorators: true });
    // decorator must precede bar() method, not bar field
    expect(out).toMatch(/@dec[\s\S]*bar\s*\(\s*\)\s*\{/);
    expect(out).toContain("this.bar = this.bar.bind(this)");
  });

  it("preserves multiple decorators in order", () => {
    const code = `
      const a = m => m, b = m => m;
      class Foo {
        @a
        @b
        bar = () => 1;
      }
    `;
    const out = transform(code, { decorators: true });
    expect(out).toMatch(/@a[\s\S]*@b[\s\S]*bar\s*\(/);
  });
});

describe("idempotence and class expressions", () => {
  it("transforms class expressions", () => {
    const code = `const C = class { bar = () => 1; };`;
    const out = transform(code);
    expect(out).toContain("this.bar = this.bar.bind(this)");
    expect(out).toContain("bar()");
  });

  it("does not re-transform a class on a second pass", () => {
    const code = `class Foo { bar = () => 1; }`;
    const once = transform(code);
    // Run again on the output: should be a no-op.
    const twice = transform(once);
    expect(twice).toEqual(once);
  });

  it("only touches the outer class when classes are nested in arrow bodies", () => {
    const code = `
      class Outer {
        make = () => class Inner { method() { return 1; } };
      }
    `;
    const out = transform(code);
    // Outer.make is the only thing we should bind.
    expect(out.match(/this\.make\.bind\(this\)/g) ?? []).toHaveLength(1);
    expect(out).toContain("class Inner");
    // We must NOT have introduced a constructor on the Inner class because
    // it has no arrow class fields.
    const innerStart = out.indexOf("class Inner");
    const after = out.slice(innerStart);
    expect(after).not.toMatch(/constructor\s*\(/);
  });
});
