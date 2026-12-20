// Lint: typescript-eslint's type-aware recommended rules, plus the rule that
// keeps the core portable (no browser or Node globals in src/core).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "dist/",
      "vendor/",
      "node_modules/",
      "sw.js",
      "eslint.config.js",
      "tools/*.mjs",
      "tools/*.cjs",
      "collector/",
      "test/fakexr.js",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
    },
  },
  {
    files: ["src/web/**/*.ts"],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["test/**/*.ts"],
    languageOptions: { globals: globals.node },
    // node:test returns a promise from test(); the runner awaits it
    rules: { "@typescript-eslint/no-floating-promises": "off" },
  },
  {
    // The Lens component talks to Lens Studio's globals, declared here only as stand-ins
    // (ports/lens/component/lens-globals.d.ts) that return `any`: Lens Studio's own types check it.
    files: ["ports/lens/component/**/*.ts"],
    languageOptions: { parserOptions: { project: "ports/lens/component/tsconfig.json", projectService: false } },
    rules: {
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      // Lens Studio modules are loaded with require("LensStudio:...") (Snap's documented form)
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    // The portability rule: core code, and the device ports built on it (a Lens Studio
    // script has no DOM, no Node, no timers), may not reach for a platform. Use a port.
    files: ["src/core/**/*.ts", "ports/lens/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        ...[
          "window",
          "document",
          "navigator",
          "localStorage",
          "fetch",
          "setTimeout",
          "setInterval",
          "process",
          "require",
          "location",
          "screen",
        ].map((name) => ({
          name,
          message: "src/core must stay platform-free: go through a port in src/core/ports.ts.",
        })),
      ],
      "no-restricted-properties": ["error", { object: "Date", property: "now", message: "Use the Clock port." }],
    },
  },
);
