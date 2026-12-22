import * as path from "node:path";
import { isMap, isScalar, isSeq, Pair } from "yaml";
import { isJsonLangFile, jsonTarget, parseJsonObject, resolveJson } from "../support/jsonLang";
import { langTarget, resolveLang } from "../support/lang";
import { snake } from "../support/models";
import { ancestors, nodeTarget, parentMap, parsePhp, PhpNode, statements, stringValue, walk } from "../support/php";
import { norm, Project, Target } from "../support/project";
import { slotsIn } from "../support/vue";
import { keyText, parseYaml } from "../support/yaml";
import { hostsIn } from "./hosts";
import { refAt } from "./lookup";

/** A text change: replace `start`–`end` of `file` with `text`. */
export interface Edit {
	file: string;
	start: number;
	end: number;
	text: string;
}

export type DeclKind = "lang" | "frontend" | "permission" | "placeholder" | "column" | "method" | "yaml-key" | "slot";

/** What find-references and rename start from (SPEC §8): the declared things, and the words their usages contain. */
export interface Decl {
	kind: DeclKind;
	/** every declaration renamed together: a lang key in each locale, otherwise one */
	targets: Target[];
	words: string[];
	/** the range under the cursor, and its text: what a rename replaces there */
	start: number;
	end: number;
	name: string;
	/** renamed through the editor's rename (not methods: the PHP extension owns those) */
	renamable: boolean;
}

export interface Usage {
	file: string;
	start: number;
	end: number;
	text: string;
}

const LANG_FILE = /^(resources\/)?lang\/[^/]+\/[^/]+\.php$/;
const PERMISSION_FILE = /^database\/permissions(\.php|\/[^/]+\.php)$/;
const LEGACY_ACCESSOR = /^get(\w+)Attribute$/;

/** The declaration under `offset`, or the declarations a usage under it points at. */
export function declarationAt(project: Project, file: string, text: string, offset: number): Decl | undefined {
	const ext = path.extname(file).toLowerCase();
	const own = ext === ".php" ? phpDeclaration(project, file, text, offset)
		: (ext === ".yaml" || ext === ".yml") && file.endsWith("Schema.yaml") ? yamlDeclaration(file, text, offset)
		: ext === ".vue" ? slotDeclaration(file, text, offset)
		: ext === ".json" && isJsonLangFile(project, file) ? jsonDeclaration(project, file, text, offset)
		: undefined;
	return own ?? usageDeclaration(project, file, text, offset);
}

/** On a key in a lang file: its whole range, and the same key in every other locale (SPEC §8.1). */
export function otherLocales(project: Project, file: string, text: string, offset: number): { start: number; end: number; targets: Target[] } | undefined {
	if (!LANG_FILE.test(project.rel(file)) && !isJsonLangFile(project, file)) return undefined;
	const targets = declarationAt(project, file, text, offset)?.targets ?? [];
	const self = targets.find(t => norm(t.file) === norm(file) && offset >= t.start && offset <= t.end);
	return self && { start: self.start, end: self.end, targets: targets.filter(t => t !== self) };
}

/** A key of a JSON lang file: a frontend key, in every locale; renamed by its last segment (SPEC §8.1, §8.3). */
function jsonDeclaration(project: Project, file: string, text: string, offset: number): Decl | undefined {
	const entry = parseJsonObject(text).entries.find(e => offset >= e.start && offset <= e.end);
	if (!entry) return undefined;
	const name = entry.key.split(".").pop()!;
	const targets = resolveJson(project, entry.key).map(jsonTarget);
	return {
		kind: "frontend", targets: targets.length ? targets : [{ file, start: entry.start, end: entry.end }], words: [name],
		start: entry.end - 1 - name.length, end: entry.end - 1, name, renamable: true,
	};
}

function phpDeclaration(project: Project, file: string, text: string, offset: number): Decl | undefined {
	const ast = parsePhp(text);
	if (!ast) return undefined;
	const parents = parentMap(ast);
	const rel = project.rel(file);
	let found: Decl | undefined;
	walk(ast, n => {
		if (found || !n.loc || offset < n.loc.start.offset || offset > n.loc.end.offset) return false;
		if (n.kind === "method" && n.name?.loc && offset >= n.name.loc.start.offset && offset <= n.name.loc.end.offset) {
			found = methodDeclaration(file, n);
			return false;
		}
		if (n.kind === "string") {
			found = stringDeclaration(project, file, rel, n, parents);
			return false;
		}
		return true;
	});
	return found;
}

function methodDeclaration(file: string, method: PhpNode): Decl {
	const name: string = method.name.name;
	const legacy = LEGACY_ACCESSOR.exec(name)?.[1];
	const target = nodeTarget(file, method.name);
	return {
		kind: "method", targets: [target], start: target.start, end: target.end, name, renamable: false,
		words: [...new Set([name, ...legacy ? [snake(legacy)] : [], snake(name)])],
	};
}

/** SPEC §8.1: the PHP strings that are declarations in their own right. */
function stringDeclaration(project: Project, file: string, rel: string, n: PhpNode, parents: Map<PhpNode, PhpNode>): Decl | undefined {
	const owner = parents.get(n);
	const isKey = owner?.kind === "entry" && owner.key === n;
	const value: string = n.value;
	const target = nodeTarget(file, n);
	const base = { start: target.start + 1, end: target.end - 1, name: value, targets: [target] };
	const word = value.split(".").pop()!.split("@").pop()!;

	if (isKey && LANG_FILE.test(rel)) {
		const key = [path.basename(file, ".php"), ...ancestors(n, parents).filter(a => a.kind === "entry").map(a => stringValue(a.key) ?? "").reverse()];
		const targets = resolveLang(project, key).filter(x => x.key).map(langTarget);
		return { ...base, kind: "lang", targets: targets.length ? targets : [target], words: [word], renamable: true };
	}
	if (isKey && PERMISSION_FILE.test(rel)) return { ...base, kind: "permission", words: [word], renamable: false };
	if (isKey && rel === "config/mail-templates.php") {
		const holder = parents.get(parents.get(owner)!);
		if (holder?.kind === "entry" && stringValue(holder.key) === "placeholders") return { ...base, kind: "placeholder", words: [word], renamable: true };
	}
	if (rel.startsWith("database/migrations/") && owner?.kind === "call" && owner.arguments?.[0] === n
		&& owner.what?.kind === "propertylookup" && owner.what.what?.kind === "variable") {
		return { ...base, kind: "column", words: [word], renamable: true };
	}
	return undefined;
}

/** A key of a schema YAML; renamable when it is a field under a `fields:` mapping. */
function yamlDeclaration(file: string, text: string, offset: number): Decl | undefined {
	let found: Decl | undefined;
	const visit = (node: unknown, parentKey?: string) => {
		if (found) return;
		if (isMap(node)) {
			for (const pair of node.items as Pair[]) {
				const key = pair.key;
				if (isScalar(key) && key.range && offset >= key.range[0] && offset <= key.range[1]) {
					const name = keyText(pair);
					const target = { file, start: key.range[0], end: key.range[1] };
					found = { kind: "yaml-key", targets: [target], words: [name], start: target.start, end: target.end, name, renamable: parentKey === "fields" };
					return;
				}
				visit(pair.value, keyText(pair));
			}
		}
		else if (isSeq(node)) {
			for (const item of node.items) visit(item);
		}
	};
	visit(parseYaml(text).contents);
	return found;
}

function slotDeclaration(file: string, text: string, offset: number): Decl | undefined {
	const slot = slotsIn(file, text).find(s => offset >= s.target.start && offset <= s.target.end);
	if (!slot) return undefined;
	return {
		kind: "slot", targets: [slot.target], words: [slot.name.split(".").pop()!],
		start: slot.target.start, end: slot.target.end, name: slot.name, renamable: false,
	};
}

/** On a usage: what it points at. Only a lang key's last segment renames from here (SPEC §8.3). */
function usageDeclaration(project: Project, file: string, text: string, offset: number): Decl | undefined {
	const hosts = hostsIn(project, file, text);
	const ref = refAt(hosts, offset);
	if (!ref) return undefined;
	const targets = ref.targets();
	if (!targets.length) return undefined;
	const name = text.slice(ref.start, ref.end);
	const host = hosts.find(h => h.refs.includes(ref))!;
	const last = host.refs[host.refs.length - 1];
	if (ref.usage !== undefined) {
		// a frontend key: any segment finds the key's usages; only the last renames
		return {
			kind: "frontend", targets, words: [text.slice(last.start, last.end)],
			start: ref.start, end: ref.end, name, renamable: ref.usage,
		};
	}
	const isLangLast = targets.every(t => LANG_FILE.test(project.rel(t.file)) && t.end > t.start) && last === ref;
	return {
		kind: isLangLast ? "lang" : "yaml-key", targets, words: [name],
		start: ref.start, end: ref.end, name, renamable: isLangLast,
	};
}

/** Files that may hold usages: schema YAML, PHP under app/config/routes, the frontend. */
function candidateFiles(project: Project): string[] {
	return project.cached("usage:files", () => [
		...project.files.list(project.abs("app"), n => /\.(ya?ml|php)$/.test(n)),
		...project.files.list(project.abs("config"), n => n.endsWith(".php")),
		...project.files.list(project.abs("routes"), n => n.endsWith(".php")),
		...project.files.list(project.abs("resources/js"), n => /\.(vue|js|ts|mjs)$/.test(n)),
	]);
}

const same = (a: Target, b: Target) => a.start === b.start && norm(a.file) === norm(b.file);

/** SPEC §8.2: every reference in the project whose targets include one of `decl`'s. */
export function findUsages(project: Project, decl: Decl): Usage[] {
	const out: Usage[] = [];
	for (const file of candidateFiles(project)) {
		const text = project.files.read(file);
		if (!text || !decl.words.some(w => text.includes(w))) continue;
		for (const host of hostsIn(project, file, text)) {
			for (const ref of host.refs) {
				if (ref.usage === false) continue;
				if (ref.start < ref.end && ref.targets().some(t => decl.targets.some(d => same(t, d)))) {
					out.push({ file, start: ref.start, end: ref.end, text: text.slice(ref.start, ref.end) });
				}
			}
		}
	}
	return out;
}

/** SPEC §8.3: the edits renaming a declaration and its usages; the accessor rule keeps derived names derived. */
export function renameEdits(project: Project, decl: Decl, newName: string): Edit[] {
	const legacy = LEGACY_ACCESSOR.exec(newName)?.[1];
	const derived = snake(legacy ?? newName);
	const edits: Edit[] = findUsages(project, decl).map(u => ({
		file: u.file, start: u.start, end: u.end,
		text: decl.kind === "method" && u.text !== decl.name && decl.words.includes(u.text) ? derived : newName,
	}));
	if (decl.kind === "frontend") {
		// the last segment of each locale's whole JSON key
		for (const t of decl.targets) {
			const key = project.files.read(t.file)?.slice(t.start + 1, t.end - 1) ?? "";
			edits.push({ file: t.file, start: t.start + 1 + key.lastIndexOf(".") + 1, end: t.end - 1, text: newName });
		}
	}
	else if (decl.kind !== "method") {
		for (const t of decl.targets) {
			const quoted = decl.kind !== "yaml-key" && decl.kind !== "slot";
			edits.push({ file: t.file, start: quoted ? t.start + 1 : t.start, end: quoted ? t.end - 1 : t.end, text: newName });
		}
	}
	const seen = new Set<string>();
	return edits.filter(e => {
		const key = `${norm(e.file)}:${e.start}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/** The class methods of a PHP text, for the method-rename command. */
export function methodAt(file: string, text: string, offset: number): Decl | undefined {
	const ast = parsePhp(text);
	for (const s of ast ? statements(ast) : []) {
		for (const m of s.body ?? []) {
			if (m.kind === "method" && m.name?.loc && offset >= m.name.loc.start.offset && offset <= m.name.loc.end.offset) return methodDeclaration(file, m);
		}
	}
	return undefined;
}
