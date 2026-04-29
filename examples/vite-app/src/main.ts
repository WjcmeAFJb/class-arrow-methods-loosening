import { observable, action, autorun } from "mobx";

class Counter {
  @observable accessor count = 0;
  @action inc = (by = 1) => {
    this.count += by;
  };
}

const counter = new Counter();

const lines: string[] = [`prototype has inc? ${typeof Counter.prototype.inc === "function"}`];

const detached = counter.inc;
detached(2);
detached(3);

lines.push(`count after detached calls: ${counter.count}`);

const constructorless = Object.create(Counter.prototype) as Counter;
Object.assign(constructorless, { count: 100 });
const reboundProto = Counter.prototype.inc.bind(constructorless);
reboundProto(7);
lines.push(`Object.create + .bind: ${constructorless.count}`);

const dispose = autorun(() => {
  lines.push(`autorun saw: ${counter.count}`);
});
counter.inc();
dispose();

document.querySelector("#out")!.textContent = lines.join("\n");
console.log(lines.join("\n"));
