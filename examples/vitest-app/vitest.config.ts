import { defineConfig } from "vitest/config";
import classArrowMethodsLoosening from "class-arrow-methods-loosening/vite";

export default defineConfig({
  plugins: [classArrowMethodsLoosening()],
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
