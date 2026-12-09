import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { hostsIn } from "../../features/hosts";
import { completionAt, refAt } from "../../features/lookup";
import { markersIn } from "../../features/markers";
import { iconIndex, iconSvg } from "../../support/icons";
import { DiskFiles, Project, Target } from "../../support/project";
import { columns } from "../../support/migrations";
import { findRoute, routeIndex } from "../../support/routes";
import { slotsIn } from "../../support/vue";

const FIXTURES = path.resolve(__dirname, "../../../test-fixtures");
const CARET = "‸";

const project = (name = "laravel") => new Project(path.join(FIXTURES, name), new DiskFiles());

function show(p: Project, t: Target): string {
	const text = p.files.read(t.file) ?? "";
	return t.start === t.end ? p.rel(t.file) : `${p.rel(t.file)}: ${text.slice(t.start, t.end)}`;
}

/** The targets of the reference under the caret. */
function targetsAt(file: string, withCaret: string, name = "laravel"): string[] {
	const p = project(name);
	const ref = refAt(hostsIn(p, path.join(p.root, file), withCaret.replace(CARET, "")), withCaret.indexOf(CARET));
	assert.ok(ref, "no reference under the caret");
	return ref.targets().map(t => show(p, t));
}

/** The targets of the reference under the caret in a fixture file, the caret placed mid-way into the first `marker`. */
function targetsIn(file: string, marker: string, name = "laravel"): string[] {
	const p = project(name);
	const text = p.files.read(path.join(p.root, file))!;
	const mid = Math.floor(marker.length / 2);
	return targetsAt(file, text.replace(marker, marker.slice(0, mid) + CARET + marker.slice(mid)), name);
}

/** In file order. */
function problems(file: string, text?: string, name = "laravel"): string[] {
	const p = project(name);
	const full = path.join(p.root, file);
	return hostsIn(p, full, text ?? p.files.read(full)!).flatMap(h => h.problems()).sort((a, b) => a.start - b.start).map(x => x.message);
}

function completions(file: string, withCaret: string): string[] {
	const p = project();
	return completionAt(p, path.join(p.root, file), withCaret.replace(CARET, ""), withCaret.indexOf(CARET))?.variants.map(v => v.label) ?? [];
}

const EDIT = "app/Domains/Users/EditSchema.yaml";

describe("schema layout values", () => {
	it("slots resolve into the domain's page and the components it imports", () => {
		assert.deepStrictEqual(targetsIn(EDIT, "two_factor"), ["resources/js/Pages/Admin/Users/Edit.vue: #two_factor"]);
		assert.deepStrictEqual(targetsIn(EDIT, "locale_switcher"), ["resources/js/Components/LocalizedForm.vue: #locale_switcher"]);
		assert.deepStrictEqual(targetsIn(EDIT, "login_activity"), ["resources/js/Pages/Admin/Users/Edit.vue: #login_activity"]);
	});

	it("slot completion skips inner widgets' slots and keeps dotted names", () => {
		const names = completions(EDIT, `edit:\n  formLayout:\n    - slot: ${CARET}\n`);
		assert.ok(names.includes("field.type") && names.includes("two_factor"), names.join());
		assert.ok(!names.includes("activator"));
	});

	it("an unknown slot warns", () => {
		assert.deepStrictEqual(problems(EDIT, "edit:\n  formLayout:\n    - slot: nowhere\n"), ["No <template #nowhere> in this domain's pages"]);
	});

	it("list: resolves to the route line, the controller and its schemas", () => {
		assert.deepStrictEqual(targetsIn(EDIT, "users.logins"), ["routes/admin.php: 'users.logins'"]);
		assert.deepStrictEqual(targetsAt(EDIT, `edit:\n  formLayout:\n    - list: us${CARET}ers\n`), [
			"routes/admin.php: 'users'",
			"app/Domains/Users/UsersCtrl.php: UsersCtrl",
			"app/Domains/Users/ModelSchema.yaml",
			"app/Domains/Users/ListSchema.yaml",
			"app/Domains/Users/EditSchema.yaml",
		]);
		assert.deepStrictEqual(problems(EDIT, "edit:\n  formLayout:\n    - list: nope\n"), ["Unknown resource 'nope' (no itti_resource_route)"]);
	});

	it("tabTitle resolves to a repeater item field", () => {
		assert.deepStrictEqual(targetsIn(EDIT, "qty"), ["app/Domains/Users/ModelSchema.yaml: qty"]);
		assert.deepStrictEqual(problems(EDIT, "edit:\n  formLayout:\n    - repeater: lines\n      tabTitle: nope\n"), ["Repeater 'lines' items have no field 'nope'"]);
	});

	it("a colspan's item is a field; a repeater's item is not", () => {
		assert.ok(completions(EDIT, `edit:\n  formLayout:\n    - colspan: 2\n      item: ${CARET}\n`).includes("lines"));
		assert.strictEqual(problems(EDIT, "edit:\n  formLayout:\n    - colspan: 2\n      item: nope\n").length, 1);
		assert.ok(completions(EDIT, `edit:\n  formLayout:\n    - colspan: 2\n      item:\n        field: ${CARET}\n`).includes("lines"));
		assert.ok(completions(EDIT, `edit:\n  formLayout:\n    - colspan: 2\n      item:\n        section:\n          - ${CARET}\n`).includes("lines"));
		assert.deepStrictEqual(problems(EDIT, "edit:\n  formLayout:\n    - repeater: lines\n      item:\n        - nope\n        - colspan: 2\n          item: nope\n"), []);
	});

	it("a repeater needs an array-item", () => {
		assert.deepStrictEqual(problems(EDIT, "edit:\n  formLayout:\n    - repeater: lines\n    - repeater: notes\n"),
			["'notes' has no array-item in ModelSchema.yaml, so it cannot be a repeater"]);
	});
});

describe("config registries", () => {
	it("html-preset resolves in YAML and PHP, and warns when unknown", () => {
		assert.deepStrictEqual(targetsIn("app/Domains/Users/ModelSchema.yaml", "minimal"), ["config/rich-text.php: 'minimal'"]);
		assert.deepStrictEqual(targetsIn("config/cms-blocks.php", "minimal"), ["config/rich-text.php: 'minimal'"]);
		assert.deepStrictEqual(problems("x/ListSchema.yaml", "list:\n  html-preset: fancy\n"), ["Unknown rich-text preset 'fancy' (config/rich-text.php)"]);
	});

	it("navigation routes resolve, through group prefixes and loops", () => {
		assert.deepStrictEqual(targetsIn("config/navigation.php", "admin.home"), ["routes/admin.php: 'admin.home'"]);
		assert.deepStrictEqual(targetsIn("config/navigation.php", "users.index"), ["routes/admin.php: 'users'"]);
		assert.deepStrictEqual(targetsIn("config/navigation.php", "users.*"), ["routes/admin.php: 'users'"]);
		assert.deepStrictEqual(targetsIn("config/navigation.php", "central.req.assets.edit"), ['routes/central.php: "req.$subject.edit"']);
		assert.deepStrictEqual(targetsIn("config/navigation.php", "central.tools.*"), ["routes/central.php: 'run'"]);
		assert.deepStrictEqual(targetsIn("config/navigation.php", "central.dyn.anything.show"), ['routes/central.php: "dyn.$u.show"']);
		assert.deepStrictEqual(problems("config/navigation.php"), ["No route matches 'nothing.*'", "Unknown route 'no.such.route'"]);
	});

	it("the route index expands loops, applies prefixes and keeps group prefixes out", () => {
		const index = routeIndex(project());
		for (const name of ["central.req.assets.edit", "central.req.staff.edit", "central.tools.run", "central.admin_users.logins.edit", "users.exportList", "users.logins.index"]) {
			assert.ok(index.routes.has(name), name);
		}
		assert.ok(!index.routes.has("central.") && !index.routes.has("run") && !index.routes.has("users.logins.create"));
		assert.ok(findRoute(index, "central.dyn.x.show") && !findRoute(index, "central.dyn.x.y.show"));
	});

	it("views and partials resolve to Blade files", () => {
		assert.deepStrictEqual(targetsIn("config/navigation.php", "public.types.content"), ["resources/views/public/types/content.blade.php"]);
		assert.deepStrictEqual(targetsIn("config/cms-blocks.php", "=> 'hero'"), ["resources/views/public/blocks/hero.blade.php"]);
		assert.deepStrictEqual(targetsAt("app/Cms/Types/Page.php", `<?php class Page { public function view(): string { return 'public.types.con${CARET}tent'; } }`),
			["resources/views/public/types/content.blade.php"]);
	});

	it("block formLayout names resolve to the entry's fields; props are not fields", () => {
		assert.deepStrictEqual(targetsIn("config/cms-blocks.php", "'title',"), ["config/cms-blocks.php: 'title'"]);
		assert.deepStrictEqual(targetsIn("config/cms-blocks.php", "=> 'body'"), ["config/cms-blocks.php: 'body'"]);
		assert.deepStrictEqual(problems("config/cms-blocks.php"), ["No field 'missing' in this entry's fields"]);
	});

	it("a registry colspan's item is a field; a repeater's item is not", () => {
		const text = "<?php return ['x' => ['fields' => ['a' => []], 'formLayout' => ["
			+ "['colspan' => 2, 'item' => 'b'], ['colspan' => 2, 'item' => ['field' => 'c']], ['repeater' => 'a', 'item' => ['d']]]]];";
		assert.deepStrictEqual(problems("config/cms-popups.php", text), ["No field 'b' in this entry's fields", "No field 'c' in this entry's fields"]);
	});
});

describe("mail templates", () => {
	it("codes and placeholders resolve from the senders", () => {
		const mailer = "app/Mail/RegistrationMailer.php";
		assert.deepStrictEqual(targetsIn(mailer, "'welcome', ["), ["config/mail-templates.php: 'welcome'"]);
		assert.deepStrictEqual(targetsIn(mailer, "user_name"), ["config/mail-templates.php: 'user_name'"]);
		// `$code = 'welcome';`, later passed as the code
		assert.deepStrictEqual(targetsIn(mailer, "'welcome';"), ["config/mail-templates.php: 'welcome'"]);
		assert.deepStrictEqual(problems(mailer), ["Mail 'welcome' declares no placeholder 'nope'"]);
	});

	it("{{ placeholders }} in the templates are checked", () => {
		assert.deepStrictEqual(targetsIn("config/mail-templates.php", "user_name }}"), ["config/mail-templates.php: 'user_name'"]);
		assert.deepStrictEqual(problems("config/mail-templates.php"), ["Mail 'welcome' declares no placeholder 'ghost'"]);
	});
});

describe("permissions", () => {
	it("resolve into the map and translations, method ones as classScope@perm", () => {
		assert.deepStrictEqual(targetsIn("app/Domains/Users/UsersCtrl.php", "'admin'"), [
			"database/permissions.php: 'admin'",
			"resources/lang/en/admin.php: 'admin'",
		]);
		assert.deepStrictEqual(problems("app/Domains/Users/UsersCtrl.php"), [
			"No admin.permissions.admin translation in: bg",
			"'admin@reset' is not in database/permissions.php — run `php artisan permissions:build --preserve`",
			"No admin.permissions.admin@reset translation in: en, bg",
		]);
	});

	it("follow the scope's own map and translations", () => {
		const ctrl = "<?php namespace App\\Domains\\Central\\X; use App\\Auth\\Restricted;\n" +
			"#[Restricted('admin', 'Administration', scope: 'central')]\nclass XCtrl {\n" +
			"#[Restricted('reset')] public function reset() {}\n#[Restricted('staff')] public function staff() {}\n}";
		assert.deepStrictEqual(problems("app/Domains/Central/X/XCtrl.php", ctrl, "tenants"), [
			"No admin.permissions.central.admin translation in: bg",
			"'admin@staff' is not in database/permissions/central.php — run `php artisan permissions:build --preserve`",
			"No admin.permissions.central.admin@staff translation in: bg",
		]);
		assert.deepStrictEqual(targetsAt("app/Domains/Central/X/XCtrl.php", ctrl.replace("'reset'", `'re${CARET}set'`), "tenants"), [
			"database/permissions/central.php: 'admin@reset'",
			"resources/lang/en/admin.php: 'admin@reset'",
			"resources/lang/bg/admin.php: 'admin@reset'",
		]);
	});
});

describe("icons", () => {
	it("resolve in YAML, PHP, JS and Vue attributes, and warn when unknown", () => {
		const scss = "node_modules/@mdi/font/scss/_variables.scss: home";
		assert.deepStrictEqual(targetsAt("x/ListSchema.yaml", `list:\n  icon: mdi-ho${CARET}me\n`), [scss]);
		assert.deepStrictEqual(targetsAt("config/x.php", `<?php return ['icon' => 'mdi-ho${CARET}me'];`), [scss]);
		assert.deepStrictEqual(targetsAt("resources/js/x.js", `const icon = 'mdi-ho${CARET}me'`), [scss]);
		assert.deepStrictEqual(targetsAt("resources/js/X.vue", `<template><v-icon icon="mdi-ho${CARET}me"/></template>`), [scss]);
		assert.deepStrictEqual(problems("resources/js/X.vue", `<template><v-icon icon="mdi-nope"/></template>`), ["Unknown icon 'mdi-nope'"]);
		assert.deepStrictEqual(completions("x/ListSchema.yaml", `list:\n  icon: mdi-${CARET}\n`), ["mdi-account", "mdi-home"]);
	});

	it("draw from the real font", function () {
		const real = new Project(process.env.ITTI_LARAVEL_ROOT ?? "", new DiskFiles());
		const index = iconIndex(real);
		if (!index || !fs.existsSync(index.fontFile)) this.skip();
		// MDI's own home path, M10,20V14H14V20H19V12H22L12,3L2,12H5V20H10Z, to within the font's 512-unit grid
		assert.match(iconSvg(index!, "mdi-home", "#000")!, /^<svg [^>]+viewBox="0 0 24 24"><path fill="#000" d="M5\.02 20\.02L9\.98 20\.02L9\.98 14\.02/);
	});
});

describe("spec 1.1", () => {
	it("slots under a wrapper element count; slots inside a slot's content do not", () => {
		const page = "<template>\n  <div>\n    <super-edit-form>\n      <template #wrapped><menu-x><template #inner>x</template></menu-x></template>\n" +
			"    </super-edit-form>\n  </div>\n</template>";
		assert.deepStrictEqual(slotsIn("Edit.vue", page).map(s => s.name), ["wrapped"]);
	});

	it("table renames move the columns, and down() is ignored", () => {
		const p = project();
		assert.deepStrictEqual([...columns(p, "partners").keys()], ["name", "created_at", "updated_at"]);
		assert.ok(!columns(p, "vendors").size && !columns(p, "business_partners").size);
	});

	it("a bare mdi- is not an icon, but still completes", () => {
		assert.deepStrictEqual(problems("resources/js/icons.js", "const a = 'mdi-' + name; const b = 'mdi-nope'"), ["Unknown icon 'mdi-nope'"]);
		assert.deepStrictEqual(completions("resources/js/icons.js", `const a = 'mdi-${CARET}'`), ["mdi-account", "mdi-home"]);
	});
});

describe("navigation markers", () => {
	it("a controller lists its domain", () => {
		const p = project();
		const file = path.join(p.root, "app/Domains/Users/UsersCtrl.php");
		const markers = markersIn(p, file, p.files.read(file)!);
		assert.deepStrictEqual(markers.map(m => m.title), ["Domain of User"]);
		assert.deepStrictEqual(markers[0].targets.map(t => show(p, t)), [
			"app/Domains/Users/User.php: User",
			"app/Domains/Users/ModelSchema.yaml",
			"app/Domains/Users/ListSchema.yaml",
			"app/Domains/Users/EditSchema.yaml",
			"resources/js/Pages/Admin/Users/Edit.vue",
			"routes/admin.php: 'users'",
		]);
	});

	it("a schema file's first key lists the domain", () => {
		const p = project();
		const file = path.join(p.root, EDIT);
		assert.deepStrictEqual(markersIn(p, file, p.files.read(file)!).map(m => [m.title, m.targets.length]), [["Domain of User", 6]]);
	});

	it("a slot in an imported component lists the schema values that use it", () => {
		const p = project();
		const file = path.join(p.root, "resources/js/Components/LocalizedForm.vue");
		const markers = markersIn(p, file, p.files.read(file)!);
		assert.deepStrictEqual(markers.map(m => m.title), ["Schema uses of slot 'locale_switcher'"]);
		assert.deepStrictEqual(markers[0].targets.map(t => show(p, t)), ["app/Domains/Users/EditSchema.yaml: locale_switcher"]);
	});
});
