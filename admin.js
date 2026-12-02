/** 
* @description MeshCentral event log plugin
* @author Ryan Blenis
* @copyright 
* @license Apache-2.0
*/

"use strict";


module.exports.admin = function(parent) {
    var obj = {};
    obj.parent = parent;
    obj.meshArgs = obj.parent.parent.parent.args;
    obj.util = require('util');
    
    // JSON destined for an inline <script>: '<', '>' and '&' are escaped so stored names cannot close the tag or open a comment,
    // and U+2028 / U+2029 because older engines treat them as line breaks inside a string literal
    var toJs = function(v) {
        return JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    };

    // The admin page is only for users who hold "Event Log: Manage Config" (global level). MeshCentral itself only checks that
    // somebody is logged in before it calls this, and "some site administrator right" is not the same as being allowed to
    // change what every endpoint reports.
    obj.req = function(req, res, user) {
        parent.canUse(user, 'manageConfig', {})
        .then(function (allowed) {
            if (!allowed) { res.sendStatus(401); return null; }
            var vars = { configSets: 'null', configAssignments: 'null' };
            return parent.db.getAllConfigSets()
            .then(function (cfs) { vars.configSets = toJs(cfs); })
            .then(function () { return parent.db.getConfigAssignments(); })
            .then(function (cfa) {
                vars.configAssignments = toJs(cfa);
                // Render the template ourselves instead of res.render('admin'): MeshCentral points the
                // shared Express 'views' directory at the plugin of the CURRENT request, so by the time
                // this async handler renders, a concurrent pluginadmin.ashx request from another plugin
                // with its own admin.handlebars (e.g. QuickCommands) may have moved it - serving that
                // plugin's page here.
                var path = require('path');
                var html = require('fs').readFileSync(path.join(__dirname, 'views', 'admin.handlebars')).toString();
                // One pass, function replacer: a second replace() would also hit a placeholder that a stored name contains, and a
                // string replacement would interpret '$&', "$'" etc. inside user-entered text (alert rules, names)
                html = html.replace(/\{\{\{(configSets|configAssignments)\}\}\}/g, function(m, name) { return vars[name]; });
                res.set('Content-Type', 'text/html; charset=utf-8');
                res.set('Cache-Control', 'no-store');
                res.send(html);
            });
        })
        .catch((e) => { console.log('EVENTLOG: admin page render error: ' + e); try { res.sendStatus(500); } catch (e2) { } });
    }
    
    obj.post = function(req, res, user) {
        res.sendStatus(401); return;
    }
    
    return obj;
}