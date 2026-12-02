# MeshCentral-EventLog

*Current Version: 2.1.0
Released: 2026-12-01*

Initially conceived as a proof of concept plugin for the [MeshCentral2](https://github.com/Ylianst/MeshCentral) Project to introduce extensibility into the project without requiring the MeshCentral2 project to incorporate everyone's requested changes into the main project, yet allow it to be accomplished by others. In creating this plugin, we're introducing the appropriate hooks into MeshCentral2 to allow extensibility to anyone who can write a plugin, while trying to modify the core project as little as possible.

## Installation

 Pre-requisite: First, make sure you have plugins enabled for your MeshCentral installation:
>     "plugins": {
>          "enabled": true
>     },
Restart your MeshCentral server after making this change.

 To install, simply add the plugin configuration URL when prompted:
 `https://raw.githubusercontent.com/v3DJG6GL/MeshCentral-EventLog/master/config.json`

Once installed, you'll need to update your agent cores (restart the agent) so the live view uses the new agent module. **This matters for security as well as features:** an agent keeps running the module it already has until it restarts, and only the 2.1.0 module checks tickets (see *Permissions*). Restart the agents of all devices where the plugin was used.

## Usage
*Live only: events are read from the device while the tab is open and are never stored. Supports Windows endpoints (Windows Event Log via PowerShell) and Linux endpoints (systemd-journald via journalctl) with a software agent installed. On Linux, events are shown in KSystemLog-style categories (System, Application, Kernel, Auth, Cron, Daemon, Audit); endpoints without systemd (e.g. Alpine, OpenWRT) are detected and flat-file /var/log support is planned.*

As a proof of concept, several methods were employed to become familiar with the [MeshCentral2](https://github.com/Ylianst/MeshCentral) project. 

#### Permissions
Who may view, run and manage the plugin is decided by MeshCentral's plugin permissions, nothing else. In MeshCentral's permissions dialog grant:

| Permission | Where to grant it | Allows |
| --- | --- | --- |
| **Event Log: Live Tab** | global, device group or device | Seeing the *Event Log* tab of a device and reading its events (the live view, the CSV export) |
| **Event Log: Manage Config** | global | Opening the plugin admin page, and creating, changing, deleting and assigning config sets |

Both are **denied by default**; keep the *Default* of both permissions on *Denied* in the dialog (MeshCentral treats *Inherited* as *Allowed*). For the Live Tab the user also needs MeshCentral's remote control (or relay) right on the device, the same right MeshCentral's relay asks for before it opens any tunnel to it. Full MeshCentral administrators hold every plugin permission, as for every plugin; holding *some* site administrator right is not enough (before 2.1.0 it was enough to manage the plugin).

A user without **Live Tab** does not see the Event Log tab at all, and MeshCentral's own *Plugins* tab is hidden too when no other plugin has a tab on that device. The tab appears once the server has confirmed the permission, so on the first visit to a device it can show up a moment after the page. A permission that is revoked while the tab is open removes the tab within about 30 seconds (sooner on the next device refresh); a permission that is granted while the page is open shows the tab on the next device refresh (select the device again or reload).

**How it is enforced.** Hiding the tab would not be enough on its own: MeshCentral's relay lets anybody with remote control rights open a tunnel to a device, and a user's browser can send anything through it. So the server decides, for every request, from the device itself (a device group named by the browser is never trusted), and only then issues a random *ticket*, valid for 2 minutes, to the agent over its authenticated connection and to the user's browser. The agent answers live requests only when they carry a valid ticket, takes configuration and tickets only from the server, and ignores everything that reaches it from a tunnel, from the agent console or from a command that MeshCentral forwards on a user's behalf. The tab renews the ticket with every permission check. Every refusal is written to the MeshCentral server log (`EVENTLOG: permission ... refused for <user>`).

Good to know:
- The device's agent has to be connected to this MeshCentral server. With several MeshCentral servers in a peered setup, a ticket cannot reach an agent that is connected to another server.
- Users who hold MeshCentral's agent console right on a device can run arbitrary code there (`eval`), whatever plugin permissions say. The plugin permissions cannot restrict that; they decide who can use *this plugin*.

#### Plugin Admin
Users with **Event Log: Manage Config** can open the plugin admin page and create configuration sets and assign them to nodes or meshes. Each set filters what the Live view shows, each with an Include/Exclude switch. What is entered is validated, on the server when it is saved and again on the endpoint: log names may only contain letters, digits, spaces and `. _ / - + * ? ( )`, and the entry count must be a whole number from 1 to 1000. Changes reach the endpoints with the next permission check of an open Event Log tab (within about a minute), and always when the tab is opened.
- **Logs** - Windows event logs (`Application,System,Security`); at least one is required
- **Categories (Linux)** - journald categories: System, Application, Kernel, Auth, Cron, Daemon, Audit. *Application* is program output and is usually the noisy one on desktops
- **Sources** - source / provider names, comma-delimited, `*` wildcards (e.g. exclude `plasmashell, kwin*`). Works on both OSes
- **Entry Types** - levels; on Linux they map onto syslog priorities (Critical 0-2, Error 3, Warning 4, Info 5-6, Verbose 7)
- **Default entries** - how many entries per log the Live view asks for initially

#### Endpoint - Plugin tab
When viewing a remote endpoint, a new "Event Log" tab appears under the Plugins tab. It follows MeshCentral's light and night themes and uses the full width of the window.

- **Live** pulls the latest N entries (10-500, selectable on the tab; the admin config set provides the default) of the configured logs and entry types straight from the device, refreshes automatically every 30 s and can be paused. It only runs while the tab is on screen.
- **Filters**: level chips with counts, Log, Source (application/service name), Event ID lists and ranges (`1112, 100-199`), time range and free-text search. Click a column header to sort.
- **Layouts**: *Table* (dense, expandable rows) or *Viewer* (facet sidebar with counts, list and a details pane with the full message and raw JSON). *Fold repeats* collapses identical events into one line with an x N badge.
- **Sizing**: drag a column header's right edge to resize it (double-click fits the column to its content), drag the rail under the table (Table) or between list and details (Viewer) to change the height, drag the rail next to the Viewer sidebar to change its width, and pick a row density (*Rows*: Compact / Normal / Wrap). All of it is remembered per browser; a *Reset* link in the status line restores the defaults.
- **Export** the filtered rows as CSV.

#### Endpoint - Console tab
The console command `plugin eventlog getlog` was **removed in 2.1.0**. It read events through the agent console, which MeshCentral only guards with the console right, so it bypassed the permissions above, and it passed its arguments to PowerShell unchecked. Use the *Event Log* tab; export the filtered rows as CSV from there.

## Storage

The plugin does **not store events**. The only thing it saves is its configuration (config sets and their assignments), in MeshCentral's own database so it is covered by the same backup:

| MeshCentral database | Where the config is stored |
| --- | --- |
| MongoDB | `plugin_eventlog_settings` collection |
| PostgreSQL, MariaDB, MySQL, SQLite | `plugin_eventlog_settings` table |
| NeDB (the default for small installs) | `plugin-eventlog-settings.db` in `meshcentral-data` |

The startup log says which one is in use (`EVENTLOG: config storage backend = ...`). Setting the environment variable `EVENTLOG_STORAGE=nedb` keeps the config in the plugin's own file.

Upgrading from a version that collected events: the old event collection / table / `plugin-eventlog-events.db` is no longer used and is not deleted automatically; drop it yourself if you want the space back (see the changelog).

# Future

This project may be expanded to include:
- Thoughts welcome- please feel free to suggest something that might be useful to you

# Screenshots
![Device Plugin Page](https://user-images.githubusercontent.com/1929277/67437370-adcd1200-f5be-11e9-9750-99f9c89b4c11.png)
![Plugin Administration Page](https://user-images.githubusercontent.com/1929277/69597525-4565bc00-0fd4-11ea-8722-55fe06ed64cd.png)