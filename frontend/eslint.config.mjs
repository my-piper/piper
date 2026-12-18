// @ts-check

import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "node_modules/**",
      ".angular/**",
      "dist/**",
      "dist-browser/**",
      "out-tsc/**",
      "coverage/**",
      "tmp/**",
      "test-results/**",
      "playwright-report/**",
      "tests/browser/support/serve.bundle.mjs",
      "*.config.mjs",
      ".vitest/**",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      // Keep compatibility with ESLint versions that require explicit defaults.
      "@typescript-eslint/no-unused-expressions": [
        "error",
        {
          allowShortCircuit: false,
          allowTernary: false,
          allowTaggedTemplates: false,
        },
      ],
    },
  },
  {
    // Plain data becomes a model only through `toInstance`/`mapTo`, which keep
    // just the fields the model declares (#925).
    files: ["src/**/*.ts", "tests/**/*.ts"],
    ignores: ["src/utils/models.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "class-transformer",
              importNames: ["plainToInstance", "plainToClass"],
              message:
                "Use toInstance from src/utils/models: it drops fields the model doesn't declare.",
            },
          ],
        },
      ],
    },
  },
  {
    // The app is English-only: text is plain English, with no i18n markers
    // (ADR 0028, #956).
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "TaggedTemplateExpression[tag.name='$localize']",
          message: "Write plain English: Piper has no $localize (ADR 0028).",
        },
      ],
    },
  },
  {
    // A focused test silently skips the rest of the suite in CI.
    files: ["tests/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[property.name='only']",
          message: "Commit the whole suite: remove .only.",
        },
      ],
    },
  },
);
