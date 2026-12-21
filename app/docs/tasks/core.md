# core

Everyone else's interface work waits for you, so land this in a few quick pull requests rather than one long one. Aim for the whole area in about two hours.

Today `app/ui/live/01…07` patch the older files in `app/ui/js/` at run time: they wrap `AX.render`, `AX.store`, `AX.surfaces.*`, `AX.graphMenu` and more. It works, and nobody can safely build on it.

1. **Language first (small, same hour).** "Her memory" is "Your memory", "Her manuscripts" is "Manuscripts", and so on through the interface, the server's strings, the agents' instructions and vocabularies. Remove the invented persona and her world (Ines Varley, Leith, `ms-unlit` and similar) and every sample-only branch (`LIVE ? … : …`, `?sample`). The agents' stock paragraph under "In its own words" goes. Ids and folder names on disk (`memory/her`) become `memory/yours` with a migration that keeps old archives working.
2. **Fold `ui/live/` into `ui/js/`.** Each place is one module that owns its rendering and events. Nothing is wrapped after it is defined. A small event bus replaces patched functions (`archive:changed`, `route`, `theme`, `selection`). Convert to ES modules with explicit imports; themes keep a documented interface (`app/docs/THEMES.md`), so all eleven keep working.
3. **Shared pieces the design threads will need:** one dialog, one menu, one toast, one empty state, one text field, one button style, all driven by theme tokens, all keyboard-correct. Plain; the design threads will give them their look.
4. Start-up: open where the person left off, with their theme, without `?theme=` in the address.

Prove nothing was lost: before you begin, write a behaviour test that walks every place and every action in the current app (open, mark, note, edit, delete, write, autosave, ask, keep, contest, dismiss, arrange, Step back, Hold, graph open, theme and light change, back and forward). It must pass before and after.
