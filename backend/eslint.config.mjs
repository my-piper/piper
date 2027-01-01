// @ts-check

import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

// Layering (ADR 0013): presentation reaches storage only through the business
// services in packages/<domain>/, and those services know nothing about HTTP.
// Matches bare (`app/mongo`) and relative (`./app/mongo`, `../app/mongo`)
// specifiers, and subpaths of them.
const INFRASTRUCTURE_MODULES = {
  regex:
    "^(\\.{1,2}/)*(app/(mongo|s3|storage|queues|streams|nocodb|clickhouse|redis)|consts/redis)(/.*)?$",
  message:
    "Infrastructure is reached only from packages/<domain>/ services (ADR 0013): call a service instead.",
};

// Log lines and failed commands end up in shared log storage: they name a
// connection by its location, with the credentials masked. Spread into every
// no-restricted-syntax list, since a later block replaces an earlier one.
const CREDENTIALS_IN_LOGS = [
  {
    selector: [
      "CallExpression[callee.object.name='logger'] > Identifier.arguments[name=/(_URL|PASSWORD|SECRET|TOKEN)$/]",
      "CallExpression[callee.object.name='logger'] > TemplateLiteral.arguments > Identifier[name=/(_URL|PASSWORD|SECRET|TOKEN)$/]",
    ].join(", "),
    message:
      "A connection URL or secret can carry credentials: log redactCredentials(...) from utils/url, or the host alone.",
  },
  {
    selector:
      "ImportDeclaration[source.value=/^(node:)?child_process$/] > ImportSpecifier[imported.name='exec']",
    message:
      "exec runs a shell, and its error message carries the whole command line: use execFile with an argument list.",
  },
];

// A module that awaits at its top level lets the modules imported beside it
// evaluate out of import order, so the routes they register come out in a
// different order from one start to the next (#653). Only the entrypoints,
// which nothing imports, may await at the top.
const TOP_LEVEL_AWAIT = {
  selector:
    "AwaitExpression:not(:function AwaitExpression), ForOfStatement[await=true]:not(:function ForOfStatement)",
  message:
    "No top-level await outside the entrypoints: it reorders the evaluation of the modules beside this one. Start the work without awaiting it, or await it in a function.",
};

// The Launch history has one owner (ADR 0043), as the live state in Redis has.
const LAUNCH_HISTORY_COLLECTIONS = {
  selector:
    "MemberExpression[object.name='mongo'][property.name=/^(launches|launchNodes|pipelineSnapshots)$/]",
  message:
    "Only packages/launches/history reads and writes stored Launches (ADR 0043): call launchHistory.",
};

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "build/**",
      "coverage/**",
      "vendor/**",
      "cache/**",
      "tmp/**",
      "storage/**",
      "*.config.js",
      "*.config.mjs",
    ],
  },
  {
    linterOptions: {
      // A disable comment fails lint once the code it excused is gone.
      reportUnusedDisableDirectives: "error",
    },
    rules: {
      // TypeScript specific rules
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/explicit-function-return-type": "off",
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "@typescript-eslint/no-non-null-assertion": "warn",
      // The installed ESLint/plugin versions require these defaults explicitly.
      "@typescript-eslint/no-unused-expressions": [
        "error",
        {
          allowShortCircuit: false,
          allowTernary: false,
          allowTaggedTemplates: false,
        },
      ],

      // General rules
      "no-console": "off",
      "prefer-const": "error",
      "no-var": "error",
      eqeqeq: ["error", "always"],
    },
  },
  {
    files: ["**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        TOP_LEVEL_AWAIT,
        ...CREDENTIALS_IN_LOGS,
      ],
    },
  },
  {
    // The entrypoints: nothing imports them. workers.ts is imported by
    // worker.ts, so it keeps the rule.
    files: ["*.ts"],
    ignores: ["workers.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...CREDENTIALS_IN_LOGS],
    },
  },
  {
    // Presentation (every entrypoint) and the shared helpers beneath it.
    files: [
      "*.ts",
      "api/**/*.ts",
      "jobs/**/*.ts",
      "periodic/**/*.ts",
      "cli/**/*.ts",
      "utils/**/*.ts",
      "models/**/*.ts",
      "consts/**/*.ts",
      "enums/**/*.ts",
      "types/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [INFRASTRUCTURE_MODULES] },
      ],
    },
  },
  {
    // worker.ts and workers.ts are the composition root of the workers
    // (ADR 0013): workers.ts binds each queue to the handler its job module
    // exports, worker.ts connects the streams and closes Redis on shutdown.
    files: ["worker.ts", "workers.ts"],
    rules: {
      "no-restricted-imports": "off",
    },
  },
  {
    // Business services take plain arguments and throw the errors in types/errors.
    files: ["packages/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "express",
              message:
                "Services know nothing about HTTP (ADR 0013): take plain arguments.",
            },
            {
              name: "utils/http",
              message:
                "Services know nothing about HTTP (ADR 0013): use utils/roles or utils/models.",
            },
          ],
          patterns: [
            {
              group: ["api/*"],
              message: "Services never import presentation code (ADR 0013).",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/**/*.ts"],
    ignores: ["packages/launches/history/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        TOP_LEVEL_AWAIT,
        LAUNCH_HISTORY_COLLECTIONS,
        ...CREDENTIALS_IN_LOGS,
      ],
    },
  },
  {
    // Built-in package modules run in Deno, which has the web platform APIs.
    files: ["builtin-packages/**/*.js"],
    languageOptions: {
      globals: {
        AbortSignal: "readonly",
        Blob: "readonly",
        btoa: "readonly",
        fetch: "readonly",
        FormData: "readonly",
        Headers: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
      },
    },
  },
  {
    // A focused test silently skips the rest of the suite in CI.
    files: ["tests/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.name=/^f(describe|it)$/]",
          message:
            "Commit the whole suite: replace fdescribe/fit with describe/it.",
        },
        {
          selector: "MemberExpression[property.name='only']",
          message: "Commit the whole suite: remove .only.",
        },
        ...CREDENTIALS_IN_LOGS,
      ],
    },
  }
);
