import * as path from "node:path";
import { Variant } from "./lang";
import { norm, Project, Target } from "./project";

/** A `"key": value` entry of a flat JSON object: the key string's range (quotes included) and its text value. */
export interface JsonEntry {
	key: string;
	start: number;
	end: number;
	value?: string;
	/** where the entry's value ends, for inserting after it */
	valueEnd: number;
}

export interface ParsedJson {
	entries: JsonEntry[];
	/** offsets of the object's `{` and `}` */
	open: number;
	close: number;
}

/** The top-level entries of a JSON object, with positions; nested values are skipped, not read. */
export function parseJsonObject(text: string): ParsedJson {
	const entries: JsonEntry[] = [];
	let i = text.indexOf("{");
	const open = i;
	if (i < 0) return { entries, open: -1, close: -1 };
	i++;
	const ws = () => {
		while (i < text.length && /\s/.test(text[i])) i++;
	};
	const string = (): string | undefined => {
		const s = i++;
		while (i < text.length && text[i] !== "\"") i += text[i] === "\\" ? 2 : 1;
		i++;
		try {
			return JSON.parse(text.slice(s, i));
		}
		catch {
			return undefined;
		}
	};
	const skipValue = () => {
		let depth = 0;
		while (i < text.length) {
			const c = text[i];
			if (c === "\"") {
				string();
				continue;
			}
			if (c === "{" || c === "[") depth++;
			else if (c === "}" || c === "]") {
				if (depth === 0) return;
				depth--;
			}
			else if (c === "," && depth === 0) return;
			i++;
		}
	};
	for (;;) {
		ws();
		if (text[i] !== "\"") break;
		const start = i;
		const key = string();
		const end = i;
		ws();
		if (text[i] !== ":") break;
		i++;
		ws();
		const value = text[i] === "\"" ? string() : (skipValue(), undefined);
		if (key !== undefined) entries.push({ key, start, end, value, valueEnd: i });
		ws();
		if (text[i] !== ",") break;
		i++;
	}
	ws();
	return { entries, open, close: text[i] === "}" ? i : -1 };
}

/** One locale's frontend translations: `lang/<locale>.json` or `resources/lang/<locale>.json` (SPEC §4.5). */
export interface JsonLangFile {
	locale: string;
	file: string;
	parsed: ParsedJson;
	byKey: Map<string, JsonEntry>;
}

const DIRS = ["resources/lang", "lang"];

export function jsonLangFiles(project: Project): JsonLangFile[] {
	return project.cached("lang:json-files", () => {
		const out: JsonLangFile[] = [];
		for (const base of DIRS) {
			for (const file of project.files.list(project.abs(base), n => n.endsWith(".json"))) {
				if (path.dirname(file) !== project.abs(base)) continue;
				const parsed = parseJsonObject(project.files.read(file) ?? "");
				out.push({ locale: path.basename(file, ".json"), file, parsed, byKey: new Map(parsed.entries.map(e => [e.key, e])) });
			}
		}
		return out.sort((a, b) => Number(a.locale !== "en") - Number(b.locale !== "en") || a.locale.localeCompare(b.locale));
	});
}

export function isJsonLangFile(project: Project, file: string): boolean {
	return jsonLangFiles(project).some(f => norm(f.file) === norm(file));
}

export function jsonLocales(project: Project): string[] {
	return [...new Set(jsonLangFiles(project).map(f => f.locale))];
}

export interface JsonHit {
	locale: string;
	file: string;
	entry: JsonEntry;
}

export function resolveJson(project: Project, key: string): JsonHit[] {
	return jsonLangFiles(project).flatMap(f => {
		const entry = f.byKey.get(key);
		return entry ? [{ locale: f.locale, file: f.file, entry }] : [];
	});
}

export function jsonTarget(hit: JsonHit): Target {
	return { file: hit.file, start: hit.entry.start, end: hit.entry.end };
}

/** The distinct next segments after `prefix` across the JSON keys; one with more after it is a branch. */
export function jsonVariants(project: Project, prefix: string[]): Variant[] {
	const start = prefix.length ? `${prefix.join(".")}.` : "";
	const seen = new Map<string, Variant>();
	for (const f of jsonLangFiles(project)) {
		for (const e of f.parsed.entries) {
			if (!e.key.startsWith(start) || e.key.length === start.length) continue;
			const rest = e.key.slice(start.length);
			const segment = rest.split(".")[0];
			const branch = rest.includes(".");
			const id = branch ? `${segment}.` : segment;
			if (seen.has(id)) continue;
			seen.set(id, branch
				? { label: segment, kind: "branch", detail: "{…}", continues: true }
				: { label: segment, kind: "leaf", detail: (e.value ?? "").slice(0, 60) });
		}
	}
	return [...seen.values()];
}
