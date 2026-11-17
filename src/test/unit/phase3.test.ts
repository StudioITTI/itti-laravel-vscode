import * as assert from "node:assert";
import * as path from "node:path";
import { hostsIn } from "../../features/hosts";
import { addTranslationEdits } from "../../features/translations";
import { declarationAt, Decl, Edit, findUsages, renameEdits } from "../../features/usages";
import { DiskFiles, Project } from "../../support/project";

const ROOT = path.resolve(__dirname, "../../../test-fixtures/laravel");
const project = () => new Project(ROOT, new DiskFiles());

/** The declaration under the middle of the first `marker` in a fixture file. */
function declAt(p: Project, file: string, marker: string): Decl | undefined {
	const full = path.join(ROOT, file);
	const text = p.files.read(full)!;
	const at = text.indexOf(marker);
	assert.ok(at >= 0, `${marker} not in ${file}`);
	return declarationAt(p, full, text, at + Math.floor(marker.length / 2));
}

function usageFiles(p: Project, decl: Decl): string[] {
	return findUsages(p, decl).map(u => `${p.rel(u.file)}: ${u.text}`).sort();
}

/** The fixture files the edits change, as they would read afterwards. */
function applied(p: Project, edits: Edit[]): Map<string, string> {
	const out = new Map<string, string>();
	const byFile = new Map<string, Edit[]>();
	for (const e of edits) byFile.set(e.file, [...byFile.get(e.file) ?? [], e]);
	for (const [file, list] of byFile) {
		let text = p.files.read(file)!;
		for (const e of [...list].sort((a, b) => b.start - a.start)) text = text.slice(0, e.start) + e.text + text.slice(e.end);
		out.set(p.rel(file), text);
	}
	return out;
}

describe("find references", () => {
	it("from a relation method, to the rel: paths using it", () => {
		const p = project();
		const decl = declAt(p, "app/Traits/HasUserstamps.php", "creator():")!;
		assert.strictEqual(decl.kind, "method");
		assert.deepStrictEqual(usageFiles(p, decl), ["app/Domains/Users/ListSchema.yaml: creator"]);
	});

	it("from a lang key, in every locale, to YAML, PHP and Vue", () => {
		const p = project();
		const decl = declAt(p, "resources/lang/en/admin.php", "'created_by'")!;
		assert.strictEqual(decl.kind, "lang");
		assert.strictEqual(decl.targets.length, 2);
		assert.deepStrictEqual(usageFiles(p, decl), [
			"app/Domains/Users/ListSchema.yaml: created_by",
			"config/cms-blocks.php: created_by",
			"resources/js/Pages/Admin/Users/Edit.vue: created_by",
		]);
	});

	it("from a migration column, a ModelSchema key, a slot, a placeholder, a permission", () => {
		const p = project();
		assert.deepStrictEqual(usageFiles(p, declAt(p, "database/migrations/0001_01_01_000000_create_users_table.php", "'name'")!),
			["app/Domains/Users/ListSchema.yaml: name"]);
		assert.deepStrictEqual(usageFiles(p, declAt(p, "app/Domains/Users/ModelSchema.yaml", "attrs")!), ["app/Domains/Users/ListSchema.yaml: attrs"]);
		assert.deepStrictEqual(usageFiles(p, declAt(p, "resources/js/Pages/Admin/Users/Edit.vue", "#two_factor")!), ["app/Domains/Users/EditSchema.yaml: two_factor"]);
		assert.deepStrictEqual(usageFiles(p, declAt(p, "config/mail-templates.php", "'user_name' =>")!), [
			"app/Mail/RegistrationMailer.php: user_name",
			"config/mail-templates.php: user_name",
		]);
		const permission = declAt(p, "database/permissions.php", "'admin'")!;
		assert.ok(!permission.renamable);
		assert.deepStrictEqual(usageFiles(p, permission), ["app/Domains/Users/UsersCtrl.php: admin"]);
	});

	it("from a usage: what it points at", () => {
		const p = project();
		assert.deepStrictEqual(usageFiles(p, declAt(p, "app/Domains/Users/ListSchema.yaml", "full_name")!), ["app/Domains/Users/ListSchema.yaml: full_name"]);
	});
});

describe("rename", () => {
	it("a relation method rewrites its rel: paths, not the method (the PHP extension does that)", () => {
		const p = project();
		const files = applied(p, renameEdits(p, declAt(p, "app/Traits/HasUserstamps.php", "creator():")!, "author"));
		assert.deepStrictEqual([...files.keys()], ["app/Domains/Users/ListSchema.yaml"]);
		assert.ok(files.get("app/Domains/Users/ListSchema.yaml")!.includes("- rel:author.name"));
	});

	it("an accessor keeps the derived snake_case name", () => {
		const p = project();
		const files = applied(p, renameEdits(p, declAt(p, "app/Domains/Users/User.php", "getFullNameAttribute")!, "getDisplayNameAttribute"));
		assert.ok(files.get("app/Domains/Users/ListSchema.yaml")!.includes("- display_name\n"));
	});

	it("a lang key renames in every locale and every usage", () => {
		const p = project();
		const files = applied(p, renameEdits(p, declAt(p, "resources/lang/en/admin.php", "'created_by'")!, "made_by"));
		assert.ok(files.get("resources/lang/en/admin.php")!.includes("'made_by' => 'Created by'"));
		assert.ok(files.get("resources/lang/bg/admin.php")!.includes("'made_by' => 'Създаден от'"));
		assert.ok(files.get("app/Domains/Users/ListSchema.yaml")!.includes("titleKey: admin.common.made_by"));
		assert.ok(files.get("resources/js/Pages/Admin/Users/Edit.vue")!.includes("t('admin.common.made_by')"));
		assert.ok(files.get("config/cms-blocks.php")!.includes("'labelKey' => 'admin.common.made_by'"));
	});

	it("starts from a lang key's last segment, not from its others", () => {
		const p = project();
		const last = declAt(p, "app/Domains/Users/ListSchema.yaml", "created_by")!;
		assert.ok(last.renamable);
		assert.strictEqual(last.targets.length, 2);
		assert.ok(!declAt(p, "app/Domains/Users/ListSchema.yaml", "common")?.renamable);
	});

	it("a ModelSchema field key renames its key and the paths through it", () => {
		const p = project();
		const files = applied(p, renameEdits(p, declAt(p, "app/Domains/Users/ModelSchema.yaml", "attrs")!, "extras"));
		assert.ok(files.get("app/Domains/Users/ModelSchema.yaml")!.startsWith("fields:\n  extras:\n"));
		assert.ok(files.get("app/Domains/Users/ListSchema.yaml")!.includes("- extras.color"));
	});
});

describe("add translation", () => {
	it("is offered on both translation warnings", () => {
		const p = project();
		const problems = hostsIn(p, path.join(ROOT, "x/ListSchema.yaml"), "list:\n  titleKey: admin.common.brand_new\n  hintKey: admin.common.only_en\n")
			.flatMap(h => h.problems());
		assert.deepStrictEqual(problems.map(x => x.addTranslation), [
			{ segments: ["admin", "common", "brand_new"], locales: ["en", "bg"] },
			{ segments: ["admin", "common", "only_en"], locales: ["bg"] },
		]);
	});

	it("appends after the last entry, copying another locale's text or making the key readable", () => {
		const p = project();
		const files = applied(p, [
			...addTranslationEdits(p, ["admin", "common", "brand_new"], ["en", "bg"]),
		]);
		assert.ok(files.get("resources/lang/en/admin.php")!.includes("\t\t'only_en' => 'Only here',\n\t\t'brand_new' => 'Brand new',\n\t],"));
		assert.ok(files.get("resources/lang/bg/admin.php")!.includes("\t\t'created_by' => 'Създаден от',\n\t\t'brand_new' => 'Brand new',\n\t],"));
		const copied = applied(p, addTranslationEdits(p, ["admin", "common", "only_en"], ["bg"]));
		assert.ok(copied.get("resources/lang/bg/admin.php")!.includes("'only_en' => 'Only here',"));
	});

	it("builds the missing arrays", () => {
		const p = project();
		const files = applied(p, addTranslationEdits(p, ["admin", "fresh", "key_one"], ["bg"]));
		assert.ok(files.get("resources/lang/bg/admin.php")!.includes("\t],\n\t'fresh' => ['key_one' => 'Key one'],\n];"));
	});
});
