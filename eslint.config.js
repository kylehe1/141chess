import ts from "typescript-eslint";
export default [
  {
    ignores: [
      "dist/**",
      "playwright-report/**",
      "test-results/**",
      ".vercel/**",
    ],
  },
  ...ts.configs.recommended,
];
