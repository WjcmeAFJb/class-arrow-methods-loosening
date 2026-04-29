import { defineConfig } from "vite";
import classArrowMethodsLoosening from "class-arrow-methods-loosening/vite";

export default defineConfig({
  plugins: [classArrowMethodsLoosening()],
  esbuild: {
    target: "es2022",
  },
});
