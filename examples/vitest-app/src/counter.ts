import { action, observable } from "mobx";

export class Counter {
  @observable accessor count = 0;
  @action inc = (by = 1) => {
    this.count += by;
  };
  @action reset = () => {
    this.count = 0;
  };
}
