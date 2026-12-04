# Native index validation

Baseline: `f9d01db12707c756f768840f1ebfe8981876b1b4`.
Target tested: Obsidian **1.6.5 desktop**, Windows, disposable vault.
The existing installation was not modified. A separate user-data directory loaded
the locally available 1.6.5 archive. No production vault was used.

## Performed

- Before refactoring: real Search displayed a real `.mm` beside Markdown; two
  snippets carried distinct ranges; query change and clear removed stale hits.
- Integrated native Search: plain, quoted, regex, `file:`, `path:`, `content:`,
  `tag:` combinations; a newly created pane and two concurrent Search panes.
- Exact navigation between identical labels; hidden details; a clean map remained
  clean with no undo step and unchanged FOLDED XML. Existing dirty draft survived.
- Map-origin rows in the native Backlinks pane.
- Native tag aggregate: assigned newline-delimited tags, nested tags, occurrence
  counts against a Markdown control, no duplicate contributions after reload.
- Target creation/deletion updates reverse links; unresolved PDF subpath retained.
- Malformed map isolation; saved XML unchanged through search/navigation/disable.
- Canvas Search control survived plugin disable; map tag contributions disappeared.
- No Markdown companions generated.
- Fifteen browser extraction assertions: style exclusion, hidden XHTML/table text,
  code exclusion, native tags, invalid tags, XML/projected UTF-16 offsets after
  Cyrillic/emoji/entities, anchors, embeds, local references, stale text, duplicate
  and missing IDs, literal CDATA, Unicode tags, malformed maps.
- TypeScript, existing regression suite, production build, whitespace diff check.

Browser extraction source: `tests/native-index.browser.ts`. Bundle with the
repository's esbuild as an IIFE and evaluate in a disposable renderer; success
sets `globalThis.freeplaneNativeTestResults`, failure throws.

## Remaining release checks / limitations

- Android and host versions other than 1.6.5 are unverified.
- Stock Freeplane GUI save/reopen and baseline-versus-new deliberate-edit format
  comparison have not been performed.
- Graph attachment rendering, Tags-pane click gestures, Outgoing Links gestures,
  target-rename UI behavior, and native Backlinks keyboard navigation need a full
  manual acceptance pass. Metadata/reverse-link tests do not substitute for these.
- Missing IDs have revision-checked structural fallback. Duplicate IDs safely open
  without selecting: the editor itself keys layout and selection by ID.
- Indexing is saved-file-only. It neither indexes dirty drafts nor writes repairs.
- Legacy writer source remains unused; no legacy mode is exposed or auto-enabled.

Install the built `main.js` with the existing `manifest.json` and `styles.css`.
No CSS or manifest change is required for this update. Back up and manually retire
old generated companion notes as described in README; they are left untouched.