import * as assert from "node:assert";
import { isNewer, parseRelease } from "../../support/updates";

describe("updates", () => {
	it("compares versions by number, not by text", () => {
		assert.ok(isNewer("0.10.0", "0.9.9"));
		assert.ok(isNewer("1.0.0", "0.9.9"));
		assert.ok(isNewer("0.1.1", "0.1.0"));
		assert.ok(!isNewer("0.1.0", "0.1.0"));
		assert.ok(!isNewer("0.9.9", "0.10.0"));
		assert.ok(!isNewer("0.9.9", "1.0.0"));
	});

	it("rejects a malformed latest.json", () => {
		const release = { version: "0.2.0", vsix: "https://example.com/a.vsix" };
		assert.deepStrictEqual(parseRelease(release), release);
		assert.throws(() => parseRelease(null));
		assert.throws(() => parseRelease({ ...release, version: "next" }));
		assert.throws(() => parseRelease({ version: "0.2.0" }));
	});
});
