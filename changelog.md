# Changelog
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Known Issues]
- None. Please feel free to submit an issue via [GitHub](https://github.com/ryanblenis/MeshCentral-EventLog) if you find anything.

## [2.1.0] - 2026-12-01
Security release. **Update the plugin, then restart the agents** of all devices where it was used: until an agent restarts it keeps the old module, which has the issues below.
### Security
- **Live requests are enforced on the endpoint, not just in the tab.** MeshCentral's relay opens a tunnel to a device for anybody with remote control rights without looking at plugin permissions, and MeshCentral can forward a user's message straight to the agent (`routeToNode`) without involving the plugin's server code. The agent used to run any plugin action from any of these callers. Now the server issues a short-lived ticket (2 minutes, random, per request of the permission check) to the agent and to the user's browser only after checking *Event Log: Live Tab*; the agent answers live requests only with a valid ticket
- **The agent accepts configuration and tickets from the server only.** Before, a user with only remote control (or even view-only) rights could send `setConfigBlob` through a tunnel or `routeToNode`; the configured log names were pasted unescaped into a PowerShell command, so that was code execution as SYSTEM on the endpoint. Log names, entry types, counts and the rest of a config set are now validated by the server when saved and again by the agent, and nothing but validated values reaches a command line
- **Plugin administration needs *Event Log: Manage Config*.** It used to be allowed for any user with any site administrator right bit (`siteadmin & 0xFFFFFFFF`), for the admin page and for every admin action. Admin actions also validate their input: only known config fields are stored (a saved set can no longer set `default`, `type` or its own id), assignment targets and ids are checked, the default set cannot be deleted, and an update cannot create a set
- **The device group named by the browser is no longer trusted.** The access check took `meshid` from the request, so a user holding the Live Tab on one device group could get it for devices in another. The server now looks the device up and uses its own group; it also requires the same remote control / relay right that MeshCentral's relay asks for
- **Stored XSS fixed (Viewer layout).** Log and source names come from the endpoint (any local user can set a journald identifier). They were HTML-escaped but then placed inside an `onclick` attribute, where the browser decodes the entities again before running the script. The facet list now passes an index, never text
- **Stored XSS fixed (admin page).** Device, device group and config set names were written into the page unescaped, and device and group names can be changed by far less privileged users than the plugin administrator. All of them are escaped; data embedded in the page also has `>`, `&`, U+2028 and U+2029 escaped and is substituted in a single pass
- **CSV export no longer carries spreadsheet formulas.** Event text starting with `=`, `+`, `-`, `@`, tab or carriage return gets a leading apostrophe
- Removed the `sendlog` server action: any logged-in user could have the server deliver an arbitrary message into another user's browser session. Agents send the server nothing any more, and the server ignores anything that is not an action it lists
- Linux: the journal output file is created owner-only and refuses to replace an existing file or symlink (it can live in `/var/tmp` or `/tmp`)
### Removed
- The console commands `plugin eventlog getlog` and `sendlog`. They bypassed the permissions (the console only checks MeshCentral's console right) and took unchecked arguments. Use the Event Log tab. Also gone: the `unit:` journal selector (the tab never offered it), the `uid` config check and `checkConfigAuth` (the agent never sent a `uid` any more, so it did nothing), and the unused global state of the agent module
### Changed
- New permission **Event Log: Manage Config** (global, denied by default). Users who administered the plugin only because of a site administrator right need it granted; full administrators are unaffected
- Config changes reach the endpoints with each ticket, so within a refresh of an open tab. Since 2.0.0 the agent no longer reported a config version to the server, so a changed set only reached the agents when they reconnected
- An assignment that points at a deleted config set falls back to the default set instead of leaving the agent with none
- An empty *Entry Types* selection means "no level filter" (it used to produce an invalid PowerShell filter and no events); at most 8 PowerShell / journalctl runs are in flight per endpoint
- Data on the tunnel that is not valid JSON is ignored; when the agent refuses a request (expired ticket, agent restarted) the tab asks for a new ticket once and repeats the request
### Known limitations
- The agent of the device has to be connected to the MeshCentral server the user is logged in to: with peered servers a ticket cannot reach an agent on another server
- Users with the agent console right can run arbitrary code on a device regardless of plugin permissions

## [2.0.1] - 2026-11-28
### Changed
- **The Event Log tab is now hidden from users who have not been granted *Event Log: Live Tab*** for the device, instead of showing a "no permission" notice inside it. When no other plugin has a tab on that device, MeshCentral's top-level *Plugins* tab is hidden as well
- The tab is only offered once the server has confirmed the permission for that device. The check itself is unchanged (it already ran on every device refresh): on the first visit to a device the tab appears a moment after the page, and later refreshes show it immediately
- A permission that is **revoked** while the tab is open (found by the 30 s check or the next device refresh) now removes the tab, stops its live tunnel and, if the user was looking at it, switches to another plugin tab or to the device's General panel. A permission that is **granted** while the page is open shows the tab on the next device refresh
- The "no permission" notice and its "Check again" link are kept only as a fail-closed fallback and are not normally reachable
- When the server's answer arrives after the device page was drawn, the tab is added with plain DOM appends instead of MeshCentral's `registerPluginTab()`, which re-parses the other plugins' tab pages (`innerHTML +=`) and would drop their listeners and state
### Upgrade notes
- Update the plugin and restart MeshCentral. The permission itself is unchanged: users who could use the tab before still need *Event Log: Live Tab*. Hiding the tab is a display change, not an access boundary: the existing note about console rights (`plugin eventlog getlog`) still applies

## [2.0.0] - 2026-11-21
### Changed
- **The plugin is now live-only. No events are stored in any database.** The Event Log tab reads the logs straight from the device through MeshCentral's relay tunnel, only while the tab is on screen. Nothing is collected in the background any more
- The agent no longer runs the once-a-minute collector, keeps no collection position, and ignores *collect now*. Linux and Windows live queries are unchanged
- The plugin database layer (`db.js`, `db_sql.js`) now holds **only config sets and their node / mesh assignments**: MongoDB `plugin_eventlog_settings`, SQL table `plugin_eventlog_settings`, or NeDB `plugin-eventlog-settings.db`. No events, retention sweeps, per-device caps, node metadata or schema migrations remain
- The browser gets the config set (live category / source rules) from the agent's live reply, so the tab no longer asks the server for it
- The admin page now only has the **Live Config** section
- Permissions: only *Event Log: Live Tab* is registered. *Event Log: History Tab* is gone
### Removed
- The History view, paged loading, range-wide facet counts, *Collect now*, and the last-collected / stored-total status
- **Alerts.** They were evaluated on the server from the collected batches, so there is nothing left to evaluate. Alert rules already saved in a config set are ignored
- History config (enabled, logs, categories, entry types, sources), *Retention (days)* and the 100,000-events-per-device cap
- The server actions `getNodeHistory` and `collectNow`. An agent still running the old core that pushes `gatherlogs` batches is ignored by the server until its core reloads
### Upgrade notes
- Update the plugin, restart MeshCentral, then let agents pick up the new core (restart the agent or reinstall the plugin)
- Events collected by earlier versions are **not deleted automatically**. Remove them yourself if you want the space back: MongoDB `db.plugin_eventlog.drop()`, SQL `DROP TABLE plugin_eventlog_events;`, NeDB delete `plugin-eventlog-events.db` from `meshcentral-data`. Take a backup first

## [1.1.0] - 2026-11-14
### Added
- **Alerts.** A config set can now hold alert rules. When incoming events match a rule, the plugin raises a MeshCentral device event (action `eventlogalert`), which is stored in the device's Events list
  - A rule can filter by Entry Type, Log, Source (`*` wildcards), Event IDs (`1112, 100-199`) and message text, and can require *N matching events within M minutes*. A per-device cooldown stops one noisy event from alerting repeatedly
  - Rules follow the same node / mesh assignment as the rest of the config set, so no new storage is involved on MongoDB, NeDB or SQL
  - Rules are evaluated on the server as batches arrive, before the History include/exclude rules, so an event you choose not to store can still alert. No agent core update is needed
  - Events older than one hour are ignored, so a newly installed agent's 24 h backlog does not fire a burst of alerts
### Changed
- **Permissions.** The plugin now registers two permissions with MeshCentral's plugin permission system, *Event Log: Live Tab* and *Event Log: History Tab*, which administrators grant per user in MeshCentral's permissions dialog (global, device group or device level). Both default to **denied**: only users who have been granted them can use the plugin, and they still need MeshCentral rights on the device
  - History and Collect now are checked on the server. Without the permission the server sends nothing
  - Without Live permission the tab never opens the live tunnel and hides the Live view; without History permission it hides History. A user with neither sees a short notice instead of the tab
  - If this MeshCentral has no plugin permission API, the plugin falls back to full administrators only, and logs a line at startup saying so
  - Anyone who could use the plugin before must now be granted the permissions
  - The permission check detects how MeshCentral's `getAccessPermissions` has to be called, and every refusal is written to the server log with the reason (`EVENTLOG: permission "deviceLiveTab" refused for <user> ...`), once per user and permission per minute. The startup log states where the API was found
  - The tab re-checks its permission on every device page refresh and every 30 s (at most once per 5 s per device), so a permission that is granted *or revoked* takes effect without reloading the page; a revoked Live tab stops its tunnel. A refused tab's notice has a "Check again" link
  - The server log also records grants (`permission "deviceLiveTab" granted to <user> (siteadmin=...)`), once per user, permission and device per 5 minutes, so you can see what MeshCentral answered
- **Saving a config set now tells you what happened.** A status line next to Save shows "Saving...", then a confirmation with the time, or the reason it failed (or a warning if the server does not answer within 10 seconds). Saving the Default set used to get no answer at all
- Saving a *new* config set no longer leaves the form on "new": pressing Save a second time used to create a duplicate set
- The admin actions (save, delete, assign) now check on the server that the caller is a MeshCentral administrator; before, only the admin page itself did
- The admin page now uses the same look as the device page's Event Log tab: the same colors, buttons, inputs, table styling and segmented tab switch, full width, and it follows MeshCentral's light / night theme
### Fixed
- Saved text containing `$&` or `$'` was altered when the admin page was rendered (the page template used a string replacement). The values are now inserted verbatim

## [0.1.13] - 2026-09-19
### Fixed
- **The event table now always fits the browser window.** Its height is measured against the window instead of a fixed estimate, and is re-fitted when the window is resized, so the details pane and the status line (with "Reset height") can no longer be pushed out of view
  - A height set by dragging the grip is kept as a preference but never grows past the window; dragging stops at the window edge. Enlarging the window restores the chosen height
  - Viewer layout: the Log/Source sidebar scrolls on its own instead of stretching the layout, and a very long event message scrolls inside the details pane (max. 40% of the window height)

## [0.1.12] - 2026-09-01
### Added
- **Config sets can now include or exclude by Category and by Source**, for Live and History separately. Each list has an Include/Exclude switch; empty lists mean no filter
  - *Categories (Linux)*: the journald categories (System, Application, Kernel, Auth, Cron, Daemon, Audit). Until now the "Logs" fields only meant something on Windows, so a Linux endpoint collected every category - and on a desktop, *Application* (program stdout/stderr) is by far the noisiest
  - *Sources*: comma-delimited source / provider names, `*` wildcards, case-insensitive - e.g. `plasmashell, kwin*` in Exclude mode. Works on Windows and Linux
  - History rules are applied on the server as batches arrive, so they take effect immediately for every OS and every agent version. Linux agents additionally apply them before sending (less traffic) once their core is updated. Live rules are applied in the browser (and on Linux agents)
  - Rules affect newly collected events; what is already stored ages out with retention. The Category/Source dropdowns on the device tab still show everything that is stored
### Changed
- The collection acknowledgement now reflects the newest event *received*, not the newest *stored*, so endpoints move past events that a rule dropped instead of re-sending them every minute

## [0.1.11] - 2026-09-01
### Fixed
- **The plugin made the whole MeshCentral server stall for tens of seconds at a time, with CPU usage climbing a little more every day.** Every page was affected, desktop and terminal sessions included, and restarting MeshCentral did not help. The plugin compacted its NeDB store every 40 seconds; NeDB compaction serialises *every stored document* to JSON and rewrites the whole file on the Node event loop, so nothing else on the server runs while it happens. Measured on a fast local disk, one compaction blocks for roughly 9 ms per 1,000 stored events (0.9 s at 100k events, 3.6 s at 400k) - and the store grew with every collection, which is why the CPU graph kept climbing. Compaction now runs once every 24 hours, the same value MeshCentral uses for all of its own NeDB stores
- Reloading or re-installing the plugin left the previous database instance running with its own timers, so the compaction cost multiplied with each reload. The plugin now closes the old instance first
- Collected events were inserted one at a time - one file append (NeDB) or one round trip (MongoDB) per event, up to 2,000 per minute per Linux endpoint. Each batch is now stored in a single operation
- After every collection batch the server sorted everything a node had ever collected, once per node per minute, only to read back the newest event's timestamp for the collection acknowledgement. That value now comes from the batch being stored
- Retention on NeDB relied on a TTL index. NeDB has no background expiry: it removes expired documents one at a time, and only among the results of queries that happen to touch them, so events for devices nobody opened were never removed and a large expiry ran inside a user's query. Retention is now an hourly background sweep
- Dropped two indexes that no query could use: `TimeCreated` (indexed per element over a digit array) and `tc`. NeDB uses a single index per query and the `nodeid` lookup always won. They only cost memory and insert time. On MongoDB, `NodeID1` (a prefix of `Tc1`) and `TimeCreated1` are dropped for the same reason, and a `(nodeid, time)` index is added for the "last collected" lookup
- Linux endpoints re-sent their log capabilities with every batch, and each report was written to the database. It is now only written when it actually changes
- Loading a further page of history no longer re-counts the node's whole event store
- **The Event Log tab kept a live connection to the endpoint even when you were looking at a different tab.** Opening any Windows or Linux device page started an agent tunnel and a 30-second refresh, whether or not the Event Log tab was showing - so sitting on the Desktop tab made the endpoint run a log collector every 30 seconds. The tunnel now starts when the Event Log tab is actually selected and stops when you leave it or the browser tab goes to the background
- NeDB only: assigning a config set to several devices removed just one of their previous assignments, so stale assignments accumulated; and clearing an assignment stored a literal `_clear` config id instead of removing it. Both matched the MongoDB behaviour already
- Retention and the per-device cap now delete in small batches. A single large NeDB delete blocks the server for seconds (measured: about 8 seconds for 25,000 events) and, past roughly 100,000 documents, fails outright with "Maximum call stack size exceeded" - so on exactly the servers that needed it most, retention would have silently stopped working. Clearing a 200,000-event backlog now takes about 30 seconds in the background, with no pause longer than a fraction of a second
- The collection acknowledgement can no longer move an endpoint backwards. Two collection runs can overlap (pressing "Collect now" while the one-minute timer run is in flight); if the older run's reply arrived last, the endpoint rewound its position - or its journald cursor - and re-sent events that were already stored, duplicating them in the history
- Database errors could take the MeshCentral process down. Several server-side database calls had no error handler, and on the new SQL backends an unreachable database rejects rather than hanging, which Node treats as a fatal unhandled rejection. Every path is now handled and logged
- A history reply arriving after the user has already switched to another device is discarded instead of being shown under the new device
- A device's reported OS/capabilities are re-sent if storing them failed, instead of being assumed stored (on Linux devices this could hide the Kernel, Auth and Daemon categories from History)

### Added
- **Support for MeshCentral's own database on PostgreSQL, MariaDB, MySQL and SQLite.** The plugin only ever checked for MongoDB, so every other SQL deployment silently got plugin-private NeDB files - which is also where the stalls above came from. Events and settings now live in the same database as the rest of MeshCentral (tables `plugin_eventlog_events` and `plugin_eventlog_settings`), so they are covered by whatever backs it up. MongoDB installations are unchanged, and NeDB remains the fallback for NeDB servers
  - Existing config sets and their assignments are imported once, automatically. **Previously collected events are not imported** - reading that file means exactly the full-file parse this release removes, the data expires on its own anyway and the agents refill it within a minute. After the import the old `plugin-eventlog-*.db` files are unused and can be deleted
  - Free-text search uses `ILIKE` on PostgreSQL and a case-insensitive collation on MariaDB/MySQL. On SQLite, case-insensitive matching applies to ASCII only, so a search for `MUNCHEN` will not match `münchen` there
  - The startup log names the store in use: `EVENTLOG: storage backend = ...`. Setting the environment variable `EVENTLOG_STORAGE=nedb` forces the old plugin-private files back
- A per-device cap of 100,000 stored events, applied after collection. Retention by age alone let a single busy endpoint grow the store without bound - and on NeDB the entire store is held in memory

### Notes
- The live view still runs one PowerShell query per configured log on Windows. Merging them into a single query would use one process instead of two, but `-MaxEvents` would then apply to the combined result, so a burst in one log could crowd another out of the batch entirely and those entries would never appear. The cost that mattered was that this ran at all while you were on another tab, which is fixed above

## [0.1.10] - 2026-08-28
### Fixed
- Saving the Default config set in the admin panel failed on NeDB servers with "Error loading plugin handler (TypeError: Cannot read properties of undefined (reading 'then'))": NeDB's update() does not return a promise the way MongoDB's does. Long-standing bug, surfaced once the admin page rendered again (0.1.7)

## [0.1.9] - 2026-08-28
### Fixed
- **History filters now search ALL stored events, not just the loaded page.** Level chips, Category/Source facets and dropdowns, free-text search and the ID field are pushed into the server database query; changing any filter re-queries (debounced). Previously they only filtered the events already loaded into the browser, so e.g. the two stored Errors were invisible while the newest 500 Info entries filled the page
- Chip / facet / dropdown counts in History are now range-wide server-side counts instead of counts over the loaded page (Live view still counts its loaded events)
- Linux: the History query no longer applies the config set's Windows log names ("Application,System"), which silently hid stored Kernel/Auth/Cron/Daemon events from the History view
- ID filter ranges (e.g. 100-199) now also match Linux events, whose PID is stored as a string

## [0.1.8] - 2026-08-28
### Fixed
- History + "Fold repeats": a page of 500 events could collapse into a handful of rows. History now keeps loading further pages automatically until about "Show" folded rows are visible (bounded at 5000 loaded events); toggling Fold on triggers the same top-up
- History status line now says "Showing X folded rows (Y events) of Z in range" when folding, instead of counting raw events only

## [0.1.7] - 2026-08-28
### Fixed
- Plugin admin page could show another plugin's admin UI (blank "Quick commands" page): MeshCentral points the shared Express views directory at the plugin of the current request, and our async render could pick up a concurrent plugin's identically-named admin.handlebars. The page is now rendered directly from this plugin's own template
- Config sets JSON embedded in the admin page now escapes `<` (hardening against script-tag breakout via config set names)

## [0.1.6] - 2026-08-28
### Fixed
- History view: changing "Show" now reloads the page with the new page size immediately (previously it only applied to the next "Load more" / a full page reload)

## [0.1.5] - 2026-08-28
### Added
- **Linux endpoint support (systemd-journald).** The Event Log tab now appears on Linux devices too:
  - Live view and periodic history collection read the journal via `journalctl -o json` (the same approach Filebeat uses); incremental collection resumes from a journal cursor, so nothing is re-sent and nothing is missed between runs. First run is bounded to the last 24 h
  - Events are shown in KSystemLog/GNOME-Logs-style categories derived from the journal metadata: System, Application, Kernel, Auth, Cron, Daemon, Audit
  - New "View" selector (All / Kernel / Security (auth) / Audit / This boot) — in Live view it is pushed down to journalctl (`-k`, auth facilities, `_TRANSPORT=audit`, `-b`)
  - Columns and details adapt: Category instead of Log, PID instead of Event ID; the detail pane shows the systemd Unit and the raw syslog priority (Emergency…Debug) next to the collapsed level; the Details (JSON) pane and Copy now show the full journald record
  - Syslog priorities map onto the existing level filter (0-2 Critical, 3 Error, 4 Warning, 5-6 Info, 7 Verbose), so config sets (entry types, history on/off, retention) apply unchanged
  - The agent probes endpoint capabilities once (journalctl version, persistent journal, auditd, /var/log files) and the UI adapts: a volatile-journal hint, and a clear message on endpoints without systemd (flat-file /var/log support is planned as the next step)
  - Safety rails: journalctl output is bounded (2000 events / 8 MB per batch, drained over successive runs), shell arguments are sanitized, and collection stays outside the agent's event loop
### Fixed
- Storing a single event failed if it did not have exactly 6 fields (brittle single-vs-array detection in the database layer)
- `Object.assign` in the agent module replaced with a plain merge (not guaranteed to exist in the agent's duktape runtime)
- Windows detection in the browser now uses the agent architecture id instead of matching "windows" in the OS description (which is a distro name like "Ubuntu 24.04.2 LTS" on Linux and could misdetect unusual Windows descriptions)

## [0.1.3] - 2026-08-23
### Added
- Viewer: draggable sidebar width (rail between the facets and the list); "Reset sizes" covers it
- Buttons, chips, facets and tabs show hover/pressed states; Copy flashes "Copied"
### Fixed
- Copy now copies what the pane shows: on General, the event as text in Windows Event Viewer's "Copy Details as Text" layout (Log Name, Source, Date, Event ID, Level, Occurrences, Description); on Details (JSON), the JSON. Table rows offer "Copy details" and "Copy message"

## [0.1.2] - 2026-08-23
### Added
- Resizable columns in both layouts: drag the header edge (live width readout), double-click to fit to content; widths are remembered per layout
- Resizable table height (rail under the table) and Viewer list/details split (rail between them); double-click resets
- Row density control (Rows: Compact / Normal / Wrap); Wrap shows long messages on several lines
- "Reset column widths / height" link in the status line
### Fixed
- "WebSocket is closed before the connection is established" in the browser console: the live tunnel was stopped and restarted on every device refresh (tab switch, node update, connection change). It is now kept while the same device stays selected, and the tab's filters/data survive refreshes too
- Status line says "Agent not connected" instead of showing a blank tab when the agent goes offline
### Changed
- Default column widths are measured from the real font and date format, so Level and Time are no longer truncated
- "Show" offers 10 and 15 rows as well

## [0.1.1] - 2026-08-23
### Fixed
- Plugin database never initialized when `promise`/`nedb` are absent (Docker image, MeshCentral ≥ 1.1) — root cause of the empty History tab
- UTF-8 text decoded as Latin-1 by the agent is repaired on server and browser
### Changed
- Live "Show N" = N displayed rows (after filter/fold); table scrolls in its own container
- Plugin URLs point at this fork so in-app updates work

## [0.1.0] - 2026-08-23
### Added
- Device tab rewritten: full-width table that follows MeshCentral's light/night theme, sortable columns, expandable rows with the full message
- Filters: level chips with counts, Log and Source selection, Event ID (lists and ranges such as `1112, 100-199`), time range, free-text search; "Filter by this source / ID" shortcuts
- Two layouts, switchable on the tab: **Table** (default) and **Viewer** (facet sidebar with counts, list, details pane with General / JSON tabs, arrow-key navigation)
- "Fold repeats": identical events collapse into one line with an ×N badge and the list of occurrences
- Live view: configurable entries per log (25–500, remembered per user; the admin value is the default), pause/resume, manual refresh, auto-refresh every 30 s that only fetches new events
- History view: time range, paged loading ("Load more"), status line (events stored, last collection time, retention), "Collect now" button
- CSV export of the filtered rows
- History retention configurable (days) in the Default config set
### Fixed
- Only ~900 px of the window was used; message column was truncated
- Dark (night) mode was ignored
- Non-ASCII characters (e.g. umlauts) were stripped from event messages by the agent
- Live view filtered on the history entry types instead of the live entry types
- `gatherlogs` fell through into `getNodeHistory`; history could stay empty until the agent reconnected (the server now nudges the agent module to load when the tab is opened)
- PowerShell < 3 detection did not actually stop the collection timer
- Temporary output files of long-running collections could be deleted by a concurrent live request
- Version 1→2 migration could set `Level = -1` on events without `LevelDisplayName`
- Event messages were inserted as HTML; they are now escaped
- Server-side rights check on history / collect requests
### Changed
- Events gain a numeric `tc` (event time in ms) field with an index; existing rows are migrated on first start (db version 3)

## [0.0.24] - 2021-09-19
### Fixed
- Compatibility with MeshCentral > 0.9.7

## [0.0.23] - 2020-03-10
### Fixed
- Detect PowerShell major version <= 2 and disable periodic updates for endpoint (requires 3+)

## [0.0.22] - 2020-02-10
### Fixed
- Add more reliable tmp file tracking and cleanup

## [0.0.21] - 2020-01-08
### Fixed
- Cleanup console messages for non-windows clients

## [0.0.20] - 2020-01-02
### Fixed
- Update Mongo call from count() (deprecated) to countDocuments()

## [0.0.19] - 2019-12-26
### Fixed
- Update plugin hook call to be compatible with 0.4.6-p+

## [0.0.18] - 2019-12-15
### Fixed
- Safety check the existence of the plugin page for non-windows devices (was producing an error in javascript)

## [0.0.17] - 2019-12-02
### Fixed
- Config Comparisons failing for NeDB users fixed
- Saving event log configuration sets for NeDB users no longer breaks
- Config set reverting to "Default" after update with MongoDB (now stays current value)

## [0.0.16] - 2019-12-02
### Added
- Better support for plugin tabs (tab now does not display for non-Windows devices)

## [0.0.15] - 2019-11-28
### Fixed
- Plugin was rewriting entire plugin-designated area. Made it more "plugin friendly".

## [0.0.14] - 2019-11-27
### Fixed
- Upon upgrading from 0.0.12 to 0.0.13, history entries were lost. They are now brought back.

## [0.0.13] - 2019-11-25
### Added
- Admin interface
- Ability to create different event log collection sets and assign them to nodes/meshes
- Support for MeshCentral GUI plugin installation / upgrades
### Changed
- The way event types are stored in the database. Now Integer (e.g. 3), was String (e.g. "Info")

## [0.0.12] - 2019-10-28
### Fixed
- Striping when filtering and changing log types

## [0.0.11] - 2019-10-28
### Added
- MongoDB support (prior versions were NeDB only)
### Fixed
- Endpoints now start polling for event log data and transmitting back to the server immediately, without having to view the device in the web UI first.

## [0.0.10] - 2019-10-25
### Fixed
- Sort order / striping issue after filtering event logs

## [0.0.9] - 2019-10-24
### Fixed
- Only open relay for live logs to nodes that are online

## [0.0.8] - 2019-10-24
### Added
- Ability to filter event logs via text search

## [0.0.7] - 2019-10-24
### Added
- Ability to view historical events (when collected from endpoints)

## [0.0.6] - 2019-10-23
### Added
- Updated styles for better readability and navigation. 
- New tab for event log history (if enabled on the endpoints). Currently a placeholder but will be added to output soon.

## [0.0.5] - 2019-10-23
### Fixed
- Live event logs weren't pulling from endpoints since MeshCentral 0.4.2-l due to new security. This has been fixed.

## [0.0.4] - 2019-10-15
### Fixed
- Switching from one device to another caused live event data not to load for that device. Next device viewed would work as expected. This should be consistent now.

## [0.0.3] - 2019-10-15
### Added
- Periodic log poller for each endpoint. Submits event log data to server to be parsed and stored.
- Added Changelog to project

### Fixed
- Event log querier (Powershell) to have better support for multiple logs  (types/names), errant data, and transportation of data.

## [0.0.2] - 2019-10-13
### Added
- New UI in Plugins subsection

## [0.0.1] - 2019-10-09
### Added
- Released initial version