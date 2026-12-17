import * as assert from "node:assert";
import * as path from "node:path";
import { hostsIn } from "../../features/hosts";
import { completionAt, refAt } from "../../features/lookup";
import { columns } from "../../support/migrations";
import { DiskFiles, Project, Target } from "../../support/project";

// SPEC 1.3: list variants, list embeds, `rel.create`, `$listVariant` and layout conditions.

const FIXTURES = path.resolve(__dirname, "../../../test-fixtures");
const CARET = "‸";
const project = () => new Project(path.join(FIXTURES, "laravel"), new DiskFiles());

function show(p: Project, t: Target): string {
	const text = p.files.read(t.file) ?? "";
	return t.start === t.end ? p.rel(t.file) : `${p.rel(t.file)}: ${text.slice(t.start, t.end)}`;
}

function targetsAt(file: string, withCaret: string): string[] {
	const p = project();
	const ref = refAt(hostsIn(p, path.join(p.root, file), withCaret.replace(CARET, "")), withCaret.indexOf(CARET));
	assert.ok(ref, "no reference under the caret");
	return ref.targets().map(t => show(p, t));
}

function problems(file: string, text: string): string[] {
	const p = project();
	return hostsIn(p, path.join(p.root, file), text).flatMap(h => h.problems()).sort((a, b) => a.start - b.start).map(x => x.message);
}

function completions(file: string, withCaret: string): string[] {
	const p = project();
	return completionAt(p, path.join(p.root, file), withCaret.replace(CARET, ""), withCaret.indexOf(CARET))?.variants.map(v => v.label) ?? [];
}

const EDIT = "app/Domains/Users/EditSchema.yaml";
const LIST = "app/Domains/Users/ListSchema.yaml";
const layout = (item: string) => `edit:\n  formLayout:\n${item}`;

describe("list variants and embeds", () => {
	it("a list variant's fields are checked", () => {
		assert.deepStrictEqual(problems(LIST, "lists:\n  page:\n    columns:\n      - nope\n      - field: full_name\n    filters:\n      always: [nope2]\n"),
			["Unknown field 'nope' on User", "Unknown field 'nope2' on User"]);
	});

	it("an embed's columns are the child model's fields; its sort is no field", () => {
		assert.deepStrictEqual(targetsAt(EDIT, layout(`    - list: admin_logins\n      columns: [i${CARET}p]\n`)),
			["database/migrations/0001_01_01_000002_create_admin_logins_table.php: 'ip'"]);
		assert.deepStrictEqual(problems(EDIT, layout("    - list: admin_logins\n      columns: [ip, nope]\n      sort: {field: asc}\n")),
			["Unknown field 'nope' on AdminLogin"]);
	});

	it("rel.create is a resource", () => {
		const schema = "app/Domains/Users/ModelSchema.yaml";
		assert.strictEqual(targetsAt(schema, `fields:\n  roles:\n    rel:\n      name: roles\n      create: us${CARET}ers\n`)[0], "routes/admin.php: 'users'");
		assert.deepStrictEqual(problems(schema, "fields:\n  roles:\n    rel:\n      name: roles\n      create: nope\n"), ["Unknown resource 'nope' (no itti_resource_route)"]);
	});

	it("$listVariant names a key under lists", () => {
		const ctrl = (v: string) => `<?php\nnamespace App\\Domains\\Users;\nclass UsersCtrl extends \\App\\Http\\Controllers\\BaseInertiaCRUDController {\n\tprotected ?string $listVariant = '${v}';\n\tpublic function __construct(User $model) {}\n}\n`;
		assert.deepStrictEqual(targetsAt("app/Domains/Users/UsersCtrl.php", ctrl(`pa${CARET}ge`)), [`${LIST}: page`]);
		assert.deepStrictEqual(problems("app/Domains/Users/UsersCtrl.php", ctrl("nope")), ["No list variant 'nope' in User's ListSchema.yaml"]);
		assert.deepStrictEqual(completions("app/Domains/Users/UsersCtrl.php", ctrl(CARET)), ["page"]);
	});
});

describe("layout conditions", () => {
	it("compared values are not fields", () => {
		assert.deepStrictEqual(problems(EDIT, layout(
			"    - field: full_name\n      when: {status: [draft, published]}\n" +
			"    - section: [full_name]\n      whenNot:\n        status:\n          - draft\n      whenEmpty: {full_name: true}\n")), []);
	});

	it("condition keys are fields, dotted into json", () => {
		assert.deepStrictEqual(targetsAt(EDIT, layout(`    - field: full_name\n      when: {sta${CARET}tus: draft}\n`)), ["app/Domains/Users/ModelSchema.yaml: status"]);
		assert.deepStrictEqual(problems(EDIT, layout("    - field: full_name\n      when:\n        nope: x\n")), ["Unknown field 'nope' on User"]);
		assert.deepStrictEqual(targetsAt(EDIT, layout(`    - field: attrs\n      whenAny: {attrs.si${CARET}ze: small}\n`)), ["app/Domains/Users/ModelSchema.yaml: size"]);
	});

	it("inside a repeater's item, condition keys are item fields", () => {
		const item = (k: string) => layout(`    - repeater: lines\n      item:\n        - field: qty\n          when: {${k}: 1}\n`);
		assert.deepStrictEqual(targetsAt(EDIT, item(`q${CARET}ty`)), ["app/Domains/Users/ModelSchema.yaml: qty"]);
		assert.deepStrictEqual(problems(EDIT, item("nope")), ["Repeater 'lines' items have no field 'nope'"]);
	});

	it("values complete from the field's options and open them", () => {
		assert.deepStrictEqual(completions(EDIT, layout(`    - field: full_name\n      when: {status: ${CARET}}\n`)), ["draft", "published"]);
		assert.deepStrictEqual(completions(EDIT, layout(`    - field: full_name\n      whenNot:\n        status: [draft, ${CARET}]\n`)), ["draft", "published"]);
		assert.deepStrictEqual(completions(EDIT, layout(`    - field: attrs\n      when: {attrs.size: ${CARET}}\n`)), ["small", "large"]);
		assert.deepStrictEqual(completions(EDIT, layout(`    - repeater: lines\n      item:\n        - field: qty\n          when: {kind: ${CARET}}\n`)), ["box", "bag"]);
		assert.deepStrictEqual(completions(EDIT, layout(`    - field: full_name\n      whenEmpty: {full_name: ${CARET}}\n`)), ["true", "false"]);
		assert.deepStrictEqual(targetsAt(EDIT, layout(`    - field: full_name\n      when: {status: dr${CARET}aft}\n`)), ["app/Domains/Users/ModelSchema.yaml: draft"]);
	});

	it("a condition key being typed completes field names", () => {
		const names = completions(EDIT, layout(`    - field: full_name\n      when:\n        sta${CARET}\n`));
		assert.ok(names.includes("status"), names.join());
		assert.deepStrictEqual(problems(EDIT, layout("    - field: full_name\n      when:\n        sta\n")), []);
	});

	it("registry conditions: keys are entry fields, values its options", () => {
		const block = (k: string, v: string) => `<?php return ['hero' => [\n\t'fields' => ['layout' => ['options' => ['wide', ['value' => 'narrow', 'title' => 'Narrow']]], 'title' => []],\n\t'formLayout' => [['field' => 'title', 'when' => ['${k}' => ['wide', '${v}']]]],\n]];\n`;
		assert.deepStrictEqual(problems("config/cms-blocks.php", block("layout", "narrow")), []);
		assert.deepStrictEqual(problems("config/cms-blocks.php", block("nope", "narrow")), ["No field 'nope' in this entry's fields"]);
		// the targets are in the text under test, not the fixture on disk
		const p = project();
		const text = block("layout", "narrow");
		const hosts = hostsIn(p, path.join(p.root, "config/cms-blocks.php"), text);
		const at = (s: string, nth = 0) => text.split(s, nth + 1).join(s).length + 1;
		assert.deepStrictEqual(refAt(hosts, at("'layout'", 1))!.targets().map(t => t.start), [at("'layout'") - 1]);
		assert.deepStrictEqual(refAt(hosts, at("'narrow'", 1))!.targets().map(t => t.start), [at("'narrow'") - 1]);
		assert.deepStrictEqual(completions("config/cms-blocks.php", block("layout", CARET)), ["wide", "narrow"]);
	});
});

describe("tenants branch", () => {
	it("module gates are keys of config/modules.php; a field named module is not one", () => {
		assert.deepStrictEqual(targetsAt(EDIT, layout(`    - field: full_name\n      module: fin${CARET}ance\n`)), ["config/modules.php: 'finance'"]);
		assert.deepStrictEqual(problems(LIST, "list:\n  columns:\n    - field: full_name\n      module: nope\n    - field: notes\n      module: ~\n"),
			["Unknown module 'nope' (config/modules.php)"]);
		assert.deepStrictEqual(problems("app/Domains/Users/ModelSchema.yaml", "fields:\n  module: text\n  notes:\n    module: finance\n"), []);
		assert.deepStrictEqual(completions(EDIT, layout(`    - field: full_name\n      module: ${CARET}\n`)), ["core", "finance"]);
	});

	it("a table named by config() takes the configured name, else the default", () => {
		const p = project();
		assert.deepStrictEqual([...columns(p, "world_countries").keys()], ["iso2"]);
		assert.deepStrictEqual([...columns(p, "cities").keys()], ["name"]);
	});
});
