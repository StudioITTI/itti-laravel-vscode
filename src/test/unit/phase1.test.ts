import * as assert from "node:assert";
import * as path from "node:path";
import { hostsIn } from "../../features/hosts";
import { completionAt, refAt } from "../../features/lookup";
import { columns } from "../../support/migrations";
import { fields, modelForSchemaFile } from "../../support/models";
import { DiskFiles, Project, Target } from "../../support/project";

const fixture = path.resolve(__dirname, "../../../test-fixtures/laravel");
const CARET = "‸";

function project(): Project {
	return new Project(fixture, new DiskFiles());
}

/** `relative/path: text` of a target, as a readable assertion. */
function show(p: Project, t: Target): string {
	const text = p.files.read(t.file) ?? "";
	return `${p.rel(t.file)}: ${text.slice(t.start, t.end)}`;
}

/** The targets of every segment of the host string under the caret. */
function segmentsAt(file: string, withCaret: string): string[][] {
	const p = project();
	const offset = withCaret.indexOf(CARET);
	const text = withCaret.replace(CARET, "");
	const hosts = hostsIn(p, path.join(fixture, file), text);
	const ref = refAt(hosts, offset);
	const host = hosts.find(h => ref && h.refs.includes(ref));
	assert.ok(host, "no reference under the caret");
	return host.refs.map(r => r.targets().map(t => show(p, t)));
}

function problems(file: string, text: string): string[] {
	return hostsIn(project(), path.join(fixture, file), text).flatMap(h => h.problems()).map(p => p.message);
}

function completions(file: string, withCaret: string): string[] {
	const offset = withCaret.indexOf(CARET);
	const found = completionAt(project(), path.join(fixture, file), withCaret.replace(CARET, ""), offset);
	return found?.variants.map(v => v.label) ?? [];
}

const LIST = "app/Domains/Users/ListSchema.yaml";

describe("translation keys", () => {
	it("resolve every segment in every locale", () => {
		const segments = segmentsAt(LIST, `list:\n  titleKey: admin.common.${CARET}created_by\n`);
		assert.deepStrictEqual(segments, [
			["resources/lang/en/admin.php: ", "resources/lang/bg/admin.php: "],
			["resources/lang/en/admin.php: 'common'", "resources/lang/bg/admin.php: 'common'"],
			["resources/lang/en/admin.php: 'created_by'", "resources/lang/bg/admin.php: 'created_by'"],
		]);
	});

	it("in Vue $t() calls resolve in lang/<locale>.json, every segment to the whole key", () => {
		const segments = segmentsAt("resources/js/Pages/Admin/Users/Edit.vue", `<template><div>{{ $t('admin.chrome.${CARET}cancel') }}</div></template>`);
		const json = ['lang/en.json: "admin.chrome.cancel"', 'lang/bg.json: "admin.chrome.cancel"'];
		assert.deepStrictEqual(segments, [json, json, json]);
	});

	it("are found in PHP labelKey arrays", () => {
		const segments = segmentsAt("config/cms-blocks.php", `<?php return ['hero' => ['labelKey' => 'admin.common.${CARET}created_by']];`);
		assert.strictEqual(segments[2].length, 2);
	});

	it("complete groups, then branches", () => {
		assert.ok(completions(LIST, `list:\n  titleKey: ${CARET}\n`).includes("admin"));
		assert.deepStrictEqual(completions(LIST, `list:\n  titleKey: admin.${CARET}\n`), ["common", "permissions"]);
		assert.deepStrictEqual(completions(LIST, `list:\n  titleKey: admin.common.cr${CARET}\n`), ["created_by", "only_en"]);
	});

	it("warn when unknown or missing in a locale, but not for a JSON key", () => {
		const messages = problems(LIST, "list:\n  titleKey: admin.common.only_en\n  hintKey: admin.common.missing\n  textKey: auth.whole_key\n");
		assert.deepStrictEqual(messages, [
			"Translation 'admin.common.only_en' missing in: bg",
			"Unknown translation key 'admin.common.missing'",
		]);
	});
});

describe("field paths", () => {
	it("follow a trait relation through config() to a migration column", () => {
		const segments = segmentsAt(LIST, `list:\n  columns:\n    - rel:creator.${CARET}name\n`);
		assert.deepStrictEqual(segments, [
			["app/Traits/HasUserstamps.php: creator"],
			["database/migrations/0001_01_01_000000_create_users_table.php: 'name'"],
		]);
	});

	it("path into declared nested json fields", () => {
		const segments = segmentsAt(LIST, `list:\n  columns:\n    - attrs.${CARET}color\n`);
		assert.ok(segments[0].length > 0);
		assert.deepStrictEqual(segments[1], ["app/Domains/Users/ModelSchema.yaml: color"]);
	});

	it("resolve rel settings against the related model", () => {
		const schema = "app/Domains/Users/ModelSchema.yaml";
		const text = "fields:\n  roles:\n    rel:\n      name: roles\n      title_field: name\n";
		assert.deepStrictEqual(segmentsAt(schema, text.replace("name: roles", `name: ro${CARET}les`)), [["app/Domains/Users/User.php: roles"]]);
		assert.deepStrictEqual(segmentsAt(schema, text.replace("title_field: name", `title_field: na${CARET}me`)),
			[["database/migrations/0001_01_01_000001_create_roles_table.php: 'name'"]]);
	});

	it("complete relations and fields after a relation", () => {
		const names = completions(LIST, `list:\n  columns:\n    - rel:creator.${CARET}\n`);
		for (const name of ["name", "roles", "created_at", "creator", "full_name", "display_name"]) assert.ok(names.includes(name), `${name} in ${names}`);
	});

	it("warn about unknown fields and relations", () => {
		const messages = problems(LIST, "list:\n  columns:\n    - field: rel:creator.nope\n    - nada\n    - rel:ghost.name\n");
		assert.deepStrictEqual(messages, [
			"Unknown field or relation 'nope' on User",
			"Unknown field 'nada' on User",
			"Unknown relation 'ghost' on User",
		]);
	});

	it("include accessors and columns from migration subfolders", () => {
		const p = project();
		const user = modelForSchemaFile(p, path.join(fixture, LIST))!;
		const names = [...fields(p, user).keys()];
		for (const name of ["id", "name", "attrs", "created_by", "updated_at", "full_name", "display_name"]) assert.ok(names.includes(name), name);
		assert.ok(columns(p, "assets").has("code"));
	});
});
