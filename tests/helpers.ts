import { transformSync } from "@babel/core";
import babelPlugin from "../src/babel.ts";
import type { PluginOptions } from "../src/babel.ts";

export interface TransformOpts {
  ts?: boolean;
  decorators?: boolean | { version: "2023-05" | "legacy" };
  pluginOptions?: PluginOptions;
}

export function transform(code: string, opts: TransformOpts = {}): string {
  const ts = opts.ts ?? true;
  const decorators = opts.decorators ?? false;

  const plugins: NonNullable<Parameters<typeof transformSync>[1]>["plugins"] = [
    [babelPlugin, opts.pluginOptions ?? {}],
  ];
  if (decorators) {
    if (decorators === true) {
      plugins.push(["@babel/plugin-syntax-decorators", { version: "2023-05" }]);
    } else if (decorators.version === "legacy") {
      plugins.push(["@babel/plugin-syntax-decorators", { version: "legacy" }]);
    } else {
      plugins.push(["@babel/plugin-syntax-decorators", { version: decorators.version }]);
    }
  }

  const presets: NonNullable<Parameters<typeof transformSync>[1]>["presets"] = [];
  if (ts) {
    presets.push([
      "@babel/preset-typescript",
      { allowDeclareFields: true, allExtensions: true, isTSX: false, onlyRemoveTypeImports: false },
    ]);
  }

  const result = transformSync(code, {
    babelrc: false,
    configFile: false,
    filename: ts ? "in.ts" : "in.js",
    plugins,
    presets,
    sourceType: "module",
  });
  if (!result?.code) {
    throw new Error("transform produced no code");
  }
  return result.code;
}

/**
 * Compile + eval the given source so we can probe runtime semantics in tests.
 * Wraps the source in an IIFE that returns whatever variable name `exportName`
 * refers to, so callers don't need to deal with eval scope.
 */
export function compileAndEval<T = unknown>(
  source: string,
  exportName: string,
  opts: TransformOpts & { decoratorsTransform?: boolean | "2023-05" | "legacy" } = {},
): T {
  const ts = opts.ts ?? true;

  const plugins: NonNullable<Parameters<typeof transformSync>[1]>["plugins"] = [
    [babelPlugin, opts.pluginOptions ?? {}],
  ];
  const decoratorsTransform = opts.decoratorsTransform;
  if (decoratorsTransform) {
    const v = decoratorsTransform === true ? "2023-05" : decoratorsTransform;
    plugins.push(["@babel/plugin-proposal-decorators", { version: v }]);
  }

  const presets: NonNullable<Parameters<typeof transformSync>[1]>["presets"] = [];
  if (ts) {
    presets.push([
      "@babel/preset-typescript",
      { allowDeclareFields: true, allExtensions: true, isTSX: false, onlyRemoveTypeImports: false },
    ]);
  }

  const result = transformSync(source, {
    babelrc: false,
    configFile: false,
    filename: ts ? "in.ts" : "in.js",
    plugins,
    presets,
    sourceType: "script",
  });
  if (!result?.code) {
    throw new Error("transform produced no code");
  }
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
  const fn = new Function(`${result.code}\nreturn ${exportName};`) as () => T;
  return fn();
}
