import * as vscode from 'vscode';
import * as yaml from 'js-yaml';

export interface RefInfo {
    refPath: string;
    location: vscode.Location;
    context: string; // The parent key/path where this $ref appears
}

export interface ComponentInfo {
    name: string;
    path: string; // e.g., "#/components/schemas/MySchema"
    location: vscode.Location;
    refs: RefInfo[]; // $refs contained within this component
    referencedBy: RefInfo[]; // Places that reference this component
}

export class RefParser {
    private document: vscode.TextDocument;
    private content: string;
    private parsedContent: any;
    private lines: string[];
    private lineIndents: number[];

    // Caches
    private allRefsCache: RefInfo[] | null = null;
    private componentLocationCache = new Map<string, vscode.Location | null>();
    private componentRefsCache = new Map<string, RefInfo[]>();
    private contextCache = new Map<number, string>();

    constructor(document: vscode.TextDocument) {
        this.document = document;
        this.content = document.getText();
        this.lines = this.content.split('\n');
        this.lineIndents = this.lines.map(line => this.computeIndentation(line));
        this.parsedContent = this.parseDocument();
    }

    private computeIndentation(line: string): number {
        const match = line.match(/^(\s*)/);
        return match ? match[1].length : 0;
    }

    private parseDocument(): any {
        try {
            if (this.document.languageId === 'yaml') {
                return yaml.load(this.content);
            } else {
                return JSON.parse(this.content);
            }
        } catch (e) {
            console.error('Failed to parse document:', e);
            return null;
        }
    }

    /**
     * Find all $ref occurrences in the document (cached)
     */
    public findAllRefs(): RefInfo[] {
        if (this.allRefsCache) {
            return this.allRefsCache;
        }

        const refs: RefInfo[] = [];
        const refPattern = /\$ref['"]?\s*:\s*['"]([^'"]+)['"]/;

        for (let i = 0; i < this.lines.length; i++) {
            const line = this.lines[i];
            const match = line.match(refPattern);

            if (match) {
                const refPath = match[1];
                const startChar = line.indexOf(refPath);

                const location = new vscode.Location(
                    this.document.uri,
                    new vscode.Range(i, startChar, i, startChar + refPath.length)
                );

                // Context is computed lazily
                refs.push({
                    refPath,
                    location,
                    context: '' // Deferred - computed on demand
                });
            }
        }

        this.allRefsCache = refs;
        return refs;
    }

    /**
     * Get context for a ref (lazy computation)
     */
    public getRefContext(ref: RefInfo): string {
        const lineNumber = ref.location.range.start.line;
        if (!ref.context) {
            ref.context = this.findContextForLine(lineNumber);
        }
        return ref.context;
    }

    /**
     * Find the context/path for a given line number (cached)
     */
    private findContextForLine(lineNumber: number): string {
        const cached = this.contextCache.get(lineNumber);
        if (cached !== undefined) {
            return cached;
        }

        const pathParts: string[] = [];
        let currentIndent = this.lineIndents[lineNumber];

        // Walk backwards to find parent keys
        for (let i = lineNumber - 1; i >= 0; i--) {
            const indent = this.lineIndents[i];

            if (indent < currentIndent) {
                const line = this.lines[i];
                const trimmed = line.trim();
                if (trimmed) {
                    const keyMatch = trimmed.match(/^['"]?([^'":]+)['"]?\s*:/);
                    if (keyMatch) {
                        pathParts.unshift(keyMatch[1].trim());
                        currentIndent = indent;
                        if (indent === 0) break; // Reached top level
                    }
                }
            }
        }

        const context = pathParts.join(' > ');
        this.contextCache.set(lineNumber, context);
        return context;
    }

    private getIndentation(line: string): number {
        const match = line.match(/^(\s*)/);
        return match ? match[1].length : 0;
    }

    /**
     * Find the location of a component definition by its ref path (cached)
     */
    public findComponentDefinition(refPath: string): vscode.Location | null {
        const cached = this.componentLocationCache.get(refPath);
        if (cached !== undefined) {
            return cached;
        }

        const result = this.findComponentDefinitionUncached(refPath);
        this.componentLocationCache.set(refPath, result);
        return result;
    }

    private findComponentDefinitionUncached(refPath: string): vscode.Location | null {
        // Parse the ref path (e.g., "#/components/schemas/MySchema")
        if (!refPath.startsWith('#/')) {
            return null;
        }

        const pathParts = refPath.substring(2).split('/');
        const componentName = pathParts[pathParts.length - 1];

        // Find the path leading to the component
        let searchPath = pathParts.slice(0, -1); // e.g., ['components', 'schemas']
        let currentIndent = -1;
        let pathIndex = 0;

        for (let i = 0; i < this.lines.length; i++) {
            const line = this.lines[i];
            const trimmed = line.trim();

            if (!trimmed || trimmed.startsWith('#')) continue;

            const indent = this.lineIndents[i];

            if (pathIndex < searchPath.length) {
                // Looking for path parts
                const expectedKey = searchPath[pathIndex];
                const keyMatch = trimmed.match(/^['"]?([^'":]+)['"]?\s*:/);

                if (keyMatch && keyMatch[1] === expectedKey) {
                    if (currentIndent === -1 || indent > currentIndent) {
                        pathIndex++;
                        currentIndent = indent;
                    }
                }
            } else {
                // Looking for the component name
                if (indent > currentIndent) {
                    const keyMatch = trimmed.match(/^['"]?([^'":]+)['"]?\s*:/);
                    if (keyMatch && keyMatch[1] === componentName) {
                        const startChar = line.indexOf(componentName);
                        return new vscode.Location(
                            this.document.uri,
                            new vscode.Range(i, startChar, i, startChar + componentName.length)
                        );
                    }
                } else if (indent <= currentIndent - (currentIndent > 0 ? 1 : 0)) {
                    // We've exited the expected section
                    break;
                }
            }
        }

        // Fallback: simple search for the component name as a key
        const pattern = new RegExp(`^\\s*['"]?${this.escapeRegExp(componentName)}['"]?\\s*:`);
        for (let i = 0; i < this.lines.length; i++) {
            const line = this.lines[i];
            if (pattern.test(line)) {
                const startChar = line.indexOf(componentName);
                if (startChar !== -1) {
                    return new vscode.Location(
                        this.document.uri,
                        new vscode.Range(i, startChar, i, startChar + componentName.length)
                    );
                }
            }
        }

        return null;
    }

    private escapeRegExp(string: string): string {
        return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    /**
     * Get all $refs that a component contains (cached)
     */
    public getComponentRefs(refPath: string): RefInfo[] {
        const cached = this.componentRefsCache.get(refPath);
        if (cached) {
            return cached;
        }

        const componentLocation = this.findComponentDefinition(refPath);
        if (!componentLocation) {
            return [];
        }

        const startLine = componentLocation.range.start.line;
        const startIndent = this.lineIndents[startLine];
        const refs: RefInfo[] = [];
        const refPattern = /\$ref['"]?\s*:\s*['"]([^'"]+)['"]/;

        // Scan from the component definition until we exit its scope
        for (let i = startLine + 1; i < this.lines.length; i++) {
            const line = this.lines[i];
            const trimmed = line.trim();

            if (!trimmed) continue;

            const indent = this.lineIndents[i];

            // If we've returned to the same or lower indentation, we've left the component
            if (indent <= startIndent) {
                break;
            }

            const match = line.match(refPattern);
            if (match) {
                const foundRefPath = match[1];
                const startChar = line.indexOf(foundRefPath);

                refs.push({
                    refPath: foundRefPath,
                    location: new vscode.Location(
                        this.document.uri,
                        new vscode.Range(i, startChar, i, startChar + foundRefPath.length)
                    ),
                    context: '' // Deferred
                });
            }
        }

        this.componentRefsCache.set(refPath, refs);
        return refs;
    }

    /**
     * Find all places that reference a given component
     */
    public findUsages(refPath: string): RefInfo[] {
        const allRefs = this.findAllRefs();
        const usages = allRefs.filter(ref => ref.refPath === refPath);
        // Ensure context is populated for usages (needed for grouping)
        for (const usage of usages) {
            this.getRefContext(usage);
        }
        return usages;
    }

    /**
     * Get the hierarchy of $refs starting from a given ref
     * Returns the chain: refPath -> refs it contains -> refs those contain, etc.
     */
    public getRefHierarchy(refPath: string, visited: Set<string> = new Set()): RefHierarchyNode {
        if (visited.has(refPath)) {
            return {
                refPath,
                location: this.findComponentDefinition(refPath),
                children: [],
                circular: true
            };
        }

        visited.add(refPath);

        const location = this.findComponentDefinition(refPath);
        const childRefs = this.getComponentRefs(refPath);

        const children: RefHierarchyNode[] = childRefs.map(ref =>
            this.getRefHierarchy(ref.refPath, new Set(visited))
        );

        return {
            refPath,
            location,
            children,
            circular: false
        };
    }

    /**
     * Get all unique components defined in the document
     */
    public getAllComponents(): ComponentInfo[] {
        const components: ComponentInfo[] = [];
        const allRefs = this.findAllRefs();

        // Get unique ref paths that point to local definitions
        const uniqueRefPaths = new Set<string>();
        for (const ref of allRefs) {
            if (ref.refPath.startsWith('#/')) {
                uniqueRefPaths.add(ref.refPath);
            }
        }

        // Create ComponentInfo for each
        for (const refPath of uniqueRefPaths) {
            const location = this.findComponentDefinition(refPath);
            if (location) {
                const name = refPath.split('/').pop() || refPath;
                components.push({
                    name,
                    path: refPath,
                    location,
                    refs: this.getComponentRefs(refPath),
                    referencedBy: this.findUsages(refPath)
                });
            }
        }

        return components.sort((a, b) => a.name.localeCompare(b.name));
    }
}

export interface RefHierarchyNode {
    refPath: string;
    location: vscode.Location | null;
    children: RefHierarchyNode[];
    circular: boolean;
}
