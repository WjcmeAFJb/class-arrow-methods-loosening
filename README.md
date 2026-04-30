# class-arrow-methods-loosening

A **Babel** + **Rolldown / Vite** plugin that transpiles non-static arrow class
fields (`name = () => {}`) into prototype methods plus an auto-bound instance
property.

After this transform:

- `Foo.prototype.name` exists, so `.bind`, `.call`, `.apply` work.
- `Object.create(Foo.prototype)` gives you a usable instance without going
  through the constructor.
- Default `instance.name` is still bound to that instance (no behaviour change
  for ordinary calls or destructured handlers).
- TC39 stage 3 decorators on the field are forwarded to the new method, so
  MobX (`@observable accessor`, `@action`, `@computed`) keeps working.

Only this exact pattern is touched: **non-static**, **non-computed**,
**non-private** class fields whose value is an `ArrowFunctionExpression`.
Static fields, computed keys, private (`#x`) fields, regular methods and
non-arrow values are left alone.

## Before / After

**Before** — what you write:

```ts
class Counter {
  @observable accessor count = 0;
  @action inc = (by = 1) => {
    this.count += by;
  };
}
```

**After** — what the plugin emits (modulo decorator lowering):

```ts
class Counter {
  @observable accessor count = 0;
  @action inc(by = 1) {
    this.count += by;
  }
  constructor() {
    this.inc = this.inc.bind(this);
  }
}
```

For derived classes, the bind goes immediately after `super(...)`; if you
already have a constructor we splice into yours rather than synthesising a new
one.

## Install

Install the prebuilt tarball directly from the GitHub release:

```sh
pnpm add -D https://github.com/WjcmeAFJb/class-arrow-methods-loosening/releases/download/v0.2.0/class-arrow-methods-loosening-0.2.0.tgz
```

## Use with Vite

```ts
// vite.config.ts
import { defineConfig } from "vite";
import classArrowMethodsLoosening from "class-arrow-methods-loosening/vite";

export default defineConfig({
  plugins: [classArrowMethodsLoosening()],
});
```

That's it — `pnpm vite dev` and `pnpm vite build` both pick it up. By default
the plugin also strips TypeScript types and transforms TC39 stage 3 decorators
so esbuild (which Vite uses) doesn't see syntax it can't lower. Pass
`{ stripTypes: false }` or `{ transformDecorators: false }` if you already do
that elsewhere in your pipeline.

## Use with Vitest

Vitest reads the same plugin pipeline as Vite, so the same one-liner works:

```ts
// vitest.config.ts
import { defineConfig } from "vitest/config";
import classArrowMethodsLoosening from "class-arrow-methods-loosening/vite";

export default defineConfig({
  plugins: [classArrowMethodsLoosening()],
  test: { environment: "node" },
});
```

## Use with Babel directly

```js
// babel.config.js
import classArrowMethodsLoosening from "class-arrow-methods-loosening/babel";

export default {
  plugins: [
    classArrowMethodsLoosening,
    ["@babel/plugin-proposal-decorators", { version: "2023-05" }],
  ],
};
```

The Babel plugin must run **before** any decorator transform, so your TC39
decorators see the new method shape rather than the original field.

## Plugin options (Rolldown / Vite)

| Option                | Default             | Description                                               |
| --------------------- | ------------------- | --------------------------------------------------------- |
| `include`             | `/\.[mc]?[jt]sx?$/` | Files to consider.                                        |
| `exclude`             | `/node_modules/`    | Files to skip.                                            |
| `transformDecorators` | `true`              | Lower TC39 stage 3 decorators inside the same Babel pass. |
| `decoratorVersion`    | `'2023-05'`         | Decorator proposal flavour.                               |
| `stripTypes`          | `true`              | Run `@babel/preset-typescript` on `.ts`/`.tsx`.           |
| `babelPluginOptions`  | `{}`                | Forwarded to the Babel plugin.                            |
| `extraBabelPlugins`   | —                   | Run after ours, before decorator transform.               |
| `extraBabelPresets`   | —                   | Run alongside `preset-typescript`.                        |

## What it does NOT touch

- `static name = () => {}` — class statics are left as-is.
- `[expr] = () => {}` — computed keys (would require a temp var to avoid
  double evaluation; deliberately not introduced).
- `#name = () => {}` — private fields are non-writable as methods, so binding
  in the constructor is impossible.
- `name = function () {}` — only arrow functions trigger the transform.
- Regular methods (they already live on the prototype).

## Why

Arrow class methods are wonderful for `this`-bound handlers but break two
otherwise-routine patterns:

1. `Foo.prototype.method.bind(otherThis)` — there is no `prototype.method`.
2. `Object.create(Foo.prototype)` — the constructorless instance has no
   methods at all.

This plugin keeps the ergonomic syntax but restores the prototype path.

## License

MIT
