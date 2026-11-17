import * as path from "node:path";
import * as vscode from "vscode";
import { findRoot } from "./support/project";

export function activate(context: vscode.ExtensionContext) {
	const log = vscode.window.createOutputChannel("ITTI Laravel", { log: true });
	context.subscriptions.push(log);

	const roots = (vscode.workspace.workspaceFolders ?? [])
		.map(folder => findRoot(path.join(folder.uri.fsPath, "artisan")))
		.filter((root): root is string => root !== undefined);
	log.info(`Laravel projects: ${roots.join(", ") || "none"}`);

	return { roots };
}

export function deactivate() {}
