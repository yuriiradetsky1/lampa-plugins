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

    // 1. ГОЛОВНИЙ КАТАЛОГ UAKINO (ТІЛЬКИ ФІЛЬМИ ТА СЕРІАЛИ З САЙТУ)
    function UAKinoCatalogComponent(object) {
        var network = new Lampa.Reguest();
        var scroll = new Lampa.Scroll({ mask: true, over: true, step: 250 });
        var items = [];
        var active = 0;

        var categories = [
            { id: 'main', title: 'Останні оновлення на UAKino' },
            { id: 'films', title: 'Фільми' },
            { id: 'series', title: 'Серіали' },
            { id: 'cartoons', title: 'Мультфільми' },
            { id: 'anime', title: 'Аніме' }
        ];

        this.create = function () {
            var _this = this;
            this.activity.loader(true);

            var loaded = 0;
            var rowsData = {};

            categories.forEach(function (cat) {
                var url = WORKER_URL + '/?action=catalog&cat=' + cat.id + '&page=1';
                network.silent(url, function (data) {
                    rowsData[cat.id] = (data && data.results) ? data.results : [];
                    checkDone();
                }, function () {
                    rowsData[cat.id] = [];
                    checkDone();
                });
            });

            function checkDone() {
                loaded++;
                if (loaded === categories.length) {
                    _this.activity.loader(false);
                    _this.buildRows(rowsData);
                }
            }

            return this.render();
        };

        this.buildRows = function (rowsData) {
            scroll.clear();
            items = [];

            categories.forEach(function (cat) {
                var list = rowsData[cat.id] || [];
                if (!list.length) return;

                var line = new Lampa.InteractionLine({
                    title: cat.title
                });

                var cards = list.map(function (movie) {
                    return {
                        title: movie.title,
                        original_title: movie.title,
                        release_date: movie.year ? movie.year + '-01-01' : '',
                        poster: movie.poster,
                        img: movie.poster,
                        uakino_url: movie.url,
                        quality: movie.quality
                    };
                });

                line.create();
                line.append(cards);

                line.onSelect = function (cardData) {
                    Lampa.Activity.push({
                        url: cardData.uakino_url,
                        title: 'UAKino — ' + cardData.title,
                        component: 'uakino_online',
                        movie: {
                            title: cardData.title,
                            poster: cardData.poster
                        },
                        directUrl: cardData.uakino_url,
                        page: 1
                    });
                };

                line.onMore = function () {
                    Lampa.Activity.push({
                        url: cat.id,
                        title: 'UAKino — ' + cat.title,
                        component: 'uakino_category',
                        cat: cat.id,
                        page: 1
                    });
                };

                scroll.append(line.render());
                items.push(line);
            });

            if (!items.length) {
                scroll.append($('<div style="padding: 2em; text-align: center; opacity: 0.7; font-size: 1.2em;">Не вдалося завантажити каталог UAKino</div>'));
            }

            this.start();
        };

        this.start = function () {
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render());
                    if (items.length && items[active]) {
                        items[active].toggle();
                    }
                },
                up: function () {
                    if (active > 0) {
                        active--;
                        scroll.update(items[active].render(), true);
                        items[active].toggle();
                    } else {
                        Lampa.Controller.toggle('head');
                    }
                },
                down: function () {
                    if (active < items.length - 1) {
                        active++;
                        scroll.update(items[active].render(), true);
                        items[active].toggle();
                    }
                },
                left: function () {
                    Lampa.Controller.toggle('menu');
                },
                back: function () {
                    Lampa.Activity.backward();
                }
            });
            Lampa.Controller.toggle('content');
        };

        this.pause = function () {};
        this.stop = function () {};
        this.render = function () {
            return scroll.render();
        };
        this.destroy = function () {
            network.clear();
            items.forEach(function (i) { i.destroy(); });
            scroll.destroy();
        };
    }

    // 2. ПОВНА СІТКА КАТЕГОРІЇ (ПРИ НАТИСКАННІ "ЩЕ")
    function UAKinoCategoryComponent(object) {
        var network = new Lampa.Reguest();
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var body = $('<div class="category-full" style="display: flex; flex-wrap: wrap; padding: 1em;"></div>');
        var page = 1;
        var last;

        this.create = function () {
            this.loadPage(page);
            return this.render();
        };

        this.loadPage = function (p) {
            var _this = this;
            this.activity.loader(true);
            var url = WORKER_URL + '/?action=catalog&cat=' + (object.cat || 'main') + '&page=' + p;

            network.silent(url, function (data) {
                _this.activity.loader(false);
                var list = (data && data.results) ? data.results : [];

                list.forEach(function (movie) {
                    var card = $('<div class="card selector" style="width: 14em; margin: 0.7em; cursor: pointer;">' +
                        '<div class="card__view" style="position: relative; padding-bottom: 145%; border-radius: 0.6em; overflow: hidden; background: rgba(255,255,255,0.08);">' +
                        '<img src="' + movie.poster + '" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover;" />' +
                        (movie.quality ? '<div style="position: absolute; top: 0.5em; right: 0.5em; background: rgba(0,0,0,0.75); padding: 0.2em 0.5em; border-radius: 0.3em; font-size: 0.8em;">' + movie.quality + '</div>' : '') +
                        '</div>' +
                        '<div class="card__title" style="margin-top: 0.5em; font-size: 1em; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">' + movie.title + '</div>' +
                        '<div class="card__age" style="font-size: 0.85em; opacity: 0.6;">' + (movie.year || '') + '</div>' +
                        '</div>');

                    card.on('hover:enter', function () {
                        Lampa.Activity.push({
                            url: movie.url,
                            title: 'UAKino — ' + movie.title,
                            component: 'uakino_online',
                            movie: { title: movie.title, poster: movie.poster },
                            directUrl: movie.url,
                            page: 1
                        });
                    }).on('hover:focus', function (e) {
                        last = e.target;
                        scroll.update($(e.target), true);
                    });

                    body.append(card);
                });

                _this.start();
            }, function () {
                _this.activity.loader(false);
            });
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
            scroll.append(body);
            return scroll.render();
        };
        this.destroy = function () {
            network.clear();
            scroll.destroy();
        };
    }

    // 3. ВИБІР ОЗВУЧОК І СЕРІЙ
    function UAKinoComponent(object) {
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

            if (object.directUrl) {
                this.loadEpisodes(object.directUrl);
                return this.render();
            }

            var titleUa = object.movie.title || object.movie.name || '';
            var titleOrig = object.movie.original_title || object.movie.original_name || '';

            this.search(titleUa, function (results) {
                if (results && results.length) {
                    _this.renderSearchResults(results);
                } else if (titleOrig && titleOrig !== titleUa) {
                    _this.search(titleOrig, function (origResults) {
                        if (origResults && origResults.length) {
                            _this.renderSearchResults(origResults);
                        } else {
                            _this.empty('На UAKino нічого не знайдено');
                        }
                    });
                } else {
                    _this.empty('На UAKino нічого не знайдено');
                }
            });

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

    function initPlugin() {
        Lampa.Manifest.plugins = Lampa.Manifest.plugins || [];
        Lampa.Manifest.plugins.push({
            type: 'video',
            version: '2.0.0',
            name: 'UAKino Online',
            description: 'Каталог та перегляд фільмів і серіалів з UAKino',
            component: 'uakino_catalog'
        });

        Lampa.Component.add('uakino_catalog', UAKinoCatalogComponent);
        Lampa.Component.add('uakino_category', UAKinoCategoryComponent);
        Lampa.Component.add('uakino_online', UAKinoComponent);

        var menuItem = $('<li class="menu__item selector" data-action="uakino_catalog">' +
            '<div class="menu__ico">' +
            '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>' +
            '</div>' +
            '<div class="menu__text">UAKino</div>' +
            '</li>');

        menuItem.on('hover:enter', function () {
            Lampa.Activity.push({
                url: '',
                title: 'UAKino — Головна',
                component: 'uakino_catalog',
                page: 1
            });
        });

        $('.menu .menu__list').eq(0).prepend(menuItem);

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
                container.append(btn);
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
