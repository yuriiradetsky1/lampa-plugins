(function () {
    'use strict';

    try {
        var toDel = [];
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && (k.indexOf('cache_') === 0 || k.indexOf('plugin_cache') === 0 || k.indexOf('online_') === 0 || k.indexOf('view_') === 0)) {
                toDel.push(k);
            }
        }
        toDel.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}

    var WORKER_URL = 'https://winter-breeze-5fcb.yuriiradetskyi.workers.dev';
    var CARDS_STORE = {};
    var LAST_NET_ERROR = '';

    function smartJsonRequest(net, url, onOk, onErr) {
        function parseSafe(resp) {
            if (!resp) return null;
            if (typeof resp === 'object') return resp;
            try { return JSON.parse(resp); } catch (e) { return null; }
        }

        function tryFetch() {
            if (typeof fetch !== 'function') return trySilent();
            fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit' })
                .then(function (r) {
                    if (!r.ok) throw new Error('HTTP ' + r.status);
                    return r.text();
                })
                .then(function (txt) {
                    var parsed = parseSafe(txt);
                    if (parsed) onOk(parsed);
                    else {
                        LAST_NET_ERROR = 'JSON error: ' + String(txt).slice(0, 60);
                        trySilent();
                    }
                })
                .catch(function (err) {
                    LAST_NET_ERROR = 'Fetch: ' + (err && err.message ? err.message : String(err));
                    trySilent();
                });
        }

        function trySilent() {
            net.silent(url, function (d) {
                var parsed = parseSafe(d);
                if (parsed) onOk(parsed);
                else onErr();
            }, function (a, b) {
                LAST_NET_ERROR = 'XHR: ' + (b || a || 'blocked');
                onErr();
            });
        }

        if (net.native) {
            try {
                net.native(url, function (raw) {
                    var parsed = parseSafe(raw);
                    if (parsed) onOk(parsed);
                    else tryFetch();
                }, function () {
                    tryFetch();
                }, false, { dataType: 'text' });
            } catch (e) {
                tryFetch();
            }
        } else {
            tryFetch();
        }
    }

    function decodePlayerJsString(rawStr) {
        if (!rawStr) return '';
        var str = rawStr.replace(/\\\//g, '/').trim();
        if (str.indexOf('#2') === 0) {
            try {
                var b64 = str.slice(2).replace(/\/\/[A-Za-z0-9+/=]+/g, '');
                str = atob(b64);
            } catch (e) {}
        }
        var regex = /(?:\[(\d+p)\])?(https?:\/\/[^\s,"'<>]+\.m3u8[^\s,"'<>]*)/gi;
        var m, bestUrl = '', bestQ = -1;
        while ((m = regex.exec(str)) !== null) {
            var q = parseInt(m[1] || '0', 10);
            if (q >= bestQ) {
                bestQ = q;
                bestUrl = m[2];
            }
        }
        if (bestUrl) return bestUrl;
        var single = str.match(/https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/i);
        return single ? single[0] : '';
    }

    function extractM3u8(html) {
        if (!html) return '';
        if (html.indexOf('.m3u8') !== -1 && html.indexOf('<') === -1) {
            return decodePlayerJsString(html);
        }
        var m = html.match(/file\s*:\s*["']([^"']+)["']/i);
        if (m) {
            var decoded = decodePlayerJsString(m[1]);
            if (decoded) return decoded;
        }
        var jsonMatch = html.match(/file\s*:\s*'(\[\{[\s\S]*?\}\])'/i)
                     || html.match(/file\s*:\s*"(\[\{[\s\S]*?\}\])"/i);
        if (jsonMatch) {
            try {
                var parsed = JSON.parse(jsonMatch[1]);
                var first = parsed[0] && (parsed[0].file || (parsed[0].folder && parsed[0].folder[0] && parsed[0].folder[0].file));
                if (first) return decodePlayerJsString(first);
            } catch (e) {}
        }
        return decodePlayerJsString(html);
    }

    function getStream(iframe, net, ok, fail) {
        if (iframe && iframe.indexOf('.m3u8') !== -1) {
            var direct = decodePlayerJsString(iframe);
            if (direct) return ok(direct);
        }

        var attempts = [
            function (next) {
                if (!net.native) return next();
                net.native(iframe, function (html) {
                    var s = extractM3u8(typeof html === 'string' ? html : JSON.stringify(html));
                    s ? ok(s) : next();
                }, next, false, { dataType: 'text', headers: { 'Referer': 'https://uakino.best/' } });
            },
            function (next) {
                smartJsonRequest(net, WORKER_URL + '/?action=stream&iframe=' + encodeURIComponent(iframe), function (d) {
                    d && d.stream ? ok(d.stream) : next();
                }, next);
            },
            function (next) {
                net.silent('https://corsproxy.io/?' + encodeURIComponent(iframe), function (html) {
                    var s = extractM3u8(typeof html === 'string' ? html : JSON.stringify(html));
                    s ? ok(s) : next();
                }, next, false, { dataType: 'text' });
            }
        ];

        (function run(idx) {
            if (idx >= attempts.length) return fail();
            attempts[idx](function () { run(idx + 1); });
        })(0);
    }

    function mapCard(item, idx, catPrefix) {
        var isTv = item.url && (item.url.indexOf('/seriesss/') !== -1 || item.url.indexOf('/animeukr/') !== -1);
        var urlIdMatch = item.url && item.url.match(/\/(\d+)-/);
        var numericId = urlIdMatch ? parseInt(urlIdMatch[1], 10) :
