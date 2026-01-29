# JSON Schema $ref Hierarchy Explorer

A VS Code/Cursor extension for navigating `$ref` hierarchies in JSON Schema, OpenAPI, and AsyncAPI documents.

## Installation

### Option 1: Install from file (VS Code)

1. Download `ref-hierarchy-explorer-0.0.1.vsix` from this repo
2. Open VS Code
3. Press `Cmd+Shift+P` (macOS) or `Ctrl+Shift+P` (Windows/Linux)
4. Type "Install from VSIX" and select it
5. Choose the downloaded `.vsix` file

### Option 2: Install from file (Cursor)

1. Download `ref-hierarchy-explorer-0.0.1.vsix` from this repo
2. Open Cursor
3. Press `Cmd+Shift+P` (macOS) or `Ctrl+Shift+P` (Windows/Linux)
4. Type "Install from VSIX" and select it
5. Choose the downloaded `.vsix` file

### Option 3: Command line

```bash
code --install-extension ref-hierarchy-explorer-0.0.1.vsix
```

Or for Cursor:
```bash
cursor --install-extension ref-hierarchy-explorer-0.0.1.vsix
```

## Usage

1. Open a YAML or JSON schema file
2. Place your cursor on a line containing a `$ref`
3. Press `Cmd+Shift+R` (macOS) or `Ctrl+Shift+R` (Windows/Linux)
4. View the reference hierarchy in the sidebar

The sidebar shows:
- Which components reference the selected schema
- Circular reference detection
- Click any item to jump to its location
