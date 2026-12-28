# Only Fans

With Node.js 24.2 or newer, run `npm ci`, then `npm run dev -- --port auto`. Open the printed loopback address. The default game uses the [sample catalogue](sample/catalogue.json) and needs no credentials. Run `npm test` for the full suite, including offline verification and storage tests.

## Earning a face

Hold the fan or press Space for ten seconds in total. The server counts only visible motor use. Pauses, hidden tabs and broken motors earn no time. A second tab shares the same clock. You can leave and finish later. You can join directly or through a shared link.

The Ministry assigns the next available portrait after the checks pass. An illustrated letter announces your number and stays pending until dismissed. The letter arrives with a pop when sound is enabled. Open the fan count to see the shared register. Silhouettes hide undiscovered portraits and their profiles. After the roster fills, new fans receive a numbered rosette over a reused portrait.

The **Fan Registry** opens with the grid in place. The live session supplies the slot count and revealed fan numbers. Portraits load as you scroll. Select a revealed face to read the character’s name and biography. The portrait and controls stay in place as the profile loads. Scroll inside the text area for longer biographies.

Choose **Registry** or press Escape to return to the same place in the register. Choose **Find in crowd** to locate another fan or **Edit my message** on your own file. During a repair, the visiting guest has a **View profile** button.

Only the original random browser cookie restores control of a fan. Switching networks preserves ownership. The server stores a salted digest of the cookie. Old portraits stay on display, including legacy IP registrations. Neither IP addresses nor shared links grant ownership. Deleting the cookie loses access, including the ability to edit the message.

A fresh incognito window or another browser sees the same crowd and a new application prompt. The game checks for a previous claim on the device after ten seconds of blowing. If it finds a match, you can keep playing here and manage your face in the original browser profile.

### Duplicate and bot checks

After ten seconds the browser loads the locally served Neoprint module. Only its `crossBrowserId` goes to the game server, alongside a Turnstile response. The server stores a domain-separated, salted device digest for each successful new assignment. A matching digest prevents a second unlock indefinitely. The visitor can still play and browse the roster. Older claims have no device record. Fingerprints can change, collide or be spoofed. A matching fingerprint never restores a player.

For private catalogues, configure a managed Cloudflare Turnstile widget for the serving hostname. Supply these settings through the approved environment before startup.

| Variable | Purpose |
| --- | --- |
| `TURNSTILE_SITE_KEY` | Public widget key |
| `TURNSTILE_SECRET_KEY` | Server-only Siteverify credential |
| `TURNSTILE_HOSTNAME` | Expected lower-case hostname without port or scheme |

The server checks Cloudflare's response for success, the hostname, the `claim_face` action and the session challenge. Failed or unavailable verification leaves progress intact for a retry. The unconfigured, non-production sample game uses a local simulation with a separate database. It still runs Neoprint. Private modes require real keys. Previews never claim a face. Review the [Turnstile integration](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) and disclosure requirements before public use.

## Visiting the crowd

Select your portrait or yellow badge to type directly in your speech bubble. Your public message of up to 40 characters saves automatically when you pause typing. Clear the text to remove it. Press Enter or tap outside the bubble to finish editing. You see the change immediately while it saves. If the save fails, the bubble returns to the last saved message. Reopen it to retry your edit. Losing the cookie also loses editing access. Sample previews keep edits in the current page only.

Select another face to highlight it and read its message. Open the fan count and select **Share with potential leads** in the Fan Registry to copy a link to the game or, once assigned, to your fan. The button briefly confirms the copy. A shared fan link points out the fan and shows its message. While the crowd is idle, a random visible fan with a message speaks for a few seconds. Reduced motion turns off these spontaneous bubbles.

## Travelling through the crowd

Hover over the central fan or focus it with Tab to see its model name, running RPM, blade count and finish. The RPM is the speed while blowing. The blades turn slowly at idle. Press Escape to hide the tooltip.

Hold and drag to aim the central fan. Keep blowing near any edge for 400 milliseconds to start travelling. Aim closer to the edge to speed up or at a corner to move diagonally. Release to coast to a stop. With reduced motion enabled, travel stops immediately on release.

Scroll, drag with two fingers or use arrow keys to travel without running the motor. Press Home to return. Space aims at your own face. A direct gust keeps a face offscreen until you release or aim away. Opening a link such as `#fan-3` frames that visitor and briefly points them out.

Up to 24 fans fit around the machine. Larger crowds grow in a square spiral. Moving past the edge of the occupied area wraps around to the opposite side. Only nearby seats are simulated. The total is shared. Each page has its own movement and collisions.

In sample mode try `?preview=16`, `?preview=64` or `?preview=1000000#fan-876543`. These previews leave the visitor register untouched.

Sound starts enabled. Use the speaker button to mute or unmute it. Blade shape affects the sound, strength and direction of the wind. Try `?preview=16&model=thin` and `?preview=16&model=wide` to compare the sample machines.

Longer phrases push nearby heads aside as the banner widens, wraps or tilts. Heads drift back as the paper moves away. Blowing wears out the motor. Try holding it down until the sample machine needs a replacement.

## Returning to the game

The browser cookie restores progress with the visitor’s existing number and seed. Play time, motor wear and repair countdowns pause when all tabs are hidden, disconnected or showing a dialog. Multiple visible tabs share a single clock and machine. A preview uses temporary progress and starts over on reload.

Reloading or reconnecting with a live session cookie keeps the same game and does not count toward the limit of 12 new sessions per address per minute. Up to eight tabs can share a game. If the server temporarily refuses a connection, the page retries after 2, 4, 8, 16 and 32 seconds. Keep the cookie when troubleshooting a missing face.

The first phrase explains the controls. The other phrases and the machines shuffle independently, without repeats within a round. A reload resumes the current phrase and machine, including a pending repair. The server waits for the browser to display a phrase before timing its turn and for the repair notice to appear before completing a replacement.

Each breakdown draws a repair notice from a separate shuffle. Once it appears, the notice stays until the replacement fan arrives, even if you switch tabs or open Help. A steam wagon tracks the replacement through five delivery stages in the footer. The notice still appears after `rules.delay` milliseconds. Once shown, the trip takes half of `rules.wait - rules.delay`, rounded up to the nearest millisecond. Its body bounces gently over the turning wheels as smoke puffs from the chimney. The chimney releases a larger puff of steam at the last stop. With sound on, the travelling puffs make quiet chugs and the final puff coincides with a short whistle. Reduced motion skips the bouncing, spinning wheels, smoke and chugs but keeps the arrival whistle. The game prepares the new motor sound during delivery so it can play on the first press. Every notice appears once per round. With multiple notices, the next round starts with a different one. Reloading during a repair keeps the same notice.

The sample catalogue demonstrates guest visits during repairs. Each line appears in a tooltip on arrival. Press Escape to hide it. Hover over, focus or tap the guest to read it again during the visit. Reloading a pending repair keeps the same line. A guest with a voice cue plays it once on arrival when sound is enabled. The second line of a visit stays silent. Once the guest appears on a visible page and delivers the final line, that visit is complete.

SQLite stores each fan’s current message separately from progress. The server sends nearby messages and edits over the live connection. Messages are plain text and appear without moderation.

SQLite stores progress with the claim, including cumulative play time, shuffle positions, breakdowns and seen guest IDs. The server saves on transitions, pause and disconnect, and every five seconds during play. Existing claims retain their seed and start tracking from their first visit after the upgrade.

## Content sources

Keep only the interface art listed in [the server](server.mjs) under `public/art`. The client receives the current machine, a live phrase and individual claimed portraits. Help and replacement notices arrive on demand. Treat everything displayed as copyable. The server limits joins and media requests and measures motor use, but cannot prove someone is physically holding a button.

| CATALOGUE_MODE | Content | Visitor register |
| --- | --- | --- |
| `sample` (default) | Fictional fixtures in `sample/` | Separate sample database |
| `local` | Ignored `.local/catalogue/` | Private database |
| `r2` | Private R2 bucket | Private database |

Only sample mode supports previews. CI runs the tests with fixtures and fake storage. Production mode requires R2. Missing credentials or an invalid source stop startup. The local and R2 modes share the original private register. Use a disposable register for isolated tests.

Use the sample JSON as the schema. Each portrait needs a permanent unique key and numeric index plus two standalone WebPs. Append portraits and keep existing keys and indices stable. Mark historical entries with `"historical": true`. Without a schedule, the register distributes these evenly among undiscovered faces when the catalogue grows.

Give each portrait and guest event a `profile` with three nonempty plain-text fields. Use `name` for the character’s name, `identity` for a short introduction and `bio` for the Ministry’s absurd anecdote. For historical figures, keep the introduction factual and make the invention clear in the anecdote. Alternate poses and reused portraits share the original profile. Profiles belong to characters, never to players or their editable messages. The server serves each portrait profile on demand and includes a guest profile only with the visit.

To schedule discoveries, add a private `roster` object. List every historical key exactly once in `historicalOrder`, starting with the first reveal. Set `first` to its one-based slot, `interval` to the spacing between reveals, `through` to the last reveal at that spacing and `laterInterval` to the spacing thereafter. All four values must be positive integers. Other slots follow fictional catalogue order.

The register stops at the first slot it cannot fill. Append fictional portraits to reach later milestones. Only active slots count toward the displayed total. Existing assignments stay fixed, and numbered rosettes reuse revealed faces without advancing the schedule. The server keeps rankings and unrevealed art private. Run `npm run catalogue:check` before syncing and restart the game server to load the updated catalogue.

Optional `assignment.lines` supplies the Ministry letter and supports `{id}` for the assigned number. The server sends it only to the owner while the letter is unread. Optional `registryNotice` supplies the invitation shown in an incomplete registry. The opening session supplies this text and the initial banner. Keep real copy out of static HTML, browser fallbacks and fixtures.

Model and event images use standard and double-width files. Times are milliseconds. Notes accept `{id}` for the visitor number. The optional `archive` array lists other private WebPs kept for recovery. No HTTP route serves archive entries.

Keep each fan’s `name` stable for preview links. Give it a unique `displayName` and a positive whole-number `rpm`. The running speed drives the rotor, blade pulses and motor sound.

Append new phrases, models, notes and complaints without moving existing entries. They join each visitor’s next shuffle. Supply at least one entry in `notes`. Keep existing model `note` indices for pending repairs in older saves. New models can omit them. Set a unique, stable string `id` on new guest events. Older entries without an ID use `breakdown:<after>` as their permanent key. Keep that key if changing their threshold.

The server picks the first eligible event in catalogue order. One-off events become eligible at `after` and retire when seen. One event can have a `repeat` object. Its opening `caption` plays at `after`, then `repeat.milestones` maps later breakdown numbers to a line or a pair of lines separated by a glance. A pair gives the second line an additional 60% of the event duration. Longer visits scale to fit the trip, keeping the same proportions for both lines. The optional `repeat.switchAt` moves the guest to the left from that breakdown onwards. Supply unique fallback lines in `repeat.complaints`. The sample uses a shortened schedule with a side switch at five and a two-part visit at ten.

Use the optional `repeat.poses` array to change the guest’s appearance as breakdowns accumulate. Give each pose a strictly increasing `after` number later than the opening visit, `src` and `detail` files matching the original dimensions, descriptive `alt` text and a `motion` value of `firm`, `sigh`, `tired` or `still`. Each pose lasts until the next threshold, including during shuffled complaints. Two-part visits start with the original artwork and return to the current pose for the punchline. Reduced motion keeps the artwork changes and skips the animation.

For a short arrival sound, set the guest event’s optional `arrivalMp3` to base64-encoded MP3 data without a URL prefix. Keep it within 16,384 encoded characters. The clip travels with the visit and applies to all its poses.

For private editing, keep `catalogue.json` and its images under `.local/catalogue/`. Run `npm run catalogue:check` to verify the files, then `CATALOGUE_MODE=local npm run dev -- --port auto`. Keep source material, authoring scripts, catalogue files, secrets and registers out of Git, CI artifacts and public build directories.

Run the check again after staging. It compares tracked working files with private artwork and catalogue text without printing the matches. Review the staged diff too. The check cannot detect every paraphrase, re-encoded image or earlier commit. The sample uses independent fictional content and timings. Players can inspect what their sessions receive.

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

The opening stream includes the population immediately. After each pulse the stream waits 700 ms during motor use or repairs, two seconds during ordinary play, three seconds after three quiet visible pulses, or four seconds while paused. An update resets the quiet counter. A resumed tab may wait for the next pulse to display the change. The six-second tab lease and server-side play clock still apply.

The browser requests up to four base portraits at once for faces drawn in the current frame. Besides current seats it retains up to 8 MiB of recently used decoded base portraits in page memory, estimated at four bytes per pixel. Changing sessions clears both base and enlarged portraits. No private artwork goes to persistent browser storage or a shared cache.

Heartbeats read the current claim, population and nearby messages together after locking the player. A content request checks the session and spends a read credit in one PostgreSQL statement. Only stream and control updates advance play and refresh the two-minute session lifetime. Each worker can reuse up to 16 MiB of verified private artwork from its current R2 snapshot. Concurrent misses for the same file share one read. Every request still requires authorization and returns `private, no-store`.

Run `npm ci --prefix hosted` and `npm test --prefix hosted` after the root install. The integration test needs a local PostgreSQL installation with `pg_config` and permission to run `initdb` as a non-root user. It uses a fresh Unix socket and disposable data directory. It does not read a database connection string or production credentials.

After push CI passes for the current main commit, the owner can dispatch **Production delivery** from GitHub Actions on main. Use a fresh run for each attempt. The workflow synchronizes allowlisted runtime settings to the registered Vercel project, builds once in GitHub Actions and hands encrypted browser source maps to the trusted Sentry uploader. Only the public browser identifiers enter the interface. Google Analytics stays off by default. Help offers only visitors who previously opted in a way to turn it off. Browser error reports exclude game state, player messages and fingerprint data.

The first release requires a disconnected project with the verified domain and no production deployment. Later releases check the previous deployment before promotion. The workflow verifies the release marker, the public manifest, cached JavaScript and a new secure event stream through the production hostname. The final check uses the publisher’s pinned Lighthouse browser on the GitHub-hosted runner. It opens the live game in a fresh browser context, checks the register and fan artwork, and validates the session stream and cookie without logging either or claiming a face. Update the observer file hashes and its revision together when upgrading the shared delivery workflows. If a check fails after promotion, inspect the live release before retrying. Keep the previous deployment, manifest and immutable objects available through the rollback window and for clients with old tabs.

The [prebuild adapter](hosted/prebuild.mjs) takes fresh output and publication directories, a verified HTTPS asset origin and a release ID. It creates a Vercel Build Output API package and an independent content-addressed interface bundle. The hosted tests exercise it with an example origin. Only the approved release workflow may build Production output. Publishing the bundle and verifying the exact CDN manifest must succeed before staging. Keep all event and content routes private and uncached.

The public R2 bundle uses a SHA-256 directory as its cache key. All relative imports share that version. Serve these URLs with `public, max-age=31536000, immutable` and allow anonymous CORS from the game origin. The HTTP Link header advertises the CDN and stylesheet. The HTML preload and title share width candidates so the browser requests a single size. Portrait phones can use the narrower sky. The OF favicon and social preview use the same immutable directory. Keep the fingerprinting module out of initial preloads.

### Homepage caching and recovery

Only anonymous HTTPS requests for `/` qualify for shared HTML caching. [The homepage policy](hosted/cache.json) sets a one-day Cloudflare lifetime and browser revalidation. Query strings, cookies, authorization, range and framework variants bypass the shared cache. The direct index route stays uncached. Never put state, claims or session cookies on the homepage.

The cache job checks the reviewed zone rules and previous release before promotion. On initial enrollment it checks the known uncached predecessor twice. After promotion the release job purges exactly `https://onlyfans.tsilva.eu/`. Verify the new release marker on a warm Cloudflare HIT, bypasses, manifest and a private session. A daily read-only check runs the same policy and freshness checks. Select `cache_audit` for a manual check without deploying.

For an application rollback, restore the known-good game code on main while retaining the current delivery and asset contracts. Run CI and dispatch Production delivery. This gives the restored code its own release marker and repeats the targeted purge and replacement checks. A provider-only alias change bypasses that workflow. After an emergency alias restore or a failed purge, confirm the active deployment, immediately purge the exact homepage URL in Cloudflare, and compare the restored release marker and asset graph with its original receipt. Verify two anonymous requests, a warm HIT before the old entry expires, private bypasses and the previous bundle. Never purge the whole zone or wait for expiry. Reconcile main with the restored version before the next release.
