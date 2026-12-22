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
    "bin/**",
    "tests/**",
    "Taskfile.yaml",
    "tsconfig.json",
  ],
};
