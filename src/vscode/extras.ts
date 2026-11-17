import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { markersIn } from "../features/markers";
import { iconIndex, iconSvg } from "../support/icons";
import { Projects } from "./providers";

const DARK = "#c5c5c5";
const LIGHT = "#424242";

/** SPEC §7 as code lenses; a click peeks the targets. */
export class Lenses implements vscode.CodeLensProvider {
	private changed = new vscode.EventEmitter<void>();
	readonly onDidChangeCodeLenses = this.changed.event;

	constructor(private projects: Projects) {}

	refresh(): void {
		this.changed.fire();
	}

	provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
		const project = this.projects.of(document);
		if (!project) return [];
		return markersIn(project, document.fileName, document.getText()).map(m => {
			const range = new vscode.Range(document.positionAt(m.start), document.positionAt(m.end));
			const locations = m.targets.flatMap(t => {
				const loc = this.projects.location(t);
				return loc ? [new vscode.Location(loc.uri, loc.range)] : [];
			});
			return new vscode.CodeLens(range, {
				title: m.title,
				command: "editor.action.peekLocations",
				arguments: [document.uri, range.start, locations, "peek"],
			});
		});
	}
}

/** SPEC §6.9: each `mdi-…` value's glyph in the gutter, drawn from the project's own font. */
export class IconPreviews implements vscode.Disposable {
	private types = new Map<string, vscode.TextEditorDecorationType>();
	private used = new WeakMap<vscode.TextEditor, Set<string>>();

	constructor(private projects: Projects, private storage: vscode.Uri) {}

	update(editor: vscode.TextEditor): void {
		const project = this.projects.of(editor.document);
		const index = project && iconIndex(project);
		const byIcon = new Map<string, vscode.Range[]>();
		if (index) {
			for (const host of this.projects.hosts(editor.document)) {
				for (const ref of host.refs) {
					if (!ref.icon || !index.icons.has(ref.icon.replace(/^mdi-/, ""))) continue;
					const line = editor.document.positionAt(ref.start).line;
					const ranges = byIcon.get(ref.icon) ?? [];
					// one glyph per line: the gutter has room for one
					if (![...byIcon.values()].some(rs => rs.some(r => r.start.line === line))) ranges.push(new vscode.Range(line, 0, line, 0));
					byIcon.set(ref.icon, ranges);
				}
			}
		}
		const before = this.used.get(editor) ?? new Set();
		for (const [icon, ranges] of byIcon) {
			const type = index && this.type(icon, () => ({ dark: iconSvg(index, icon, DARK), light: iconSvg(index, icon, LIGHT) }));
			if (type) editor.setDecorations(type, ranges);
		}
		for (const icon of before) if (!byIcon.has(icon)) {
			const type = this.types.get(icon);
			if (type) editor.setDecorations(type, []);
		}
		this.used.set(editor, new Set(byIcon.keys()));
	}

	private type(icon: string, svgs: () => { dark?: string; light?: string }): vscode.TextEditorDecorationType | undefined {
		let type = this.types.get(icon);
		if (type) return type;
		const { dark, light } = svgs();
		if (!dark || !light) return undefined;
		const dir = path.join(this.storage.fsPath, "icons");
		fs.mkdirSync(dir, { recursive: true });
		const write = (variant: string, svg: string) => {
			const file = path.join(dir, `${icon}-${variant}.svg`);
			fs.writeFileSync(file, svg);
			return vscode.Uri.file(file);
		};
		type = vscode.window.createTextEditorDecorationType({
			dark: { gutterIconPath: write("dark", dark), gutterIconSize: "contain" },
			light: { gutterIconPath: write("light", light), gutterIconSize: "contain" },
		});
		this.types.set(icon, type);
		return type;
	}

	dispose(): void {
		this.types.forEach(t => t.dispose());
	}
}

/** Markdown showing an icon, for completion documentation. */
export function iconPreview(projects: Projects, document: vscode.TextDocument, icon: string): vscode.MarkdownString | undefined {
	const project = projects.of(document);
	const index = project && iconIndex(project);
	const svg = index && iconSvg(index, icon, vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Light ? LIGHT : DARK);
	if (!svg) return undefined;
	const md = new vscode.MarkdownString(`![${icon}](data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}|width=48,height=48)`);
	md.supportHtml = false;
	return md;
}
