(function () {
    'use strict';

    var WORKER_URL = 'https://winter-breeze-5fcb.yuriiradetskyi.workers.dev';
    var CARDS_STORE = {};
    var LAST_NET_ERROR = '';

    function normalizeUrl(href) {
        if (!href) return '';
        if (href.indexOf('//') === 0) return 'https:' + href;
        if (href.indexOf('/') === 0) return 'https://uakino.best' + href;
        return href;
    }

    function parseCardsFromHtml(html) {
        var results = [];
        if (!html || typeof html !== 'string') return results;

        var linkRegex = /<a[^>]+href=["']((?:https?:\/\/uakino\.best)?\/[^"'?#]+\/(\d+)-[^"'?#]+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi;
        var match;
        while ((match = linkRegex.exec(html)) !== null) {
            var pageUrl = normalizeUrl(match[1]);
            if (results.some(function (r) { return r.url === pageUrl; })) continue;

            var innerHtml = match[3] || '';
            var startPos = Math.max(0, match.index - 600);
            var endPos = Math.min(html.length, match.index + match[0].length + 600);
            var context = html.slice(startPos, endPos);

            var titleMatch = innerHtml.match(/alt=["']([^"']+)["']/i)
                          || match[0].match(/title=["']([^"']+)["']/i)
                          || context.match(/class=["'][^"']*movie-title[^"']*["'][^>]*>([\s\S]*?)<\/a>/i)
                          || context.match(/alt=["']([^"']+)["']/i);

            var rawTitle = titleMatch ? titleMatch[1] : innerHtml;
            var title = rawTitle.replace(/<[^>]+>/g, '')
                                .replace(/&quot;/g, '"')
                                .replace(/&#039;/g, "'")
                                .replace(/&amp;/g, '&')
                                .replace(/^Дивитись онлайн\s*/i, '')
                                .trim();

            if (!title || title.length < 2 || /^(детальніше|дивитись|трейлер)$/i.test(title)) continue;

            var imgMatch = context.match(/<img[^>]+(?:data-src|src)=["']([^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i);
            var poster = imgMatch ? normalizeUrl(imgMatch[1]) : '';

            var yearMatch = context.match(/(?:Рік виходу|Рік)[\s\S]{0,100}?(20\d{2}|19\d{2})/i);
            var year = yearMatch ? yearMatch[1] : '';

            results.push({
                title: title,
                url: pageUrl,
                poster: poster,
                year: year,
                overview: ''
            });
        }
        return results;
    }

    function parseEpisodesFromHtml(html) {
        var episodes = [];
        if (!html || typeof html !== 'string') return episodes;

        var liRegex = /<li[^>]*data-file=["']([^"']+)["'][^>]*>([\s\S]*?)<\/li>/gi;
        var match;
        while ((match = liRegex.exec(html)) !== null) {
            var fullTag = match[0];
            var fileUrl = match[1].trim();
            var epTitle = match[2].replace(/<[^>]+>/g, '').trim();
            var voiceMatch = fullTag.match(/data-voice=["']([^"']+)["']/i);
            var voice = voiceMatch ? voiceMatch[1].trim() : 'Українська';

            if (fileUrl) {
                episodes.push({
                    voice: voice,
                    title: epTitle || 'Дивитись',
                    iframe: fileUrl.indexOf('//') === 0 ? 'https:' + fileUrl : fileUrl
                });
            }
        }

        if (episodes.length === 0) {
            var iframeRegex = /<iframe[^>]+(?:data-src|src)=["']([^"']*(?:ashdi\.vip|tortuga|hdvb|player|voidboost)[^"']*)["']/gi;
            var m, idx = 1;
            while ((m = iframeRegex.exec(html)) !== null) {
                var src = m[1].trim();
                if (src.indexOf('//') === 0) src = 'https:' + src;
                episodes.push({ voice: 'Плеєр #' + (idx++), title: 'Повний фільм', iframe: src });
            }
        }
        return episodes;
    }

    function nativeHtmlRequest(net, url, options, onOk, onErr) {
        if (!net.native) {
            LAST_NET_ERROR = 'net.native відсутній';
            return onErr('no native');
        }
        var opts = Object.assign({
            dataType: 'text',
            headers: {
                'Referer': 'https://uakino.best/',
                'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8',
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
            }
        }, options || {});

        try {
            net.native(url, function (raw) {
                var html = typeof raw === 'string' ? raw : JSON.stringify(raw || '');
                if (html && html.length > 200) {
                    if (html.indexOf('Just a moment...') !== -1 || html.indexOf('cf-browser-verification') !== -1) {
                        LAST_NET_ERROR = 'Cloudflare блокує uakino.best';
                        return onErr('cf');
                    }
                    onOk(html);
                } else {
                    LAST_NET_ERROR = 'Порожня відповідь (' + (html ? html.length : 0) + ' симв.)';
                    onErr('empty html');
                }
            }, function (err) {
                LAST_NET_ERROR = 'Native err: ' + (typeof err === 'string' ? err : 'fail').slice(0, 50);
                onErr(err);
            }, opts.post || false, opts);
        } catch (e) {
            LAST_NET_ERROR = 'Exception: ' + e.message;
            onErr(e);
        }
    }

    function smartJsonRequest(net, url, onOk, onErr) {
        function parseSafe(resp) {
            if (!resp) return null;
            if (typeof resp === 'object') return resp;
            try { return JSON.parse(resp); } catch (e) { return null; }
        }

        fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit' })
            .then(function (r) { return r.text(); })
            .then(function (txt) {
                var parsed = parseSafe(txt);
                if (parsed) onOk(parsed);
                else onErr();
            })
            .catch(function () {
                net.silent(url, function (d) {
                    var parsed = parseSafe(d);
                    if (parsed) onOk(parsed);
                    else onErr();
                }, onErr);
            });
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

        nativeHtmlRequest(net, iframe, { headers: { 'Referer': 'https://uakino.best/' } }, function (html) {
            var s = extractM3u8(html);
            if (s) ok(s);
            else fail();
        }, function () {
            smartJsonRequest(net, WORKER_URL + '/?action=stream&iframe=' + encodeURIComponent(iframe), function (d) {
                d && d.stream ? ok(d.stream) : fail();
            }, fail);
        });
    }

    function mapCard(item, idx, catPrefix) {
        var isTv = item.url && (item.url.indexOf('/seriesss/') !== -1 || item.url.indexOf('/animeukr/') !== -1);
        var urlIdMatch = item.url && item.url.match(/\/(\d+)-/);
        var numericId = urlIdMatch ? parseInt(urlIdMatch[1], 10) : (100000 + (catPrefix || 0) * 100 + idx);

        var card = {
            id: numericId,
            source: 'uakino',
            title: item.title,
            name: item.title,
            original_title: item.title,
            original_name: item.title,
            tagline: '',
            overview: item.overview || 'Доступно для перегляду українською на UAKino',
            poster: item.poster,
            img: item.poster,
            background_image: item.poster,
            release_date: item.year ? item.year + '-01-01' : '2025-01-01',
            first_air_date: isTv ? (item.year ? item.year + '-01-01' : '2025-01-01') : '',
            vote_average: 0,
            countries: ['UAKino'],
            production_countries: [{ name: 'UAKino' }],
            genres: [],
            seasons: [],
            uakino_url: item.url,
            media_type: isTv ? 'tv' : 'movie'
        };

        CARDS_STORE[numericId] = card;
        return card;
    }

    function fetchCat(cat, page, net, cb, catPrefix) {
        var catPaths = { main: '/', films: '/filmy/', series: '/seriesss/', cartoons: '/cartoon/', anime: '/animeukr/' };
        var targetPath = catPaths[cat] || '/';
        if (page > 1) targetPath = targetPath === '/' ? '/page/' + page + '/' : targetPath + 'page/' + page + '/';
        var directUrl = 'https://uakino.best' + targetPath;

        nativeHtmlRequest(net, directUrl, {}, function (html) {
            var items = parseCardsFromHtml(html);
            if (items.length) {
                cb(items.slice(0, 16).map(function (it, idx) { return mapCard(it, idx, catPrefix); }));
            } else {
                var titleTag = (html.match(/<title>([\s\S]*?)<\/title>/i) || ['', ''])[1].trim();
                LAST_NET_ERROR = '0 карток (' + html.length + 'b): ' + titleTag.slice(0, 35);
                cb([]);
            }
        }, function () {
            cb([]);
        });
    }

    function searchUakino(query, net, cb) {
        var postBody = 'do=search&subaction=search&search_start=0&full_search=0&result_from=1&story=' + encodeURIComponent(query);
        nativeHtmlRequest(net, 'https://uakino.best/index.php?do=search', {
            post: postBody,
            headers: {
                'Referer': 'https://uakino.best/',
                'Content-Type': 'application/x-www-form-urlencoded'
            }
        }, function (html) {
            var items = parseCardsFromHtml(html);
            if (items.length) return cb(items);

            var getUrl = 'https://uakino.best/index.php?do=search&subaction=search&story=' + encodeURIComponent(query);
            nativeHtmlRequest(net, getUrl, {}, function (html2) {
                cb(parseCardsFromHtml(html2));
            }, function () { cb([]); });
        }, function () {
            cb([]);
        });
    }

    function fetchEpisodes(pageUrl, net, cb) {
        nativeHtmlRequest(net, pageUrl, {}, function (html) {
            var idFromAttr = html.match(/data-news_id=["'](\d+)["']/i) || html.match(/id=["']dle-vote-(\d+)["']/i);
            var idFromUrl = pageUrl.match(/\/(\d+)-[^/]+\.html/);
            var newsId = idFromAttr ? idFromAttr[1] : (idFromUrl ? idFromUrl[1] : '');

            if (newsId) {
                var ajaxUrl = 'https://uakino.best/engine/ajax/playlists.php?news_id=' + newsId + '&xfield=playlist';
                nativeHtmlRequest(net, ajaxUrl, {
                    headers: { 'Referer': pageUrl, 'X-Requested-With': 'XMLHttpRequest' }
                }, function (ajaxRaw) {
                    var playlistHtml = ajaxRaw;
                    try {
                        var json = JSON.parse(ajaxRaw);
                        if (json && json.response) playlistHtml = json.response;
                    } catch (e) {}
                    var eps = parseEpisodesFromHtml(playlistHtml);
                    if (eps.length) return cb(eps);
                    cb(parseEpisodesFromHtml(html));
                }, function () {
                    cb(parseEpisodesFromHtml(html));
                });
            } else {
                cb(parseEpisodesFromHtml(html));
            }
        }, function () {
            cb([]);
        });
    }

    function UAKinoMainComponent(object) {
        var comp = new Lampa.InteractionMain(object);
        var net = new Lampa.Reguest();

        comp.create = function () {
            var _this = this;
            this.activity.loader(true);

            var cats = [
                { id: 'main', title: 'Останні оновлення UAKino' },
                { id: 'films', title: 'Новинки фільмів' },
                { id: 'series', title: 'Серіали українською' },
                { id: 'cartoons', title: 'Мультфільми' },
                { id: 'anime', title: 'Аніме' }
            ];

            var lines = [];
            var done = 0;

            cats.forEach(function (c, i) {
                fetchCat(c.id, 1, net, function (cards) {
                    if (cards.length) {
                        lines[i] = {
                            title: c.title,
                            results: cards,
                            url: c.id,
                            source: 'uakino',
                            total_pages: 20
                        };
                    }
                    done++;
                    if (done === cats.length) {
                        var ready = lines.filter(Boolean);
                        if (ready.length) {
                            _this.build(ready);
                        } else {
                            _this.empty();
                            if (LAST_NET_ERROR && window.Lampa && Lampa.Noty) {
                                Lampa.Noty.show('UAKino: ' + LAST_NET_ERROR);
                            }
                        }
                    }
                }, i + 1);
            });

            return this.render();
        };

        var origDestroy = comp.destroy;
        comp.destroy = function () {
            net.clear();
            if (origDestroy) origDestroy.apply(this, arguments);
        };

        return comp;
    }

    function createSource() {
        var net = new Lampa.Reguest();
        return {
            main: function (params, done, err) {
                fetchCat('main', 1, net, function (cards) {
                    if (cards.length) done([{ title: 'Останні оновлення UAKino', results: cards, url: 'main', source: 'uakino' }]);
                    else err();
                }, 1);
            },
            category: function (params, done) {
                var p = params.page || 1;
                fetchCat(params.url || 'main', p, net, function (cards) {
                    done({ results: cards, page: p, total_pages: cards.length ? p + 1 : p });
                }, p);
            },
            full: function (params, done) {
                var baseCard = params.card || {};
                var stored = CARDS_STORE[params.id] || CARDS_STORE[baseCard.id] || {};
                var movie = Object.assign({
                    id: params.id || baseCard.id || 100001,
                    source: 'uakino',
                    title: 'UAKino',
                    name: 'UAKino',
                    original_title: '',
                    original_name: '',
                    tagline: '',
                    overview: '',
                    poster: '',
                    img: '',
                    release_date: '2025-01-01',
                    first_air_date: '2025-01-01',
                    vote_average: 0,
                    countries: ['UAKino'],
                    production_countries: [{ name: 'UAKino' }],
                    genres: [],
                    seasons: []
                }, stored, baseCard);

                movie.countries = ['UAKino'];
                movie.production_countries = [{ name: 'UAKino' }];
                movie.genres = Array.isArray(movie.genres) ? movie.genres : [];
                movie.seasons = Array.isArray(movie.seasons) ? movie.seasons : [];
                movie.tagline = movie.tagline || '';

                done({
                    movie: movie,
                    persons: [],
                    simular: { results: [] },
                    recomend: { results: [] },
                    videos: { results: [] }
                });
            },
            clear: function () { net.clear(); }
        };
    }

    function PlayerView(object) {
        var net = new Lampa.Reguest();
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var files = new Lampa.Explorer(object);
        var last, episodes = [], voices = [], curVoice = '';

        this.create = function () {
            var _this = this;
            this.activity.loader(true);
            var m = object.movie || {};
            var stored = CARDS_STORE[m.id] || {};
            var directUrl = m.uakino_url || stored.uakino_url;

            if (directUrl) { this.loadEp(directUrl); return this.render(); }

            var rawQ = [m.title, m.name, m.original_title, m.original_name].filter(Boolean);
            var q = [];
            rawQ.forEach(function (item) {
                if (q.indexOf(item) === -1) q.push(item);
            });

            (function next(i) {
                if (i >= q.length) {
                    if (LAST_NET_ERROR && window.Lampa && Lampa.Noty) Lampa.Noty.show('UAKino: ' + LAST_NET_ERROR);
                    return _this.empty('На UAKino не знайдено');
                }
                searchUakino(q[i], net, function (results) {
                    if (results && results.length) _this.showResults(results);
                    else next(i + 1);
                });
            })(0);
            return this.render();
        };

        this.showResults = function (res) {
            var _this = this;
            this.activity.loader(false);
            scroll.clear();
            if (res.length === 1) return this.loadEp(res[0].url);
            res.forEach(function (it) {
                var el = $('<div class="selector" style="padding:1.2em;margin-bottom:0.6em;background:rgba(255,255,255,0.08);border-radius:0.5em;"><div style="font-size:1.2em;font-weight:bold;">' + it.title + '</div><div style="font-size:0.9em;opacity:0.6;">' + (it.year || 'UAKino') + '</div></div>');
                el.on('hover:enter', function () { _this.loadEp(it.url); }).on('hover:focus', function (e) { last = e.target; scroll.update($(e.target), true); });
                scroll.append(el);
            });
            this.start();
        };

        this.loadEp = function (url) {
            var _this = this;
            this.activity.loader(true);
            scroll.clear();
            fetchEpisodes(url, net, function (eps) {
                _this.activity.loader(false);
                episodes = eps || [];
                if (!episodes.length) return _this.empty('Плеєр не знайдено');
                voices = [];
                episodes.forEach(function (e) { if (voices.indexOf(e.voice) === -1) voices.push(e.voice); });
                curVoice = voices[0];
                _this.renderEp();
            });
        };

        this.renderEp = function () {
            var _this = this;
            scroll.clear();
            if (voices.length > 1) {
                var vBtn = $('<div class="selector" style="padding:1em 1.2em;margin-bottom:1em;background:rgba(255,193,7,0.2);border:1px solid rgba(255,193,7,0.5);border-radius:0.5em;"><div style="font-size:0.85em;opacity:0.8;">Озвучка:</div><div style="font-size:1.15em;font-weight:bold;">🎙 ' + curVoice + '</div></div>');
                vBtn.on('hover:enter', function () {
                    Lampa.Select.show({
                        title: 'Оберіть озвучку',
                        items: voices.map(function (v) { return { title: v, selected: v === curVoice }; }),
                        onSelect: function (s) { curVoice = s.title; _this.renderEp(); },
                        onBack: function () { Lampa.Controller.toggle('content'); }
                    });
                }).on('hover:focus', function (e) { last = e.target; scroll.update($(e.target), true); });
                scroll.append(vBtn);
            }
            episodes.filter(function (e) { return e.voice === curVoice; }).forEach(function (ep) {
                var el = $('<div class="selector" style="padding:1.1em 1.2em;margin-bottom:0.5em;background:rgba(255,255,255,0.08);border-radius:0.5em;display:flex;justify-content:space-between;align-items:center;"><div><div style="font-size:1.15em;font-weight:600;">' + ep.title + '</div><div style="font-size:0.85em;opacity:0.65;">' + ep.voice + '</div></div><div>▶</div></div>');
                el.on('hover:enter', function () {
                    Lampa.Loading.start(function () { net.clear(); Lampa.Loading.stop(); });
                    getStream(ep.iframe, net, function (stream) {
                        Lampa.Loading.stop();
                        Lampa.Player.play({ title: (object.movie.title || object.movie.name) + ' — ' + ep.title, url: stream });
                    }, function () {
                        Lampa.Loading.stop();
                        Lampa.Noty.show('Не вдалося отримати потік');
                    });
                }).on('hover:focus', function (e) { last = e.target; scroll.update($(e.target), true); });
                scroll.append(el);
            });
            this.start();
        };

        this.empty = function (msg) {
            this.activity.loader(false);
            scroll.clear();
            scroll.append($('<div style="padding:2em;text-align:center;opacity:0.7;font-size:1.2em;">' + msg + '</div>'));
            this.start();
        };

        this.start = function () {
            Lampa.Controller.add('content', {
                toggle: function () { Lampa.Controller.collectionSet(scroll.render()); Lampa.Controller.collectionFocus(last || false, scroll.render()); },
                left: function () { Navigator.canmove('left') ? Navigator.move('left') : Lampa.Controller.toggle('menu'); },
                right: function () { Navigator.move('right'); },
                up: function () { Navigator.canmove('up') ? Navigator.move('up') : Lampa.Controller.toggle('head'); },
                down: function () { Navigator.canmove('down') && Navigator.move('down'); },
                back: function () { Lampa.Activity.backward(); }
            });
            Lampa.Controller.toggle('content');
        };
        this.pause = function () {};
        this.stop = function () {};
        this.render = function () { files.appendFiles(scroll.render()); return files.render(); };
        this.destroy = function () { net.clear(); scroll.destroy(); files.destroy(); };
    }

    function init() {
        Lampa.Manifest.plugins = Lampa.Manifest.plugins || [];
        Lampa.Manifest.plugins.push({ type: 'video', version: '5.6.0', name: 'UAKino', description: 'Каталог та перегляд UAKino', component: 'uakino_online' });
        if (Lampa.Api && Lampa.Api.sources) Lampa.Api.sources.uakino = createSource();
        Lampa.Component.add('uakino_main', UAKinoMainComponent);
        Lampa.Component.add('uakino_online', PlayerView);

        Lampa.Listener.follow('activity', function (e) {
            if (e.type === 'start' && e.component === 'full' && e.object && e.object.source === 'uakino') {
                var card = e.object.card || CARDS_STORE[e.object.id];
                if (card) {
                    Lampa.Activity.replace({
                        url: '',
                        title: 'UAKino — ' + (card.title || card.name),
                        component: 'uakino_online',
                        movie: card,
                        page: 1
                    });
                }
            }
        });

        var addMenu = function () {
            var list = $('.menu .menu__list').eq(0);
            if (!list.length || list.find('[data-action="uakino_main"]').length) return;
            var item = $('<li class="menu__item selector" data-action="uakino_main"><div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg></div><div class="menu__text">UAKino</div></li>');
            item.on('hover:enter', function () {
                Lampa.Activity.push({
                    url: '',
                    title: 'UAKino',
                    component: 'uakino_main',
                    source: 'uakino',
                    page: 1
                });
            });
            list.prepend(item);
        };
        addMenu(); setTimeout(addMenu, 1500);

        Lampa.Listener.follow('full', function (e) {
            if (e.type === 'complite') {
                var r = e.object.activity.render();
                if (r.find('.view--uakino').length) return;
                var btn = $('<div class="full-start__button selector view--uakino" style="background:rgba(255,193,7,0.18);border:1px solid rgba(255,193,7,0.45);"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><span>UAKino</span></div>');
                btn.on('hover:enter', function () { Lampa.Activity.push({ url: '', title: 'UAKino', component: 'uakino_online', movie: e.data.movie, page: 1 }); });
                var box = r.find('.full-start-new__buttons');
                if (!box.length) box = r.find('.full-start__buttons');
                if (box.length) {
                    box.append(btn);
                    if (Lampa.Controller.enabled().name === 'full_start') Lampa.Controller.toggle('full_start');
                }
            }
        });
    }

    if (window.appready) init();
    else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); });
})();
