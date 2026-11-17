import * as fs from "node:fs";
import { parse as parseFont } from "opentype.js";
import { COMPLETION_MARKER, Project, Target } from "./project";

const BASE = "node_modules/@mdi/font";
const ENTRY = /"([a-z0-9-]+)": ([0-9A-Fa-f]+)/g;

/** Material Design Icons from the project's own `@mdi/font` (SPEC §4.12). */
export interface IconIndex {
	variables: string;
	/** name (without `mdi-`) → codepoint and the entry's offset in `_variables.scss` */
	icons: Map<string, { codepoint: number; offset: number }>;
	fontFile: string;
}

/** `mdi-…` with a name after it; mid-completion (the marker still in the value) `mdi-` alone too (SPEC §6.9). */
export function isIconName(text: string): boolean {
	const typed = text.replace(COMPLETION_MARKER, "");
	return (typed === text ? /^mdi-[a-z0-9-]+$/ : /^mdi-[a-z0-9-]*$/).test(typed);
}

export function iconIndex(project: Project): IconIndex | undefined {
	return project.cached("icons", () => {
		const variables = project.abs(`${BASE}/scss/_variables.scss`);
		const text = project.files.read(variables);
		if (text === undefined) return undefined;
		const icons = new Map<string, { codepoint: number; offset: number }>();
		for (const m of text.matchAll(ENTRY)) icons.set(m[1], { codepoint: parseInt(m[2], 16), offset: m.index! + 1 });
		return { variables, icons, fontFile: project.abs(`${BASE}/fonts/materialdesignicons-webfont.ttf`) };
	});
}

export function iconTarget(index: IconIndex, name: string): Target | undefined {
	const icon = index.icons.get(name.replace(/^mdi-/, ""));
	return icon ? { file: index.variables, start: icon.offset, end: icon.offset + name.length - 4 } : undefined;
}

const fonts = new Map<string, ReturnType<typeof parseFont> | null>();

/** The icon drawn as a 24×24 SVG, in `color`; undefined without the font. */
export function iconSvg(index: IconIndex, name: string, color: string): string | undefined {
	const icon = index.icons.get(name.replace(/^mdi-/, ""));
	if (!icon) return undefined;
	let font = fonts.get(index.fontFile);
	if (font === undefined) {
		try {
			const buffer = fs.readFileSync(index.fontFile);
			font = parseFont(new Uint8Array(buffer).buffer);
		}
		catch {
			font = null;
		}
		fonts.set(index.fontFile, font);
	}
	if (!font) return undefined;
	// the font's ascender (448 of 512 units) puts the baseline at 21 of 24 px, matching MDI's own SVG paths
	const baseline = 24 * font.ascender / font.unitsPerEm;
	const d = font.charToGlyph(String.fromCodePoint(icon.codepoint)).getPath(0, baseline, 24).toPathData(2);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${color}" d="${d}"/></svg>`;
}
