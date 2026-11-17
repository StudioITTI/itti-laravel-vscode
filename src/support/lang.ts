import * as path from "node:path";
import { entries, entry, nodeTarget, PhpNode, phpFile, returnedArray, stringValue } from "./php";
import { Project, Target } from "./project";

export type VariantKind = "group" | "branch" | "leaf" | "relation" | "field" | "icon" | "reference" | "file" | "slot";

/** A completion candidate; `continues` means accepting it appends `.` and asks again. */
export interface Variant {
	label: string;
	detail?: string;
	kind: VariantKind;
	continues?: boolean;
}

/** One locale's view of a key prefix: the group file, or an entry inside it (SPEC §4.5). */
export interface LangNode {
	locale: string;
	file: string;
	key?: PhpNode;
	value?: PhpNode;
	array?: PhpNode;
}

export function langTarget(node: LangNode): Target {
	return node.key ? nodeTarget(node.file, node.key) : { file: node.file, start: 0, end: 0 };
}

export function langText(node: LangNode): string | undefined {
	return stringValue(node.value);
}

const LANG_DIRS = ["resources/lang", "lang"];

/** `<locale>` directories, `en` first. */
export function localeDirs(project: Project): { locale: string; dir: string }[] {
	return project.cached("lang:dirs", () => {
		const out: { locale: string; dir: string }[] = [];
		for (const base of LANG_DIRS) {
			for (const file of project.files.list(project.abs(base), n => n.endsWith(".php"))) {
				const dir = path.dirname(file);
				if (path.dirname(dir) !== project.abs(base)) continue; // only <base>/<locale>/<group>.php
				const locale = path.basename(dir);
				if (locale !== "vendor" && !out.some(o => o.dir === dir)) out.push({ locale, dir });
			}
		}
		return out.sort((a, b) => Number(a.locale !== "en") - Number(b.locale !== "en") || a.locale.localeCompare(b.locale));
	});
}

export function locales(project: Project): string[] {
	return [...new Set(localeDirs(project).map(d => d.locale))];
}

export function resolveLang(project: Project, segments: string[]): LangNode[] {
	if (segments.length === 0) return [];
	let nodes: LangNode[] = [];
	for (const { locale, dir } of localeDirs(project)) {
		const file = phpFile(project, path.join(dir, `${segments[0]}.php`));
		if (file) nodes.push({ locale, file: file.file, array: returnedArray(file.ast) });
	}
	for (const segment of segments.slice(1)) {
		nodes = nodes.flatMap(n => {
			const e = n.array && entry(n.array, segment);
			return e ? [{ locale: n.locale, file: n.file, key: e.keyNode, value: e.value, array: e.value.kind === "array" ? e.value : undefined }] : [];
		});
	}
	return nodes;
}

/** Completion after `prefix`: group names, then the keys at that level across locales. */
export function langVariants(project: Project, prefix: string[]): Variant[] {
	if (prefix.length === 0) {
		const groups = new Set(localeDirs(project).flatMap(d => project.files.list(d.dir, n => n.endsWith(".php")))
			.filter(f => localeDirs(project).some(d => d.dir === path.dirname(f)))
			.map(f => path.basename(f, ".php")));
		return [...groups].map(label => ({ label, kind: "group", detail: "lang group", continues: true }));
	}
	const seen = new Map<string, Variant>();
	for (const node of resolveLang(project, prefix)) {
		if (!node.array) continue;
		for (const e of entries(node.array)) {
			if (seen.has(e.key)) continue;
			seen.set(e.key, e.value.kind === "array"
				? { label: e.key, kind: "branch", detail: "{…}", continues: true }
				: { label: e.key, kind: "leaf", detail: (stringValue(e.value) ?? "").slice(0, 60) });
		}
	}
	return [...seen.values()];
}

/** A key used whole in `<locale>.json`. */
export function inJson(project: Project, key: string): boolean {
	const texts = project.cached("lang:json", () => LANG_DIRS.flatMap(base =>
		project.files.list(project.abs(base), n => n.endsWith(".json"))
			.filter(f => path.dirname(f) === project.abs(base))
			.map(f => project.files.read(f) ?? "")));
	const needle = JSON.stringify(key);
	return texts.some(t => t.includes(needle));
}
