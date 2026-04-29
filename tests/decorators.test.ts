import { describe, expect, it } from "vitest";
import { compileAndEval } from "./helpers.ts";

/**
 * TC39 stage 3 method decorators get the function as their first argument.
 * After our transform, what was a *field* decorator becomes a *method*
 * decorator — these tests verify that round-trips correctly.
 */
describe("TC39 stage 3 method decorators on transformed arrow methods", () => {
  it("decorator runs as a method decorator and can wrap the function", () => {
    const code = `
      const calls = [];
      const wrap = (fn, ctx) => {
        calls.push(ctx.kind + ':' + ctx.name);
        return function (...args) {
          calls.push('before:' + ctx.name);
          const r = fn.apply(this, args);
          calls.push('after:' + ctx.name);
          return r;
        };
      };
      class C {
        @wrap
        bar = () => this.n;
        constructor(n) { this.n = n; }
      }
      var __out = { Klass: C, calls };
    `;
    const out = compileAndEval<{
      Klass: { new (n: number): { bar: () => number } };
      calls: string[];
    }>(code, "__out", { decoratorsTransform: "2023-05" });

    const inst = new out.Klass(3);
    expect(inst.bar()).toBe(3);
    // The decorator was invoked once (at class-definition time) with kind 'method'.
    expect(out.calls[0]).toBe("method:bar");
    // The wrapping ran around the actual call.
    expect(out.calls).toContain("before:bar");
    expect(out.calls).toContain("after:bar");
  });

  it("detached call still invokes the wrapped function with `this` bound to the instance", () => {
    const code = `
      let captured = null;
      const grab = (fn, _ctx) => function (...args) {
        captured = this;
        return fn.apply(this, args);
      };
      class C {
        @grab
        getX = () => this.x;
        x = 7;
      }
      var __out = { Klass: C, getCaptured: () => captured };
    `;
    const out = compileAndEval<{
      Klass: { new (): { getX: () => number; x: number } };
      getCaptured: () => unknown;
    }>(code, "__out", { decoratorsTransform: "2023-05" });

    const inst = new out.Klass();
    const fn = inst.getX;
    expect(fn()).toBe(7);
    expect(out.getCaptured()).toBe(inst);
  });

  it("decorators applied in order: closest-to-method runs innermost", () => {
    const code = `
      const log = [];
      const tag = (label) => (fn, _ctx) => {
        log.push('apply:' + label);
        return function (...args) { log.push('call:' + label); return fn.apply(this, args); };
      };
      class C {
        @tag('outer')
        @tag('inner')
        bar = () => 1;
      }
      var __out = { Klass: C, log };
    `;
    const out = compileAndEval<{
      Klass: { new (): { bar: () => number } };
      log: string[];
    }>(code, "__out", { decoratorsTransform: "2023-05" });

    new out.Klass().bar();
    // application order: bottom-up (inner applied first), call order: top-down (outer wraps inner)
    expect(out.log).toEqual(["apply:inner", "apply:outer", "call:outer", "call:inner"]);
  });
});
