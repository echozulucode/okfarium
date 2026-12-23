# Release 1 changes

A repository with one marked bundle and no top-level index now opens that bundle. Update saved page references from e.g. `knowledge/a.md` to `a.md`. Root-relative links resolve from the discovered folder. Desktop restores saved folders exactly as saved, without asking about nested folders or changing registrations. Configure a specific folder to disambiguate multiple bundles.

A first incomplete capture opens with an omission notice. Refresh protects a complete saved generation. Startup distinguishes missing folders from refused bundles.

Validation accepts **--offset** and **--limit**. Use **--format maintenance** for all issues, including every omitted file. The **maintenance_issues** MCP tool pages the same data. No-index discovery now returns a folder label before the first content request, with snapshot details available after capture.

Use **mcp --saved** for live Desktop sharing. New and existing saved folders are available by default. Open **Settings → Assistant access** from the lower-left gear (Ctrl+,) and turn off any folder you want to exclude. The app remembers that choice if you add the same folder again. Use **--bundle** for a fixed client-specific list. Existing explicit configurations keep their original IDs.
