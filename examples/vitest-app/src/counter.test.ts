import { autorun } from "mobx";
import { describe, expect, it } from "vitest";
import { Counter } from "./counter.ts";

describe("Vitest sample: Counter (uses class-arrow-methods-loosening)", () => {
  it("places `inc` and `reset` on the prototype (provable evidence the plugin ran)", () => {
    expect(typeof Counter.prototype.inc).toBe("function");
    expect(typeof Counter.prototype.reset).toBe("function");
  });

  it("detaches and re-binds: instance copies of inc/reset still target the right instance", () => {
    const c = new Counter();
    const detachedInc = c.inc;
    const detachedReset = c.reset;
    detachedInc(5);
    detachedInc();
    expect(c.count).toBe(6);
    detachedReset();
    expect(c.count).toBe(0);
  });

  it("autorun observes the @action arrow even when called via a detached reference", () => {
    const c = new Counter();
    const seen: number[] = [];
    const dispose = autorun(() => {
      seen.push(c.count);
    });
    const inc = c.inc;
    inc();
    inc();
    dispose();
    expect(seen).toEqual([0, 1, 2]);
  });

  it("Object.create(Counter.prototype) + .bind keeps working (the whole point of the plugin)", () => {
    const adhoc = Object.create(Counter.prototype) as Counter;
    Object.assign(adhoc, { count: 41 });
    Counter.prototype.inc.call(adhoc);
    expect(adhoc.count).toBe(42);
  });
});
