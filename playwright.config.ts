import { defineConfig } from "@playwright/test";
export default defineConfig({
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 120000,
  expect: { timeout: 12000 },
  use: { trace: "retain-on-failure" },
  webServer: process.env.BASE
    ? undefined
    : {
        command: "npm run dev",
        url: "http://localhost:4173",
        reuseExistingServer: true,
      },
});
