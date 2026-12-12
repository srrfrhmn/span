// Strict lint for the web layer. typescript-eslint's strictest type-checked
// sets, plus rules that catch the usual shortcuts of generated code: `any`,
// non-null assertions, loose equality, switches that miss a case, and long
// functions. Add more files to WEB_LAYER as they come up to this standard.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

const WEB_LAYER = [
  "src/lib/web/**/*.ts",
  "src/lib/platform.ts",
  "src/lib/notify.ts",
  "src/lib/dialogs.ts",
  "src/lib/ipc.ts",
  "src/hooks/usePeriod.ts",
  "src/components/SyncSignIn.tsx",
];

export default tseslint.config(
  { ignores: ["dist/**", "dist-web/**", "src-tauri/**"] },
  {
    files: WEB_LAYER,
    extends: [
      js.configs.recommended,
      ...tseslint.configs.strictTypeChecked,
      ...tseslint.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      eqeqeq: "error",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      complexity: ["error", 12],
      "max-lines-per-function": ["error", { max: 60, skipBlankLines: true, skipComments: true }],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    files: ["**/*.test.ts"],
    rules: { "max-lines-per-function": "off" },
  },
);
