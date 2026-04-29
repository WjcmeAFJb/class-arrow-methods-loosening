import { transformAsync, type TransformOptions } from "@babel/core";
import babelPlugin, { type PluginOptions as BabelPluginOptions } from "./babel.js";

export interface RolldownPluginOptions {
  /** File-extension regex. Defaults to TS/JS/TSX/JSX/MJS/CJS/MTS/CTS. */
  readonly include?: RegExp;
  /** Files to skip even if they match `include`. Defaults to `node_modules`. */
  readonly exclude?: RegExp;
  /**
   * Whether to also transform TC39 stage 3 decorators in-place using
   * `@babel/plugin-proposal-decorators` so the bundler/runtime doesn't see
   * `@decorator` syntax. Default: `true` so the plugin works out of the
   * box with Vite/Vitest (whose default esbuild loader does not support
   * stage 3 decorators).
   */
  readonly transformDecorators?: boolean;
  /** Decorator proposal version. Default: `'2023-05'`. */
  readonly decoratorVersion?: "2023-05" | "2023-01" | "2022-03" | "2021-12" | "legacy";
  /**
   * Whether to also strip TypeScript type annotations via
   * `@babel/preset-typescript`. Default: `true`.
   */
  readonly stripTypes?: boolean;
  /** Babel-plugin-specific options. */
  readonly babelPluginOptions?: BabelPluginOptions;
  /** Pass through additional Babel plugins (run AFTER ours). */
  readonly extraBabelPlugins?: TransformOptions["plugins"];
  /** Pass through additional Babel presets. */
  readonly extraBabelPresets?: TransformOptions["presets"];
}

interface RolldownLikePlugin {
  readonly name: string;
  readonly enforce?: "pre" | "post";
  transform(
    this: unknown,
    code: string,
    id: string,
  ): Promise<{ code: string; map: unknown } | null> | { code: string; map: unknown } | null;
}

const DEFAULT_INCLUDE = /\.(?:[mc]?[jt]sx?)$/;
const DEFAULT_EXCLUDE = /node_modules/;
const TSX_EXT = /\.(?:tsx|jsx)$/;
const TS_EXT = /\.(?:tsx?|mts|cts)$/;

/**
 * Cheap pre-filter: if a file has no `=` followed by something that could
 * begin an arrow expression, there's nothing for us to do and we can avoid
 * the Babel hop entirely. Conservative: false positives are fine; false
 * negatives are not.
 */
const ARROW_FIELD_HINT = /=\s*(?:async\s+)?(?:\(|<|[A-Za-z_$])[^=]*=>/;

export function classArrowMethodsLoosening(
  options: RolldownPluginOptions = {},
): RolldownLikePlugin {
  const include = options.include ?? DEFAULT_INCLUDE;
  const exclude = options.exclude ?? DEFAULT_EXCLUDE;
  const transformDecorators = options.transformDecorators ?? true;
  const decoratorVersion = options.decoratorVersion ?? "2023-05";
  const stripTypes = options.stripTypes ?? true;

  return {
    name: "class-arrow-methods-loosening",
    enforce: "pre",

    async transform(code, id) {
      // Strip query suffix Vite appends (e.g. `?vue&type=script`).
      const cleanId = id.split("?")[0] ?? id;

      if (exclude.test(cleanId)) {
        return null;
      }
      if (!include.test(cleanId)) {
        return null;
      }
      if (!ARROW_FIELD_HINT.test(code)) {
        return null;
      }

      const isTSX = TSX_EXT.test(cleanId);
      const isTS = TS_EXT.test(cleanId);

      const babelPlugins: NonNullable<TransformOptions["plugins"]> = [
        [babelPlugin, options.babelPluginOptions ?? {}],
      ];
      if (transformDecorators) {
        babelPlugins.push(["@babel/plugin-proposal-decorators", { version: decoratorVersion }]);
      } else {
        babelPlugins.push(["@babel/plugin-syntax-decorators", { version: decoratorVersion }]);
      }
      if (options.extraBabelPlugins) {
        babelPlugins.push(...options.extraBabelPlugins);
      }

      const babelPresets: NonNullable<TransformOptions["presets"]> = [];
      if (stripTypes && isTS) {
        babelPresets.push([
          "@babel/preset-typescript",
          {
            allowDeclareFields: true,
            isTSX,
            allExtensions: true,
            onlyRemoveTypeImports: false,
          },
        ]);
      }
      if (options.extraBabelPresets) {
        babelPresets.push(...options.extraBabelPresets);
      }

      const result = await transformAsync(code, {
        filename: id,
        sourceMaps: true,
        sourceFileName: id,
        babelrc: false,
        configFile: false,
        plugins: babelPlugins,
        presets: babelPresets,
        sourceType: "module",
      });

      if (!result || result.code === null || result.code === undefined) {
        return null;
      }

      return { code: result.code, map: result.map ?? null };
    },
  };
}

export default classArrowMethodsLoosening;
