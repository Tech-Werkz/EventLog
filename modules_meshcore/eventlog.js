/** 
* @description MeshCentral event log plugin (agent side)
* @author Ryan Blenis
* @copyright 
* @license Apache-2.0
*
* Everything in this file runs on the endpoint, as SYSTEM / root, and is written for the agent's
* duktape engine: ES5 only (no arrow functions, let/const, template literals, spread, Object.assign
* or Array.prototype.includes).
*
* WHO MAY TALK TO THIS MODULE
* MeshCentral calls consoleaction(args, rights, sessionid, parent) from three places:
*   1. The server's own plugin code, over the authenticated agent connection. The plugin sends
*      rights:true and sessionid:true. Nobody else can produce those two values: when MeshCentral
*      forwards a *user's* message to the agent (routeToNode) or relays a console command, it sets
*      rights to a number and sessionid to a string. Only this origin may change the configuration
*      or hand out tickets.
*   2. A relay tunnel (protocol 7) that a user's browser opened. MeshCentral passes rights = null and
*      sessionid = null and `parent` is the tunnel socket. The payload is whatever the browser sent,
*      and the relay only checks the user's remote-control rights on the device, NOT the plugin
*      permissions. So the only thing a tunnel may do is ask for live events, and only with a ticket
*      the server issued after it checked the "Event Log: Live Tab" permission.
*   3. The agent console and routeToNode (numeric rights): refused, with no side effects.
* Anything else is ignored.
*/

"use strict";
var debug_flag = false;

var dbg = function(str) {
    if (debug_flag !== true) return;
    var fs = require('fs');
    var logStream = fs.createWriteStream('eventlog.txt', {'flags': 'a'});
    // use {'flags': 'a'} to append and {'flags': 'w'} to erase and write a new file
    logStream.write('\n'+new Date().toLocaleString()+': '+ str);
    logStream.end('\n');
}

var store = function() { return require('SimpleDataStore').Shared(); };

// ------------------------------------------------------------------
//  Tickets: the server's proof that a user holds the Live Tab permission
// ------------------------------------------------------------------
var TICKET_RE = /^[0-9a-f]{32,128}$/;
var TICKET_MAX = 64;                 // tickets kept at once
var TICKET_TTL_DEFAULT = 120;        // seconds
var TICKET_TTL_MAX = 600;            // seconds: the longest life the agent accepts, whatever the server says
var tickets = {};                    // ticket -> expiry (ms). Memory only: an agent restart drops them.

var purgeTickets = function(now) {
    for (var t in tickets) {
        var left = tickets[t] - now;
        if (left <= 0 || left > (TICKET_TTL_MAX * 1000)) delete tickets[t];   // expired, or the clock moved backwards
    }
};
var addTicket = function(t, ttl) {
    if (typeof t != 'string' || !TICKET_RE.test(t)) return false;
    ttl = Number(ttl);
    if (!(ttl > 0)) ttl = TICKET_TTL_DEFAULT;
    if (ttl > TICKET_TTL_MAX) ttl = TICKET_TTL_MAX;
    var now = Date.now();
    purgeTickets(now);
    var keys = Object.keys(tickets);
    if (keys.length >= TICKET_MAX) delete tickets[keys[0]];   // oldest first
    tickets[t] = now + (ttl * 1000);
    return true;
};
var ticketValid = function(t) {
    if (typeof t != 'string' || !TICKET_RE.test(t)) return false;
    purgeTickets(Date.now());
    return Object.prototype.hasOwnProperty.call(tickets, t);
};

// ------------------------------------------------------------------
//  Configuration (set by the server only, and validated here as well: parts of it end up in a
//  PowerShell command line on Windows)
// ------------------------------------------------------------------
var LOG_NAME_RE = /^[A-Za-z0-9 ._\/\-+*?()]{1,200}$/;   // no quotes, $, backtick, ;, |, &, <, >, braces, backslash or comma
var CATEGORY_NAMES = ['System', 'Application', 'Kernel', 'Auth', 'Cron', 'Daemon', 'Audit'];

var getDefaultConfig = function() {
    return {
        id: '',
        name: 'Default',
        liveLogs: 'Application,System',
        liveNum: 100,
        liveEntryTypes: [2,3],
        liveCategories: [],
        liveCategoriesMode: 'exclude',
        liveSources: '',
        liveSourcesMode: 'exclude'
    };
};
var stripCtl = function(s) { return String(s).replace(/[\x00-\x1f\x7f]/g, ''); };

// returns a clean config object, or null when `raw` is not a config at all. Invalid parts are dropped, not repaired.
var cleanConfig = function(raw) {
    var c = raw;
    if (typeof c == 'string') { try { c = JSON.parse(c); } catch (e) { return null; } }
    if (c == null || typeof c != 'object' || c instanceof Array) return null;
    var out = getDefaultConfig(), i;
    if (c.name != null) out.name = stripCtl(c.name).substring(0, 64);
    if (c.liveLogs != null) {
        var names = String(c.liveLogs).split(','), logs = [];
        for (i = 0; i < names.length && logs.length < 32; i++) {
            var n = names[i].replace(/^\s+|\s+$/g, '');
            if (LOG_NAME_RE.test(n)) logs.push(n);
        }
        if (logs.length > 0) out.liveLogs = logs.join(',');
    }
    var num = Math.floor(Number(c.liveNum));
    if (num > 0) out.liveNum = (num > 1000) ? 1000 : num;
    if (c.liveEntryTypes instanceof Array) {
        var lv = [], seen = {};
        for (i = 0; i < c.liveEntryTypes.length; i++) {
            var v = c.liveEntryTypes[i];
            if (!((typeof v == 'number') || (typeof v == 'string' && /^[0-5]$/.test(v)))) continue;
            v = Number(v);
            if (v >= 0 && v <= 5 && Math.floor(v) == v && !seen[v]) { seen[v] = true; lv.push(v); }
        }
        out.liveEntryTypes = lv;   // empty = no level filter
    }
    var cats = (c.liveCategories instanceof Array) ? c.liveCategories : String(c.liveCategories == null ? '' : c.liveCategories).split(',');
    var catOut = [];
    for (i = 0; i < cats.length; i++) {
        var cn = String(cats[i]).replace(/^\s+|\s+$/g, '').toLowerCase();
        for (var k = 0; k < CATEGORY_NAMES.length; k++) {
            if (CATEGORY_NAMES[k].toLowerCase() == cn && catOut.indexOf(CATEGORY_NAMES[k]) < 0) catOut.push(CATEGORY_NAMES[k]);
        }
    }
    out.liveCategories = catOut;
    out.liveCategoriesMode = (String(c.liveCategoriesMode).toLowerCase() == 'include') ? 'include' : 'exclude';
    if (c.liveSources != null) out.liveSources = stripCtl(c.liveSources).substring(0, 2000);
    out.liveSourcesMode = (String(c.liveSourcesMode).toLowerCase() == 'include') ? 'include' : 'exclude';
    return out;
};

var storeConfig = function(raw) {
    var cfg = cleanConfig(raw);
    if (cfg == null) return false;
    var txt = JSON.stringify(cfg);
    try {
        var s = store();
        if (s.Get('pluginEventLog_cfg') != txt) s.Put('pluginEventLog_cfg', txt);   // the ticket refresh repeats it: do not rewrite the file every time
    } catch (e) { dbg('storeConfig ' + e); return false; }
    return true;
};

var getEventLogConfig = function() {
    var txt = null;
    try { txt = store().Get('pluginEventLog_cfg'); } catch (e) { }
    if (txt == '' || txt == null) return getDefaultConfig();
    var cfg = cleanConfig(txt);   // also cleans whatever an older version stored
    return (cfg == null) ? getDefaultConfig() : cfg;
};

// ------------------------------------------------------------------
//  Temp files and the Windows collector
// ------------------------------------------------------------------
var getTmpFileNames = function() {
    var fns = store().Get('pluginEventLog_tmpfns');
    if (fns == '' || fns == null) return [];
    try {
        fns = JSON.parse(fns);
    } catch (e) { return []; }
    return fns;
};
var pushTmpFile = function(fn) {
    var fns = getTmpFileNames();
    fns.push({ name: fn, time:  Math.floor(new Date() / 1000) })
    store().Put('pluginEventLog_tmpfns', fns);
    dbg('Pushed tmp ' + fn)
};
var popTmpFile = function(fn) { // remove tmp file and other (possibly orphaned) files older than 120 sec
    var now = Math.floor(new Date() / 1000);
    var fns = getTmpFileNames();
    var newFns = [];
    fns.forEach(function(t) {
        dbg('t is ' + JSON.stringify(t))
        if ( t.name == fn || ((now - t.time) > 120)) {
            try { require('fs').unlinkSync(t.name); } catch(e) { }
            dbg('popped tmp ' + fn)
        } else {
            newFns.push(t); dbg('pushing ' + JSON.stringify(t))
        }
    });
    dbg('tmpfns written ' + newFns)
    store().Put('pluginEventLog_tmpfns', newFns);
};

// At most MAX_COLLECTORS PowerShell / journalctl runs in flight at once; more are dropped, not queued. A run that never
// finishes (a hung child process) stops counting after 5 minutes, so it cannot use up the slots for good.
var MAX_COLLECTORS = 8;
var collectors = {}, collectorSeq = 0;
var takeCollectorSlot = function() {
    var now = Date.now(), n = 0, k;
    for (k in collectors) { if ((now - collectors[k]) > 300000) delete collectors[k]; else n++; }
    if (n >= MAX_COLLECTORS) return 0;
    collectorSeq++; collectors[collectorSeq] = now;
    return collectorSeq;
};
var freeCollectorSlot = function(id) { delete collectors[id]; };

// p = { logs: [names that passed LOG_NAME_RE], num: integer, levels: [integers 0-5], sinceTime: integer | null }
// Nothing from the caller reaches the command line except those validated values.
var runPwshCollector = function(func, p) {
    var slot = takeCollectorSlot();
    if (slot == 0) { dbg('collector limit reached'); return; }
    var fileName = 'psout' + Math.random().toString(32).replace('0.', '') + '.txt';
    var sinceTimePre = '';
    var sinceTimeStr = '';
    if (p.sinceTime != null) {
        sinceTimePre = '$sinceTime = (Get-Date 01.01.1970)+([System.TimeSpan]::fromseconds(' + Math.floor(Number(p.sinceTime) - 1) + '));';
        sinceTimeStr = 'StartTime=$sinceTime;';
    }
    var levelStr = (p.levels.length > 0) ? ('; Level=' + p.levels.join(',')) : '';
    var script = sinceTimePre + "Get-WinEvent -FilterHashTable @{" + sinceTimeStr + "LogName='" + p.logs.join("','") + "'" + levelStr + "} -MaxEvents " + Math.floor(Number(p.num)) +
                 " | Select-Object LogName, Level, TimeCreated, ProviderName, Message, Id | convertTo-JSON -Compress | Out-File " + fileName + " -Encoding UTF8";
    var ret = {};
    pushTmpFile(fileName);
    try {
        ret.child = require('child_process').execFile("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", ["-command \"" + script + "\""]);
    } catch (e) { freeCollectorSlot(slot); throw e; }
    ret.child.stdout.str = ''; ret.child.stdout.on('data', function (c) { this.str += c.toString(); });
    ret.child.stderr.str = ''; ret.child.stderr.on('data', function (c) { this.str += c.toString(); });
    ret.child.on('exit', function (code) {
        freeCollectorSlot(slot);
        var o = {};
        o.stdout = this.stdout.str;
        o.stderr = this.stderr.str;
        try {
            // buffer the output to text and strip nasty characters
            o.stdout = require('fs').readFileSync(fileName, 'utf8').toString();
            if (o.stdout) {
                o.stdout = o.stdout.trim();
                o.stdout = o.stdout.replace(/^\uFEFF/, '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ''); 
                func(o);
            }
            popTmpFile(fileName);
            dbg('Running powershell: ' + script);
        } catch (e) {
            dbg('Powershell run error: '+e.stack);
        }
        
    });
};

// the reply of one Windows query, written to the tunnel it came from
var sendWinReply = function(con, cfg, o) {
    var data;
    try { data = JSON.parse(o.stdout); } catch (e) { dbg('Powershell output was not JSON: ' + e); return; }
    try { con.write(new Buffer(JSON.stringify({ cfg: cfg, data: data }))); } catch (e) { dbg('tunnel write failed: ' + e); }
};

var PLAT = (process.platform == 'win32') ? 'win32' : ((process.platform == 'linux') ? 'linux' : null);
var linuxCaps = null;      // { journalctl, jver, persistent, audit, dmesgJson, files: [] }
var linuxTmpDir = null;

// ------------------------------------------------------------------
//  Linux (systemd-journald) support
//  duktape is ES5-only here: no arrow functions, let, template
//  literals, spread, Object.assign or Array.prototype.includes.
// ------------------------------------------------------------------

var pickTmpDir = function() {
    if (linuxTmpDir != null) return linuxTmpDir;
    var fs = require('fs');
    var cands = ['/usr/local/mesh', '/var/tmp', '/tmp'];
    for (var i = 0; i < cands.length; i++) {
        try { if (fs.existsSync(cands[i])) { linuxTmpDir = cands[i]; return linuxTmpDir; } } catch (e) { }
    }
    linuxTmpDir = '/tmp';
    return linuxTmpDir;
};

// run a shell script via /bin/sh; async (exit event, the agent event loop keeps running).
// stdout is byte-capped so a runaway command cannot exhaust agent memory. cb({stdout, stderr, code})
var shRun = function(cmd, cb) {
    var child = require('child_process').execFile('/bin/sh', ['sh']);
    child.stdout.str = ''; child.stdout.on('data', function (c) {
        this.str += c.toString();
        if (this.str.length > 4194304) { try { child.kill(); } catch (e) { } }
    });
    child.stderr.str = ''; child.stderr.on('data', function (c) { this.str += c.toString(); });
    child.on('exit', function (code) {
        try { cb({ stdout: child.stdout.str, stderr: child.stderr.str, code: code }); } catch (e) { dbg('shRun cb error: ' + e); }
    });
    child.stdin.write(cmd + '\nexit\n');
};

// keep only characters that are safe inside a double-quoted shell argument
var shSanitize = function(s) {
    return String(s).replace(/[^A-Za-z0-9@:;,._+=\/-]/g, '');
};

var probeLinuxCaps = function(cb) {
    if (linuxCaps != null) { cb(linuxCaps); return; }
    var script = 'journalctl --version 2>/dev/null | head -n 1\n' +
        'test -d /var/log/journal && echo P=1 || echo P=0\n' +
        'test -r /var/log/audit/audit.log && echo A=1 || echo A=0\n' +
        'dmesg --json >/dev/null 2>&1 && echo D=1 || echo D=0\n' +
        'for f in syslog messages auth.log secure kern.log daemon.log cron; do test -r /var/log/$f && echo F=$f; done';
    shRun(script, function (o) {
        var caps = { journalctl: false, jver: 0, persistent: false, audit: false, dmesgJson: false, files: [] };
        var lines = String(o.stdout).split('\n');
        for (var i = 0; i < lines.length; i++) {
            var ln = lines[i].replace(/\r/g, '').replace(/^\s+|\s+$/g, '');
            if (ln.substring(0, 8) == 'systemd ') { var m = ln.match(/systemd (\d+)/); if (m) { caps.journalctl = true; caps.jver = Number(m[1]); } }
            else if (ln == 'P=1') caps.persistent = true;
            else if (ln == 'A=1') caps.audit = true;
            else if (ln == 'D=1') caps.dmesgJson = true;
            else if (ln.substring(0, 2) == 'F=') caps.files.push(ln.substring(2));
        }
        linuxCaps = caps;
        dbg('linux caps: ' + JSON.stringify(caps));
        cb(caps);
    });
};

// syslog priority (0-7) -> the plugin's Windows-style level (0-5)
var priToLevel = function(p) {
    if (p <= 2) return 1;  // emerg/alert/crit -> Critical
    if (p == 3) return 2;  // err              -> Error
    if (p == 4) return 3;  // warning          -> Warning
    if (p == 7) return 5;  // debug            -> Verbose
    return 4;              // notice/info      -> Info
};

// the config's level list (0-5) -> the set of syslog priorities to collect
var levelsToPriorities = function(levels) {
    if (levels == null || levels.length == 0) return null;
    var map = { 0: [0,1,2,3,4,5,6,7], 1: [0,1,2], 2: [3], 3: [4], 4: [5,6], 5: [7] };
    var seen = {}, out = [];
    for (var i = 0; i < levels.length; i++) {
        var pris = map[Number(levels[i])];
        if (pris == null) continue;
        for (var j = 0; j < pris.length; j++) { if (!seen[pris[j]]) { seen[pris[j]] = true; out.push(pris[j]); } }
    }
    return out.length ? out : null;
};

// Include/exclude rules from a config set (Categories / Sources). ES5 copy of elRules/elAllowed in
// eventlog.js: `list` is an array or comma list, '*' matches anything, case-insensitive; null = no filter.
var evlRules = function(list, mode) {
    var items = (list instanceof Array) ? list : String(list == null ? '' : list).split(',');
    var res = [];
    for (var i = 0; i < items.length; i++) {
        var pt = String(items[i]).replace(/^\s+|\s+$/g, '');
        if (pt == '') continue;
        res.push(new RegExp('^' + pt.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i'));
    }
    if (res.length == 0) return null;
    return { exclude: (String(mode || 'exclude').toLowerCase() != 'include'), res: res };
};
var evlAllowed = function(rules, value) {
    if (rules == null) return true;
    var v = String(value == null ? '' : value), hit = false;
    for (var i = 0; i < rules.res.length; i++) { if (rules.res[i].test(v)) { hit = true; break; } }
    return rules.exclude ? !hit : hit;
};

// derive a KSystemLog/GNOME-Logs-style category from journal metadata (becomes LogName)
var journalCategory = function(j) {
    if (j._TRANSPORT == 'kernel') return 'Kernel';
    if (j._TRANSPORT == 'audit') return 'Audit';
    var fac = Number(j.SYSLOG_FACILITY);
    if (fac == 4 || fac == 10) return 'Auth';
    if (fac == 9 || fac == 15) return 'Cron';
    if (j._TRANSPORT == 'stdout' || fac == 1) return 'Application'; // program output / user facility (GNOME Logs: "Applications")
    if (fac == 3) return 'Daemon';
    if (fac == 0) return 'Kernel';
    return 'System';
};

// MESSAGE fields with non-UTF8 bytes arrive as arrays of byte values
var journalMsgText = function(m) {
    if (m == null) return '';
    if (typeof m == 'string') return m;
    if (m instanceof Array) {
        var s = '';
        for (var i = 0; i < m.length; i += 1000) { s += String.fromCharCode.apply(null, m.slice(i, i + 1000)); }
        return s;
    }
    return String(m);
};

// journalctl -o json is NDJSON: one object per line. Returns {events}.
var parseJournalNdjson = function(txt, params) {
    var out = { events: [] };
    var priSet = null;
    if (params.priorities != null) { priSet = {}; for (var i = 0; i < params.priorities.length; i++) { priSet[params.priorities[i]] = true; } }
    var lines = String(txt).split('\n');
    var max = 2000; // batch cap
    for (var li = 0; li < lines.length; li++) {
        var ln = lines[li];
        if (ln.length < 2) continue;
        var j = null;
        try { j = JSON.parse(ln); } catch (e) { continue; } // tolerate the truncated trailing line of a byte-capped read
        if (out.events.length >= max) break;
        var pri = Number(j.PRIORITY); if (isNaN(pri)) pri = 6;
        if (priSet != null && !priSet[pri]) continue;
        var cat = journalCategory(j);
        if (params.catFilter != null && cat != params.catFilter) continue;
        if (!evlAllowed(params.catRules, cat)) continue;                                 // config set: Categories
        var src = j.SYSLOG_IDENTIFIER || j._COMM || j._SYSTEMD_UNIT || '';
        if (!evlAllowed(params.srcRules, src)) continue;                                 // config set: Sources
        var tms = Math.floor(Number(j.__REALTIME_TIMESTAMP) / 1000); if (isNaN(tms)) tms = 0;
        out.events.push({
            LogName: cat,
            Level: priToLevel(pri),
            Priority: pri,
            TimeCreated: '/Date(' + tms + ')/',   // journald timestamps are UTC epoch microseconds
            ProviderName: src,
            Unit: j._SYSTEMD_UNIT || '',
            Transport: j._TRANSPORT || '',
            BootId: j._BOOT_ID || '',
            Id: (j._PID != null) ? String(j._PID) : '',
            Message: journalMsgText(j.MESSAGE)
        });
    }
    return out;
};

// build and run one journalctl query. func({events})
var runJournalCollector = function(func, passedParams) {
    var params = { num: 200, priorities: null, sinceSec: null, kernelOnly: false, boot: false, facility: null, transport: null, catFilter: null, catRules: null, srcRules: null };
    for (var pk in passedParams) { if (passedParams[pk] !== undefined && passedParams[pk] !== null) params[pk] = passedParams[pk]; }
    var slot = takeCollectorSlot();
    if (slot == 0) { dbg('collector limit reached'); return; }
    var fileName = pickTmpDir() + '/evljout' + Math.random().toString(32).replace('0.', '') + '.txt';
    pushTmpFile(fileName);
    var cmd = 'umask 077; set -C; journalctl --no-pager -o json';   // umask: owner-only file; noclobber: the redirect below refuses an existing file or symlink
    if (linuxCaps != null && linuxCaps.jver >= 236) cmd += ' --output-fields=MESSAGE,PRIORITY,SYSLOG_IDENTIFIER,SYSLOG_FACILITY,_PID,_COMM,_SYSTEMD_UNIT,_TRANSPORT,_BOOT_ID';
    cmd += ' -r -n ' + (Number(params.num) || 200);
    if (params.sinceSec != null) cmd += ' --since "@' + Math.floor(Number(params.sinceSec)) + '"';
    if (params.boot) cmd += ' -b';
    if (params.priorities != null) { var mx = 0; for (var i = 0; i < params.priorities.length; i++) { if (params.priorities[i] > mx) mx = params.priorities[i]; } cmd += ' -p ' + mx; } // -p N = 0..N prefilter; exact set applied in the parser
    if (params.kernelOnly) cmd += ' -k';
    if (params.facility != null && linuxCaps != null && linuxCaps.jver >= 232) cmd += ' --facility=' + shSanitize(params.facility);
    if (params.transport != null) cmd += ' ' + shSanitize('_TRANSPORT=' + params.transport);
    cmd += ' | head -n 2100 | head -c 8388608 > ' + fileName; // hard output bounds; journalctl errors stay on stderr
    dbg('Running journalctl: ' + cmd);
    shRun(cmd, function (o) {
        freeCollectorSlot(slot);
        try {
            var txt = '';
            try { txt = require('fs').readFileSync(fileName).toString(); } catch (fe) { }
            popTmpFile(fileName);
            var res = parseJournalNdjson(txt, params);
            if (o.stderr != null && o.stderr.length > 0 && res.events.length == 0) {
                dbg('journalctl stderr: ' + o.stderr.substring(0, 300));
            }
            func(res);
        } catch (e) { dbg('journal run error: ' + e); try { popTmpFile(fileName); } catch (e2) { } }
    });
};

// ------------------------------------------------------------------
//  Entry point (see the header: this is where the three callers are told apart)
// ------------------------------------------------------------------
function consoleaction(args, rights, sessionid, parent) {
    if (args == null || typeof args != 'object') return;

    var fromServer = (rights === true && sessionid === true);
    var fromTunnel = (!fromServer && rights === null && sessionid === null && parent != null && typeof parent.write == 'function' && typeof args['_'] == 'undefined');
    if (!fromServer && !fromTunnel) {
        // agent console, routeToNode, anything else: no side effects at all
        return 'The Event Log can only be used from the Event Log tab of the device page.';
    }

    if (PLAT == null) {
        if (fromTunnel) { try { parent.write(new Buffer(JSON.stringify({ctrlChannel: "102938", type: "close"}))); } catch (e) { } }
        return;
    }

    // ---- the server (trusted) ----
    if (fromServer) {
        switch (args.pluginaction) {
            case 'serviceCheck': {
                // null function- simply can be called to load the plugin
                if (PLAT == 'linux' && linuxCaps == null) { try { probeLinuxCaps(function () { }); } catch (e) { } }
                break;
            }
            case 'setConfigBlob': {
                if (storeConfig(args.cfg) && PLAT == 'linux') {
                    linuxCaps = null; // config changed: re-probe capabilities
                    try { probeLinuxCaps(function () { }); } catch (e) { }
                }
                break;
            }
            case 'allowTicket': {
                // issued after the server checked the user's Live Tab permission; carries the current config set
                if (addTicket(args.ticket, args.ttl) && args.cfg != null) storeConfig(args.cfg);
                break;
            }
            default: break;
        }
        return;
    }

    // ---- a tunnel (the browser decides the payload): live events, with a ticket, and nothing else ----
    if (args.pluginaction != 'getlivelogs') return;
    var con = parent;
    if (!ticketValid(args.ticket)) {
        try { con.write(new Buffer(JSON.stringify({ denied: true }))); } catch (e) { }
        return;
    }
    var cfg = getEventLogConfig();
    var num = Math.floor(Number(args.num));
    if (!(num > 0)) num = cfg.liveNum;
    if (num > 1000) num = 1000;
    var since = (args.since != null && isFinite(Number(args.since)) && Number(args.since) >= 0) ? Math.floor(Number(args.since)) : null;   // UTC seconds

    if (PLAT == 'linux') {
        var lxSince = (since != null) ? (since + 1) : null;
        var lxSel = (typeof args.lsel == 'string') ? args.lsel : '';
        probeLinuxCaps(function (caps) {
            var reply = function (events) {
                try { con.write(new Buffer(JSON.stringify({ cfg: cfg, os: 'linux', caps: caps, data: events }))); } catch (e) { dbg('live reply error ' + e); }
            };
            if (!caps.journalctl) {
                reply([{ LogName: 'System', Level: 3, Priority: 4, TimeCreated: '/Date(' + new Date().getTime() + ')/', ProviderName: 'eventlog-plugin', Unit: '', Transport: '', BootId: '', Id: '',
                         Message: 'systemd-journald was not found on this endpoint. Flat-file /var/log support is planned for a later plugin version.' }]);
                return;
            }
            var p = { num: num, priorities: levelsToPriorities(cfg.liveEntryTypes), sinceSec: lxSince,
                      catRules: evlRules(cfg.liveCategories, cfg.liveCategoriesMode), srcRules: evlRules(cfg.liveSources, cfg.liveSourcesMode) };
            if (lxSel == 'kernel') p.kernelOnly = true;
            else if (lxSel == 'auth') { p.facility = 'auth,authpriv'; p.catFilter = 'Auth'; }
            else if (lxSel == 'audit') { p.transport = 'audit'; p.catFilter = 'Audit'; }
            else if (lxSel == 'boot') p.boot = true;
            try { runJournalCollector(function (res) { reply(res.events); }, p); } catch (e) { dbg('getlivelogs linux error ' + e); }
        });
        return;
    }

    // Windows. args.since is UTC seconds; the collector builds its StartTime from local 1970-01-01, so shift by the local offset
    var sinceTime = (since != null) ? (since - (new Date().getTimezoneOffset() * 60) + 1) : null;
    // One query per log, each with its own -MaxEvents budget. Collapsing them into a single
    // Get-WinEvent over a LogName array would use one process instead of two, but -MaxEvents
    // then applies to the combined result: a burst in one log can crowd the other out of the
    // batch entirely, and since the next request resumes after the newest event received,
    // those entries would never appear in the Live view. The live collector only runs while
    // the Event Log tab is actually on screen (see elTabVisible in eventlog.js), which is
    // where the real cost was.
    var logList = cfg.liveLogs.split(',');
    var onReply = function (o) { sendWinReply(con, cfg, o); };
    try {
        for (var i = 0; i < logList.length; i++) {
            runPwshCollector(onReply, { logs: [logList[i]], num: num, levels: cfg.liveEntryTypes, sinceTime: sinceTime });
        }
    } catch (e) { dbg('getlivelogs error ' + e); }
}

module.exports = { consoleaction : consoleaction };