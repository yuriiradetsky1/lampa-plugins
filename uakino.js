(function () {
    'use strict';

    var WORKER_URL = 'https://winter-breeze-5fcb.yuriiradetskyi.workers.dev';

    function extractM3u8FromHtml(html) {
        if (!html) return '';

        var fileMatch = html.match(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
        if (fileMatch) {
            var clean = fileMatch[1].replace(/\\\//g, '/');
            var multiQual = clean.match(/https?:\/\/[^\s,"'<>]+\.m3u8[^\s,"'<>]*/i);
            return multiQual ? multiQual[0] : clean;
        }

        var jsonMatch = html.match(/file\s*:\s*'(\[\{[\s\S]*?\}\])'/i)
                     || html.match(/file\s*:\s*"(\[\{[\s\S]*?\}\])"/i);
        if (jsonMatch) {
            try {
                var parsed = JSON.parse(jsonMatch[1]);
                var first = parsed[0] && (parsed[0].file || (parsed[0].folder && parsed[0].folder[0] && parsed[0].folder[0].file));
                if (first) return first.replace(/\\\//g, '/');
            } catch (e) {}
        }

        var rawMatch = html.match(/https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*/i);
        return rawMatch ? rawMatch[0].replace(/\\\//g, '/') : '';
    }

    function fetchAshdiStream(iframeUrl, network, onSuccess, onError) {
        var attempts = [
            function (next) {
                network.native(iframeUrl, function (html) {
                    var stream = extractM3u8FromHtml(typeof html === 'string' ? html : JSON.stringify(html));
                    stream ? onSuccess(stream) : next();
                }, next, false, { dataType: 'text' });
            },
            function (next) {
                var url = 'https://corsproxy.io/?' + encodeURIComponent(iframeUrl);
                network.silent(url, function (html) {
                    var stream = extractM3u8FromHtml(typeof html === 'string' ? html : JSON.stringify(html));
                    stream ? onSuccess(stream) : next();
                }, next, false, { dataType: 'text' });
            },
            function (next) {
                var url = 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(iframeUrl);
                network.silent(url, function (html) {
                    var stream = extractM3u8FromHtml(typeof html === 'string' ? html : JSON.stringify(html));
                    stream ? onSuccess(stream) : next();
                }, next, false, { dataType: 'text' });
            },
            function (next) {
                var url = WORKER_URL + '/?action=stream&iframe=' + encodeURIComponent(iframeUrl);
                network.silent(url, function (data) {
                    data && data.stream ? onSuccess(data.stream) : next();
                }, next);
            }
        ];

        function runAttempt(index) {
            if (index >= attempts.length) {
                onError();
                return;
            }
            attempts[index](function () {
                runAttempt(index + 1);
            });
        }

        runAttempt(0);
    }

    // Локальний парсер HTML на випадок, якщо запит іде напряму з українського IP Apple TV
    function parseUAKinoHtmlClient(html) {
        var results = [];
        if (!html || typeof html !== 'string') return results;

        var doc;
        try {
            doc = new DOMParser().parseFromString(html, 'text/html');
        } catch (e) {
            return results;
        }

        var cards = doc.querySelectorAll('.movie-item, .shortstory');
        for (var i = 0; i < cards.length; i++) {
            var card = cards[i];
            var linkEl = card.querySelector('a.movie-title, a.short-title, a[href*=".html"]');
            if (!linkEl) continue;

            var href = linkEl.getAttribute('href') || '';
            if (href.indexOf('http') !== 0) href = 'https://uakino.best' + href;

            var title = (linkEl.textContent || '').trim();
            var imgEl = card.querySelector('img');
            var poster = imgEl ? (imgEl.getAttribute('data-src') || imgEl.getAttribute('src') || '') : '';
            if (poster && poster.indexOf('http') !== 0) poster = 'https://uakino.best' + poster;

            var descEl = card.querySelector('.movie-desc, .short-desc');
            var overview = descEl ? (descEl.textContent || '').trim() : '';

            var yearMatch = (card.textContent || '').match(/(?:Рік виходу|Рік)[^\d]{0,20}(\d{4})/i);
            var year = yearMatch ? yearMatch[1] : '';

            if (title && href) {
                results.push({
                    title: title,
                    url: href,
                    poster: poster,
                    year: year,
                    overview: overview
                });
            }
        }
        return results;
    }

    // Перетворення елемента UAKino у стандартну картку Lampa
    function mapToLampaCard(item, index) {
        var isSeries = item.url && (item.url.indexOf('/seriesss/') !== -1 || item.url.indexOf('/animeukr/') !== -1);
        return {
            id: 9000000 + index + Math.floor(Math.random() * 10000),
            source: 'uakino',
            title: item.title,
            name: item.title,
            original_title: item.title,
            original_name: item.title,
            overview: item.overview || 'Доступно для перегляду українською на UAKino',
            poster: item.poster,
            img: item.poster,
            backdrop_path: '',
            release_date: item.year ? item.year + '-01-01' : '',
            first_air_date: isSeries && item.year ? item.year + '-01-01' : '',
            vote_average: 0,
            uakino_url: item.url,
            media_type: isSeries ? 'tv' : 'movie'
        };
    }

    // Отримання категорії (через Worker із резервом напряму з пристрою)
    function fetchCategoryData(cat, page, network, onSuccess) {
        var workerUrl = WORKER_URL + '/?action=catalog&cat=' + cat + '&page=' + page;

        network.silent(workerUrl, function (data) {
            if (data && data.results && data.results.length) {
                onSuccess(data.results.map(mapToLampaCard));
            } else {
                fallbackDirect();
            }
        }, function () {
            fallbackDirect();
        });

        function fallbackDirect() {
            var paths = {
                main: '/ua/',
                films: '/ua/filmy/',
                series: '/ua/seriesss/',
                cartoons: '/ua/cartoon/',
                anime: '/ua/animeukr/'
            };
            var directUrl = 'https://uakino.best' + (paths[cat] || '/ua/') + (page > 1 ? 'page/' + page + '/' : '');
            network.native(directUrl, function (html) {
                var parsed = parseUAKinoHtmlClient(html);
                onSuccess(parsed.map(mapToLampaCard));
            }, function () {
                onSuccess([]);
            }, false, { dataType: 'text' });
        }
    }

    // Офіційне джерело даних для рідних екранів Lampa (main та category)
    function createUAKinoSource() {
        var network = new Lampa.Reguest();

        return {
            main: function (params, oncomplite, onerror) {
                var categories = [
                    { id: 'main', title: 'Останні оновлення на UAKino' },
                    { id: 'films', title: 'Новинки фільмів' },
                    { id: 'series', title: 'Серіали українською' },
                    { id: 'cartoons', title: 'Мультфільми' },
                    { id: 'anime', title: 'Аніме' }
                ];

                var lines = [];
                var completed = 0;

                categories.forEach(function (cat, idx) {
                    fetchCategoryData(cat.id, 1, network, function (cards) {
                        if (cards && cards.length) {
                            lines[idx] = {
                                title: cat.title,
                                results: cards,
                                url: cat.id,
                                source: 'uakino',
                                total_pages: 20
                            };
                        }
                        completed++;
                        if (completed === categories.length) {
                            var readyLines = lines.filter(Boolean);
                            if (readyLines.length) oncomplite(readyLines);
                            else onerror();
                        }
                    });
                });
            },
            category: function (params, oncomplite, onerror) {
                var cat = params.url || 'main';
                var page = params.page || 1;

                fetchCategoryData(cat, page, network, function (cards) {
                    oncomplite({
                        results: cards,
                        page: page,
                        total_pages: cards.length ? page + 1 : page
                    });
                });
            },
            full: function (params, oncomplite, onerror) {
                var movie = params.card || {};
                oncomplite({
                    movie: movie,
                    persons: [],
                    simular: { results: [] },
                    recomend: { results: [] },
                    videos: { results: [] }
                });
            },
            clear: function () {
                network.clear();
            }
        };
    }

    // Компонент вибору озвучок і серій
    function UAKinoPlayerComponent(object) {
        var network = new Lampa.Reguest();
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var files = new Lampa.Explorer(object);
        var last;
        var allEpisodes = [];
        var voices = [];
        var currentVoice = '';

        this.create = function () {
            var _this = this;
            this.activity.loader(true);

            var movie = object.movie || {};
            if (movie.uakino_url) {
                this.loadEpisodes(movie.uakino_url);
                return this.render();
            }

            var queries = [];
            if (movie.title) queries.push(movie.title);
            if (movie.name && queries.indexOf(movie.name) === -1) queries.push(movie.name);
            if (movie.original_title && queries.indexOf(movie.original_title) === -1) queries.push(movie.original_title);
            if (movie.original_name && queries.indexOf(movie.original_name) === -1) queries.push(movie.original_name);

            function tryNextQuery(idx) {
                if (idx >= queries.length) {
                    _this.empty('На UAKino нічого не знайдено');
                    return;
                }
                _this.search(queries[idx], function (results) {
                    if (results && results.length) {
                        _this.renderSearchResults(results);
                    } else {
                        tryNextQuery(idx + 1);
                    }
                });
            }

            tryNextQuery(0);
            return this.render();
        };

        this.search = function (query, callback) {
            var url = WORKER_URL + '/?action=search&q=' + encodeURIComponent(query);
            network.silent(url, function (data) {
                callback(data && data.results ? data.results : []);
            }, function () {
                callback([]);
            });
        };

        this.renderSearchResults = function (results) {
            var _this = this;
            this.activity.loader(false);
            scroll.clear();

            if (results.length === 1) {
                this.loadEpisodes(results[0].url);
                return;
            }

            results.forEach(function (item) {
                var el = $('<div class="online-prestige selector" style="padding: 1.2em; margin-bottom: 0.6em; background: rgba(255,255,255,0.08); border-radius: 0.5em;">' +
                    '<div style="font-size: 1.2em; font-weight: bold;">' + item.title + '</div>' +
                    '<div style="font-size: 0.9em; opacity: 0.6; margin-top: 0.3em;">' + (item.year || 'UAKino') + '</div>' +
                    '</div>');

                el.on('hover:enter', function () {
                    _this.loadEpisodes(item.url);
                }).on('hover:focus', function (e) {
                    last = e.target;
                    scroll.update($(e.target), true);
                });

                scroll.append(el);
            });

            this.start();
        };

        this.loadEpisodes = function (pageUrl) {
            var _this = this;
            this.activity.loader(true);
            scroll.clear();

            var url = WORKER_URL + '/?action=episodes&url=' + encodeURIComponent(pageUrl);
            network.silent(url, function (data) {
                _this.activity.loader(false);
                allEpisodes = data && data.episodes ? data.episodes : [];

                if (!allEpisodes.length) {
                    _this.empty('Серії або плеєр не знайдено на сторінці');
                    return;
                }

                voices = [];
                allEpisodes.forEach(function (ep) {
                    if (voices.indexOf(ep.voice) === -1) voices.push(ep.voice);
                });

                currentVoice = voices[0];
                _this.renderEpisodes();
            }, function () {
                _this.activity.loader(false);
                _this.empty('Помилка завантаження плейлиста UAKino');
            });
        };

        this.renderEpisodes = function () {
            var _this = this;
            scroll.clear();

            if (voices.length > 1) {
                var voiceBtn = $('<div class="selector" style="padding: 1em 1.2em; margin-bottom: 1em; background: rgba(255,193,7,0.2); border: 1px solid rgba(255,193,7,0.5); border-radius: 0.5em;">' +
                    '<div style="font-size: 0.85em; opacity: 0.8;">Озвучка (натисніть для зміни):</div>' +
                    '<div style="font-size: 1.15em; font-weight: bold; margin-top: 0.2em;">🎙 ' + currentVoice + '</div>' +
                    '</div>');

                voiceBtn.on('hover:enter', function () {
                    var items = voices.map(function (v) {
                        return { title: v, selected: v === currentVoice };
                    });
                    Lampa.Select.show({
                        title: 'Оберіть озвучку',
                        items: items,
                        onSelect: function (selected) {
                            currentVoice = selected.title;
                            _this.renderEpisodes();
                        },
                        onBack: function () {
                            Lampa.Controller.toggle('content');
                        }
                    });
                }).on('hover:focus', function (e) {
                    last = e.target;
                    scroll.update($(e.target), true);
                });

                scroll.append(voiceBtn);
            }

            var filtered = allEpisodes.filter(function (ep) {
                return ep.voice === currentVoice;
            });

            filtered.forEach(function (ep) {
                var itemEl = $('<div class="selector" style="padding: 1.1em 1.2em; margin-bottom: 0.5em; background: rgba(255,255,255,0.08); border-radius: 0.5em; display: flex; justify-content: space-between; align-items: center;">' +
                    '<div>' +
                    '<div style="font-size: 1.15em; font-weight: 600;">' + ep.title + '</div>' +
                    '<div style="font-size: 0.85em; opacity: 0.65; margin-top: 0.2em;">' + ep.voice + ' • 1080p</div>' +
                    '</div>' +
                    '<div style="opacity: 0.8;">▶</div>' +
                    '</div>');

                var epTitle = (object.movie.title || object.movie.name) + ' — ' + ep.title;

                itemEl.on('hover:enter', function () {
                    Lampa.Loading.start(function () {
                        network.clear();
                        Lampa.Loading.stop();
                    });

                    fetchAshdiStream(ep.iframe, network, function (streamUrl) {
                        Lampa.Loading.stop();
                        Lampa.Player.play({
                            title: epTitle,
                            url: streamUrl
                        });
                    }, function () {
                        Lampa.Loading.stop();
                        Lampa.Noty.show('Не вдалося отримати потік із Ashdi');
                    });
                }).on('hover:focus', function (e) {
                    last = e.target;
                    scroll.update($(e.target), true);
                });

                scroll.append(itemEl);
            });

            this.start();
        };

        this.empty = function (msg) {
            this.activity.loader(false);
            scroll.clear();
            scroll.append($('<div style="padding: 2em; text-align: center; opacity: 0.7; font-size: 1.2em;">' + msg + '</div>'));
            this.start();
        };

        this.start = function () {
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render());
                    Lampa.Controller.collectionFocus(last || false, scroll.render());
                },
                left: function () {
                    if (Navigator.canmove('left')) Navigator.move('left');
                    else Lampa.Controller.toggle('menu');
                },
                right: function () { Navigator.move('right'); },
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () {
                    if (Navigator.canmove('down')) Navigator.move('down');
                },
                back: function () { Lampa.Activity.backward(); }
            });
            Lampa.Controller.toggle('content');
        };

        this.pause = function () {};
        this.stop = function () {};
        this.render = function () {
            files.appendFiles(scroll.render());
            return files.render();
        };
        this.destroy = function () {
            network.clear();
            scroll.destroy();
            files.destroy();
        };
    }

    function addMenuButton() {
        var menuList = $('.menu .menu__list').eq(0);
        if (!menuList.length || menuList.find('[data-action="uakino_main"]').length) return;

        var menuItem = $('<li class="menu__item selector" data-action="uakino_main">' +
            '<div class="menu__ico">' +
            '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>' +
            '</div>' +
            '<div class="menu__text">UAKino</div>' +
            '</li>');

        menuItem.on('hover:enter', function () {
            Lampa.Activity.push({
                url: '',
                title: 'Головна — UAKino',
                component: 'main',
                source: 'uakino',
                page: 1
            });
        });

        menuList.prepend(menuItem);
    }

    function initPlugin() {
        Lampa.Manifest.plugins = Lampa.Manifest.plugins || [];
        Lampa.Manifest.plugins.push({
            type: 'video',
            version: '3.0.0',
            name: 'UAKino Online',
            description: 'Рідний каталог та перегляд фільмів і серіалів з UAKino',
            component: 'uakino_online'
        });

        // Реєструємо UAKino як офіційне джерело каталогу Lampa
        if (Lampa.Api && Lampa.Api.sources) {
            Lampa.Api.sources.uakino = createUAKinoSource();
        }

        Lampa.Component.add('uakino_online', UAKinoPlayerComponent);

        addMenuButton();
        setTimeout(addMenuButton, 1000);
        setTimeout(addMenuButton, 3000);

        // Кнопка UAKino у картці фільму без ламання фокусу пульта
        Lampa.Listener.follow('full', function (e) {
            if (e.type === 'complite') {
                var render = e.object.activity.render();
                if (render.find('.view--uakino').length) return;

                var btn = $('<div class="full-start__button selector view--uakino" style="background: rgba(255, 193, 7, 0.18); border: 1px solid rgba(255, 193, 7, 0.45);">' +
                    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>' +
                    '<span>UAKino</span>' +
                    '</div>');

                btn.on('hover:enter', function () {
                    Lampa.Activity.push({
                        url: '',
                        title: 'UAKino — ' + (e.data.movie.title || e.data.movie.name),
                        component: 'uakino_online',
                        movie: e.data.movie,
                        page: 1
                    });
                });

                var container = render.find('.full-start-new__buttons');
                if (!container.length) container = render.find('.full-start__buttons');
                if (container.length) {
                    container.append(btn);
                    if (Lampa.Controller.enabled().name === 'full_start') {
                        Lampa.Controller.toggle('full_start');
                    }
                }
            }
        });
    }

    if (window.appready) initPlugin();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') initPlugin();
        });
    }
})();
