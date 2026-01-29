import * as vscode from 'vscode';
import { RefParser, RefInfo } from './refParser';

export class UsageTreeItem extends vscode.TreeItem {
    constructor(
        public readonly label: string,
        public readonly collapsibleState: vscode.TreeItemCollapsibleState,
        public readonly refPath?: string,
        public readonly location?: vscode.Location,
        public readonly parentComponentPath?: string, // The component this usage is inside of
        public readonly isCircular?: boolean
    ) {
        super(label, collapsibleState);

        if (location) {
            this.tooltip = `Line ${location.range.start.line + 1}`;
            this.description = `Line ${location.range.start.line + 1}`;

            this.command = {
                command: 'refHierarchy.goToDefinition',
                title: 'Go to Usage',
                arguments: [{ location }]
            };
        }

        if (isCircular) {
            this.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground'));
            this.tooltip = `${this.tooltip}\n\n⚠️ Circular reference`;
        } else if (parentComponentPath) {
            this.iconPath = new vscode.ThemeIcon('references');
        } else {
            this.iconPath = new vscode.ThemeIcon('symbol-event');
        }

        this.contextValue = 'usageItem';
    }
}

export class RefUsagesProvider implements vscode.TreeDataProvider<UsageTreeItem> {
    private _onDidChangeTreeData: vscode.EventEmitter<UsageTreeItem | undefined | null | void> = new vscode.EventEmitter<UsageTreeItem | undefined | null | void>();
    readonly onDidChangeTreeData: vscode.Event<UsageTreeItem | undefined | null | void> = this._onDidChangeTreeData.event;

    private document: vscode.TextDocument | null = null;
    private targetRefPath: string | null = null;
    private parser: RefParser | null = null;
    private cachedDocVersion: number = -1;
    private visitedCache: Map<string, Set<string>> = new Map();

    constructor() {}

    private getParser(): RefParser | null {
        if (!this.document) return null;
        if (!this.parser || this.cachedDocVersion !== this.document.version) {
            this.parser = new RefParser(this.document);
            this.cachedDocVersion = this.document.version;
        }
        return this.parser;
    }

    setDocument(document: vscode.TextDocument): void {
        this.document = document;
        this.targetRefPath = null;
        this.visitedCache.clear();
        this.cachedDocVersion = -1; // Force re-parse
        this.refresh();
    }

    async setTargetRef(document: vscode.TextDocument, refPath: string): Promise<void> {
        const docChanged = this.document !== document;
        this.document = document;
        this.targetRefPath = refPath;
        this.visitedCache.clear();
        if (docChanged) {
            this.cachedDocVersion = -1;
        }
        this.refresh();
    }

    refresh(): void {
        this.visitedCache.clear();
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element: UsageTreeItem): vscode.TreeItem {
        return element;
    }

    getChildren(element?: UsageTreeItem): Thenable<UsageTreeItem[]> {
        const parser = this.getParser();
        if (!this.document || !parser) {
            return Promise.resolve([
                new UsageTreeItem(
                    'Open a YAML/JSON schema file',
                    vscode.TreeItemCollapsibleState.None
                )
            ]);
        }

        if (!element) {
            // Root level - show usages of the target ref
            if (!this.targetRefPath) {
                return Promise.resolve([
                    new UsageTreeItem(
                        'Select a $ref to see incoming references',
                        vscode.TreeItemCollapsibleState.None
                    ),
                    new UsageTreeItem(
                        '(Click a $ref line or use Cmd+Shift+R)',
                        vscode.TreeItemCollapsibleState.None
                    )
                ]);
            }

            // Initialize visited set for the root
            const rootVisited = new Set<string>();
            rootVisited.add(this.targetRefPath);
            this.visitedCache.set(this.targetRefPath, rootVisited);

            return this.getUsagesForRef(this.targetRefPath, rootVisited, true);
        } else {
            // Child level - show usages of the parent component (going UP the hierarchy)
            if (element.parentComponentPath && !element.isCircular) {
                // Build visited set: parent's visited + current
                const parentVisited = this.visitedCache.get(element.refPath || '') || new Set<string>();
                const newVisited = new Set(parentVisited);
                newVisited.add(element.parentComponentPath);
                this.visitedCache.set(element.parentComponentPath, newVisited);

                return this.getUsagesForRef(element.parentComponentPath, newVisited, false);
            }
            return Promise.resolve([]);
        }
    }

    private async getUsagesForRef(refPath: string, visited: Set<string>, isRoot: boolean): Promise<UsageTreeItem[]> {
        const parser = this.getParser();
        if (!parser) return [];

        const usages = parser.findUsages(refPath);
        const items: UsageTreeItem[] = [];
        const schemaName = this.extractSchemaName(refPath);

        // Add header for root level
        if (isRoot) {
            items.push(new UsageTreeItem(
                `📍 Incoming refs to "${schemaName}"`,
                vscode.TreeItemCollapsibleState.None,
                refPath
            ));
        }

        if (usages.length === 0) {
            if (isRoot) {
                items.push(new UsageTreeItem(
                    `✓ No incoming references (root level)`,
                    vscode.TreeItemCollapsibleState.None
                ));
            }
            return items;
        }

        // Group usages by the component they're inside of
        const usagesByComponent = this.groupUsagesByParentComponent(usages);

        for (const [parentPath, componentUsages] of usagesByComponent) {
            if (parentPath) {
                // This usage is inside another component - can expand to see ITS callers
                const isCircular = visited.has(parentPath);
                const parentName = this.extractSchemaName(parentPath);
                const parentUsages = parser.findUsages(parentPath);
                const hasMoreParents = !isCircular && parentUsages.length > 0;

                const item = new UsageTreeItem(
                    isCircular ? `↻ ${parentName} (circular)` : `← ${parentName}`,
                    hasMoreParents ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
                    refPath,
                    componentUsages[0].location,
                    isCircular ? undefined : parentPath,
                    isCircular
                );

                if (componentUsages.length > 1) {
                    item.description = `${componentUsages.length} refs`;
                }

                items.push(item);
            } else {
                // This usage is at a root level (paths/endpoints) - terminal node
                for (const usage of componentUsages) {
                    const contextLabel = this.formatContextAsEndpoint(usage.context);
                    items.push(new UsageTreeItem(
                        `🛤️ ${contextLabel}`,
                        vscode.TreeItemCollapsibleState.None,
                        refPath,
                        usage.location,
                        undefined,
                        false
                    ));
                }
            }
        }

        return items;
    }

    /**
     * Group usages by the component they appear inside of
     */
    private groupUsagesByParentComponent(usages: RefInfo[]): Map<string | null, RefInfo[]> {
        const grouped = new Map<string | null, RefInfo[]>();

        for (const usage of usages) {
            const parentComponent = this.findParentComponent(usage.context);

            if (!grouped.has(parentComponent)) {
                grouped.set(parentComponent, []);
            }
            grouped.get(parentComponent)!.push(usage);
        }

        return grouped;
    }

    /**
     * Determine if a usage context is inside a referenceable component
     * Returns the $ref path of that component, or null if it's at root level (endpoint)
     */
    private findParentComponent(context: string): string | null {
        // Context looks like: "components > schemas > MySchema > properties > field"
        // or: "paths > /api/foo > get > responses > 200 > content"

        const parts = context.split(' > ');

        // Check if this is inside components (schemas, responses, parameters, etc.)
        const componentsIdx = parts.indexOf('components');
        if (componentsIdx !== -1 && parts.length > componentsIdx + 2) {
            const section = parts[componentsIdx + 1]; // schemas, responses, requestBodies, etc.
            const componentName = parts[componentsIdx + 2];

            if (section && componentName) {
                return `#/components/${section}/${componentName}`;
            }
        }

        // If it's under paths, it's a root-level usage (endpoint) - no more parents
        if (parts[0] === 'paths') {
            return null;
        }

        return null;
    }

    private extractSchemaName(refPath: string): string {
        const parts = refPath.split('/');
        return parts[parts.length - 1];
    }

    /**
     * Format a context path as a readable endpoint description
     */
    private formatContextAsEndpoint(context: string): string {
        const parts = context.split(' > ');

        // For paths, extract the HTTP method and path
        if (parts[0] === 'paths' && parts.length >= 3) {
            const path = parts[1];
            const method = parts[2]?.toUpperCase() || '';

            // Find what part of the request/response this is
            let detail = '';
            if (context.includes('requestBody')) {
                detail = 'body';
            } else if (context.includes('responses')) {
                const responseMatch = context.match(/responses > (\d+)/);
                detail = responseMatch ? responseMatch[1] : 'response';
            } else if (context.includes('parameters')) {
                detail = 'param';
            }

            return `${method} ${path}${detail ? ` [${detail}]` : ''}`;
        }

        // Fallback
        if (parts.length > 2) {
            return parts.slice(-2).join(' > ');
        }
        return context;
    }
}
