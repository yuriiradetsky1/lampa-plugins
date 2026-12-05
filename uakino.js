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
