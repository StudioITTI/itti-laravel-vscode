import { defineConfig } from "@vscode/test-cli";

// Integration tests run inside a VS Code it downloads into .vscode-test/, against the fixture project.
export default defineConfig({
	files: "out/test/integration/**/*.test.js",
	workspaceFolder: "./test-fixtures/laravel",
	mocha: { timeout: 20000 },
});
