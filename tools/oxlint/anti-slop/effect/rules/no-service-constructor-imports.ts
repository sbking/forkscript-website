// @effect-diagnostics nodeBuiltinImport:off -- The lint adapter reads candidate local exports without executing them.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

import { parseSync } from "vite";
import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const SERVICE_CONSTRUCTOR_NAME = /^make[A-Z]/u;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

function isProjectLocalImport(source: string): boolean {
  return source.startsWith("./") || source.startsWith("../");
}

function getImportedName(specifier: ESTree.ImportSpecifier): string {
  if (specifier.imported.type === "Identifier") return specifier.imported.name;
  return specifier.imported.value;
}

const ROOT = resolve(import.meta.dirname, "../../../../..") + sep;

function exportsPureRecord(filename: string, specifier: string, name: string): boolean {
  if (!/\.[cm]?[jt]s$/u.test(specifier)) return false;

  try {
    const target = realpathSync(resolve(dirname(filename), specifier));
    if (!target.startsWith(ROOT) || !statSync(target).isFile()) return false;

    const parsed = parseSync(target, readFileSync(target, "utf8"), { preserveParens: false });
    if (parsed.errors.length > 0) return false;

    return parsed.program.body.some((statement) => {
      if (statement.type !== "ExportNamedDeclaration") return false;
      const declaration = statement.declaration;
      if (declaration?.type !== "VariableDeclaration" || declaration.kind !== "const") return false;

      return declaration.declarations.some(({ id, init }) => {
        if (id.type !== "Identifier" || id.name !== name ||
            init?.type !== "ArrowFunctionExpression" || init.async ||
            init.body.type !== "ObjectExpression") return false;

        const parameters = new Set<string>();
        for (const param of init.params) {
          if (param.type !== "Identifier") return false;
          parameters.add(param.name);
        }

        return init.body.properties.every((field) =>
          field.type === "Property" && !field.computed && !field.method && field.kind === "init" &&
          (field.value.type === "Literal" || (field.value.type === "Identifier" && parameters.has(field.value.name)))
        );
      });
    });
  } catch {
    return false;
  }
}

/** Keep dependency-bearing Effect service constructors local to their owning capability modules. */
export const noServiceConstructorImportsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep service construction local. Allow direct, synchronous record literals built only from parameters and constants.",
    },
    messages: {
      serviceConstructorImport:
        'Runtime code imports Effect service constructor "{{name}}". Calling the constructor directly hides its requirements from the composition root. Fix: import the owning `Layer`, `yield*` the service from context, and let its requirements propagate to the composition root.',
    },
  },
  create(context) {
    const isTestFile = TEST_FILE.test(context.filename.replaceAll("\\", "/"));

    return {
      ImportDeclaration(node) {
        if (isTestFile || !isProjectLocalImport(node.source.value)) return;

        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier") continue;

          const importedName = getImportedName(specifier);
          if (!SERVICE_CONSTRUCTOR_NAME.test(importedName)) continue;
          if (exportsPureRecord(context.filename, node.source.value, importedName)) continue;

          context.report({
            node: specifier,
            messageId: "serviceConstructorImport",
            data: { name: importedName },
          });
        }
      },
    };
  },
});
