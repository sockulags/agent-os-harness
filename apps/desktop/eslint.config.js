import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

// tsc checks types. This looks for what it cannot see: hooks and promises nobody waits for.
export default tseslint.config(
  { ignores: ["src/contracts/**"] },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [tseslint.configs.base],
    languageOptions: { parserOptions: { project: "./tsconfig.json", tsconfigRootDir: import.meta.dirname } },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "error",
      // message() in lib/utils says what went wrong and what to do now.
      "no-restricted-syntax": ["error", ...[
        "CallExpression[callee.name='String'][arguments.0.name=/^(e|err|error|failure|reason|cause)$/]",
        "ConditionalExpression[test.operator='instanceof'][test.right.name='Error'][consequent.property.name='message']",
      ].map((selector) => ({ selector, message: "Show a failure with message() from lib/utils." }))],
      eqeqeq: ["error", "always", { null: "ignore" }],
    },
  },
);
