import * as vscode from 'vscode';
import { RefParser, RefHierarchyNode, RefInfo } from './refParser';

export class RefTreeItem extends vscode.TreeItem {
    constructor(
        public readonly label: string,
        public readonly collapsibleState: vscode.TreeItemCollapsibleState,
        public readonly refPath?: string,
        public readonly location?: vscode.Location,
        public readonly isCircular?: boolean,
        public readonly context?: string
    ) {
        super(label, collapsibleState);

        if (refPath) {
            this.tooltip = `${refPath}${context ? `\n\nContext: ${context}` : ''}`;
            this.description = this.extractSchemaName(refPath);
        }

        if (isCircular) {
            this.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground'));
            this.tooltip = `${this.tooltip}\n\n⚠️ Circular reference detected`;
        } else if (location) {
            this.iconPath = new vscode.ThemeIcon('symbol-reference');
        } else {
            this.iconPath = new vscode.ThemeIcon('symbol-field');
        }

        if (location) {
            this.command = {
                command: 'refHierarchy.goToDefinition',
                title: 'Go to Definition',
                arguments: [this]
            };
        }

        this.contextValue = 'refItem';
    }

    private extractSchemaName(refPath: string): string {
        const parts = refPath.split('/');
        return parts[parts.length - 1];
    }
}

export class RefHierarchyProvider implements vscode.TreeDataProvider<RefTreeItem> {
    private _onDidChangeTreeData: vscode.EventEmitter<RefTreeItem | undefined | null | void> = new vscode.EventEmitter<RefTreeItem | undefined | null | void>();
    readonly onDidChangeTreeData: vscode.Event<RefTreeItem | undefined | null | void> = this._onDidChangeTreeData.event;

    private document: vscode.TextDocument | null = null;
    private rootRefPath: string | null = null;
    private showAllMode: boolean = false;
    private cachedParser: RefParser | null = null;
    private cachedDocVersion: number = -1;

    constructor() {}

    setDocument(document: vscode.TextDocument): void {
        this.document = document;
        this.rootRefPath = null;
        this.showAllMode = false;
        this.refresh();
    }

    async setRootRef(document: vscode.TextDocument, refPath: string): Promise<void> {
        this.document = document;
        this.rootRefPath = refPath;
        this.showAllMode = false;
        this.refresh();
    }

    async showAllRefs(document: vscode.TextDocument): Promise<void> {
        this.document = document;
        this.rootRefPath = null;
        this.showAllMode = true;
        this.refresh();
    }

    getCurrentRef(): string | null {
        return this.rootRefPath;
    }

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: RefTreeItem): vscode.TreeItem {
        return element;
    }

    private getParser(): RefParser {
        if (!this.document) {
            throw new Error('No document');
        }
        // Invalidate cache if document changed
        if (this.cachedParser === null || this.cachedDocVersion !== this.document.version) {
            this.cachedParser = new RefParser(this.document);
            this.cachedDocVersion = this.document.version;
        }
        return this.cachedParser;
    }

    getChildren(element?: RefTreeItem): Thenable<RefTreeItem[]> {
        if (!this.document) {
            return Promise.resolve([
                new RefTreeItem(
                    'Open a YAML/JSON schema file',
                    vscode.TreeItemCollapsibleState.None
                )
            ]);
        }

        const parser = this.getParser();

        if (!element) {
            // Root level
            if (this.showAllMode) {
                return this.getAllRefsAsTree(parser);
            } else if (this.rootRefPath) {
                return this.getHierarchyForRef(parser, this.rootRefPath);
            } else {
                return Promise.resolve([
                    new RefTreeItem(
                        'Click on a $ref or use Cmd+Shift+R',
                        vscode.TreeItemCollapsibleState.None
                    ),
                    new RefTreeItem(
                        'to analyze its hierarchy',
                        vscode.TreeItemCollapsibleState.None
                    )
                ]);
            }
        } else {
            // Child level - get refs contained in this component
            if (element.refPath) {
                const childRefs = parser.getComponentRefs(element.refPath);
                return Promise.resolve(
                    childRefs.map(ref => {
                        const nestedRefs = parser.getComponentRefs(ref.refPath);
                        const hasChildren = nestedRefs.length > 0;

                        return new RefTreeItem(
                            this.extractSchemaName(ref.refPath),
                            hasChildren ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
                            ref.refPath,
                            ref.location,
                            false,
                            ref.context
                        );
                    })
                );
            }
            return Promise.resolve([]);
        }
    }

    private async getAllRefsAsTree(parser: RefParser): Promise<RefTreeItem[]> {
        const allRefs = parser.findAllRefs();
        const groupedRefs = new Map<string, RefInfo[]>();

        // Group refs by their target path
        for (const ref of allRefs) {
            const category = this.getCategoryFromRef(ref.refPath);
            if (!groupedRefs.has(category)) {
                groupedRefs.set(category, []);
            }
            groupedRefs.get(category)!.push(ref);
        }

        const items: RefTreeItem[] = [];

        // Add summary
        items.push(new RefTreeItem(
            `📊 Total: ${allRefs.length} $refs found`,
            vscode.TreeItemCollapsibleState.None
        ));

        // Add grouped refs
        for (const [category, refs] of groupedRefs) {
            const categoryItem = new RefTreeItem(
                `${category} (${refs.length})`,
                vscode.TreeItemCollapsibleState.Collapsed
            );
            items.push(categoryItem);
        }

        return items;
    }

    private getCategoryFromRef(refPath: string): string {
        if (refPath.startsWith('#/components/schemas/')) {
            return '📦 Schemas';
        } else if (refPath.startsWith('#/components/responses/')) {
            return '📤 Responses';
        } else if (refPath.startsWith('#/components/parameters/')) {
            return '📥 Parameters';
        } else if (refPath.startsWith('#/components/requestBodies/')) {
            return '📝 Request Bodies';
        } else if (refPath.startsWith('#/components/securitySchemes/')) {
            return '🔐 Security Schemes';
        } else if (refPath.startsWith('#/')) {
            return '🔗 Other Local';
        } else {
            return '🌐 External';
        }
    }

    private async getHierarchyForRef(parser: RefParser, refPath: string): Promise<RefTreeItem[]> {
        const hierarchy = parser.getRefHierarchy(refPath);
        const items: RefTreeItem[] = [];

        // Add the root item
        const rootItem = new RefTreeItem(
            `🎯 ${this.extractSchemaName(refPath)}`,
            hierarchy.children.length > 0
                ? vscode.TreeItemCollapsibleState.Expanded
                : vscode.TreeItemCollapsibleState.None,
            refPath,
            hierarchy.location ?? undefined,
            hierarchy.circular
        );
        items.push(rootItem);

        // Add a separator showing what this contains
        if (hierarchy.children.length > 0) {
            items.push(new RefTreeItem(
                `↳ Contains ${hierarchy.children.length} $ref(s)`,
                vscode.TreeItemCollapsibleState.None
            ));
        }

        return items;
    }

    private extractSchemaName(refPath: string): string {
        const parts = refPath.split('/');
        return parts[parts.length - 1];
    }
}
