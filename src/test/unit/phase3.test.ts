import * as assert from "node:assert";
import * as path from "node:path";
import { hostsIn } from "../../features/hosts";
import { addJsonTranslationEdits, addTranslationEdits } from "../../features/translations";
import { completionAt } from "../../features/lookup";
import { declarationAt, Decl, Edit, findUsages, otherLocales, renameEdits } from "../../features/usages";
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

describe("go to the other locales", () => {
	function others(p: Project, file: string, marker: string): string[] | undefined {
		const full = path.join(ROOT, file);
		const text = p.files.read(full)!;
		return otherLocales(p, full, text, text.indexOf(marker) + 2)?.targets
			.map(t => `${p.rel(t.file)}: ${p.files.read(t.file)!.slice(t.start, t.end)}`);
	}

	it("from a lang key, a leaf or a branch, both ways", () => {
		const p = project();
		assert.deepStrictEqual(others(p, "resources/lang/en/admin.php", "'created_by'"), ["resources/lang/bg/admin.php: 'created_by'"]);
		assert.deepStrictEqual(others(p, "resources/lang/bg/admin.php", "'created_by'"), ["resources/lang/en/admin.php: 'created_by'"]);
		assert.deepStrictEqual(others(p, "resources/lang/en/admin.php", "'common'"), ["resources/lang/bg/admin.php: 'common'"]);
		assert.deepStrictEqual(others(p, "resources/lang/en/admin.php", "'only_en'"), []);
	});

	it("from a frontend key; not from a value or another file", () => {
		const p = project();
		assert.deepStrictEqual(others(p, "lang/en.json", '"admin.chrome.cancel"'), ['lang/bg.json: "admin.chrome.cancel"']);
		assert.deepStrictEqual(others(p, "lang/en.json", '"admin.chrome.only_en"'), []);
		assert.strictEqual(others(p, "lang/en.json", '"Cancel"'), undefined);
		assert.strictEqual(others(p, "database/permissions.php", "'admin'"), undefined);
	});
});

describe("find references", () => {
	it("from a relation method, to the rel: paths using it", () => {
		const p = project();
		const decl = declAt(p, "app/Traits/HasUserstamps.php", "creator():")!;
		assert.strictEqual(decl.kind, "method");
		assert.deepStrictEqual(usageFiles(p, decl), ["app/Domains/Users/ListSchema.yaml: creator"]);
	});

	it("from a lang key, in every locale, to YAML and PHP (a Vue t() is a frontend key)", () => {
		const p = project();
		const decl = declAt(p, "resources/lang/en/admin.php", "'created_by'")!;
		assert.strictEqual(decl.kind, "lang");
		assert.strictEqual(decl.targets.length, 2);
		assert.deepStrictEqual(usageFiles(p, decl), [
			"app/Domains/Users/ListSchema.yaml: created_by",
			"config/cms-blocks.php: created_by",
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
		assert.deepStrictEqual(usageFiles(p, declAt(p, "app/Domains/Users/ListSchema.yaml", "full_name")!), ["app/Domains/Users/ListSchema.yaml: full_name", "app/Domains/Users/ListSchema.yaml: full_name"]);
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

describe("frontend keys", () => {
	const VUE = "resources/js/Pages/Admin/Users/Edit.vue";

	it("complete from the JSON keys, segment by segment", () => {
		const p = project();
		const at = (text: string) => completionAt(p, path.join(ROOT, VUE), text.replace("‸", ""), text.indexOf("‸"))?.variants.map(v => v.label);
		assert.deepStrictEqual(at("t('admin.‸')"), ["chrome"]);
		assert.deepStrictEqual(at("t('admin.chrome.‸')"), ["cancel", "only_en"]);
	});

	it("warn over the JSON locales and offer the JSON quick fix", () => {
		const p = project();
		const problems = hostsIn(p, path.join(ROOT, VUE), "t('admin.chrome.brand_new'); t('admin.chrome.only_en'); t('admin.common.created_by')")
			.flatMap(h => h.problems());
		assert.deepStrictEqual(problems.map(x => [x.message, x.addTranslation?.json]), [
			["Unknown translation key 'admin.chrome.brand_new'", true],
			["Translation 'admin.chrome.only_en' missing in: bg", true],
			// in resources/lang, but the SPA never reads that
			["Unknown translation key 'admin.common.created_by'", true],
		]);
		const files = applied(p, addJsonTranslationEdits(p, "admin.chrome.brand_new", ["en", "bg"]));
		assert.strictEqual(files.get("lang/bg.json"),
			'{\n    "auth.whole_key": "Ключ, който Laravel чете цял от JSON файла",\n    "admin.chrome.cancel": "Отказ",\n    "admin.chrome.brand_new": "Brand new"\n}\n');
		assert.ok(files.get("lang/en.json")!.endsWith('"admin.chrome.only_en": "Only here",\n    "admin.chrome.brand_new": "Brand new"\n}\n'));
		assert.ok(applied(p, addJsonTranslationEdits(p, "admin.chrome.only_en", ["bg"])).get("lang/bg.json")!.includes('"admin.chrome.only_en": "Only here"\n}'));
	});

	it("find their t() calls from the JSON key, and rename the last segment everywhere", () => {
		const p = project();
		const decl = declAt(p, "lang/en.json", "admin.chrome.cancel")!;
		assert.strictEqual(decl.kind, "frontend");
		assert.strictEqual(decl.targets.length, 2);
		assert.deepStrictEqual(usageFiles(p, decl), [`${VUE}: cancel`]);
		const files = applied(p, renameEdits(p, decl, "abort"));
		assert.ok(files.get("lang/en.json")!.includes('"admin.chrome.abort": "Cancel"'));
		assert.ok(files.get("lang/bg.json")!.includes('"admin.chrome.abort": "Отказ"'));
		assert.ok(files.get(VUE)!.includes("t('admin.chrome.abort')"));
	});

	it("rename from a usage's last segment only", () => {
		const p = project();
		const last = declAt(p, VUE, "cancel")!;
		assert.ok(last.renamable && last.kind === "frontend" && last.targets.length === 2);
		const other = declAt(p, VUE, "chrome")!;
		assert.ok(!other.renamable);
		assert.deepStrictEqual(usageFiles(p, other), [`${VUE}: cancel`]);
	});
});
