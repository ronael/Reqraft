import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/apps/cli/cli.tsx", "src/apps/cli/opentui/standalone.tsx"],
  outDir: "dist",
  format: ["esm"],
  target: "es2022",
  platform: "node",
  bundle: true,
  external: ["react"],
  noExternal: ["@opentui/core", "@opentui/react", "react-reconciler"],
  splitting: true,
  sourcemap: true,
  clean: true,
  minify: false,
  shims: true,
  banner: {
    js: [
      "#!/usr/bin/env node",
      'import { createRequire as __requigamiCreateRequire } from "node:module";',
      "const require = __requigamiCreateRequire(import.meta.url);",
    ].join("\n"),
  },
});
