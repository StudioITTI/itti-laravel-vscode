import * as path from "node:path";
import { langText, localeDirs, resolveLang } from "../support/lang";
import { entry, PhpNode, phpFile, returnedArray } from "../support/php";
import { Project } from "../support/project";
import { Edit } from "./usages";

/**
 * SPEC §10: add a translation key to the locales lacking it, in each locale's existing group file. The value is the
 * text another locale has, or the last segment made readable (`brand_new` → `Brand new`).
 */
export function addTranslationEdits(project: Project, segments: string[], missing: string[]): Edit[] {
	const value = resolveLang(project, segments).map(langText).find(t => t !== undefined) ?? readable(segments[segments.length - 1]);
	const edits: Edit[] = [];
	const seen = new Set<string>();
	for (const { locale, dir } of localeDirs(project)) {
		if (!missing.includes(locale) || seen.has(locale)) continue;
		seen.add(locale);
		const file = phpFile(project, path.join(dir, `${segments[0]}.php`));
		const text = file && project.files.read(file.file);
		let array = file && returnedArray(file.ast);
		if (!file || !text || !array) continue;
		let i = 1;
		while (i < segments.length - 1) {
			const next: PhpNode | undefined = entry(array, segments[i])?.value;
			if (next?.kind !== "array") break;
			array = next;
			i++;
		}
		if (i === segments.length - 1 && entry(array, segments[i])) continue;
		const last = segments[segments.length - 1];
		const text1 = segments.slice(i, -1).reduceRight((inner, seg) => `${quote(seg)} => [${inner}]`, `${quote(last)} => ${quote(value)}`);
		edits.push(insertion(file.file, text, array, text1));
	}
	return edits;
}

/** After the array's last entry, on a line of its own, with a trailing comma. */
function insertion(file: string, text: string, array: PhpNode, entryText: string): Edit {
	const close = array.loc!.end.offset - 1;
	const items: PhpNode[] = (array.items ?? []).filter(Boolean);
	const last = items[items.length - 1];
	if (!last) {
		const start = array.loc!.start.offset;
		const indent = indentAt(text, start);
		const open = start + text.slice(start, close).search(/[[(]/);
		return { file, start: open + 1, end: close, text: `\n${indent}\t${entryText},\n${indent}` };
	}
	const end = last.loc!.end.offset;
	const indent = indentAt(text, last.loc!.start.offset);
	const comma = text.slice(end, close).indexOf(",");
	return comma >= 0
		? { file, start: end + comma + 1, end: end + comma + 1, text: `\n${indent}${entryText},` }
		: { file, start: end, end, text: `,\n${indent}${entryText},` };
}

function indentAt(text: string, offset: number): string {
	const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
	return /^[ \t]*/.exec(text.slice(lineStart, offset))![0];
}

const quote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const readable = (segment: string) => segment.replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
