import { describe, expect, it } from "vitest";
import { compileAndEval } from "./helpers.ts";

describe("runtime semantics: prototype + binding", () => {
  it("puts the method on the prototype", () => {
    interface FooProto {
      bar: () => number;
    }
    const Ctor = compileAndEval<{ new (): FooProto; prototype: FooProto }>(
      `class Foo { bar = () => 1; } var __out = Foo;`,
      "__out",
    );
    expect(typeof Ctor.prototype.bar).toBe("function");
  });

  it("binds the method to the instance by default (this preserved)", () => {
    interface FooBound {
      x: number;
      bar: () => number;
    }
    const Ctor = compileAndEval<{ new (): FooBound }>(
      `class Foo { x = 42; bar = () => this.x; } var __out = Foo;`,
      "__out",
    );
    const inst = new Ctor();
    const detached = inst.bar;
    expect(detached()).toBe(42);
  });

  it("lets .bind on the prototype method retarget `this`", () => {
    const Ctor = compileAndEval<{
      new (): { x: number; getX: () => number };
      prototype: { getX: () => number };
    }>(`class Foo { x = 1; getX = () => this.x; } var __out = Foo;`, "__out");
    const proto = Ctor.prototype;
    const rebound = proto.getX.bind({ x: 999 });
    expect(rebound()).toBe(999);

    // Default instance still bound to itself.
    const inst = new Ctor();
    expect(inst.getX()).toBe(1);
  });

  it("Object.create(Foo.prototype) gets the unbound method (uses ad-hoc this)", () => {
    const Ctor = compileAndEval<{
      new (): { tag: string; getTag: () => string };
      prototype: { getTag: () => string };
    }>(`class Foo { tag = 'instance'; getTag = () => this.tag; } var __out = Foo;`, "__out");
    const constructorless = Object.create(Ctor.prototype) as { getTag: () => string };
    Object.assign(constructorless, { tag: "created" });
    expect(constructorless.getTag()).toBe("created");
  });

  it("preserves async semantics", async () => {
    interface FooAsync {
      x: number;
      bar: () => Promise<number>;
    }
    const Ctor = compileAndEval<{ new (): FooAsync }>(
      `class Foo { x = 7; bar = async () => this.x; } var __out = Foo;`,
      "__out",
    );
    const inst = new Ctor();
    await expect(inst.bar()).resolves.toBe(7);
    const detached = inst.bar;
    await expect(detached()).resolves.toBe(7);
  });

  it("arrow with rest params + spread receives args correctly", () => {
    interface FooSum {
      sum: (...n: number[]) => number;
    }
    const Ctor = compileAndEval<{ new (): FooSum }>(
      `class Foo { sum = (...n) => n.reduce((a,b)=>a+b, 0); } var __out = Foo;`,
      "__out",
    );
    const inst = new Ctor();
    expect(inst.sum(1, 2, 3, 4)).toBe(10);
    const detached = inst.sum;
    expect(detached(5, 5)).toBe(10);
  });

  it("derived class: super() is called and this binding still works", () => {
    interface BarShape {
      tag: string;
      getTag: () => string;
    }
    const Ctor = compileAndEval<{ new (): BarShape }>(
      `
        class Base { constructor() { this.tag = 'base'; } }
        class Bar extends Base { getTag = () => this.tag; }
        var __out = Bar;
      `,
      "__out",
    );
    const inst = new Ctor();
    expect(inst.tag).toBe("base");
    expect(inst.getTag()).toBe("base");
    const detached = inst.getTag;
    expect(detached()).toBe("base");
  });

  it("derived class with explicit constructor: bind is after super, before user code", () => {
    const Ctor = compileAndEval<{ new (n: number): { val: number; get: () => number } }>(
      `
        class Base { constructor(n) { this.val = n; } }
        class Sub extends Base {
          get = () => this.val * 10;
          constructor(n) {
            super(n);
            this.val = this.val + 1;
          }
        }
        var __out = Sub;
      `,
      "__out",
    );
    const inst = new Ctor(2);
    // val: 2 -> base sets it -> +1 in subclass -> 3 -> *10 via getter -> 30
    expect(inst.val).toBe(3);
    expect(inst.get()).toBe(30);
    const detached = inst.get;
    expect(detached()).toBe(30);
  });

  it("multiple instances each get their own bound copy (no aliasing)", () => {
    const Ctor = compileAndEval<{ new (n: number): { n: number; get: () => number } }>(
      `class C { constructor(n) { this.n = n; } get = () => this.n; } var __out = C;`,
      "__out",
    );
    const a = new Ctor(1);
    const b = new Ctor(2);
    expect(a.get).not.toBe(b.get);
    expect(a.get()).toBe(1);
    expect(b.get()).toBe(2);
    const detachedA = a.get;
    const detachedB = b.get;
    expect(detachedA()).toBe(1);
    expect(detachedB()).toBe(2);
  });

  it("instances see their bound method as an own property (introspection)", () => {
    const Ctor = compileAndEval<{ new (): { bar: () => number } }>(
      `class Foo { bar = () => 1; } var __out = Foo;`,
      "__out",
    );
    const inst = new Ctor();
    expect(Object.hasOwn(inst as object, "bar")).toBe(true);
  });

  it("methods on the prototype use dynamic `this` (call/apply)", () => {
    const Ctor = compileAndEval<{
      new (): unknown;
      prototype: { greet: (this: { name: string }) => string };
    }>(`class P { name = 'self'; greet = () => 'hi ' + this.name; } var __out = P;`, "__out");
    expect(Ctor.prototype.greet.call({ name: "alice" })).toBe("hi alice");
    expect(Ctor.prototype.greet.apply({ name: "bob" }, [])).toBe("hi bob");
  });

  it("static arrow methods stay static and unbound", () => {
    const Ctor = compileAndEval<{ make: () => string; new (): unknown }>(
      `class C { static make = () => 'static-call'; } var __out = C;`,
      "__out",
    );
    expect(Ctor.make()).toBe("static-call");
  });

  it("returns a method that supports prototype .toString() inspection", () => {
    const Ctor = compileAndEval<{ prototype: { foo: () => unknown }; new (): unknown }>(
      `class C { foo = () => 1; } var __out = C;`,
      "__out",
    );
    const src = Function.prototype.toString.call(Ctor.prototype.foo);
    expect(src).toMatch(/foo\s*\(/);
  });
});

describe("runtime semantics: bounded marker", () => {
  it("stamps the prototype method with a non-enumerable Symbol.for marker", () => {
    const Ctor = compileAndEval<{ prototype: Record<string | symbol, unknown>; new (): unknown }>(
      `class Foo { bar = () => 1; baz = () => 2; } var __out = Foo;`,
      "__out",
    );
    const marker = Symbol.for("class-arrow-methods-loosening.bounded");
    const bar = Ctor.prototype["bar"] as (...a: unknown[]) => unknown;
    const baz = Ctor.prototype["baz"] as (...a: unknown[]) => unknown;
    expect((bar as unknown as Record<symbol, unknown>)[marker]).toBe(true);
    expect((baz as unknown as Record<symbol, unknown>)[marker]).toBe(true);

    const desc = Object.getOwnPropertyDescriptor(bar, marker);
    expect(desc).toBeDefined();
    expect(desc?.enumerable).toBe(false);
    expect(desc?.configurable).toBe(true);
    expect(desc?.writable).toBe(true);

    // Untransformed methods (regular methods, static arrows) must NOT carry the marker.
    const Plain = compileAndEval<{ prototype: Record<string | symbol, unknown>; new (): unknown }>(
      `class P { bar() { return 1; } } var __out = P;`,
      "__out",
    );
    expect((Plain.prototype["bar"] as unknown as Record<symbol, unknown>)[marker]).toBeUndefined();
  });
});

describe("runtime semantics: ordering relative to other field initializers", () => {
  it("field initializers that reference the arrow method via this still resolve via prototype", () => {
    // y is initialized BEFORE the constructor body runs, so this.bar resolves
    // via the prototype (since the bind has not yet run). That's still the
    // right value, because dynamic-this on the prototype call gives this.x = 1.
    const Ctor = compileAndEval<{ new (): { x: number; y: number; bar: () => number } }>(
      `class C { x = 1; bar = () => this.x; y = this.bar(); } var __out = C;`,
      "__out",
    );
    const inst = new Ctor();
    expect(inst.x).toBe(1);
    expect(inst.y).toBe(1);
    expect(inst.bar()).toBe(1);
  });
});
