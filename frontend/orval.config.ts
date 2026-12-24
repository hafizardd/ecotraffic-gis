import { defineConfig } from "orval";

export default defineConfig({
  ecotraffic: {
    input: process.env.OPENAPI_SPEC ?? "./openapi.json",
    output: {
      schemas: {
        path: "./src/generated/api.ts",
        mode: "single",
        type: "typescript",
      },
    },
  },
});
