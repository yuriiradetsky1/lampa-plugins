(function () {
    'use strict';

    var WORKER_URL = 'https://winter-breeze-5fcb.yuriiradetskyi.workers.dev';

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
                                .replace(/\s*\(\d{4}\).*$/, '')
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
                year: year
            });
        }
        return results;
    }

    function mapCard(item, idx, catPrefix) {
        var isTv = item.url && (item.url.indexOf('/seriesss/') !== -1 || item.url.indexOf('/animeukr/') !== -1);
        var urlIdMatch = item.url && item.url.match(/\/(\d+)-/);
        var numericId = urlIdMatch ? parseInt(urlIdMatch[1], 10) : (200000 + (catPrefix || 0) * 100 + idx);

        return {
            id: numericId,
            source: 'uakino_catalog',
            title: item.title,
            name: item.title,
            original_title: item.title,
            original_name: item.title,
            overview: 'Новинка з каталогу UAKino. Натисніть для відкриття картки фільму.',
            poster: item.poster,
            img: item.poster,
            background_image: item.poster,
            release_date: item.year ? item.year + '-01-01' : '',
            first_air_date: isTv && item.year ? item.year + '-01-01' : '',
            vote_average: 0,
            uakino_year: item.year || '',
            media_type: isTv ? 'tv' : 'movie'
        };
    }

    function fetchCategory(cat, page, net, cb, catPrefix) {
        var catPaths = { main: '/', films: '/filmy/', series: '/seriesss/', cartoons: '/cartoon/', anime: '/animeukr/' };
        var targetPath = catPaths[cat] || '/';
        if (page > 1) targetPath = targetPath === '/' ? '/page/' + page + '/' : targetPath + 'page/' + page + '/';
        var directUrl = 'https://uakino.best' + targetPath;

        function fallbackWorker() {
            fetch(WORKER_URL + '/?action=catalog&cat=' + cat + '&page=' + page)
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    cb(d && d.results ? d.results.slice(0, 18).map(function (it, idx) { return mapCard(it, idx, catPrefix); }) : []);
                })
                .catch(function () { cb([]); });
        }

        if (net.native) {
            net.native(directUrl, function (raw) {
                var html = typeof raw === 'string' ? raw : '';
                var items = parseCardsFromHtml(html);
                if (items.length) {
                    cb(items.slice(0, 18).map(function (it, idx) { return mapCard(it, idx, catPrefix); }));
                } else {
                    fallbackWorker();
                }
            }, fallbackWorker, false, {
                dataType: 'text',
                headers: {
                    'Referer': 'https://uakino.best/',
                    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
                }
            });
        } else {
            fallbackWorker();
        }
    }

    function openInTmdb(card) {
        var query = card.title || card.name;
        if (!query) return;

        Lampa.Loading.start();
        var tmdbApi = Lampa.TMDB.api('search/multi?query=' + encodeURIComponent(query) + '&language=uk-UA&api_key=' + Lampa.TMDB.key());
        var net = new Lampa.Reguest();

        net.silent(tmdbApi, function (data) {
            Lampa.Loading.stop();
            net.clear();
            var results = (data && data.results ? data.results : []).filter(function (item) {
                return item.media_type === 'movie' || item.media_type === 'tv';
            });

            if (results.length > 0) {
                var best = results[0];
                if (card.uakino_year) {
                    var byYear = results.find(function (r) {
                        var d = r.release_date || r.first_air_date || '';
                        return d.indexOf(card.uakino_year) === 0;
                    });
                    if (byYear) best = byYear;
                }

                Lampa.Activity.push({
                    url: '',
                    component: 'full',
                    id: best.id,
                    method: best.media_type,
                    card: best,
                    source: 'tmdb'
                });
            } else {
                Lampa.Noty.show('Не знайдено в TMDb, відкриваю пошук...');
                Lampa.Search.open({ input: query });
            }
        }, function () {
            Lampa.Loading.stop();
            net.clear();
            Lampa.Search.open({ input: query });
        });
    }

    function UAKinoShowcase(object) {
        var comp = new Lampa.InteractionMain(object);
        var net = new Lampa.Reguest();

        comp.create = function () {
            var _this = this;
            this.activity.loader(true);

            var cats = [
                { id: 'main', title: 'Останні надходження на UAKino' },
                { id: 'films', title: 'Новинки фільмів (UAKino)' },
                { id: 'series', title: 'Серіали українською (UAKino)' },
                { id: 'cartoons', title: 'Мультфільми (UAKino)' },
                { id: 'anime', title: 'Аніме (UAKino)' }
            ];

            var lines = [];
            var done = 0;

            cats.forEach(function (c, i) {
                fetchCategory(c.id, 1, net, function (cards) {
                    if (cards.length) {
                        lines[i] = {
                            title: c.title,
                            results: cards,
                            url: c.id,
                            source: 'uakino_catalog',
                            total_pages: 15
                        };
                    }
                    done++;
                    if (done === cats.length) {
                        var ready = lines.filter(Boolean);
                        if (ready.length) _this.build(ready);
                        else _this.empty();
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

    function createCatalogSource() {
        var net = new Lampa.Reguest();
        return {
            main: function (params, done, err) {
                fetchCategory('main', 1, net, function (cards) {
                    if (cards.length) done([{ title: 'Останні надходження на UAKino', results: cards, url: 'main', source: 'uakino_catalog' }]);
                    else err();
                }, 1);
            },
            category: function (params, done) {
                var p = params.page || 1;
                fetchCategory(params.url || 'main', p, net, function (cards) {
                    done({ results: cards, page: p, total_pages: cards.length ? p + 1 : p });
                }, p);
            },
            full: function (params, done) {
                done({ movie: params.card || {}, persons: [], simular: { results: [] }, recomend: { results: [] }, videos: { results: [] } });
            },
            clear: function () { net.clear(); }
        };
    }

    function init() {
        Lampa.Manifest.plugins = Lampa.Manifest.plugins || [];
        Lampa.Manifest.plugins.push({
            type: 'other',
            version: '6.0.0',
            name: 'Вітрина UAKino',
            description: 'Відображає свіжі релізи з UAKino та відкриває їх у стандартній картці Lampa',
            component: 'uakino_showcase'
        });

        if (Lampa.Api && Lampa.Api.sources) {
            Lampa.Api.sources.uakino_catalog = createCatalogSource();
        }

        Lampa.Component.add('uakino_showcase', UAKinoShowcase);

        // Перехоплюємо натискання на картку з вітрини UAKino і відкриваємо повноцінну картку TMDb
        Lampa.Listener.follow('activity', function (e) {
            if (e.type === 'start' && e.component === 'full' && e.object && e.object.source === 'uakino_catalog') {
                var card = e.object.card;
                Lampa.Activity.backward();
                if (card) openInTmdb(card);
            }
        });

        var addMenu = function () {
            var list = $('.menu .menu__list').eq(0);
            if (!list.length || list.find('[data-action="uakino_showcase"]').length) return;
            var item = $('<li class="menu__item selector" data-action="uakino_showcase"><div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg></div><div class="menu__text">Новинки UAKino</div></li>');
            item.on('hover:enter', function () {
                Lampa.Activity.push({
                    url: '',
                    title: 'Новинки UAKino',
                    component: 'uakino_showcase',
                    source: 'uakino_catalog',
                    page: 1
                });
            });
            list.prepend(item);
        };

        addMenu();
        setTimeout(addMenu, 1500);
    }

    if (window.appready) init();
    else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); });
})();
