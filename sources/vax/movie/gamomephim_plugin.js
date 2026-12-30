var BASEURL = "https://gamomephim.org";
var GAMO_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
var popup_html = "";

function getManifest() {
    return JSON.stringify({
        "id": "gamomephim",
        "name": "Gà Mờ [SHORT]",
        "description": "Phim Ngắn Hay",
        "version": "2.4",
        "baseUrl": BASEURL,
        "info": "",
        "iconUrl": "https://vaxplugin.alokillgtv.workers.dev/img/icon2/gamomephim.png",
        "isEnabled": true,
        "type": "SHORT",
        "author": "Alokillgtv",
        "headers": {
            "Referer": BASEURL + "/",
            "Origin": BASEURL,
            "User-Agent": GAMO_UA
        },
        popup_html: popup_html,
        "playerType": "exoplayer"
    });
}

function log(msg) {
    if (typeof nativeLog !== "undefined") {
        nativeLog("[gamomephim] " + msg);
    } else if (typeof console !== "undefined" && console.log) {
        console.log("[gamomephim] " + msg);
    }
}

function getHomeSections() {
    return JSON.stringify([
        {
            "slug": "/danh-sach/mot-tap/",
            "title": "Phim Mới Cập Nhật",
            "type": "Grid"
        },
        {
            "slug": "/danh-sach/xem-nhieu/",
            "title": "Xem Nhiều",
            "type": "Horizontal"
        },
        {
            "slug": "/danh-sach/nhieu-tap/",
            "title": "Nhiều Tập",
            "type": "Horizontal"
        },
        {
            "slug": "/the-loai/ngon-tinh/",
            "title": "Ngôn Tình",
            "type": "Horizontal"
        },
        {
            "slug": "/the-loai/co-trang/",
            "title": "Cổ Trang",
            "type": "Horizontal"
        },
        {
            "slug": "/the-loai/hien-dai/",
            "title": "Hiện Đại",
            "type": "Horizontal"
        },
        {
            "slug": "/the-loai/hai-huoc/",
            "title": "Hài Hước",
            "type": "Horizontal"
        }
    ]);
}

function getPrimaryCategories() {
    try {
        var listurl = getLISTmenu();
        var menulist = buildMenu(listurl);
        return JSON.stringify(menulist);
    } catch (e) {
        log("getPrimaryCategories[err]:\n " + e);
        return JSON.stringify([]);
    }
}

function getFilterConfig() {
    try {
        var listurl = getLISTmenu();
        var menulist = buildMenu(listurl);
        return JSON.stringify({
            category: menulist
        });
    } catch (e) {
        log("getFilterConfig[err]:\n " + e);
        return JSON.stringify({ category: [] });
    }
}

// =============================================================================
// URL GENERATION
// =============================================================================
function _gamoParseFilters(filtersOrPage) {
    var result = { page: 1, category: "" };
    if (filtersOrPage === null || filtersOrPage === undefined || filtersOrPage === "") {
        return result;
    }
    if (typeof filtersOrPage === "number") {
        result.page = parseInt(filtersOrPage, 10) || 1;
        return result;
    }
    if (typeof filtersOrPage === "object") {
        result.page = parseInt(filtersOrPage.page, 10) || 1;
        if (Array.isArray(filtersOrPage.category) && filtersOrPage.category.length > 0) {
            result.category = String(filtersOrPage.category[0].slug || "");
        } else if (typeof filtersOrPage.category === "string") {
            result.category = filtersOrPage.category;
        }
        return result;
    }
    var raw = String(filtersOrPage).trim();
    if (/^\d+$/.test(raw)) {
        result.page = parseInt(raw, 10) || 1;
        return result;
    }
    try {
        var fixedJson = raw
            .replace(/([{,])\s*([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
            .replace(/:,/g, ":");
        var filters = JSON.parse(fixedJson);
        if (filters && typeof filters === "object") {
            result.page = parseInt(filters.page, 10) || 1;
            if (filters.category) {
                if (Array.isArray(filters.category) && filters.category.length > 0) {
                    result.category = String(filters.category[0].slug || "");
                } else if (typeof filters.category === "string") {
                    result.category = filters.category;
                }
            }
        }
    } catch (jsonErr) {}
    return result;
}

function _gamoAppendTrang(url, page) {
    var clean = String(url || "").replace(/([?&])(?:trang|page)=\d+&?/gi, "$1").replace(/[?&]$/, "");
    if (page > 1) {
        return clean + (clean.indexOf("?") >= 0 ? "&" : "?") + "trang=" + page;
    }
    return clean;
}

function getUrlList(slug, filtersJson) {
    try {
        log("getUrlList[slug]: " + slug);
        var parsed = _gamoParseFilters(filtersJson);
        var page = parsed.page > 0 ? parsed.page : 1;

        if (slug && String(slug).indexOf("http") === 0) {
            var directUrl = _gamoAppendTrang(String(slug), page);
            log("getUrlList[url]: " + directUrl);
            return directUrl;
        }

        var path = parsed.category || String(slug || "");
        if (!path || path === "/" || path === "/phim-moi" || path === "phim-moi" || path === "/danh-sach/phim-moi" || path === "/danh-sach/phim-moi/") {
            path = "/danh-sach/mot-tap/";
        }
        if (path.indexOf("?") === -1 && path.charAt(path.length - 1) !== "/") {
            path += "/";
        }

        var resultUrl = BASEURL + (path.charAt(0) === "/" ? "" : "/") + path;
        resultUrl = resultUrl.replace(/([^:]\/)\/+/g, "$1");
        var finalUrl = _gamoAppendTrang(resultUrl, page);
        log("getUrlList[url]: " + finalUrl);
        return finalUrl;
    } catch (e) {
        log("getUrlList[err]:\n " + e);
        if (slug && String(slug).indexOf("http") === 0) return String(slug);
        var fallback = BASEURL + (slug ? (String(slug).charAt(0) === "/" ? "" : "/") + slug : "/danh-sach/mot-tap/");
        return fallback.replace(/([^:]\/)\/+/g, "$1");
    }
}

function getUrlSearch(keyword, filtersJson) {
    try {
        var parsed = _gamoParseFilters(filtersJson);
        var page = parsed.page > 0 ? parsed.page : 1;
        var q = encodeURIComponent(String(keyword || "").trim());
        var searchUrl = BASEURL + "/tim-kiem/?q=" + q;
        if (page > 1) {
            searchUrl += "&trang=" + page;
        }
        log("getUrlSearch[url]: " + searchUrl);
        return searchUrl;
    } catch (e) {
        log("getUrlSearch[err]:\n " + e);
        return BASEURL + "/tim-kiem/?q=" + encodeURIComponent(String(keyword || "").trim());
    }
}

function getUrlDetail(slug) {
    try {
        log("getUrlDetail[slug]: " + slug);
        if (!slug) return "";
        var s = String(slug).trim();
        if (s.indexOf("http") === 0) return s;
        if (s.indexOf("/xem/") === -1 && s.indexOf("/") === -1) {
            s = "/xem/" + s + "/";
        }
        var detailUrl = BASEURL + (s.charAt(0) === "/" ? "" : "/") + s;
        detailUrl = detailUrl.replace(/([^:]\/)\/+/g, "$1");
        log("getUrlDetail[url]: " + detailUrl);
        return detailUrl;
    } catch (e) {
        log("getUrlDetail[err]:\n " + e);
        return "";
    }
}

function getUrlCategories() {
    try { return BASEURL; } catch (e) { return ""; }
}

function getUrlCountries() { return ""; }
function getUrlYears() { return ""; }

// =============================================================================
// QWIK JSON HELPER
// =============================================================================
function _gamoExtractQwik(html) {
    var m = String(html || "").match(/<script[^>]*type=["']qwik\/json["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!m || !m[1]) return null;
    var q = JSON.parse(m[1]);
    var objs = Array.isArray(q.objs) ? q.objs : [];

    function b36(ref) {
        if (typeof ref === "number") return ref;
        if (typeof ref !== "string") return -1;
        var s = ref.replace(/!.*$/, "").replace(/^[\u0002\u0003]/, "");
        if (!s) return -1;
        return parseInt(s, 36);
    }

    function resolveSlot(ref, depth) {
        if ((depth || 0) > 4) return undefined;
        if (typeof ref !== "string") return ref;
        var idx = b36(ref);
        if (isNaN(idx) || idx < 0 || idx >= objs.length) return undefined;
        var v = objs[idx];
        if (typeof v === "string" && /^[\u0000-\u001f]$/.test(v)) return undefined;
        if (typeof v === "string" && /^\u0012/.test(v)) return undefined;
        return v;
    }

    return {
        objs: objs,
        resolveSlot: resolveSlot
    };
}

function _gamoMaxTrangFromHtml(html) {
    var maxPage = 1;
    var rx = /[?&]trang=(\d+)/gi;
    var m;
    var str = String(html || "");
    while ((m = rx.exec(str)) !== null) {
        var n = parseInt(m[1], 10);
        if (n > maxPage) maxPage = n;
    }
    return maxPage;
}

// =============================================================================
// PARSERS
// =============================================================================
function parseListResponse(html, currentPageOrUrl) {
    try {
        log("parseListResponse[arg]: " + currentPageOrUrl);
        var items = [];
        var seen = {};
        var calculatedPage = 1;

        if (typeof currentPageOrUrl === "number") {
            calculatedPage = parseInt(currentPageOrUrl, 10) || 1;
        } else if (typeof currentPageOrUrl === "string") {
            var trimmedArg = currentPageOrUrl.trim();
            if (/^\d+$/.test(trimmedArg)) {
                calculatedPage = parseInt(trimmedArg, 10) || 1;
            } else {
                var matchPage = trimmedArg.match(/[?&](?:trang|page)=(\d+)/i);
                if (matchPage) calculatedPage = parseInt(matchPage[1], 10) || 1;
            }
        }

        var qwikTotalPages = 0;
        var qwikPage = 0;

        // 1. Primary parser: structured Qwik JSON list cards
        try {
            var qwik = _gamoExtractQwik(html);
            if (qwik && qwik.objs.length > 0) {
                var objs = qwik.objs;
                var resolveSlot = qwik.resolveSlot;
                var cardRefs = [];

                // Find the main list/search container object (has `items` + `totalPages`)
                for (var ci = 0; ci < objs.length; ci++) {
                    var co = objs[ci];
                    if (co && typeof co === "object" && !Array.isArray(co) && co.items !== undefined && co.totalPages !== undefined) {
                        var resolvedItems = resolveSlot(co.items, 0);
                        if (Array.isArray(resolvedItems)) {
                            var tp = parseInt(resolveSlot(co.totalPages, 0), 10) || 0;
                            var pg = parseInt(resolveSlot(co.page, 0), 10) || 0;
                            if (tp > qwikTotalPages) qwikTotalPages = tp;
                            if (pg > 0) qwikPage = pg;
                            for (var ri = 0; ri < resolvedItems.length; ri++) {
                                var cardObj = resolveSlot(resolvedItems[ri], 0);
                                if (cardObj && typeof cardObj === "object" && !Array.isArray(cardObj) && cardObj.slug !== undefined && cardObj.title !== undefined) {
                                    cardRefs.push(cardObj);
                                }
                            }
                            if (cardRefs.length > 0) break;
                        }
                    }
                }

                // Fallback scan of all Qwik card objects if container wasn't matched
                if (cardRefs.length === 0) {
                    for (var oi = 0; oi < objs.length; oi++) {
                        var obj = objs[oi];
                        if (obj && typeof obj === "object" && !Array.isArray(obj) && obj.slug !== undefined && obj.title !== undefined && obj.poster !== undefined) {
                            cardRefs.push(obj);
                        }
                    }
                }

                for (var k = 0; k < cardRefs.length; k++) {
                    var card = cardRefs[k];
                    var slugVal = String(resolveSlot(card.slug, 0) || "").trim();
                    var titleVal = String(resolveSlot(card.title, 0) || "").trim();
                    if (!slugVal || !titleVal) continue;

                    var href = BASEURL + "/xem/" + encodeURIComponent(slugVal) + "/";
                    if (seen[href]) continue;
                    seen[href] = 1;

                    var posterVal = String(resolveSlot(card.poster, 0) || "").replace(/&amp;/g, "&").trim();
                    if (posterVal && posterVal.indexOf("http") !== 0) {
                        posterVal = BASEURL + (posterVal.charAt(0) === "/" ? "" : "/") + posterVal;
                    }
                    var yearRaw = resolveSlot(card.year, 0);
                    var yearStr = yearRaw ? String(yearRaw) : "";
                    var statusVal = String(resolveSlot(card.status, 0) || "").trim();
                    var epCountVal = parseInt(resolveSlot(card.episodeCount, 0), 10) || 0;
                    var dubbedVal = resolveSlot(card.dubbed, 0) === true;
                    var subtitledVal = resolveSlot(card.subtitled, 0) === true;

                    var langLabel = "";
                    if (dubbedVal && subtitledVal) langLabel = "Thuyết Minh + Vietsub";
                    else if (dubbedVal) langLabel = "Thuyết Minh";
                    else if (subtitledVal) langLabel = "Vietsub";

                    var epLabel = "";
                    if (statusVal === "Trọn bộ" || /COMPLETED|FULL/i.test(statusVal)) {
                        epLabel = epCountVal > 1 ? ("Full " + epCountVal + " tập") : "Trọn bộ";
                    } else if (epCountVal > 0) {
                        epLabel = epCountVal + " tập";
                    } else if (statusVal) {
                        epLabel = statusVal;
                    }

                    items.push({
                        "id": href,
                        "title": titleVal,
                        "posterUrl": posterVal,
                        "backdropUrl": posterVal,
                        "quality": "HD",
                        "lang": langLabel,
                        "year": yearStr,
                        "status": statusVal,
                        "episode_current": epLabel
                    });
                }
            }
        } catch (qErr) {
            log("parseListResponse[qwik-err]: " + qErr);
        }

        // 2. DOM fallback if Qwik JSON was absent or yielded no cards
        if (items.length === 0) {
            var $doc = _$(html);
            $doc.find("a").each(function() {
                var rawHref = this.attr("href") || "";
                if (!rawHref || rawHref.indexOf("/xem/") === -1) return;
                var href = rawHref.indexOf("http") === 0 ? rawHref : (BASEURL + (rawHref.charAt(0) === "/" ? "" : "/") + rawHref);
                if (seen[href]) return;
                var imgEl = this.find("img");
                var src = imgEl.attr("src") || imgEl.attr("data-src") || "";
                if (!src) {
                    var artImg = this.parent().find("img");
                    src = artImg.attr("src") || artImg.attr("data-src") || "";
                }
                if (src && src.indexOf("http") !== 0) {
                    src = BASEURL + (src.charAt(0) === "/" ? "" : "/") + src;
                }
                var title = this.attr("title") || this.attr("aria-label") || "";
                title = title.replace(/^Xem\s+/i, "").trim();
                if (!title) title = this.parent().find("h3, h2, [class*='title']").first().text().trim() || this.text().trim();
                if (!title) return;
                seen[href] = 1;
                var cleanThumb = (src || "").replace(/&amp;/g, "&");
                items.push({
                    "id": href,
                    "title": title,
                    "posterUrl": cleanThumb,
                    "backdropUrl": cleanThumb,
                    "quality": "HD",
                    "lang": "",
                    "episode_current": ""
                });
            });
        }

        var currentPage = qwikPage > 0 ? qwikPage : calculatedPage;
        var htmlMaxTrang = _gamoMaxTrangFromHtml(html);
        var totalPages = Math.max(currentPage, htmlMaxTrang, qwikTotalPages || 1);
        if (items.length === 0 && currentPage <= 1) {
            totalPages = 1;
        }

        return JSON.stringify({
            "items": items,
            "pagination": {
                "currentPage": currentPage,
                "totalPages": totalPages
            }
        });
    } catch (e) {
        log("parseListResponse[err]:\n " + e);
        return JSON.stringify({
            "items": [],
            "pagination": { "currentPage": 1, "totalPages": 1 }
        });
    }
}

function parseSearchResponse(html, url) {
    try {
        log("parseSearchResponse[url]: " + url);
        return parseListResponse(html, url);
    } catch (e) {
        log("parseSearchResponse[err]:\n " + e);
        return JSON.stringify({
            "items": [],
            "pagination": { "currentPage": 1, "totalPages": 1 }
        });
    }
}

function parseQwikGamomeData(html) {
    try {
        var qwik = _gamoExtractQwik(html);
        if (!qwik) return null;
        var objs = qwik.objs;
        var resolveSlot = qwik.resolveSlot;

        for (var i = 0; i < objs.length; i++) {
            var o = objs[i];
            if (o && typeof o === "object" && !Array.isArray(o) && o.movieTitle !== undefined && o.slug !== undefined) {
                var slugVal = String(resolveSlot(o.slug, 0) || "").trim();
                var titleVal = String(resolveSlot(o.movieTitle, 0) || "").trim();
                var synVal = String(resolveSlot(o.synopsis, 0) || "").trim();
                var yearVal = resolveSlot(o.year, 0) || 2026;
                var statusVal = String(resolveSlot(o.status, 0) || "").trim();
                var epCountVal = parseInt(resolveSlot(o.episodeCount, 0), 10) || 0;

                var cardObj = resolveSlot(o.card, 0);
                var posterVal = "";
                if (cardObj && typeof cardObj === "object" && cardObj.poster !== undefined) {
                    posterVal = String(resolveSlot(cardObj.poster, 0) || "").trim();
                }

                var genres = [];
                var genresRaw = resolveSlot(o.genres, 0);
                if (Array.isArray(genresRaw)) {
                    for (var gi = 0; gi < genresRaw.length; gi++) {
                        var gStr = String(resolveSlot(genresRaw[gi], 0) || "").trim();
                        if (gStr && genres.indexOf(gStr) === -1) genres.push(gStr);
                    }
                }

                var episodes = [];
                var epListRaw = resolveSlot(o.episodes, 0);
                if (Array.isArray(epListRaw)) {
                    for (var ei = 0; ei < epListRaw.length; ei++) {
                        var eo = resolveSlot(epListRaw[ei], 0);
                        if (eo && typeof eo === "object") {
                            var epNum = parseInt(resolveSlot(eo.number, 0), 10);
                            var epAudio = String(resolveSlot(eo.audioType || eo.audio, 0) || "").trim().toUpperCase();
                            if (!isNaN(epNum) && epNum > 0 && epAudio) {
                                var epLabel = String(resolveSlot(eo.label, 0) || ("Tập " + epNum)).trim();
                                var epFrame = String(resolveSlot(eo.frame, 0) || "").trim();
                                var epSlug = String(resolveSlot(eo.slug, 0) || slugVal).trim() || slugVal;
                                episodes.push({
                                    number: epNum,
                                    label: epLabel,
                                    audioType: epAudio,
                                    frame: epFrame,
                                    slug: epSlug
                                });
                            }
                        }
                    }
                }

                var subtitleKeys = [];
                var subKeysRaw = resolveSlot(o.subtitleKeys, 0);
                if (Array.isArray(subKeysRaw)) {
                    for (var si = 0; si < subKeysRaw.length; si++) {
                        var sk = String(resolveSlot(subKeysRaw[si], 0) || "").trim();
                        if (sk && subtitleKeys.indexOf(sk) === -1) subtitleKeys.push(sk);
                    }
                }

                var dubAudios = [];
                var dubRaw = resolveSlot(o.dubAudios, 0);
                if (Array.isArray(dubRaw)) {
                    for (var di = 0; di < dubRaw.length; di++) {
                        var dObj = resolveSlot(dubRaw[di], 0);
                        if (dObj && typeof dObj === "object") {
                            var dEp = parseInt(resolveSlot(dObj.episodeNumber, 0), 10);
                            var dOff = parseInt(resolveSlot(dObj.offsetMs, 0), 10) || 0;
                            if (!isNaN(dEp) && dEp > 0) {
                                dubAudios.push({ episodeNumber: dEp, offsetMs: dOff });
                            }
                        }
                    }
                }

                return {
                    slug: slugVal,
                    title: titleVal,
                    description: synVal,
                    year: yearVal,
                    status: statusVal,
                    poster: posterVal,
                    genres: genres,
                    episodeCount: epCountVal || episodes.length,
                    episodes: episodes,
                    subtitleKeys: subtitleKeys,
                    dubAudios: dubAudios
                };
            }
        }
    } catch (e) {
        log("parseQwikGamomeData err: " + e);
    }
    return null;
}

function parseMovieDetail(html, url) {
    try {
        log("parseMovieDetail[url]: " + url);
        var $doc = _$(html);
        var id = url;
        var slugM = String(url || "").match(/\/xem\/([^\/?#]+)/i);
        var slugFromUrl = slugM ? decodeURIComponent(slugM[1]) : "";
        var qData = parseQwikGamomeData(html);

        var lname = (qData && qData.title) || ($doc.find('meta[property="og:title"]').attr("content") || "").replace(/—\s*Gà Mờ.*$/i, "").replace(/^Tập\s*\d+\s*—\s*/i, "").trim() || "Đang cập nhật...";
        var limg = (qData && qData.poster) || $doc.find('meta[property="og:image"]').attr("content") || "";
        var ldes = (qData && qData.description) || $doc.find('meta[name="description"]').attr("content") || "Không có mô tả.";
        var year = (qData && qData.year) || 2026;
        var status = (qData && qData.status) || "";
        var category = (qData && Array.isArray(qData.genres) && qData.genres.length) ? qData.genres.join(", ") : "";
        var targetSlug = (qData && qData.slug) || slugFromUrl;
        var epCount = (qData && qData.episodeCount) || 0;

        // Index subtitle keys cleanly (e.g. "1:VIETSUB" -> { audio: "VIETSUB" })
        var subtitleMap = {};
        if (qData && Array.isArray(qData.subtitleKeys)) {
            for (var skIdx = 0; skIdx < qData.subtitleKeys.length; skIdx++) {
                var rawKey = String(qData.subtitleKeys[skIdx] || "").trim();
                var parts = rawKey.split(":");
                if (parts.length >= 2) {
                    var normKey = parts[0].trim() + ":" + parts[1].trim().toUpperCase();
                    subtitleMap[normKey] = parts[1].trim();
                }
            }
        }

        // Build servers strictly from actual (number, audioType) pairs in qData.episodes.
        // Never Cartesian-product across audio types and never fabricate tm-tap-N.mp4 from dubAudios MP3 overlays.
        var serverBuckets = {};
        var serverOrder = [];
        var seenPairs = {};

        function getServerMeta(audioType) {
            var upper = String(audioType || "").toUpperCase();
            if (/THUYET_MINH/i.test(upper)) {
                return { key: "THUYET_MINH", prefix: "tm", name: "Gà Mờ · Thuyết Minh" };
            }
            if (/VIETSUB/i.test(upper)) {
                return { key: "VIETSUB", prefix: "sub", name: "Gà Mờ · Vietsub" };
            }
            return { key: upper || "VIETSUB", prefix: "sub", name: "Gà Mờ · " + (upper || "Vietsub") };
        }

        if (qData && Array.isArray(qData.episodes) && qData.episodes.length > 0) {
            for (var ei = 0; ei < qData.episodes.length; ei++) {
                var ep = qData.episodes[ei];
                var epSlug = ep.slug || targetSlug;
                if (!epSlug || !ep.number || !ep.audioType) continue;

                var meta = getServerMeta(ep.audioType);
                var pairKey = meta.key + ":" + ep.number;
                if (seenPairs[pairKey]) continue;
                seenPairs[pairKey] = 1;

                if (!serverBuckets[meta.key]) {
                    serverBuckets[meta.key] = { name: meta.name, episodes: [] };
                    serverOrder.push(meta.key);
                }

                var mp4Url = "https://media-cdn.bid/" + encodeURIComponent(epSlug) + "/" + meta.prefix + "-tap-" + ep.number + ".mp4";

                // Attach soft WebVTT subtitle URL when subtitleKeys matches `${number}:${audioType}` or `${number}:VIETSUB`
                var exactSubAudio = subtitleMap[ep.number + ":" + meta.key];
                var fallbackSubAudio = subtitleMap[ep.number + ":VIETSUB"];
                var matchedSubAudio = exactSubAudio || fallbackSubAudio || "";
                var subUrl = matchedSubAudio
                    ? (BASEURL + "/api/phu-de-vtt/" + encodeURIComponent(epSlug) + "/" + ep.number + "/" + matchedSubAudio)
                    : "";

                var epItem = {
                    id: mp4Url,
                    name: ep.label || ("Tập " + ep.number),
                    slug: "tap-" + ep.number + "-" + meta.prefix,
                    _num: ep.number
                };
                if (subUrl) {
                    epItem.datasend = JSON.stringify({ url: mp4Url, sub: subUrl });
                }
                serverBuckets[meta.key].episodes.push(epItem);
            }
        }

        // Order servers deterministically: Thuyết Minh first (if present), then Vietsub, then any others
        var orderedKeys = [];
        if (serverBuckets["THUYET_MINH"]) orderedKeys.push("THUYET_MINH");
        if (serverBuckets["VIETSUB"]) orderedKeys.push("VIETSUB");
        for (var oi = 0; oi < serverOrder.length; oi++) {
            if (orderedKeys.indexOf(serverOrder[oi]) === -1) orderedKeys.push(serverOrder[oi]);
        }

        var servers = [];
        for (var ki = 0; ki < orderedKeys.length; ki++) {
            var bucket = serverBuckets[orderedKeys[ki]];
            bucket.episodes.sort(function(a, b) { return (a._num || 0) - (b._num || 0); });
            var cleanEps = [];
            for (var ce = 0; ce < bucket.episodes.length; ce++) {
                var rawEp = bucket.episodes[ce];
                var outEp = {
                    id: rawEp.id,
                    name: rawEp.name,
                    slug: rawEp.slug
                };
                if (rawEp.datasend) outEp.datasend = rawEp.datasend;
                cleanEps.push(outEp);
            }
            if (cleanEps.length > 0) {
                servers.push({ name: bucket.name, episodes: cleanEps });
            }
        }

        // Only if Qwik JSON was completely unavailable, fall back to Tập 1 Vietsub
        if (servers.length === 0 && targetSlug) {
            var fbUrl = "https://media-cdn.bid/" + encodeURIComponent(targetSlug) + "/sub-tap-1.mp4";
            servers.push({
                name: "Gà Mờ · Vietsub",
                episodes: [{ id: fbUrl, name: "Tập 1", slug: "tap-1-sub" }]
            });
        }

        return JSON.stringify({
            id: id,
            title: lname,
            posterUrl: limg,
            backdropUrl: limg,
            description: ldes,
            quality: "HD",
            year: year,
            rating: 0,
            status: status,
            category: category,
            episode_current: epCount ? (epCount + " tập") : "",
            servers: servers,
            duration: "",
            casts: "",
            director: "",
            extra: ""
        });
    } catch (e) {
        log("parseMovieDetail[err]:\n " + (e.stack || e));
        return JSON.stringify({
            id: url || "error",
            title: "Lỗi tải thông tin chi tiết",
            servers: []
        });
    }
}

function parseDetailResponse(html, urlOrDatasend, datasend) {
    try {
        log("parseDetailResponse[url]: " + urlOrDatasend);
        var streamUrl = "";
        var subtitles = [];
        var seenSubs = {};

        function addSub(subHref) {
            var clean = String(subHref || "").trim();
            if (!clean || clean.indexOf("http") !== 0 || seenSubs[clean]) return;
            seenSubs[clean] = 1;
            subtitles.push({
                url: clean,
                label: "Tiếng Việt",
                lang: "vi"
            });
        }

        function inspectPayload(payload) {
            if (!payload) return;
            if (typeof payload === "object") {
                if (!streamUrl && (payload.url || payload.streamUrl || payload.id)) {
                    streamUrl = String(payload.url || payload.streamUrl || payload.id).split("|")[0].trim();
                }
                if (payload.sub) addSub(payload.sub);
                if (payload.subtitle) addSub(payload.subtitle);
                if (payload.subtitleUrl) addSub(payload.subtitleUrl);
                if (Array.isArray(payload.subtitles)) {
                    for (var i = 0; i < payload.subtitles.length; i++) {
                        var s = payload.subtitles[i];
                        addSub(typeof s === "string" ? s : (s && (s.url || s.file || s.src)));
                    }
                }
                return;
            }
            var str = String(payload).trim();
            if (!str) return;
            if (str.charAt(0) === "{") {
                try {
                    inspectPayload(JSON.parse(str));
                    return;
                } catch (e) {}
            }
            if (str.indexOf("/api/phu-de-vtt/") !== -1) {
                addSub(str.split("|")[0]);
                return;
            }
            var parts = str.split("|");
            if (!streamUrl && parts[0] && parts[0].indexOf("http") === 0) {
                streamUrl = parts[0].trim();
            }
            for (var p = 1; p < parts.length; p++) {
                var seg = parts[p].trim();
                if (seg.indexOf("data:") === 0) {
                    inspectPayload(seg.slice(5));
                } else if (seg.indexOf("sub:") === 0) {
                    addSub(seg.slice(4));
                }
            }
        }

        inspectPayload(urlOrDatasend);
        inspectPayload(datasend);
        if (!streamUrl && html && String(html).trim().indexOf("http") === 0) {
            streamUrl = String(html).trim().split("|")[0].trim();
        }

        var isHls = /\.m3u8(\?|$)/i.test(streamUrl);
        var refOrigin = String(BASEURL || "https://gamomephim.org").replace(/\/+$/, "");
        return JSON.stringify({
            "url": streamUrl,
            "isEmbed": false,
            "mimeType": isHls ? "application/x-mpegURL" : "video/mp4",
            "headers": {
                "Referer": refOrigin + "/",
                "Origin": refOrigin,
                "User-Agent": GAMO_UA
            },
            "subtitles": subtitles
        });
    } catch (e) {
        log("parseDetailResponse[err]:\n " + e);
        var errOrigin = String(BASEURL || "https://gamomephim.org").replace(/\/+$/, "");
        return JSON.stringify({
            url: "https://vaxplugin.alokillgtv.workers.dev/blankvd.mp4",
            mimeType: "video/mp4",
            isEmbed: false,
            headers: {
                "Referer": errOrigin + "/",
                "Origin": errOrigin,
                "User-Agent": GAMO_UA
            },
            subtitles: []
        });
    }
}

function getStreamLink(id, datasend) {
    return parseDetailResponse("", id, datasend);
}

function sortEpisodesByName(data) {
    try {
        if (data && Array.isArray(data)) {
            data.forEach(function(server) {
                if (server.episodes && Array.isArray(server.episodes)) {
                    server.episodes.sort(function(a, b) {
                        var matchA = a.name.match(/Tập\s*(\d+)/i);
                        var matchB = b.name.match(/Tập\s*(\d+)/i);
                        var numA = matchA ? parseInt(matchA[1], 10) : 0;
                        var numB = matchB ? parseInt(matchB[1], 10) : 0;
                        return numA - numB;
                    });
                }
            });
        }
        return data;
    } catch (e) {
        log("sortEpisodesByName[err]:\n " + e);
        return data;
    }
}

function parseCategoriesResponse(apiResponseJson) {
    try {
        var listurl = getLISTmenu();
        var menulist = buildMenu(listurl);
        return JSON.stringify(menulist);
    } catch (e) {
        log("parseCategoriesResponse[err]:\n " + e);
        return JSON.stringify([]);
    }
}

function parseCountriesResponse(html) { return "[]"; }
function parseYearsResponse(html) { return "[]"; }

function getLISTmenu() {
    return JSON.stringify([
        { "link": "/danh-sach/mot-tap/", "name": "Phim Mới Cập Nhật" },
        { "link": "/danh-sach/xem-nhieu/", "name": "Xem Nhiều" },
        { "link": "/danh-sach/nhieu-tap/", "name": "Nhiều Tập" },
        { "link": "/the-loai/ngon-tinh/", "name": "Ngôn Tình" },
        { "link": "/the-loai/co-trang/", "name": "Cổ Trang" },
        { "link": "/the-loai/hien-dai/", "name": "Hiện Đại" },
        { "link": "/the-loai/hai-huoc/", "name": "Hài Hước" },
        { "link": "/the-loai/sung/", "name": "Sủng" },
        { "link": "/the-loai/nguoc/", "name": "Ngược" },
        { "link": "/the-loai/tra-thu/", "name": "Trả Thù" },
        { "link": "/the-loai/trong-sinh/", "name": "Trọng Sinh" },
        { "link": "/the-loai/xuyen-khong/", "name": "Xuyên Không" },
        { "link": "/the-loai/yeu-tham/", "name": "Yêu Thầm" },
        { "link": "/the-loai/cuoi-truoc-yeu-sau/", "name": "Cưới Trước Yêu Sau" },
        { "link": "/the-loai/guong-vo-lai-lanh/", "name": "Gương Vỡ Lại Lành" }
    ]);
}

function buildMenu(menuStr, type) {
    var menuArray = JSON.parse(menuStr);
    var menulist = [];
    if (!menuArray || !Array.isArray(menuArray)) return menulist;
    var typeStr = type !== undefined ? String(type).trim() : undefined;
    for (var i = 0; i < menuArray.length; i++) {
        var item = menuArray[i];
        if (!item) continue;
        var link = item.link ? String(item.link).trim() : "";
        var name = item.name ? String(item.name).trim() : "";
        if (!link || !name) continue;
        var menuItem = {};
        if (typeStr === "false") {
            menuItem = { "slug": link, "title": name, "type": "Horizontal" };
        } else if (typeStr === "true") {
            menuItem = { "slug": link, "title": name, "type": "Grid" };
        } else {
            menuItem = { "slug": link, "name": name };
        }
        menulist.push(menuItem);
    }
    return menulist;
}

var _$ = typeof _$ === "function" ? _$ : function(param) {
    // -------------------------------------------------------------
    // 1. HELPER PARSER & UTILS
    // -------------------------------------------------------------
    function parseHTML(htmlString) {
        let nodes = [];
        let root = { id: 0, tag: "ROOT", attrs: {}, childrenIds: [], parentId: null };
        nodes.push(root);

        try {
            let html = (htmlString || "").trim();
            if (!html) return { root, nodes };

            const VOID_TAGS = new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]);
            let stack = [0];
            let tagRegex = /<(?:\/([a-zA-Z0-9_-]+)|([a-zA-Z0-9_-]+)([^>]*?)(\/)?)\s*>/g;

            let lastIndex = 0;
            let match;
            let maxIter = 50000;
            let iter = 0;

            while ((match = tagRegex.exec(html)) !== null && iter++ < maxIter) {
                let textBefore = html.slice(lastIndex, match.index).trim();
                let parentId = stack[stack.length - 1];

                if (textBefore) {
                    let textId = nodes.length;
                    nodes.push({ id: textId, tag: "#text", text: textBefore, attrs: {}, childrenIds: [], parentId: parentId });
                    nodes[parentId].childrenIds.push(textId);
                }

                lastIndex = tagRegex.lastIndex;
                let isCloseTag = !!match[1];
                let tagName = (match[1] || match[2] || "").toLowerCase();
                let attrStr = match[3] || "";
                let isSelfClosing = !!match[4] || VOID_TAGS.has(tagName);

                if (isCloseTag) {
                    for (let i = stack.length - 1; i > 0; i--) {
                        if (nodes[stack[i]].tag === tagName) {
                            stack.splice(i);
                            break;
                        }
                    }
                } else {
                    let attrs = {};
                    let attrRegex = /([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
                    let attrMatch;
                    while ((attrMatch = attrRegex.exec(attrStr)) !== null) {
                        attrs[attrMatch[1].toLowerCase()] = attrMatch[2] || attrMatch[3] || attrMatch[4] || "";
                    }

                    let nodeId = nodes.length;
                    let node = { id: nodeId, tag: tagName, attrs: attrs, childrenIds: [], parentId: parentId };
                    nodes.push(node);
                    nodes[parentId].childrenIds.push(nodeId);

                    if (!isSelfClosing) {
                        stack.push(nodeId);
                    }
                }
            }

            let remainingText = html.slice(lastIndex).trim();
            if (remainingText && stack.length > 0) {
                let parentId = stack[stack.length - 1];
                let textId = nodes.length;
                nodes.push({ id: textId, tag: "#text", text: remainingText, attrs: {}, childrenIds: [], parentId: parentId });
                nodes[parentId].childrenIds.push(textId);
            }
        } catch (err) {
            if (typeof window !== "undefined" && window.log) window.log("parseHTML error: " + err.message);
        }
        return { root, nodes };
    }

    function getNodeText(node, nodes, depth) {
        if (!node || (depth || 0) > 20) return "";
        if (node.tag === "#text") return node.text || "";
        let text = "";
        if (node.childrenIds) {
            for (let cid of node.childrenIds) {
                text += getNodeText(nodes[cid], nodes, (depth || 0) + 1) + " ";
            }
        }
        return text.trim();
    }

    // -------------------------------------------------------------
    // 2. QUERY ENGINE & SELECTOR MATCHING
    // -------------------------------------------------------------
    function matchSingleSelector(node, sel, nodes) {
        if (!node || node.tag === "#text" || node.tag === "ROOT") return false;

        let cleanSel = sel;

        cleanSel = cleanSel.replace(/:first|:last|:eq\([0-9]+\)/gi, "").trim();

        let pseudoContentArg = null;
        let contentMatch = cleanSel.match(/:content\((['"]?)(.*?)\1\)/i);
        if (contentMatch) {
            pseudoContentArg = contentMatch[2];
            cleanSel = cleanSel.replace(contentMatch[0], "").trim();
        }

        if (cleanSel && cleanSel !== "*") {
            let tagMatch = cleanSel.match(/^[a-zA-Z0-9_-]+/);
            if (tagMatch && node.tag !== tagMatch[0].toLowerCase()) return false;

            let idMatch = cleanSel.match(/#([a-zA-Z0-9_-]+)/);
            if (idMatch && (!node.attrs || node.attrs.id !== idMatch[1])) return false;

            let classMatches = cleanSel.match(/\.([a-zA-Z0-9_\-\/\\:]+)/g);
            if (classMatches) {
                if (!node.attrs || !node.attrs.class) return false;
                let elClasses = node.attrs.class.split(/\s+/);
                for (let c of classMatches) {
                    let targetClass = c.substring(1);
                    if (!elClasses.includes(targetClass)) return false;
                }
            }

            let attrMatch = cleanSel.match(/\[([a-zA-Z0-9_-]+)(?:=['"]?(.*?)['"]?)?\]/);
            if (attrMatch) {
                let attrName = attrMatch[1].toLowerCase();
                let attrVal = attrMatch[2];
                if (!node.attrs || !(attrName in node.attrs)) return false;
                if (attrVal !== undefined && node.attrs[attrName] !== attrVal) return false;
            }
        }

        if (pseudoContentArg !== null) {
            let fullText = getNodeText(node, nodes, 0);
            let keywords = pseudoContentArg.split("|").map(k => k.trim().toLowerCase());
            let found = keywords.some(kw => fullText.toLowerCase().includes(kw));
            if (!found) return false;
        }

        return true;
    }

    function querySelectorAllSingleLevel(startNode, selector, nodes) {
        let results = [];
        function search(currentId, depth) {
            if (depth > 50) return;
            let current = nodes[currentId];
            if (!current) return;

            if (current.tag !== "ROOT" && current.tag !== "#text" && current.id !== startNode.id) {
                if (matchSingleSelector(current, selector, nodes)) {
                    results.push(current);
                }
            }
            if (current.childrenIds) {
                for (let cid of current.childrenIds) {
                    search(cid, depth + 1);
                }
            }
        }
        search(startNode.id, 0);

        if (selector.indexOf(":first") !== -1) return results.slice(0, 1);
        if (selector.indexOf(":last") !== -1) return results.slice(-1);

        let eqMatch = selector.match(/:eq\(([0-9]+)\)/i);
        if (eqMatch) {
            let idx = parseInt(eqMatch[1], 10);
            return results[idx] ? [results[idx]] : [];
        }

        return results;
    }

    function querySelectorAll(startNode, selector, nodes) {
        try {
            if (!startNode || !selector) return [];

            if (selector.indexOf(",") !== -1) {
                let groupSelectors = selector.split(",").map(s => s.trim());
                let resMap = new Map();
                for (let gSel of groupSelectors) {
                    let subRes = querySelectorAll(startNode, gSel, nodes);
                    for (let r of subRes) resMap.set(r.id, r);
                }
                return Array.from(resMap.values());
            }

            let spaceParts = selector.trim().split(/\s+/);
            if (spaceParts.length > 1) {
                let currentNodes = [startNode];
                for (let part of spaceParts) {
                    let nextLevelNodes = [];
                    let addedIds = new Set();
                    for (let cNode of currentNodes) {
                        let subResults = querySelectorAllSingleLevel(cNode, part, nodes);
                        for (let r of subResults) {
                            if (!addedIds.has(r.id)) {
                                addedIds.add(r.id);
                                nextLevelNodes.push(r);
                            }
                        }
                    }
                    currentNodes = nextLevelNodes;
                    if (currentNodes.length === 0) break;
                }
                return currentNodes;
            }

            return querySelectorAllSingleLevel(startNode, selector, nodes);
        } catch (err) {
            return [];
        }
    }

    // -------------------------------------------------------------
    // 3. MINIJQ CLASS CONSTRUCTOR & PROTOTYPE
    // -------------------------------------------------------------
    function MiniJQ(elements, nodesStore) {
        this.elements = Array.isArray(elements) ? elements : (elements ? [elements] : []);
        this.nodes = nodesStore || [];
        this.length = this.elements.length;
    }

    MiniJQ.prototype = {
        find: function(selector) {
            if (this.elements.length === 0) return new MiniJQ([], this.nodes);
            let matched = [];
            let addedIds = new Set();
            for (let el of this.elements) {
                let res = querySelectorAll(el, selector, this.nodes);
                for (let r of res) {
                    if (!addedIds.has(r.id)) {
                        addedIds.add(r.id);
                        matched.push(r);
                    }
                }
            }
            return new MiniJQ(matched, this.nodes);
        },

        text: function() {
            if (this.elements.length === 0) return "";
            return getNodeText(this.elements[0], this.nodes, 0);
        },

        html: function() {
            if (this.elements.length === 0) return "";
            let self = this;
            let serialize = function(nodeId, depth) {
                if (depth > 20) return "";
                let node = self.nodes[nodeId];
                if (!node) return "";
                if (node.tag === "#text") return node.text || "";
                let attrs = Object.entries(node.attrs || {}).map(([k, v]) => ` ${k}="${v}"`).join("");
                let childrenHTML = (node.childrenIds || []).map(cid => serialize(cid, depth + 1)).join("");
                return `<${node.tag}${attrs}>${childrenHTML}</${node.tag}>`;
            };
            return (this.elements[0].childrenIds || []).map(cid => serialize(cid, 0)).join("");
        },

        attr: function(name, value) {
            if (value !== undefined) {
                for (let el of this.elements) {
                    if (el && el.tag !== "#text") {
                        if (!el.attrs) el.attrs = {};
                        el.attrs[name] = value;
                    }
                }
                return this;
            }
            if (this.elements.length === 0 || !this.elements[0].attrs) return "";
            return this.elements[0].attrs[name] || "";
        },

        each: function(callback) {
            if (typeof callback !== "function") return this;
            this.elements.forEach((el, index) => {
                let jqEl = new MiniJQ([el], this.nodes);
                callback.call(jqEl, index, jqEl);
            });
            return this;
        },

        textAll: function(delimiter) {
            if (delimiter === undefined) delimiter = " ";
            let texts = [];
            for (let el of this.elements) {
                texts.push(getNodeText(el, this.nodes, 0));
            }
            return texts.join(delimiter);
        },

        first: function() {
            return new MiniJQ(this.elements.length > 0 ? [this.elements[0]] : [], this.nodes);
        },

        last: function() {
            return new MiniJQ(this.elements.length > 0 ? [this.elements[this.elements.length - 1]] : [], this.nodes);
        },

        eq: function(index) {
            return new MiniJQ(this.elements[index] ? [this.elements[index]] : [], this.nodes);
        },

        parent: function() {
            let parents = [];
            let addedIds = new Set();
            for (let el of this.elements) {
                if (el && el.parentId !== null && el.parentId !== 0) {
                    let pNode = this.nodes[el.parentId];
                    if (pNode && !addedIds.has(pNode.id)) {
                        addedIds.add(pNode.id);
                        parents.push(pNode);
                    }
                }
            }
            return new MiniJQ(parents, this.nodes);
        },

        next: function() {
            let nexts = [];
            for (let el of this.elements) {
                if (!el || el.parentId === null) continue;
                let pNode = this.nodes[el.parentId];
                if (!pNode) continue;

                let siblings = pNode.childrenIds.map(cid => this.nodes[cid]).filter(c => c && c.tag !== "#text");
                let idx = siblings.findIndex(s => s.id === el.id);
                if (idx !== -1 && idx + 1 < siblings.length) {
                    nexts.push(siblings[idx + 1]);
                }
            }
            return new MiniJQ(nexts, this.nodes);
        },

        before: function() {
            let befores = [];
            for (let el of this.elements) {
                if (!el || el.parentId === null) continue;
                let pNode = this.nodes[el.parentId];
                if (!pNode) continue;

                let siblings = pNode.childrenIds.map(cid => this.nodes[cid]).filter(c => c && c.tag !== "#text");
                let idx = siblings.findIndex(s => s.id === el.id);
                if (idx > 0) {
                    befores.push(siblings[idx - 1]);
                }
            }
            return new MiniJQ(befores, this.nodes);
        },

        after: function() {
            return this.next();
        },

        closest: function(selector) {
            let matched = [];
            let addedIds = new Set();
            for (let el of this.elements) {
                let currParentId = el.parentId;
                let depth = 0;
                while (currParentId !== null && currParentId !== 0 && depth++ < 30) {
                    let curr = this.nodes[currParentId];
                    if (!curr) break;
                    if (matchSingleSelector(curr, selector, this.nodes)) {
                        if (!addedIds.has(curr.id)) {
                            addedIds.add(curr.id);
                            matched.push(curr);
                        }
                        break;
                    }
                    currParentId = curr.parentId;
                }
            }
            return new MiniJQ(matched, this.nodes);
        }
    };

    // -------------------------------------------------------------
    // 4. MAIN ENTRY POINT LOGIC FOR _$
    // -------------------------------------------------------------
    try {
        if (!param) return new MiniJQ([], []);
        if (param instanceof MiniJQ) return param;
        if (typeof param === "string") {
            let parsed = parseHTML(param);
            return new MiniJQ(parsed.root, parsed.nodes);
        }
        return new MiniJQ(param, []);
    } catch (err) {
        return new MiniJQ([], []);
    }
};
