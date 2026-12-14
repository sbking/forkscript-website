import { defineConfig } from "oxfmt"
import ultracite from "ultracite/oxfmt"

export default defineConfig({
  ...ultracite,
  semi: false,
  printWidth: 120,
  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
    "**/*.guest.ts",
    "**/*.bundle.ts",
    "**/src/guest/**",
    "**/*.md",
    "**/*.html",
    "**/.verify-shots*/**",
    "**/test/fixtures/**/*.json",
    "**/target/**",
    "tools/oxlint/*/**",
    "jobs/**",
    "concepts/**",
    "**/*-backup-*/**",
    "**/*-archive/**",
  ],
})
