// @ts-check

import { defineConfig } from "eslint/config";
import { importX } from "eslint-plugin-import-x";
import tseslint from "typescript-eslint";

export default defineConfig(
  tseslint.configs.base,
  { plugins: { "import-x": importX } },
  {
    ignores: [".context/**", "dist/**", "docs/**", "packages/misc/builder/pkg.ts", "./web/docs/**"],
  },
  {
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "no-unused-expressions": ["error", { allowTaggedTemplates: true }],
      "import-x/no-extraneous-dependencies": "error",
      "@typescript-eslint/strict-boolean-expressions": [
        "error",
        {
          allowNullableObject: false,
          allowNullableNumber: false,
          allowString: false,
        },
      ],
      "import-x/no-relative-packages": "error",
    },
  },
);
