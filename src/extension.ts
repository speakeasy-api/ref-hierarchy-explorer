import * as vscode from 'vscode';
import { RefUsagesProvider, UsageTreeItem } from './refUsagesProvider';

let refUsagesProvider: RefUsagesProvider;

export function activate(context: vscode.ExtensionContext) {
    console.log('$ref Usages Explorer is now active');

    // Initialize provider
    refUsagesProvider = new RefUsagesProvider();

    // Register tree data provider
    const usagesView = vscode.window.createTreeView('refUsagesView', {
        treeDataProvider: refUsagesProvider,
        showCollapseAll: true
    });

    // Register commands
    const refreshCommand = vscode.commands.registerCommand('refHierarchy.refresh', () => {
        refUsagesProvider.refresh();
    });

    const findRefAtCursorCommand = vscode.commands.registerCommand('refHierarchy.findRefAtCursor', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('No active editor');
            return;
        }

        const document = editor.document;
        const position = editor.selection.active;
        const line = document.lineAt(position.line).text;

        // Find $ref on current line or nearby
        const refMatch = line.match(/\$ref['":\s]+['"]?([^'"}\s]+)['"]?/);
        if (refMatch) {
            const refPath = refMatch[1];
            await refUsagesProvider.setTargetRef(document, refPath);
            vscode.window.showInformationMessage(`Analyzing $ref: ${refPath}`);
        } else {
            // Try to find the component name at cursor position
            const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z0-9_-]+/);
            if (wordRange) {
                const word = document.getText(wordRange);
                // Try to find this as a component reference
                const possibleRef = `#/components/schemas/${word}`;
                await refUsagesProvider.setTargetRef(document, possibleRef);
                vscode.window.showInformationMessage(`Analyzing component: ${word}`);
            } else {
                vscode.window.showWarningMessage('No $ref found at cursor position');
            }
        }
    });

    const goToDefinitionCommand = vscode.commands.registerCommand('refHierarchy.goToDefinition', async (item: UsageTreeItem) => {
        if (item && item.location) {
            const document = await vscode.workspace.openTextDocument(item.location.uri);
            const editor = await vscode.window.showTextDocument(document);
            editor.selection = new vscode.Selection(item.location.range.start, item.location.range.start);
            editor.revealRange(item.location.range, vscode.TextEditorRevealType.InCenter);
        }
    });

    // Listen for active editor changes
    const editorChangeDisposable = vscode.window.onDidChangeActiveTextEditor(editor => {
        if (editor && isSchemaDocument(editor.document)) {
            refUsagesProvider.setDocument(editor.document);
        }
    });

    // Listen for document changes
    const documentChangeDisposable = vscode.workspace.onDidChangeTextDocument(event => {
        if (isSchemaDocument(event.document)) {
            refUsagesProvider.refresh();
        }
    });

    // Listen for selection changes to auto-update
    let lastRefPath: string | null = null;
    const selectionChangeDisposable = vscode.window.onDidChangeTextEditorSelection(async event => {
        if (!isSchemaDocument(event.textEditor.document)) {
            return;
        }

        const line = event.textEditor.document.lineAt(event.selections[0].active.line).text;
        const refMatch = line.match(/\$ref['":\s]+['"]?([^'"}\s]+)['"]?/);
        if (refMatch) {
            const refPath = refMatch[1];
            // Only update if it's a different ref
            if (lastRefPath !== refPath) {
                lastRefPath = refPath;
                await refUsagesProvider.setTargetRef(event.textEditor.document, refPath);
            }
        }
    });

    // Initialize with current editor
    if (vscode.window.activeTextEditor && isSchemaDocument(vscode.window.activeTextEditor.document)) {
        refUsagesProvider.setDocument(vscode.window.activeTextEditor.document);
    }

    context.subscriptions.push(
        usagesView,
        refreshCommand,
        findRefAtCursorCommand,
        goToDefinitionCommand,
        editorChangeDisposable,
        documentChangeDisposable,
        selectionChangeDisposable
    );
}

function isSchemaDocument(document: vscode.TextDocument): boolean {
    const languageId = document.languageId;
    return languageId === 'yaml' || languageId === 'json' || languageId === 'jsonc';
}

export function deactivate() {}
