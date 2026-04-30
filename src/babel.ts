import type { ConfigAPI, NodePath, PluginObj, PluginPass } from "@babel/core";
import type * as BabelTypes from "@babel/types";

export interface PluginOptions {
  /**
   * If true, also transforms classes that have NO arrow class methods,
   * synthesizing an empty constructor. Default: false (we only touch classes
   * that actually need rewriting).
   */
  readonly forceConstructor?: boolean;
}

const PROCESSED_FLAG = Symbol.for("class-arrow-methods-loosening.processed");

/**
 * Runtime marker stamped onto every prototype method we synthesize from an
 * arrow class field. Reverse-direction tooling (e.g. a "rehydrate to arrow
 * fields" pass, or a runtime audit) can read this to tell which prototype
 * methods used to be bound arrow fields and therefore need their
 * `this.x = this.x.bind(this)` reinstated. Exported so consumers can look up
 * the symbol without retyping the key.
 */
export const BOUNDED_MARKER = "class-arrow-methods-loosening.bounded";

interface FlaggedNode {
  [PROCESSED_FLAG]?: true;
}

/**
 * Babel plugin: transpile non-static arrow class fields into prototype methods
 * with constructor-injected `this.name = this.name.bind(this)` bindings.
 *
 * Only this exact pattern is transformed:
 *   class Foo { name = () => { ... } }   identifier or string/numeric key,
 *                                        non-static, non-computed, non-private
 *
 * Static, computed, private, and non-arrow-valued fields are left alone.
 */
export default function classArrowMethodsLoosening(
  api: ConfigAPI & { types: typeof BabelTypes },
  _options: PluginOptions = {},
): PluginObj<PluginPass> {
  const t = api.types;

  return {
    name: "class-arrow-methods-loosening",

    visitor: {
      Class(path) {
        const node = path.node;
        const flagged = node as unknown as FlaggedNode;
        if (flagged[PROCESSED_FLAG] === true) {
          return;
        }

        const classBody = path.get("body");
        const members = classBody.get("body");

        const fieldsToTransform: NodePath<BabelTypes.ClassProperty>[] = [];

        for (const member of members) {
          const candidate = collectIfTransformable(member, t);
          if (candidate !== null) {
            fieldsToTransform.push(candidate);
          }
        }

        if (fieldsToTransform.length === 0) {
          return;
        }

        const isDerived = node.superClass !== null && node.superClass !== undefined;
        const bindings: BabelTypes.ExpressionStatement[] = [];
        const transformedKeys: (
          | BabelTypes.Identifier
          | BabelTypes.StringLiteral
          | BabelTypes.NumericLiteral
        )[] = [];

        for (const fieldPath of fieldsToTransform) {
          const key = fieldPath.node.key as
            | BabelTypes.Identifier
            | BabelTypes.StringLiteral
            | BabelTypes.NumericLiteral;
          transformedKeys.push(t.cloneNode(key, true));
          bindings.push(transformField(fieldPath, t));
        }

        const refreshedMembers = classBody.get("body");
        const ctorPath = refreshedMembers.find(
          (m) => m.isClassMethod() && (m.node as BabelTypes.ClassMethod).kind === "constructor",
        ) as NodePath<BabelTypes.ClassMethod> | undefined;

        if (ctorPath === undefined) {
          insertSynthesizedConstructor(classBody, bindings, isDerived, t);
        } else {
          insertBindingsIntoExistingConstructor(ctorPath, bindings, isDerived, t);
        }

        appendBoundedMarkerStaticBlock(classBody, transformedKeys, t);

        flagged[PROCESSED_FLAG] = true;
      },
    },
  };
}

function collectIfTransformable(
  member: NodePath,
  t: typeof BabelTypes,
): NodePath<BabelTypes.ClassProperty> | null {
  if (!member.isClassProperty()) {
    return null;
  }
  const m = member.node;

  if (m.static) {
    return null;
  }
  if (m.computed) {
    return null;
  }
  if (!m.value || !t.isArrowFunctionExpression(m.value)) {
    return null;
  }

  // Only allow plain identifier / string-literal / numeric-literal keys.
  // PrivateName cannot become a writable instance property; computed keys
  // would be evaluated twice without a temp var, which we deliberately
  // do not introduce.
  const { key } = m;
  const keyOk = t.isIdentifier(key) || t.isStringLiteral(key) || t.isNumericLiteral(key);
  if (!keyOk) {
    return null;
  }

  return member as NodePath<BabelTypes.ClassProperty>;
}

function transformField(
  fieldPath: NodePath<BabelTypes.ClassProperty>,
  t: typeof BabelTypes,
): BabelTypes.ExpressionStatement {
  const field = fieldPath.node;
  const arrow = field.value as BabelTypes.ArrowFunctionExpression;
  const key = field.key as
    | BabelTypes.Identifier
    | BabelTypes.StringLiteral
    | BabelTypes.NumericLiteral;

  const body: BabelTypes.BlockStatement = t.isBlockStatement(arrow.body)
    ? arrow.body
    : t.blockStatement([t.returnStatement(arrow.body)]);

  const method = t.classMethod(
    "method",
    t.cloneNode(key, true),
    arrow.params as (
      | BabelTypes.Identifier
      | BabelTypes.Pattern
      | BabelTypes.RestElement
      | BabelTypes.TSParameterProperty
    )[],
    body,
    false,
    false,
    false,
    arrow.async,
  );

  if (field.decorators && field.decorators.length > 0) {
    method.decorators = field.decorators.map((d) => t.cloneNode(d, true));
  }
  if (arrow.typeParameters) {
    method.typeParameters = arrow.typeParameters as
      | BabelTypes.TSTypeParameterDeclaration
      | BabelTypes.TypeParameterDeclaration
      | BabelTypes.Noop;
  }
  if (arrow.returnType) {
    method.returnType = arrow.returnType as
      | BabelTypes.TSTypeAnnotation
      | BabelTypes.TypeAnnotation
      | BabelTypes.Noop;
  }
  // Preserve TS access modifier so MobX's @action private foo = ... semantics survive.
  const accessibility = (field as unknown as { accessibility?: "public" | "private" | "protected" })
    .accessibility;
  if (accessibility !== undefined) {
    (method as unknown as { accessibility: "public" | "private" | "protected" }).accessibility =
      accessibility;
  }

  fieldPath.replaceWith(method);

  // String/numeric literal keys get computed member access; identifiers don't.
  const useComputed = t.isStringLiteral(key) || t.isNumericLiteral(key);
  const lhs = t.memberExpression(t.thisExpression(), t.cloneNode(key, true), useComputed);
  const rhsTarget = t.memberExpression(t.thisExpression(), t.cloneNode(key, true), useComputed);
  const bindCall = t.callExpression(t.memberExpression(rhsTarget, t.identifier("bind")), [
    t.thisExpression(),
  ]);
  return t.expressionStatement(t.assignmentExpression("=", lhs, bindCall));
}

function insertBindingsIntoExistingConstructor(
  ctor: NodePath<BabelTypes.ClassMethod>,
  bindings: BabelTypes.ExpressionStatement[],
  isDerived: boolean,
  t: typeof BabelTypes,
): void {
  const body = ctor.get("body");
  const stmts = body.node.body;

  if (!isDerived) {
    body.unshiftContainer("body", bindings);
    return;
  }

  // Derived: insert immediately after the first top-level super(...) call.
  // If we can't find one (e.g. super call lives inside an if/try), fall
  // back to inserting at the start. This is a best-effort heuristic — code
  // that places super conditionally is already in undefined-behavior
  // territory under TC39 class fields.
  const idx = stmts.findIndex(
    (s) =>
      t.isExpressionStatement(s) &&
      t.isCallExpression(s.expression) &&
      t.isSuper(s.expression.callee),
  );
  if (idx === -1) {
    body.unshiftContainer("body", bindings);
  } else {
    stmts.splice(idx + 1, 0, ...bindings);
  }
}

function appendBoundedMarkerStaticBlock(
  classBody: NodePath<BabelTypes.ClassBody>,
  keys: (BabelTypes.Identifier | BabelTypes.StringLiteral | BabelTypes.NumericLiteral)[],
  t: typeof BabelTypes,
): void {
  if (keys.length === 0) {
    return;
  }

  // Emits, at class definition time:
  //   static {
  //     const __k = Symbol.for("class-arrow-methods-loosening.bounded");
  //     Object.defineProperty(this.prototype.foo, __k, { value: true, configurable: true, writable: true });
  //     ...
  //   }
  // `this` inside a static block is the class itself, so this works for both
  // class declarations and anonymous class expressions.
  const keyId = t.identifier("__k");
  const symbolForCall = t.callExpression(
    t.memberExpression(t.identifier("Symbol"), t.identifier("for")),
    [t.stringLiteral(BOUNDED_MARKER)],
  );
  const stmts: BabelTypes.Statement[] = [
    t.variableDeclaration("const", [t.variableDeclarator(keyId, symbolForCall)]),
  ];

  for (const key of keys) {
    const useComputed = t.isStringLiteral(key) || t.isNumericLiteral(key);
    const protoMethodRef = t.memberExpression(
      t.memberExpression(t.thisExpression(), t.identifier("prototype")),
      t.cloneNode(key, true),
      useComputed,
    );
    const descriptor = t.objectExpression([
      t.objectProperty(t.identifier("value"), t.booleanLiteral(true)),
      t.objectProperty(t.identifier("configurable"), t.booleanLiteral(true)),
      t.objectProperty(t.identifier("writable"), t.booleanLiteral(true)),
    ]);
    stmts.push(
      t.expressionStatement(
        t.callExpression(
          t.memberExpression(t.identifier("Object"), t.identifier("defineProperty")),
          [protoMethodRef, t.cloneNode(keyId, true), descriptor],
        ),
      ),
    );
  }

  classBody.pushContainer("body", t.staticBlock(stmts));
}

function insertSynthesizedConstructor(
  classBody: NodePath<BabelTypes.ClassBody>,
  bindings: BabelTypes.ExpressionStatement[],
  isDerived: boolean,
  t: typeof BabelTypes,
): void {
  const argsId = t.identifier("args");
  const bodyStmts: BabelTypes.Statement[] = [];

  if (isDerived) {
    bodyStmts.push(
      t.expressionStatement(
        t.callExpression(t.super(), [t.spreadElement(t.cloneNode(argsId, true))]),
      ),
    );
  }
  bodyStmts.push(...bindings);

  const params: (BabelTypes.Identifier | BabelTypes.RestElement)[] = isDerived
    ? [t.restElement(t.cloneNode(argsId, true))]
    : [];

  const ctor = t.classMethod(
    "constructor",
    t.identifier("constructor"),
    params,
    t.blockStatement(bodyStmts),
  );

  // Insert the constructor at the start of the class body so the prototype
  // shape mirrors what people typically write.
  classBody.unshiftContainer("body", ctor);
}
