# Ordering the profile list

Roadmap, *Next — passer à l'échelle des profils*: “Étudier un ordre par usage
récent plutôt qu'un ordre fixe, une fois qu'un catalogue réel existe.”

This is that study. It describes what the fixed order costs today, what a
recency order would cost, and what to build if the answer is yes.

## What exists

`listProfiles()` returns built-ins in registry order, then project profiles,
then personal ones by file name. Every surface groups by origin on top of that:

- desktop — `groupProfiles()`, order `auto`, `builtin`, `project`, `local`;
- TUI — sections carried on each option, same order;
- CLI — the same headings in `rp profiles list`.

No list knows which profiles are *used*. The usage log behind Settings › Costs
(`src/usage/`) has the profile of every request since 0.7.0, and no picker reads
it. The only signal they have is `defaultProfile` in the configuration, which is
a choice, not a habit.

## What the fixed order costs

It costs nothing until the catalogue grows. With eight profiles the list is one
screen and the order is irrelevant. The cost appears at the scale the roadmap
targets — several dozen — and it is narrow: the profile you reach for ten times
a day sits wherever its file name puts it.

Search already absorbs most of that. Both pickers filter as you type, on id,
name and description, ignoring case and accents. Reaching a known profile is
three keystrokes regardless of position. Recency helps a different case: the
profile you want but would not think to name.

## Why a naive recency order is a bad idea

A list that reorders itself between two openings is hostile to the thing people
actually build — muscle memory. “Third from the top” stops being true, and the
gesture that worked yesterday selects something else today. That is worse than
a suboptimal but stable order, and it is the reason macOS abandoned
recently-used menus.

Three constraints fall out of that:

1. **Only reorder inside a group.** The origin grouping is information — “this
   comes from the repository” — and must not move.
2. **Never reorder the first rows under the cursor.** `auto` leads because it
   is the default; a recency order that displaces it changes what Enter does.
3. **Reorder rarely, not continuously.** A list recomputed at every open is the
   moving-target problem. Recompute at start-up, not per keystroke.

## What it would take

The data exists: the usage log has the profile and the time of each request, in
the user config directory, next to `profiles/`, and never in a project. It is
written once the answer is there, by `rp` and by the desktop's main process. What
is missing:

- a decay, otherwise a profile used heavily once outranks the one used daily;
- a way to do without: the log can be turned off or erased, and the order must
  then be the fixed one.

## Recommendation

**Not yet, and not as recency.** Search covers most of the value without the
moving-target cost:

1. **Keep a fixed order inside each group.** The selected profile must not jump
   to the top after every choice; that would recreate recency ordering under a
   different name. Pinning the configured default is only safe once every
   surface receives that value explicitly and consistently.
2. **Keep search as the primary path** and make it discoverable, which the TUI
   now does by announcing “type to filter”.

Revisit recency only when someone reports the problem it solves, with a real
catalogue of several dozen profiles. Until then, the decay and one more reader
of the log buy an ordering nobody has asked for.

## If it is built anyway

Make it reversible, with a setting to turn it off, and computed by a pure
function, so that the ranking is testable without a disk. The picker contract —
bounded list, search, grouping — does not change; only the order inside a group
does.
