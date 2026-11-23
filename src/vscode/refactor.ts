import * as vscode from "vscode";
import { addJsonTranslationEdits, addTranslationEdits } from "../features/translations";
import { declarationAt, Edit, findUsages, methodAt, renameEdits } from "../features/usages";
import { Projects } from "./providers";

/** Edits as a WorkspaceEdit, offsets read against each file's current text. */
function workspaceEdit(projects: Projects, edits: Edit[], into = new vscode.WorkspaceEdit()): vscode.WorkspaceEdit {
	for (const e of edits) {
		const from = projects.location({ file: e.file, start: e.start, end: e.end });
		if (from) into.replace(from.uri, from.range, e.text);
	}
	return into;
}

/** SPEC §8.2. */
export class References implements vscode.ReferenceProvider {
	constructor(private projects: Projects) {}

	provideReferences(document: vscode.TextDocument, position: vscode.Position, context: vscode.ReferenceContext): vscode.Location[] {
		const project = this.projects.of(document);
		const decl = project && declarationAt(project, document.fileName, document.getText(), document.offsetAt(position));
		if (!project || !decl) return [];
		const places = [...findUsages(project, decl), ...context.includeDeclaration ? decl.targets : []];
		return places.flatMap(p => {
			const loc = this.projects.location(p);
			return loc ? [new vscode.Location(loc.uri, loc.range)] : [];
		});
	}
}

/** SPEC §8.3: lang keys (every locale), migration columns, mail placeholders, ModelSchema field keys. */
export class Renames implements vscode.RenameProvider {
	constructor(private projects: Projects) {}

	prepareRename(document: vscode.TextDocument, position: vscode.Position): { range: vscode.Range; placeholder: string } {
		const decl = this.declaration(document, position);
		if (!decl?.renamable) throw new Error("Not a translation key, column, placeholder or schema field");
		return { range: new vscode.Range(document.positionAt(decl.start), document.positionAt(decl.end)), placeholder: decl.name };
	}

	provideRenameEdits(document: vscode.TextDocument, position: vscode.Position, newName: string): vscode.WorkspaceEdit | undefined {
		const project = this.projects.of(document);
		const decl = this.declaration(document, position);
		if (!project || !decl?.renamable) return undefined;
		return workspaceEdit(this.projects, renameEdits(project, decl, newName));
	}

	private declaration(document: vscode.TextDocument, position: vscode.Position) {
		const project = this.projects.of(document);
		return project && declarationAt(project, document.fileName, document.getText(), document.offsetAt(position));
	}
}

/** SPEC §10 as a quick fix on the translation-key diagnostics. */
export class TranslationFixes implements vscode.CodeActionProvider {
	static readonly kinds = [vscode.CodeActionKind.QuickFix];

	constructor(private projects: Projects) {}

	provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
		const project = this.projects.of(document);
		if (!project || !context.diagnostics.some(d => d.source === "itti")) return [];
		const start = document.offsetAt(range.start);
		const end = document.offsetAt(range.end);
		return this.projects.hosts(document).flatMap(h => h.problems())
			.filter(p => p.addTranslation?.locales.length && p.start <= end && start <= p.end)
			.map(p => {
				const { segments, locales, json } = p.addTranslation!;
				const action = new vscode.CodeAction(`Add '${segments.join(".")}' to ${locales.join(", ")}`, vscode.CodeActionKind.QuickFix);
				const edits = json ? addJsonTranslationEdits(project, segments.join("."), locales) : addTranslationEdits(project, segments, locales);
				action.edit = workspaceEdit(this.projects, edits);
				action.diagnostics = context.diagnostics.filter(d => d.source === "itti" && document.offsetAt(d.range.start) === p.start);
				action.isPreferred = true;
				return action;
			});
	}
}

/**
 * Renaming a PHP method belongs to the PHP extension, which leaves the schema strings alone: this asks it for its
 * edit and adds ours (`rel:` paths, accessor-derived field names) to the same change.
 */
export async function renameMethodCommand(projects: Projects): Promise<void> {
	const editor = vscode.window.activeTextEditor;
	const document = editor?.document;
	const project = document && projects.of(document);
	const decl = document && methodAt(document.fileName, document.getText(), document.offsetAt(editor!.selection.active));
	if (!project || !decl) {
		void vscode.window.showInformationMessage("Place the cursor on a method name.");
		return;
	}
	const newName = await vscode.window.showInputBox({ prompt: `Rename '${decl.name}' and its schema references`, value: decl.name });
	if (!newName || newName === decl.name) return;
	const position = document.positionAt(decl.start);
	let edit: vscode.WorkspaceEdit | undefined;
	try {
		edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>("vscode.executeDocumentRenameProvider", document.uri, position, newName);
	}
	catch {
		edit = undefined;
	}
	if (!edit) {
		edit = new vscode.WorkspaceEdit();
		edit.replace(document.uri, new vscode.Range(position, document.positionAt(decl.end)), newName);
		void vscode.window.showWarningMessage("No PHP rename is available: only the declaration and the schema references were renamed, not the PHP call sites.");
	}
	await vscode.workspace.applyEdit(workspaceEdit(projects, renameEdits(project, decl, newName), edit));
}
