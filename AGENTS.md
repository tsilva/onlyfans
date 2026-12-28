# Only Fans

## Keep the repository spoiler-free

Someone reading the entire repository should learn how the game engine
works without learning what happens next. Keep the plot, dialogue, characters,
identities, clues, hints, surprises and endings in the private catalogue.
Keep the rules that reveal them there too, including triggers, thresholds,
ordering, timing, branching and outcomes.

Track only generic game logic that fetches and interprets private data.
Use neutral names and opaque IDs. Never hardcode story-specific branches,
defaults, fallback text or asset references. Have the server decide what
is due and send the client only what it needs to present now. Never bundle
future content or the reveal schedule with the client.

Apply this rule to identifiers, filenames, schemas, comments, examples,
tests, fixtures, snapshots, screenshots, docs, instructions, commit messages
and release notes. Use independent fictional scenarios in `sample/` that
exercise the mechanics without mirroring the real progression. Renaming
characters or paraphrasing dialogue is insufficient.

Before committing, review the staged diff and generated public output for
both direct disclosures and indirect clues. Run `npm run catalogue:check`
when the private catalogue is available. The automated check cannot detect
every spoiler. Move revealing details into private data before publishing.

## Private content

Private R2 is the published source for real game content. Use the ignored
`.local/catalogue/` directory as the local cache and working copy. Edit
`catalogue.json` there for the game's content and progression rules.
Keep associated WebPs there too. Preserve permanent IDs, indices and ordering.
List finished images intended only for storage in `archive`. Never promote
archived artwork into the playable lineup without a request.

Keep editable originals, prompts, draft artwork and research outside the
catalogue under ignored `.local/`. Visitor messages, cookies, claims, progress
and databases are runtime data and must never enter a catalogue sync.

## Restore before editing

A clone contains the sample only. On a new machine, verify that `.local/`
is ignored and untracked, install dependencies with `npm ci`, and arrange
approved bucket-scoped read access. Run `npm run catalogue:pull` with that
reader or `./.local/authoring/sync pull` on the configured authoring host.
Then run `npm run catalogue:check`. See [the sync guide](PLAY.md#syncing-private-content).
Pull restores the published snapshot, including the archive. If local
changes block it, preserve them and reconcile with a separate restored copy.
Never seed a private working copy from the sample or copy machine credentials.

## Finish every private content change

1. Check that `.local/` is ignored and `git ls-files -- .local` is empty.
   Review the entire pending batch. Keep unrelated work out of the upload.
2. Run `npm run catalogue:check` and `npm test`. Account for every finished
   WebP in a playable entry or the archive.
3. Unless the user requests drafts or local-only work, sync the completed
   batch to private R2 before reporting success. On the configured authoring
   host run `./.local/authoring/sync` from the checkout root. This is also the
   command for a standalone resync. No separate upload request is needed.
4. Require the privacy checks, conditional publication, independent readback
   and updated local receipt to succeed. On a conflict, preserve both copies
   and reconcile changes before retrying. Never force a replacement or edit
   the receipt to bypass the conflict. Report unavailable routes or missing
   local data. See [the sync guide](PLAY.md#syncing-private-content).

## Public boundary

Use fictional fixtures in `sample/` for development, tests and CI. Keep
public art limited to the server's interface allowlist. Keep real content,
counts, filenames, receipts, credentials and host configuration out of Git,
public docs, logs and build artifacts. Never sync from CI, app startup,
tests or Git hooks. Keep publishing credentials separate from the reader.
An R2 sync grants no Git push or deployment authority.
