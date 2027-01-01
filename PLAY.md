# Only Fans

With Node.js 24.2 or newer, run `npm ci`, then `npm run dev -- --port auto`. Open the printed loopback address. The default game uses the [sample catalogue](sample/catalogue.json) and needs no credentials. Run `npm test` for the full suite, including offline verification and storage tests.

## Controls

Hold and drag to aim, or press Space. The camera stays still when the whole crowd fits on screen. For larger crowds, scroll, drag with two fingers or use the arrow keys to move. Faces move around the grille and stand as you scroll or blow. Press Home to return. Hover over the fan or focus it with Tab to inspect it. Press Escape to dismiss the tooltip. Use the speaker button to mute or unmute sound.

Aim at the tagline below the title and hold until the paper peels away. Release early and it sticks back down. Once a new strip lands, release or aim away before blowing it off again. Reduced motion skips the animation.

Aim toward the clouds or hills to move the scenery. The backdrop settles when the wind stops and stays still with reduced motion enabled.

Select the fan count to open the four-column registry. Everyone starts with the same desk fan, marked **Standard issue**. The first player to receive a different model unlocks it for everyone. Reopen the registry to see the latest discoveries first. Each card shows its permanent number, the first player's current handle and the date. Select it for the exact time in your time zone. A player without a face appears as **Visitor** until they claim one.

The shared registry starts fresh with the standard model. Older saves keep their current fan, rotation and progress. Opening a save gives no discovery credit. Only a completed replacement in regular play counts.

Your face and its label appear together once the portrait loads. With reduced motion enabled, the face appears immediately without the pop animation. If your face leaves the screen, select the yellow arrow at the edge to return to it.

Select the envelope to open your inbox. New mail stays closed until you choose a letter. The badge counts unread letters, drops by one when you read a new letter and disappears at zero. Letters open in order. You can reread earlier letters at any time.

Local sample previews such as `?preview=16`, `?preview=64` or `?preview=16&model=wide` use temporary state. They leave the visitor register untouched.

### Temporary debug mode

Append `?debug=1` to the game URL. Anyone can use the flag. Each tab starts with one character and one desk fan. The banner lists the shortcuts. Close dialogs and finish editing before using them.

- **C** adds the next character to the scene and registry and moves the camera to them.
- **N** switches to the next desk fan and adds it to the collection. After the last model it returns to the first.
- **F** switches between the full crowd and one character.
- **M** opens the registry and toggles between all models and those seen in the tab.

Reload to reset the preview. Remove the flag to resume normal play. The preview has no inbox or automatic progression. Unlocks and edits stay in page memory. It never opens a player session, sets an owner cookie or updates saved progress or timestamps.

For a dedicated loopback server without a visitor database, run `npm run dev -- --port auto --debug` for the sample or `CATALOGUE_MODE=local npm run dev -- --port auto --debug` for the private working copy. This launcher includes all catalogue portraits. The hosted preview includes only playable portraits. Neither serves archived artwork.

## Session and privacy

Your browser cookie resumes your saved game. If you clear cookies or switch browsers, open the game on the same device. A matching device fingerprint automatically restores your face, game progress, inbox and editing access. Switching networks is fine. Neither IP addresses nor shared links grant ownership.

Anyone using the same device may regain access, even after cookies are cleared. Fingerprints can change, collide or be spoofed. Keep the original cookie for reliable access, especially for older registrations without a device record.

Select your portrait or badge to edit your public message. Tap the pencil or username in the lower left of the bubble to change your handle. Edits save automatically. Press Enter or tap outside the bubble to finish. Clearing the message removes it. Clearing the username restores your numbered handle, such as `@fan001`. Your fan number and shared links stay the same.

Custom usernames accept 1 to 16 letters (A-Z, a-z), digits or underscores. They are unique regardless of case. The game reserves numbered handles exactly as it generates them, from `fan001` through `fan999`, then `fan1000` and up without extra zeros. You can use other spellings such as `fan0010`. Usernames and messages are public and appear without moderation. Only the owner can edit them. The server stores both separately from progress.

The server shares one play clock across visible tabs. It counts short periods of activity and pauses when all tabs are hidden or showing a dialog. After 90 seconds without input, a visible game shows **Resume**. A dialog uses a one-minute timeout. Other active tabs keep playing. Progress and read positions persist across visits. Previews skip the inactivity timer and start over on reload.

Reloading or reconnecting with a live session cookie keeps the same game and does not count toward the limit of 12 new sessions per address per minute. Up to eight tabs can share a game. If the server temporarily refuses to open a session, the page retries after 2, 4, 8, 16 and 32 seconds. Keep the cookie when troubleshooting a missing face.

On reload, the browser reuses a random view label from session storage. The server replaces the previous control channel for that view under the same owner's session. The view label grants no access on its own. If tab storage is unavailable, the game relies on explicit closure and expiry.

### Device recovery and bot checks

When the game opens without a recognized owner cookie, the browser loads Neoprint and sends only its `crossBrowserId` to the game server. The countdown stays hidden during the check. A matching device digest gives the browser a signed HttpOnly cookie for the existing save. The game reconnects automatically. The original cookie remains valid and both browsers share one timeline. Recognized owners and previews skip the check.

If the lookup fails or takes more than five seconds, the usual application flow remains available. A new claim requires both a device ID and a Turnstile response. The server checks uniqueness again at assignment and stores a domain-separated, salted device digest for each successful new assignment. A match at this stage also restores the existing save. Guest progress is never merged into a recovered game.

For private catalogues, configure a managed Cloudflare Turnstile widget for the serving hostname. Supply these settings through the approved environment before startup.

| Variable | Purpose |
| --- | --- |
| `TURNSTILE_SITE_KEY` | Public widget key |
| `TURNSTILE_SECRET_KEY` | Server-only Siteverify credential |
| `TURNSTILE_HOSTNAME` | Expected lower-case hostname without port or scheme |

The server checks Cloudflare's response for success, the hostname, the `claim_face` action and the session challenge. Failed or unavailable verification leaves progress intact for a retry. The unconfigured, non-production sample game uses a local simulation with a separate database. It still runs Neoprint. Private modes require real keys. Previews never claim a face. Review the [Turnstile integration](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) and disclosure requirements before public use.

## Content sources

Keep only the interface art listed in [the server](server.mjs) under `public/art`. Serve only the current presentation and authorized on-demand content. Treat everything displayed as copyable. The server limits joins and media requests and measures motor use, but cannot prove someone is physically holding a button.

| CATALOGUE_MODE | Content | Visitor register |
| --- | --- | --- |
| `sample` (default) | Fictional fixtures in `sample/` | Separate sample database |
| `local` | Ignored `.local/catalogue/` | Private database |
| `r2` | Private R2 bucket | Private database |

Only sample mode supports numeric `?preview=` links. The [temporary debug mode](#temporary-debug-mode) runs separately from the registers above. CI runs the tests with fixtures and fake storage. Production mode requires R2. Missing credentials or an invalid source stop startup. The local and R2 modes share the original private register. Use a disposable register for isolated tests.

Use the [fictional sample](sample/catalogue.json) and [validator](catalogue.mjs) for the data format. Keep real text, artwork, audio, rules, ordering and authoring notes private. The server interprets the catalogue. Browser responses must explicitly select currently authorized fields. Never serialize whole catalogue records or prefetch future content.

Keep letter paragraphs as plain text in `lines`. Assignment letters, inbox messages and notes can include an optional `emphasis` object with `bold`, `italic` and `underline` arrays. Each entry must match an exact phrase once within the letter, without overlapping another phrase. Include the whole placeholder when styling it. The sample inbox shows all three styles.

In notes, `{id}` inserts the number at issue time. Use `{username|Patron}` for the current public handle, including the leading `@`. The game uses the generated handle when no custom name is set and the text after `|` before a number is assigned.

An optional `priorityLetter` uses the same format as an inbox entry. It occupies the first unread position when a visitor encounters it. Keep it in place once published. Append subsequent letters to `inbox`.

To withdraw an ordinary inbox letter, remove the entry and add its original one-based position to `retiredMail`. List positions in increasing order, counting earlier withdrawals but excluding priority and earned mail. Never reuse a retired position. Release reader support before publishing withdrawals. Saved receipts keep their original numbers while the inbox and unread badge omit the withdrawn entries.

Use `/typesetter` in the sample to try a standalone text screen. Type `proof` and press Enter. Up and Down recall input, Ctrl+C cancels a line, and `exit` returns to the game. This standalone sample keeps input in the page. Text screens never execute operating system commands. Each `screens` entry defines one page at a unique lowercase path. Include only presentable text in its banner, boot lines and replies. The server serves each page on demand, outside the shared HTML cache.

### Permanent milestones

List permanent IDs in the private catalogue's top-level `milestones` array. Use `{"id":"a1"}` for a personal outcome or `{"id":"b2","scope":"global"}` for one shared by everyone. IDs are opaque and independent of list order. Keep each published ID, scope and legacy mapping stable. Never recycle an ID for a different outcome.

| Property | Meaning |
| --- | --- |
| `requires` | Allow the action or content once the condition holds. Omit for an open action. |
| `until` | Hide it once this condition holds. |
| `grants` | Record these IDs when the server accepts the action. Repeating it preserves the original credit and time. |

A condition can be one ID, an array requiring every ID, or nested `{"any":["a1","b2"]}` and `{"all":[...]}` expressions. Only actions grant milestones. Pages, images, suggestions and annotations check the current set without advancing it. The server stores each personal achievement once per owner, and a shared achievement once with the first owner's credit. Earned times use server time. Old records have unknown dates and cannot establish historical winners.

To insert a puzzle before an existing outcome, add a new ID, require it on the action that awards the existing outcome, and set the new puzzle's `until` to that outcome. Keep subsequent content gated on the existing outcome. Players who already earned it can continue. For an alternate solution, give the new action the same `grants`. Changing copy, assets or puzzle inputs needs no save migration.

The server imports legacy interaction positions at startup, including inactive saves. Each original threshold maps to a permanent ID via its `legacy` item and step. Advancing past several old thresholds preserves them all. Numeric fields in the transition catalogue support older readers. Use named conditions and grants for new work. Do not edit the import mappings or add new prerequisites to the historical import.

The hosted aggregate report accepts a signed, bodyless `POST /events/report` without cookies or filters. It returns one row per personal milestone in catalogue order, including zeroes. Each row counts distinct players and the subset imported from old saves. A SHA-256 digest of the ordered IDs joined with LF lets the private client check the mapping before displaying any counts. Shared goals and individual records are excluded.

Use the authorized device to sign the method, hostname, path and Unix timestamp in seconds joined with LF using P-256 and SHA-256. The `Authorization` format is `Report timestamp.publicKey.signature` with both DER values (SPKI for the public key) encoded in Base64. The server checks the pinned public key fingerprint and allows 30 seconds of clock skew. Rotate the pin through a reviewed release. Keep signing keys and results private.

Run `npm run catalogue:check` before publication. It checks IDs, conditions and unreachable positive prerequisites, including cycles without an entry. Also test actual paths, choice ordering and closing conditions. Publication compares permanent IDs and earned mail against the active revision.

For a private playthrough, put a JSON array of earned IDs in the ignored `.local/preview-flags.json`, in acquisition order. Use `[]` for a fresh player. Run `CATALOGUE_MODE=local npm run dev -- --port auto --story-preview`. This loopback-only process uses a synthetic face and an in-memory database. Restart to reset the preview. It never writes to the normal player database.

### Screens and interactions

An assigned screen may define a private `program` with a unique `id`, a list of `modes` and ordered `rules`. The server checks each submitted line against the assigned player’s saved progress and returns the selected output and current prompt. A fresh page opens in mode zero. Masked input stays out of command history. Ctrl+C cancels it.

Tab completes the word at the cursor. With multiple matches it fills their common prefix or lists the choices. Shift+Tab moves focus. Built-ins and public command names are available by default. Set `complete` to true only on rules whose inputs may be suggested at the current prompt and milestone. Masked prompts never offer completions.

Each mode sets a `prompt` and may have a `requires` condition after mode zero. Masked modes also set `masked` and a `failure` message. Each rule maps a list of exact inputs in `on` to `text`. Matching ignores case and repeated spaces. Optionally require a `mode`, set `requires`, `until` or `grants`, select the `next` mode, or set a line delay `pace` in milliseconds. Only explicitly scoped rules apply to masked input. Keep all private values and progression rules out of the public interface.

An optional `typing` object sets a literal `prefix` and an `interval` of 1 to 1000 milliseconds. Matching lines show the prefix immediately and type the rest with slight variations in speed. Other lines print whole. Press Enter or click the display to finish a reply. Reduced motion skips the animation and pauses.

Set `invalidArguments` on a bare command’s rule to explain unrecognized arguments. Exact matches take priority. The error appears only when the command is available in the current unmasked mode and leaves the mode and milestone unchanged.

An optional `program.views` list defines private, interactive pages. Each entry has a unique `path`, a `title`, a `requires` condition and an assigned `scene` with a single primary target and optional home exit. The server checks the owner’s saved milestone on each document, artwork and interaction request. A matching path in an eligible reply becomes a link. Entering a URL never awards progress.

A private scene can vary its targets with `stages`. For each one-based `slot`, the last eligible record wins. Use `requires` and an optional `until`. Supply an area and accessible action for new slots. A stage may present lines, a panel, or an input field with ordered matches and choices. The server evaluates `requires` and `until` again on submission. Put `grants` on a line, panel, sequence, match or option. Player input is transient. A later interaction checks the current milestone again. An idle effect may end at `until`.

One program may append ordered letters to the inbox with `mail`. Give each entry a permanent `id`, a `requires` condition and a `letter` in the usual inbox format. Letters arrive in the order their conditions first become true. Keep published entries, conditions and order stable. Append new earned letters with a new required milestone so older receipts cannot shift.

Define an `idle` effect with `period` in milliseconds, `effectMp3` and optional `motion`. The primary target replaces this effect with a `sequence` containing a temporary WebP `image`, optional `motion`, `effectMp3`, `lines`, a `close` label and `closeMp3`. Each line uses `text`, a `mirror` flag for the player portrait and an optional `speaker`. Escape or finishing the sequence restores the original art. Audio may require a gesture. A tab remembers its sound setting across screens.

To require an interaction before displaying the text, add a `scene` with a private WebP `src`, descriptive `alt`, an accessible `action` label and an `area` of `[left, top, width, height]` in percentages of the artwork. Clicking or activating that area loads the screen. An optional `scene.frame` references a private WebP surround delivered with that response. Use a nine-slice layout matching the inset and corner proportions in `screen.html`. Keep the center dark and free of lettering so live text stays legible. The power switch blanks the display and restores the session when switched on. The sound switch mutes local and incoming keystrokes. Escape or `exit` returns to the image and keeps the session until you leave the page.

Set `scene.requiresFace` to true for an assigned player view. Direct links use the existing browser cookie, even without an open game tab. Visitors without an assignment return home. The server checks artwork and actions separately. Personal scenes can define `dialogues`, each with an `area`, an `action` and nonempty `lines`. Targets brighten on hover, keyboard focus or touch. Activating one requests the selected response and player portrait. Use Tab and Enter to select a target, advance with a click or Enter, and dismiss with Escape. The speaker button on text screens toggles keyboard and scene sounds.

Add an optional `scene.exit` with an `area` and an accessible `action` to link directly to the home page. To limit the hit area, set `shape` to a polygon of at least three `[x,y]` points expressed as percentages of the area. This link does not advance an interaction.

For a changing reply, add a `conversation` with a stable unique `id`, a `speaker`, an `outline` polygon of pixel coordinates in the original scene, and `exchanges`. Each exchange contains an optional player `question` followed by a `reply`. For multiple exchanges give each a distinct personal grant. Each activation selects the next eligible exchange after the furthest one already earned. The last repeats. Keep `lines` for compatibility with earlier readers.

An interaction can include `motion` with a `box` of pixel coordinates `[x,y,width,height]` and an ordered stack of `layers`. Each layer clips the artwork with an SVG `path` in scene coordinates. Use `offset` to sample another part of the image, or `fill` for a solid color. Animated layers can define a rotation `pivot` and use `frames` of `[milliseconds,dx,dy,degrees,scale,opacity]` starting at zero. Only the selected interaction receives the animation. Reduced motion keeps the dialogue and skips the animation.

Place `motion` or `effectMp3` inside a `conversation` to play it when the reply appears. Set `inPortrait` on the layers that together form the animated portrait. The dialogue uses the motion box for framing and restores the static portrait after the animation.

For an interaction without dialogue, use `effectMp3` with a base64 MP3 of up to 96 KiB and optional `motion`. Omit `conversation`. Existing `lines` may stay for older readers and are excluded from the response. Playback starts with the animation, even if the player has skipped previous effects. Reduced motion leaves sound enabled. Muting leaves motion enabled.

Keyboard feedback uses six trimmed, filtered recordings from [StavSounds’ Mechanical Keyboards](https://freesound.org/people/StavSounds/packs/42151/) (CC0, sounds 766632, 766633, 766634, 766637, 766638 and 766635 in playback order). The mono WAV contains equal 240 ms slots.

Keep IDs, numeric indices, existing order and saved positions stable. Append new entries to ordered lists. Use paired WebPs for images with multiple resolutions. List storage-only WebPs in `archive`. They have no HTTP route. Keep drafts and source material outside the catalogue.

For private editing, keep `catalogue.json` and its images under `.local/catalogue/`. Run `npm run catalogue:check` to verify the files, then `CATALOGUE_MODE=local npm run dev -- --port auto`. Keep source material, authoring scripts, catalogue files, secrets and registers out of Git, CI artifacts and public build directories.

Run the check again after staging. It checks working files and staged changes against private artwork and text without printing matches. Review the staged diff too. The check cannot detect every paraphrase, re-encoded image or earlier commit. The sample uses independent fictional content and timings. Players can inspect what their sessions receive.

## Syncing private content

### Restore on a new machine

A clone includes the fictional sample. The private cache, machine permissions and authoring launcher stay outside Git. Verify that `git check-ignore .local/` prints `.local/` and `git ls-files -- .local` prints nothing. Run `npm ci`, then configure approved [read-only R2 access](#private-r2) for the pull command. Keep credentials out of the checkout.

```sh
npm run catalogue:pull
npm run catalogue:check
```

On a host with a trusted reader executable, use `npm run catalogue:pull -- --executor /absolute/path/to/trusted-executor` instead of injecting reader settings. The configured authoring host provides `./.local/authoring/sync pull`. No publishing access is needed.

Pull downloads the current published JSON, including scripted text, and every referenced WebP, including the archive. It verifies the hashes, artwork and revision in a temporary directory before installing `.local/catalogue/` and recording `.local/catalogue.revision`. It cannot recover unpublished edits, source material, visitor messages, claims or databases.

Pull again to refresh a clean cache. An identical revision leaves the cache in place. A replacement keeps the old tree in `.local/catalogue-backup-*/catalogue/`. Preserve these private backups until you have checked the new copy. If the cache has unverified changes, pull stops. Keep your work, restore into a separate authorized checkout and reconcile the edits before publishing. Neither direction merges changes automatically.

### Publish changes

Include each finished WebP in the catalogue or its `archive` list. Keep drafts and working documents outside the media directories. Only the manifest and referenced WebPs are uploaded. Publication never deletes old objects.

On the configured authoring host, run `./.local/authoring/sync` to publish. The portable command is `npm run catalogue:sync -- push --executor /absolute/path/to/trusted-executor`. Omitting `push` still publishes. Both directions are disabled in CI.

The trusted executor runs each operation separately. It must exit unsuccessfully on failure and print only the indicated result on success.

| Executor arguments | Required result |
| --- | --- |
| `download STAGE` | Use only the reader to download the complete snapshot into the supplied empty directory and return its SHA-256 revision. |
| `privacy` | Check the target bucket and return `private` only when public access is disabled. |
| `publish TARGET [PREVIOUS]` | Check the local snapshot against TARGET, publish conditionally and return its SHA-256 revision. |
| `verify TARGET` | Use the independent reader to verify the complete revision and return `verified`. |

Sync checks privacy before publication and after verification. It saves the verified revision atomically in `.local/catalogue.revision`. Without a receipt it can initialize an empty bucket or verify an identical snapshot. A different remote revision blocks replacement. Compare the edits with the last verified copy and reconcile them before proceeding.

Repeat the same command after an interruption with the same content. It checks existing objects and uploads missing ones. If a process was killed and left `.local/catalogue.revision.lock`, first verify that no sync is active before removing that lock. Never delete the receipt to resolve a conflict. Restart an R2-backed server to load the new manifest.

## Private R2

Use a dedicated bucket with public access disabled, no custom domain, no public development URL and no public CDN publication. Verify those settings before any upload. Use separate bucket-scoped identities for publication and serving. Supply configuration through the approved secret delivery mechanism. Never commit credentials or pass them on the command line.

- Both processes need `R2_ACCOUNT_ID` and `R2_PRIVATE_BUCKET`.
- The publisher uses `R2_PUBLISH_ACCESS_KEY_ID` and `R2_PUBLISH_SECRET_ACCESS_KEY` with object read and write access.
- The server and direct pull command use `R2_READ_ACCESS_KEY_ID` and `R2_READ_SECRET_ACCESS_KEY` with object read access only.

Run `npm run catalogue:publish` outside public CI for the first approved upload. Keep the verified revision privately. For an update use `npm run catalogue:publish -- PREVIOUS_REVISION`. The publisher verifies immutable objects by reading them back before conditionally switching the manifest. A conflicting revision blocks replacement. Keep the previous local files for rollback. To restore them, publish that set with the current revision. Hosted workers check for a changed private manifest up to once a minute on demand, outside the initial session request. Each keeps serving its previous story if loading or validation fails. Restart a local server to pick up edits. Missing or corrupt artwork fails closed.

Before serving a revision, run `npm run catalogue:verify -- REVISION` with only the reader binding. This checks the published manifest against the publisher's receipt before and after reading every artwork object, including the archive. It needs no local catalogue. Verify the reader's bucket permissions separately.

## Hosting boundary

This preview uses a single Node process and local disk. It ignores forwarded IP headers. A public deployment needs HTTPS, secure cookies, a trusted visitor address for throttling, durable shared claims and coordinated live sessions. Bypass shared caches for all event and content routes. Keep the register private and out of public assets.

### Hosted game

The [hosted handler](hosted/runtime.mjs) uses a dedicated Neon Postgres database and the read-only R2 catalogue. Local play keeps using SQLite. The hosted database starts with an empty register. There is no automatic import from local games. Use a pooled Neon connection with verified TLS for `DATABASE_URL`. The database role needs permission to create the isolated `fan_game` schema on first use. Production bindings are unavailable to previews.

The hosted function serves short private requests under `/events`. Preserve the path, host and cookies. Disable body parsing and shared caching on those routes. Keep the game origin and the Turnstile hostname identical. Public interface assets need a separate approved CDN manifest. Never include the private catalogue in a build.

A GET opens a paused view and returns a finite JSON snapshot. The browser renders locally. It posts controls with the owner cookie and a fresh per-view channel. Stop and neighbourhood requests include the known population in `X-Population` and collect server results in the same response. Older clients omit the header and collect events separately. A 204 response from an older server triggers a separate sync. Resume and claims still use a separate sync. Local input can refresh stale community data after four seconds. A held motor checks in every two seconds, a timed scene every 700 ms and pending verification every four seconds. A quiet page has no recurring requests. Other players’ updates appear on the next interaction or active check.

The server uses its own clock to settle at most six seconds since a view's last accepted control. Overlapping views share elapsed time. Expiry stops the motor even if the stop request was lost. The server validates controls, display receipts, eligibility and claims. It owns unlocks and progress. Neither elapsed time nor completed steps come from the browser.

Hidden pages close their view immediately. A dialog pauses play. Held controls, editing, verification and active transitions defer the idle cutoff. A quiet tab closes its view once at the cutoff. Resume opens a fresh view with the existing owner cookie. To check this, leave Help open for a minute, choose Resume and close Help. The game should retain the dialog and resume gameplay when it closes.

A visible page opens its private session while the interface loads. Hidden tabs defer opening until visible. The content security policy authorizes the inline startup script by its exact hash. Session data and portraits stay in private responses.

The optional `X-Opening-View` header sends the shared face number or zero, the grid width and height in seats and a tall-screen flag. The server selects up to eight visible seats, starting with the shared or returning player's face. It can include up to 64 KiB of cached base WebPs before Base64 encoding. Each included portrait costs one read credit. A hosted worker checks its pinned assignments against the current register. A cache miss or a newer assignment uses the usual private portrait route without delaying the snapshot.

The scene module draws available portraits while the rest of the game loads. The animation reuses the same decoded images. Linked faces and owners wait for their labels. Restart the local server after editing artwork to clear its in-memory thumbnail cache.

On arrival the browser requests portraits for the visible crowd. Opening the registry starts the first two rows immediately, without waiting for the roster response. While scrolling, the browser fetches nearby portraits at low priority, favouring the direction of travel. The full debug crowd looks up to two rows or columns ahead. Data Saver disables background prefetching when the browser reports it.

Servers that advertise batching can send two to four base portraits per private request. The browser normally allows up to eight portraits in flight with batching and four otherwise. Opening the registry can start up to two additional batches while crowd requests finish. Cards and profiles reuse the crowd’s decoded portraits and pending requests. Only cards in or near the visible rows keep canvas copies. Each fetched seat costs one read credit. A normal hosted batch uses one database statement. Debug batches never access player data. The page keeps the current neighbourhood plus up to 8 MiB of recent decoded base portraits, estimated at four bytes per pixel. Changing sessions clears both base and enlarged portraits. No private artwork goes to persistent browser storage or a shared cache.

When releasing this protocol change, reload any tab still using the old event stream. On rollback reload tabs again to match the server. Check that the opening request finishes, the motor advances only during play and background tabs stay quiet.

Each hosted state change locks the player row. A sync reads the current claim, population and nearby messages together. A normal content request checks the session and spends a read credit in one PostgreSQL statement. Only game controls and session updates advance play and refresh the two-minute session lifetime. Each worker can reuse up to 16 MiB of verified private artwork from its current R2 snapshot. Concurrent misses for the same file share one read.

The public, read-only `/events/debug/` routes serve the preview, including playable profiles and model artwork on demand. They ignore player credentials and use a separate per-worker rate limit. Preview numbers are independent of real claims. All event and artwork responses use `private, no-store`.

Run `npm ci --prefix hosted` and `npm test --prefix hosted` after the root install. The integration test needs a local PostgreSQL installation with `pg_config` and permission to run `initdb` as a non-root user. It uses a fresh Unix socket and disposable data directory. It does not read a database connection string or production credentials.

After push CI passes for the current main commit, the owner can dispatch **Production delivery** from GitHub Actions on main. Use a fresh run for each attempt. The workflow synchronizes allowlisted runtime settings to the registered Vercel project, builds once in GitHub Actions and hands encrypted browser source maps to the trusted Sentry uploader. Only the public browser identifiers enter the interface. Google Analytics stays off by default. Help offers only visitors who previously opted in a way to turn it off. Browser error reports exclude game state, player messages and fingerprint data.

The first release requires a disconnected project with the verified domain and no production deployment. Later releases check the previous deployment before promotion. The workflow verifies the release marker, the public manifest, cached JavaScript and a complete private JSON snapshot through the production hostname. The final check uses the publisher’s pinned Lighthouse browser on the GitHub-hosted runner. It opens the live game in a fresh browser context, checks the register and fan artwork, and validates the opening snapshot, cookie and first private update without logging them or claiming a face. Update the observer file hashes and its revision together when upgrading the shared delivery workflows. If a check fails after promotion, inspect the live release before retrying. Keep the previous deployment, manifest and immutable objects available through the rollback window and for clients with old tabs.

The [prebuild adapter](hosted/prebuild.mjs) takes fresh output and publication directories, a verified HTTPS asset origin and a release ID. It creates a Vercel Build Output API package and an independent content-addressed interface bundle. The hosted tests exercise it with an example origin. Only the approved release workflow may build Production output. Publishing the bundle and verifying the exact CDN manifest must succeed before staging. Keep all event and content routes private and uncached.

The public R2 bundle uses a SHA-256 directory as its cache key. All relative imports share that version. Serve these URLs with `public, max-age=31536000, immutable` and allow anonymous CORS from the game origin. The HTTP Link header advertises the CDN and stylesheet. The HTML preload and title share width candidates so the browser requests a single size. Portrait phones can use the narrower sky. The OF favicon and social preview use the same immutable directory. Keep the fingerprinting module out of initial preloads.

### Homepage caching and recovery

Only anonymous HTTPS requests for `/` qualify for shared HTML caching. [The homepage policy](hosted/cache.json) sets a one-day Cloudflare lifetime and browser revalidation. Query strings, cookies, authorization, range and framework variants bypass the shared cache. The direct index route stays uncached. Keep state, claims and session cookies out of HTML.

A private `annotation` can supply plain `text` for the document while its `requires` condition holds and its optional `until` condition is false. The routing cookie only selects an uncached render of the same deployed HTML. The server independently checks the owner’s progress before adding any private content. Never embed personal variants in the static build or serve them from a shared cache.

The cache job checks the reviewed zone rules and previous release before promotion. On initial enrollment it checks the known uncached predecessor twice. After promotion the release job purges exactly `https://onlyfans.tsilva.eu/`. Verify the new release marker on a warm Cloudflare HIT, bypasses, manifest and a private session. A daily read-only check runs the same policy and freshness checks. Select `cache_audit` for a manual check without deploying.

For an application rollback, restore the known-good game code on main while retaining the current delivery and asset contracts. Run CI and dispatch Production delivery. This gives the restored code its own release marker and repeats the targeted purge and replacement checks. A provider-only alias change bypasses that workflow. After an emergency alias restore or a failed purge, confirm the active deployment, immediately purge the exact homepage URL in Cloudflare, and compare the restored release marker and asset graph with its original receipt. Verify two anonymous requests, a warm HIT before the old entry expires, private bypasses and the previous bundle. Never purge the whole zone or wait for expiry. Reconcile main with the restored version before the next release.
