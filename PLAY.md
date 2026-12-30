# Only Fans

With Node.js 24.2 or newer, run `npm ci`, then `npm run dev -- --port auto`. Open the printed loopback address. The default game uses the [sample catalogue](sample/catalogue.json) and needs no credentials. Run `npm test` for the full suite, including offline verification and storage tests.

## Controls

Hold and drag to aim, or press Space. The camera stays still when the whole crowd fits on screen. For larger crowds, scroll, drag with two fingers or use the arrow keys to move. Press Home to return. Hover over the fan or focus it with Tab to inspect it. Press Escape to dismiss the tooltip. Use the speaker button to mute or unmute sound.

Aim at the tagline below the title and hold until the paper peels away. Release early and it sticks back down. Once a new strip lands, release or aim away before blowing it off again. Reduced motion skips the animation.

Aim toward the clouds or hills to move the scenery. The backdrop settles when the wind stops and stays still with reduced motion enabled.

Select the fan count to open the four-column registry. Scroll through the cards and select any unlocked entry to inspect it. Keep the same browser cookie to retain your personal discoveries.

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

Keep the original browser cookie to return to the same session and edit your public message. Switching networks preserves ownership. The server stores a salted cookie digest. Neither IP addresses nor shared links grant ownership. Deleting the cookie loses access. Older registrations remain visible.

Select your portrait or badge to edit your public message. Tap the pencil or username in the lower left of the bubble to change your handle. Edits save automatically. Press Enter or tap outside the bubble to finish. Clearing the message removes it. Clearing the username restores your numbered handle, such as `@fan001`. Your fan number and shared links stay the same.

Custom usernames accept 1 to 16 letters (A-Z, a-z), digits or underscores. They are unique regardless of case. The game reserves numbered handles exactly as it generates them, from `fan001` through `fan999`, then `fan1000` and up without extra zeros. You can use other spellings such as `fan0010`. Usernames and messages are public and appear without moderation. Only the owner can edit them. The server stores both separately from progress.

The server shares one clock across visible tabs. It pauses when all tabs are hidden, disconnected or showing a dialog. After three minutes without input, a visible game tab disconnects and shows **Resume**. Select it to reconnect. Other active tabs keep playing. Progress and read positions persist across reconnects. Previews skip the inactivity timer and start over on reload.

Reloading or reconnecting with a live session cookie keeps the same game and does not count toward the limit of 12 new sessions per address per minute. Up to eight tabs can share a game. If the server temporarily refuses a connection, the page retries after 2, 4, 8, 16 and 32 seconds. Keep the cookie when troubleshooting a missing face.

On reload, a tab reuses a random view label from session storage. The server replaces the previous connection for that view within the same owner's session, even if the old connection has not closed yet. Each connection gets a fresh control channel. The view label grants no access on its own. If tab storage is unavailable, the game relies on disconnects and lease expiry.

### Duplicate and bot checks

During verification the browser loads the locally served Neoprint module. Only its `crossBrowserId` goes to the game server, alongside a Turnstile response. The server stores a domain-separated, salted device digest for each successful new assignment. A matching digest prevents a second unlock indefinitely. The visitor can still play and browse the roster. Older claims have no device record. Fingerprints can change, collide or be spoofed. A matching fingerprint never restores a player.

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

Keep letter paragraphs as plain text in `lines`. Assignment letters, inbox messages and notes can include an optional `emphasis` object with `bold`, `italic` and `underline` arrays. Each entry must match an exact phrase once within the letter, without overlapping another phrase. Include the whole `{id}` placeholder when styling a number. The sample inbox shows all three styles.

An optional `priorityLetter` uses the same format as an inbox entry. It occupies the first unread position when a visitor encounters it. Keep it in place once published. Append subsequent letters to `inbox`.

Use `/typesetter` in the sample to try a standalone text screen. Type `proof` and press Enter. Up and Down recall input, Ctrl+C cancels a line, and `exit` returns to the game. This standalone sample keeps input in the page. Text screens never execute operating system commands. Each `screens` entry defines one page at a unique lowercase path. Include only presentable text in its banner, boot lines and replies. The server serves each page on demand, outside the shared HTML cache.

An assigned screen may define a private `program` with a unique `id`, a list of `modes` and ordered `rules`. Only command names are available for completion. The server checks each submitted line against the assigned player’s saved progress and returns the selected output and current prompt. The server stores only the greatest milestone reached. A fresh page opens in mode zero. Masked input stays out of command history. Ctrl+C cancels it.

Each mode sets a `prompt` and a minimum milestone `from`. Masked modes also set `masked` and a `failure` message. Each rule maps a list of exact inputs in `on` to `text`. Matching ignores case and repeated spaces. Optionally require a `mode` or minimum milestone `from`, set a new milestone `step`, select the `next` mode, or set a line delay `pace` in milliseconds. Only explicitly scoped rules apply to masked input. Keep all private values and progression rules out of the public interface.

An optional `program.views` list defines private, interactive pages. Each entry has a unique `path`, a `title`, a reachable `step` and an assigned `scene` with a single primary target and optional home exit. The server checks the owner’s saved milestone on each document, artwork and interaction request. A matching path in an eligible reply becomes a link. Entering a URL never awards progress.

Define an `idle` effect with `period` in milliseconds, `effectMp3` and optional `motion`. The primary target replaces this effect with a `sequence` containing a temporary WebP `image`, optional `motion`, `effectMp3`, `lines`, a `close` label and `closeMp3`. Each line uses `text`, a `mirror` flag for the player portrait and an optional `speaker`. Escape or finishing the sequence restores the original art. Audio may require a gesture. A tab remembers its sound setting across screens.

To require an interaction before displaying the text, add a `scene` with a private WebP `src`, descriptive `alt`, an accessible `action` label and an `area` of `[left, top, width, height]` in percentages of the artwork. Clicking or activating that area loads the screen. An optional `scene.frame` references a private WebP surround delivered with that response. Use a nine-slice layout matching the inset and corner proportions in `screen.html`. Keep the center dark and free of lettering so live text stays legible. Back, Escape or `exit` returns to the image and keeps the session until you leave the page.

Set `scene.requiresFace` to true for an assigned player view. Direct links use the existing browser cookie, even without an open game tab. Visitors without an assignment return home. The server checks artwork and actions separately. Personal scenes can define `dialogues`, each with an `area`, an `action` and nonempty `lines`. Targets brighten on hover, keyboard focus or touch. Activating one requests the selected response and player portrait. Use Tab and Enter to select a target, advance with a click or Enter, and dismiss with Escape. The speaker button on text screens toggles keyboard and scene sounds.

Add an optional `scene.exit` with an `area` and an accessible `action` to link directly to the home page. To limit the hit area, set `shape` to a polygon of at least three `[x,y]` points expressed as percentages of the area. This link does not advance an interaction.

For a changing reply, add a `conversation` with a stable unique `id`, a `speaker`, an `outline` polygon of pixel coordinates in the original scene, and `exchanges`. Each exchange contains an optional player `question` followed by a `reply`. Each activation selects one exchange for the current player. The last repeats. Keep `lines` for compatibility with earlier readers.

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

Run `npm run catalogue:publish` outside public CI for the first approved upload. Keep the verified revision privately. For an update use `npm run catalogue:publish -- PREVIOUS_REVISION`. The publisher verifies immutable objects by reading them back before conditionally switching the manifest. A conflicting revision blocks replacement. Keep the previous local files for rollback. To restore them, publish that set with the current revision. Restart the server in `CATALOGUE_MODE=r2` to load the new manifest without changing the app build. Missing or corrupt artwork fails closed.

Before serving a revision, run `npm run catalogue:verify -- REVISION` with only the reader binding. This checks the published manifest against the publisher's receipt before and after reading every artwork object, including the archive. It needs no local catalogue. Verify the reader's bucket permissions separately.

## Hosting boundary

This preview uses a single Node process and local disk. It ignores forwarded IP headers. A public deployment needs HTTPS, secure cookies, a trusted visitor address for throttling, durable shared claims and coordinated live sessions. Bypass shared caches for all event and content routes. Keep the register private and out of public assets.

### Hosted game

The [hosted handler](hosted/runtime.mjs) uses a dedicated Neon Postgres database and the read-only R2 catalogue. Local play keeps using SQLite. The hosted database starts with an empty register. There is no automatic import from local games. Use a pooled Neon connection with verified TLS for `DATABASE_URL`. The database role needs permission to create the isolated `fan_game` schema on first use. Production bindings are unavailable to previews.

The hosted function serves the original `/events` path and subpaths. Preserve the request path, host, cookies and streaming response. Disable body parsing, response buffering and shared caching on those routes. The browser reconnects when a stream ends. Set the function duration above four minutes. Keep the game origin and the Turnstile hostname identical. Public interface assets need a separate approved CDN manifest. Never include the private catalogue in a build.

The opening stream includes the population immediately. After each pulse the stream waits 700 ms during active updates, two seconds during ordinary play, three seconds after three quiet visible pulses, or four seconds while paused. An update resets the quiet counter. A resumed tab may wait for the next pulse to display the change. A hidden browser tab pauses immediately and closes the stream after 12 seconds. A background page waits until it is visible to connect. The six-second tab lease and server-side play clock still apply.

Active play keeps a three-minute inactivity timer. A dialog pauses play immediately and uses a one-minute timer. Wheel, keyboard, editing, clicks and pointer presses count as activity. Pointer movement alone counts only during play. Stream updates and repeated session openings in the same state leave the timer unchanged. Held controls, an open editor, verification and active transitions defer the cutoff. Once idle, the tab stops loading portraits and stays disconnected until Resume opens a fresh stream with the existing owner cookie.

Each new control channel starts paused. If a dialog is still open, the browser skips the redundant pause and waits to subscribe to nearby messages until play resumes. A change from active play to a dialog still sends pause. Check by leaving Help open for a minute, choosing Resume and closing Help. The game should reconnect once, retain the dialog and resume gameplay when it closes.

The browser requests up to four base portraits at once for faces drawn in the current frame. When the server advertises batching, two to four base portraits share one private request and one database statement. Each seat still costs one read credit. A single seat, an older server or a sample game uses individual requests. Besides current seats it retains up to 8 MiB of recently used decoded base portraits in page memory, estimated at four bytes per pixel. Changing sessions clears both base and enlarged portraits. No private artwork goes to persistent browser storage or a shared cache.

The hosted stream labels each opening with its session, view and a fresh random identifier. The browser echoes that label in Last-Event-ID on a native retry. If two workers see the same retry for the same view within one second, the first keeps its channel. The second returns only a retry delay of 1.5 seconds so the browser can recover if the first socket failed. A legacy session ID alone cannot distinguish tabs and needs an explicit view to suppress a duplicate. The owner cookie and control channel still govern access.

Older clients can reconnect while paused and send both pause and a nearby subscription within the first 12 seconds. On a native retry for the same live session, the server checks for this pattern after 95 seconds at the next full heartbeat. If the tab has stayed paused without further controls, the server releases that channel and asks the browser to wait 100 seconds before reconnecting. Reloading opens a fresh stream immediately. Resuming before the cutoff cancels the delay for that connection. The retry hint grants no access.

Full heartbeats read the current claim, population and nearby messages together after locking the player. For a single paused tab with no pending events, three out of four subsequent heartbeats can renew its lease in one database statement. Population and nearby updates can take up to 16 seconds while paused. Resuming, a second tab or queued events restore full processing at the next heartbeat. A normal content request checks the session and spends a read credit in one PostgreSQL statement. Only stream and control updates advance play and refresh the two-minute session lifetime. Each worker can reuse up to 16 MiB of verified private artwork from its current R2 snapshot. Concurrent misses for the same file share one read.

The public, read-only `/events/debug/` routes serve the preview, including playable profiles and model artwork on demand. They ignore player credentials and use a separate per-worker rate limit. Preview numbers are independent of real claims. All event and artwork responses use `private, no-store`.

Run `npm ci --prefix hosted` and `npm test --prefix hosted` after the root install. The integration test needs a local PostgreSQL installation with `pg_config` and permission to run `initdb` as a non-root user. It uses a fresh Unix socket and disposable data directory. It does not read a database connection string or production credentials.

After push CI passes for the current main commit, the owner can dispatch **Production delivery** from GitHub Actions on main. Use a fresh run for each attempt. The workflow synchronizes allowlisted runtime settings to the registered Vercel project, builds once in GitHub Actions and hands encrypted browser source maps to the trusted Sentry uploader. Only the public browser identifiers enter the interface. Google Analytics stays off by default. Help offers only visitors who previously opted in a way to turn it off. Browser error reports exclude game state, player messages and fingerprint data.

The first release requires a disconnected project with the verified domain and no production deployment. Later releases check the previous deployment before promotion. The workflow verifies the release marker, the public manifest, cached JavaScript and a new secure event stream through the production hostname. The final check uses the publisher’s pinned Lighthouse browser on the GitHub-hosted runner. It opens the live game in a fresh browser context, checks the register and fan artwork, and validates the session stream and cookie without logging either or claiming a face. Update the observer file hashes and its revision together when upgrading the shared delivery workflows. If a check fails after promotion, inspect the live release before retrying. Keep the previous deployment, manifest and immutable objects available through the rollback window and for clients with old tabs.

The [prebuild adapter](hosted/prebuild.mjs) takes fresh output and publication directories, a verified HTTPS asset origin and a release ID. It creates a Vercel Build Output API package and an independent content-addressed interface bundle. The hosted tests exercise it with an example origin. Only the approved release workflow may build Production output. Publishing the bundle and verifying the exact CDN manifest must succeed before staging. Keep all event and content routes private and uncached.

The public R2 bundle uses a SHA-256 directory as its cache key. All relative imports share that version. Serve these URLs with `public, max-age=31536000, immutable` and allow anonymous CORS from the game origin. The HTTP Link header advertises the CDN and stylesheet. The HTML preload and title share width candidates so the browser requests a single size. Portrait phones can use the narrower sky. The OF favicon and social preview use the same immutable directory. Keep the fingerprinting module out of initial preloads.

### Homepage caching and recovery

Only anonymous HTTPS requests for `/` qualify for shared HTML caching. [The homepage policy](hosted/cache.json) sets a one-day Cloudflare lifetime and browser revalidation. Query strings, cookies, authorization, range and framework variants bypass the shared cache. The direct index route stays uncached. Keep state, claims and session cookies out of HTML.

A private `annotation` can supply plain `text` for the document between milestones `from` (inclusive) and `until` (exclusive). The routing cookie only selects an uncached render of the same deployed HTML. The server independently checks the owner’s progress before adding any private content. Never embed personal variants in the static build or serve them from a shared cache.

The cache job checks the reviewed zone rules and previous release before promotion. On initial enrollment it checks the known uncached predecessor twice. After promotion the release job purges exactly `https://onlyfans.tsilva.eu/`. Verify the new release marker on a warm Cloudflare HIT, bypasses, manifest and a private session. A daily read-only check runs the same policy and freshness checks. Select `cache_audit` for a manual check without deploying.

For an application rollback, restore the known-good game code on main while retaining the current delivery and asset contracts. Run CI and dispatch Production delivery. This gives the restored code its own release marker and repeats the targeted purge and replacement checks. A provider-only alias change bypasses that workflow. After an emergency alias restore or a failed purge, confirm the active deployment, immediately purge the exact homepage URL in Cloudflare, and compare the restored release marker and asset graph with its original receipt. Verify two anonymous requests, a warm HIT before the old entry expires, private bypasses and the previous bundle. Never purge the whole zone or wait for expiry. Reconcile main with the restored version before the next release.
