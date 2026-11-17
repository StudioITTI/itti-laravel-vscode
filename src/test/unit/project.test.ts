import * as assert from "node:assert";
import * as path from "node:path";
import { findRoot } from "../../support/project";

const fixture = path.resolve(__dirname, "../../../test-fixtures/laravel");

describe("findRoot", () => {
	it("finds the directory holding artisan from a nested file", () => {
		assert.strictEqual(findRoot(path.join(fixture, "resources/lang/en/admin.php")), fixture);
	});

	it("finds nothing outside a Laravel project", () => {
		assert.strictEqual(findRoot(path.join(fixture, "x.php"), () => false), undefined);
	});
});
