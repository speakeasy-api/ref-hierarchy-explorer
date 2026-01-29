#!/usr/bin/env node
// Standalone benchmark - simulates the parser logic without vscode dependency

const fs = require('fs');
const yaml = require('js-yaml');

const specPath = '/tmp/rainfall-digital.rainfall-sdk/.speakeasy/snapshotted.openapi.yaml';
const content = fs.readFileSync(specPath, 'utf-8');

console.log(`File: ${specPath}`);
console.log(`Lines: ${content.split('\n').length}`);
console.log(`Size: ${(content.length / 1024).toFixed(1)} KB`);
console.log('');

// ===== OLD APPROACH (recreate everything each time) =====
function oldApproach() {
    const lines = content.split('\n');
    const refs = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const yamlMatch = line.match(/\$ref:\s*['"]([^'"]+)['"]/);
        const jsonMatch = line.match(/"\$ref"\s*:\s*"([^"]+)"/);
        const match = yamlMatch || jsonMatch;

        if (match) {
            const refPath = match[1];
            // OLD: compute context for EVERY ref
            const context = findContextOld(lines, i);
            refs.push({ refPath, line: i, context });
        }
    }
    return refs;
}

function findContextOld(lines, lineNumber) {
    const pathParts = [];
    let currentIndent = getIndent(lines[lineNumber]);

    for (let i = lineNumber - 1; i >= 0; i--) {
        const line = lines[i];
        const indent = getIndent(line);

        if (indent < currentIndent && line.trim()) {
            const keyMatch = line.match(/^\s*['"]?([^'":]+)['"]?\s*:/);
            if (keyMatch) {
                pathParts.unshift(keyMatch[1].trim());
                currentIndent = indent;
            }
        }
    }
    return pathParts.join(' > ');
}

function getIndent(line) {
    const match = line.match(/^(\s*)/);
    return match ? match[1].length : 0;
}

// ===== NEW APPROACH (cached, lazy context) =====
class OptimizedParser {
    constructor(content) {
        this.content = content;
        this.lines = content.split('\n');
        this.lineIndents = this.lines.map(line => {
            const match = line.match(/^(\s*)/);
            return match ? match[1].length : 0;
        });
        this.allRefsCache = null;
        this.contextCache = new Map();
    }

    findAllRefs() {
        if (this.allRefsCache) return this.allRefsCache;

        const refs = [];
        const refPattern = /\$ref['"]?\s*:\s*['"]([^'"]+)['"]/;

        for (let i = 0; i < this.lines.length; i++) {
            const match = this.lines[i].match(refPattern);
            if (match) {
                refs.push({ refPath: match[1], line: i, context: '' });
            }
        }

        this.allRefsCache = refs;
        return refs;
    }

    getContext(lineNumber) {
        const cached = this.contextCache.get(lineNumber);
        if (cached !== undefined) return cached;

        const pathParts = [];
        let currentIndent = this.lineIndents[lineNumber];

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
                        if (indent === 0) break;
                    }
                }
            }
        }

        const context = pathParts.join(' > ');
        this.contextCache.set(lineNumber, context);
        return context;
    }

    findUsages(targetRef) {
        const allRefs = this.findAllRefs();
        const usages = allRefs.filter(r => r.refPath === targetRef);
        // Compute context only for filtered usages
        for (const u of usages) {
            u.context = this.getContext(u.line);
        }
        return usages;
    }
}

// ===== BENCHMARKS =====

console.log('=== OLD APPROACH (no caching, eager context) ===');
let start = performance.now();
const oldRefs = oldApproach();
let end = performance.now();
console.log(`findAllRefs with eager context: ${(end - start).toFixed(2)}ms`);
console.log(`Found ${oldRefs.length} $refs`);

// Find ParseErrorResponse usages (old way)
start = performance.now();
const oldUsages = oldRefs.filter(r => r.refPath === '#/components/schemas/ParseErrorResponse');
end = performance.now();
console.log(`Filter for ParseErrorResponse: ${(end - start).toFixed(2)}ms`);
console.log(`Found ${oldUsages.length} usages`);
console.log('');

// Simulate what happens with no caching - create parser again
console.log('Simulating 3 tree expansions (old approach):');
let totalOld = 0;
for (let i = 0; i < 3; i++) {
    start = performance.now();
    const refs = oldApproach();
    refs.filter(r => r.refPath === '#/components/schemas/ParseErrorResponse');
    end = performance.now();
    totalOld += (end - start);
    console.log(`  Expansion ${i + 1}: ${(end - start).toFixed(2)}ms`);
}
console.log(`Total old approach: ${totalOld.toFixed(2)}ms`);
console.log('');

console.log('=== NEW APPROACH (cached, lazy context) ===');
start = performance.now();
const parser = new OptimizedParser(content);
end = performance.now();
console.log(`Parser creation (precompute indents): ${(end - start).toFixed(2)}ms`);

start = performance.now();
const newRefs = parser.findAllRefs();
end = performance.now();
console.log(`findAllRefs (first call): ${(end - start).toFixed(2)}ms`);

start = performance.now();
const newRefs2 = parser.findAllRefs();
end = performance.now();
console.log(`findAllRefs (cached): ${(end - start).toFixed(2)}ms`);

start = performance.now();
const newUsages = parser.findUsages('#/components/schemas/ParseErrorResponse');
end = performance.now();
console.log(`findUsages for ParseErrorResponse: ${(end - start).toFixed(2)}ms`);
console.log(`Found ${newUsages.length} usages with context`);
console.log('');

// Simulate tree expansions (new approach - parser reused)
console.log('Simulating 3 tree expansions (new approach, reusing parser):');
let totalNew = 0;
for (let i = 0; i < 3; i++) {
    start = performance.now();
    parser.findUsages('#/components/schemas/ParseErrorResponse');
    end = performance.now();
    totalNew += (end - start);
    console.log(`  Expansion ${i + 1}: ${(end - start).toFixed(2)}ms`);
}
console.log(`Total new approach: ${totalNew.toFixed(2)}ms`);
console.log('');

console.log('=== SPEEDUP ===');
console.log(`Old approach total: ${totalOld.toFixed(2)}ms`);
console.log(`New approach total: ${totalNew.toFixed(2)}ms`);
console.log(`Speedup: ${(totalOld / totalNew).toFixed(1)}x faster`);
