import * as assert from "node:assert";
import * as vscode from "vscode";

describe("extension", () => {
	it("activates in a Laravel workspace and finds its root", async () => {
		const extension = vscode.extensions.getExtension("studioitti.itti-laravel-vscode");
		assert.ok(extension);
		const api = await extension.activate() as { roots: string[] };
		assert.strictEqual(api.roots.length, 1);
	});
});
