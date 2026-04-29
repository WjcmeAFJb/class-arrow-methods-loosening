import { describe, expect, it } from "vitest";
import { isAction, isObservableProp, observable, action, computed, autorun } from "mobx";
import { compileAndEval } from "./helpers.ts";

/**
 * Round-trip MobX TC39 decorators through our transform. The user-facing
 * source uses `@action arrow = () => {}` (the ergonomic form). After our
 * plugin runs that becomes `@action arrow() {}` plus a constructor bind —
 * which is exactly the shape MobX's modern decorator API expects.
 *
 * NOTE: MobX's `@observable` decorator requires the `accessor` keyword in
 * stage 3; that's an *accessor* declaration, not a class field, and is not
 * touched by our plugin. We test that path explicitly to make sure we
 * don't trip on it.
 */
describe("MobX integration with TC39 decorators", () => {
  it("@action on an arrow field: action wraps the prototype method, transactional semantics survive detachment", () => {
    const harness = compileAndEval<{
      inst: { count: number; inc: () => void };
      proto: { inc: unknown };
    }>(
      `
        class Counter {
          @observable accessor count = 0;
          @action inc = () => { this.count++; };
        }
        var __out = { inst: new Counter(), proto: Counter.prototype };
      `,
      "__out",
      { decoratorsTransform: "2023-05" },
    );

    expect(harness.inst.count).toBe(0);
    // The action marker lives on the prototype. The instance property is the
    // result of `proto.inc.bind(this)` — a Bound exotic — which by spec
    // does not carry over arbitrary properties (incl. MobX's action tag).
    // Transactionality is preserved at call-time because the bound function
    // delegates back through the wrapped @action.
    expect(isAction(harness.proto.inc)).toBe(true);

    harness.inst.inc();
    expect(harness.inst.count).toBe(1);

    // Detach and call — must still update the right instance.
    const detached = harness.inst.inc;
    detached();
    detached();
    expect(harness.inst.count).toBe(3);
  });

  it("autorun observes mutations performed via a detached @action arrow method", () => {
    const harness = compileAndEval<{
      store: { value: number; bump: () => void };
      seen: number[];
    }>(
      `
        const seen = [];
        class Store {
          @observable accessor value = 10;
          @action bump = () => { this.value += 1; };
        }
        const store = new Store();
        var __out = { store, seen };
      `,
      "__out",
      { decoratorsTransform: "2023-05" },
    );

    const dispose = autorun(() => {
      harness.seen.push(harness.store.value);
    });
    const detachedBump = harness.store.bump;
    detachedBump();
    detachedBump();
    dispose();
    expect(harness.seen).toEqual([10, 11, 12]);
  });

  it("@computed and observable fields coexist with our transformed arrow methods", () => {
    const harness = compileAndEval<{
      Cls: new () => { items: number[]; total: number; addOne: () => void };
    }>(
      `
        class Cart {
          @observable accessor items = [];
          @computed get total() { return this.items.length; }
          @action addOne = () => { this.items.push(1); };
        }
        var __out = { Cls: Cart };
      `,
      "__out",
      { decoratorsTransform: "2023-05" },
    );
    const cart = new harness.Cls();
    expect(cart.total).toBe(0);
    cart.addOne();
    cart.addOne();
    expect(cart.total).toBe(2);

    // Compose with a detached call — the bound action still wraps the method.
    const detached = cart.addOne;
    detached();
    expect(cart.total).toBe(3);
  });

  it("@observable accessor (not a class field) is unaffected by our plugin", () => {
    const inst = compileAndEval<{ flag: boolean }>(
      `
        class S { @observable accessor flag = false; }
        var __out = new S();
      `,
      "__out",
      { decoratorsTransform: "2023-05" },
    );
    expect(isObservableProp(inst, "flag")).toBe(true);
    inst.flag = true;
    expect(inst.flag).toBe(true);
  });

  it("the new prototype method receives the @action wrap (proves we moved to method, not field)", () => {
    const harness = compileAndEval<{ Klass: { prototype: { inc: unknown } } }>(
      `class C { @observable accessor n = 0; @action inc = () => { this.n++; }; } var __out = { Klass: C };`,
      "__out",
      { decoratorsTransform: "2023-05" },
    );
    expect(typeof harness.Klass.prototype.inc).toBe("function");
    expect(isAction(harness.Klass.prototype.inc)).toBe(true);
  });

  it("observable + action references the same instance even after rebinding via prototype", () => {
    // Use only what mobx exposes; the goal is to exercise the prototype path.
    const setup = compileAndEval<{
      Klass: new (start: number) => { n: number; double: () => void };
    }>(
      `
        class Doubler {
          @observable accessor n = 0;
          @action double = () => { this.n = this.n * 2; };
          constructor(start) { this.n = start; }
        }
        var __out = { Klass: Doubler };
      `,
      "__out",
      { decoratorsTransform: "2023-05" },
    );
    const a = new setup.Klass(3);
    const b = new setup.Klass(5);
    a.double();
    b.double();
    b.double();
    expect(a.n).toBe(6);
    expect(b.n).toBe(20);
  });
});

// Make sure our globals reference the actual mobx package — Babel's
// new Function() can't reach module imports, so we wire them onto globalThis
// before any compileAndEval call runs.
declare global {
  // eslint-disable-next-line no-var
  var observable: typeof import("mobx").observable;
  // eslint-disable-next-line no-var
  var action: typeof import("mobx").action;
  // eslint-disable-next-line no-var
  var computed: typeof import("mobx").computed;
}
(globalThis as unknown as { observable: typeof observable }).observable = observable;
(globalThis as unknown as { action: typeof action }).action = action;
(globalThis as unknown as { computed: typeof computed }).computed = computed;
