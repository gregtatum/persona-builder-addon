export default {
  sourceDir: ".",
  artifactsDir: "dist",
  ignoreFiles: [
    "node_modules/**",
    "profile/**",
    "SingleFile/**",
    "dist/**",
    ".git/**",
    // Development-only; nothing here belongs in a shipped xpi.
    "artifacts/**",
    "bin/**",
    "tests/**",
    "tools/**",
    "Taskfile.yaml",
    "tsconfig.json",
  ],
};
