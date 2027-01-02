// =============================================================================
// CONFIGURATION & METADATA
// =============================================================================
/* =============================================================================
   NGUONC DIRECT SCRAPE — GHI CHÚ KỸ THUẬT (cập nhật 2026-10)

   LUỒNG ĐANG DÙNG (không cần WebView, không cần hook crypto):
   1) POST <embed.php?hash=...>
      body: {
        action:"bootstrap",
        referrer:"https://embed.streamc.xyz/",   // referer tin cậy => turnstileEnabled=false
        frame_origins:["https://embed.streamc.xyz"],
        request_grant:true,
        playlist_format:"hls",                   // "hls" trả playlist RÕ, không mã hóa
        bootstrap_format:"json",                 // tránh envelope AES-GCM của bootstrap
        pretty_url:true, path_chunks:true
      }
      -> { bootstrap, video, turnstileEnabled, api, ... }

   2) POST cùng URL
      body: {
        action:"issue", bootstrap:<token>, turnstile_response:"",
        playlist_format:"hls", pretty_url:true, path_chunks:true,
        frame_origins:["https://embed.streamc.xyz"]
      }
      -> { playlist:"https://embedN.streamc.xyz/<token>" }

   3) GET playlist (kèm Referer/Origin = origin của embed)
      -> #EXTM3U rõ; segment thường là .png nhưng thực chất là MPEG-TS.

   4) Trả về:
      - m3u8Content: playlist đã chuyển URL tương đối thành tuyệt đối (cho ExoPlayer/VAAPP).
      - url: blob URL của chính playlist nếu môi trường có Blob/URL.createObjectURL
             (cho WebView/web player dùng HLS.js). Native QuickJS không có Blob nên bỏ qua.

   CÁC ĐIỂM CẦN SỬA NHANH KHI WEB ĐỔI:
   - Lỗi 403 {"error":"verification_required"}:
       Server đang bật Turnstile. Thử đổi referrer trong refs[] (embed.streamc.xyz,
       phim.nguonc.com) hoặc bổ sung origin mới vào frame_origins.
   - Playlist có #ENC-AESGCM:
       Server ép định dạng aesgcm-v2. Khi đó:
         key = HMAC-SHA256("stream-derive-v1", videoHash)
         iv  = giá trị sau "#ENC-AESGCM;iv="
         data= các dòng sau "#EXT-X-B65" (base64, 16 byte cuối là GCM tag)
       Giải mã AES-GCM rồi mới trả m3u8.
   - Bootstrap trả {"format":"aesgcm-v1","iv","data"}:
       Đang bị ép envelope. Đổi bootstrap_format về "json"; nếu vẫn lỗi thì giải mã
       AES-GCM với key = SHA256("stream-bootstrap-v1\n" + apiUrl), AAD = chuỗi đó.
   - Segment trả 403:
       Referer phải đúng origin của embed (vd: https://embed15.streamc.xyz/),
       không dùng origin của CDN hay phim.nguonc.com.
   - Playlist 404 / hết hạn:
       Token issue có TTL ngắn; gọi lại bootstrap + issue, không cache playlist quá lâu.
   - Đổi domain player:
       Chỉ cần thay NGUONC_REF và danh sách refs[]; logic còn lại giữ nguyên.
   - WebView vẫn mở iframe dù plugin đã direct:
       Hook cũ (hookplugin.js bản cũ) đang ghi đè parseDetailResponse.
       Plugin tự khoá parseDetailResponse ở cuối file để hook không ghi đè được,
       đồng thời tự xoá __HTTP_CACHE__ và tự fallback embed khi direct lỗi.
============================================================================= */
var popuphtml = "";
function getManifest() {
    return JSON.stringify({
        "id": "nguoncnew",
        "name": "Phim NguonC VIP",
        "version": "3.5",
        "baseUrl": "https://phim.nguonc.com",
        "iconUrl": "https://vaxplugin.alokillgtv.workers.dev/img/icon2/nguoncnew.png",
        "isEnabled": true,
        "type": "MOVIE",
        "popup_html": popuphtml,
        "author": "Alokillgtv",
        "playerType": "exoplayer"
    });
}

function getHomeSections() {
    return JSON.stringify([
        { slug: 'phim-moi-cap-nhat', title: 'Phim Mới Cập Nhật', type: 'Grid', path: 'phim-moi-cap-nhat' },
        { slug: 'phim-bo', title: 'Phim Bộ', type: 'Horizontal', path: 'danh-sach' },
        { slug: 'phim-le', title: 'Phim Lẻ', type: 'Horizontal', path: 'danh-sach' },
        { slug: 'tv-shows', title: 'TV Shows', type: 'Horizontal', path: 'danh-sach' },
        { slug: 'hoat-hinh', title: 'Hoạt Hình', type: 'Horizontal', path: 'the-loai' }
    ]);
}

function getPrimaryCategories() {
    return JSON.stringify([
        { name: 'Mới cập nhật', slug: 'phim-moi-cap-nhat' },
        { name: 'Phim bộ', slug: 'phim-bo' },
        { name: 'Phim lẻ', slug: 'phim-le' },
        { name: 'TV Shows', slug: 'tv-shows' },
        { name: 'Hoạt hình', slug: 'hoat-hinh' }
    ]);
}

function getFilterConfig() {
    return JSON.stringify({
        sort: [
            { name: 'Mới cập nhật', value: 'updated' },
            { name: 'Mới nhất', value: 'new' },
            { name: 'Lượt xem', value: 'view' }
        ]
    });
}

// =============================================================================
// URL GENERATION
// =============================================================================

function getUrlList(slug, filtersJson) {
    try {
        var filters = JSON.parse(filtersJson || "{}");
        var page = parseInt(filters.page, 10) || 1;
        var rawSort = String(filters.sort || "").trim();
        var sortSuffix = (rawSort && rawSort !== "updated") ? ("&sort=" + encodeURIComponent(rawSort)) : "";

        var cleanSlug = String(slug || "").trim().replace(/^\/+|\/+$/g, "");
        if (/^https?:\/\//i.test(cleanSlug)) {
            if (cleanSlug.indexOf("/api/films/") >= 0) return cleanSlug;
            var mPath = cleanSlug.match(/\/(?:danh-sach|the-loai|quoc-gia|nam-phat-hanh)\/([^/?#]+)/i);
            cleanSlug = mPath ? mPath[1] : "";
        }

        // Priority 1: Explicit filter overrides
        if (filters.category) {
            var catSlug = (typeof filters.category === "object" && filters.category.slug) ? filters.category.slug : String(filters.category);
            return "https://phim.nguonc.com/api/films/the-loai/" + catSlug + "?page=" + page + sortSuffix;
        }
        if (filters.country) {
            var cSlug = (typeof filters.country === "object" && filters.country.slug) ? filters.country.slug : String(filters.country);
            return "https://phim.nguonc.com/api/films/quoc-gia/" + cSlug + "?page=" + page + sortSuffix;
        }
        if (filters.year) {
            return "https://phim.nguonc.com/api/films/nam-phat-hanh/" + filters.year + "?page=" + page + sortSuffix;
        }

        // Default / Latest feed (prevents empty slug falling through to /the-loai/?page=1 404!)
        if (!cleanSlug ||
            cleanSlug === "phim-moi-cap-nhat" ||
            cleanSlug === "phim-moi" ||
            cleanSlug === "moi-cap-nhat" ||
            cleanSlug === "latest" ||
            cleanSlug === "new" ||
            cleanSlug === "popular" ||
            cleanSlug === "home") {
            return "https://phim.nguonc.com/api/films/phim-moi-cap-nhat?page=" + page;
        }

        if (cleanSlug === "phim-hoat-hinh") {
            cleanSlug = "hoat-hinh";
        }

        if (/^\d{4}$/.test(cleanSlug)) {
            return "https://phim.nguonc.com/api/films/nam-phat-hanh/" + cleanSlug + "?page=" + page + sortSuffix;
        }

        var listSlugs = ['phim-le', 'phim-bo', 'phim-dang-chieu', 'tv-shows', 'subteam'];
        if (listSlugs.indexOf(cleanSlug) >= 0) {
            return "https://phim.nguonc.com/api/films/danh-sach/" + cleanSlug + "?page=" + page + sortSuffix;
        }

        var countrySlugs = [
            'au-my', 'anh', 'trung-quoc', 'indonesia', 'viet-nam', 'phap', 'hong-kong',
            'han-quoc', 'nhat-ban', 'thai-lan', 'dai-loan', 'nga', 'ha-lan',
            'philippines', 'an-do', 'quoc-gia-khac'
        ];
        if (countrySlugs.indexOf(cleanSlug) >= 0) {
            return "https://phim.nguonc.com/api/films/quoc-gia/" + cleanSlug + "?page=" + page + sortSuffix;
        }

        return "https://phim.nguonc.com/api/films/the-loai/" + cleanSlug + "?page=" + page + sortSuffix;
    } catch (e) {
        return "https://phim.nguonc.com/api/films/phim-moi-cap-nhat?page=1";
    }
}

function getUrlSearch(keyword, filtersJson) {
    try {
        var filters = JSON.parse(filtersJson || "{}");
        var page = parseInt(filters.page, 10) || 1;
        return "https://phim.nguonc.com/api/films/search?keyword=" + encodeURIComponent(keyword || "") + "&page=" + page;
    } catch (e) {
        return "https://phim.nguonc.com/api/films/search?keyword=" + encodeURIComponent(keyword || "") + "&page=1";
    }
}

function getUrlDetail(slug) {
    var s = String(slug || "").trim();
    if (!s) return "";
    if (s.indexOf("http") === 0) {
        if (s.indexOf("/api/film/") >= 0) return s;
        var m = s.match(/\/phim\/([^/?#]+)/i);
        if (m && m[1]) return "https://phim.nguonc.com/api/film/" + m[1];
        return s;
    }
    s = s.replace(/^\/+|\/+$/g, "").replace(/^phim\//i, "");
    return "https://phim.nguonc.com/api/film/" + s;
}

// Just returning the home page to trigger the parser, which will return hardcoded data
function getUrlCategories() { return "https://phim.nguonc.com"; }
function getUrlCountries() { return "https://phim.nguonc.com"; }
function getUrlYears() { return "https://phim.nguonc.com"; }

// =============================================================================
// PARSERS
// =============================================================================

function parseListResponse(apiResponseJson, url) {
    try {
        var response = JSON.parse(apiResponseJson);
        var data = response.data || {};
        var items = [];

        if (Array.isArray(data)) {
            items = data;
        } else if (Array.isArray(response.items)) {
            items = response.items;
        } else if (data.items && Array.isArray(data.items)) {
            items = data.items;
        }

        var paginate = response.paginate || response.pagination || (data.params && data.params.pagination) || {};

        var movies = items.map(function (item) {
            return {
                id: item.slug,
                title: item.name,
                posterUrl: getImageUrl(item.thumb_url),
                backdropUrl: getImageUrl(item.poster_url || item.thumb_url),
                year: item.year || 0,
                quality: item.quality || "",
                episode_current: item.current_episode || item.episode_current || "",
                lang: item.language || item.lang || "",
                genres: Array.isArray(item.category) ? item.category.map(function(c) { return c.name || c.slug || ""; }).filter(Boolean) : [],
                country: Array.isArray(item.country) ? item.country.map(function(c) { return c.name || ""; }).filter(Boolean).join(", ") : ""
            };
        });

        var currentPage = paginate.current_page || paginate.currentPage || 1;
        var totalItems = paginate.total_items || paginate.totalItems || 0;
        var itemsPerPage = paginate.items_per_page || paginate.itemsPerPage || paginate.totalItemsPerPage || 24;

        var totalPages = paginate.total_page || paginate.totalPages || 0;
        if (totalPages === 0 && itemsPerPage > 0) {
            totalPages = Math.ceil(totalItems / itemsPerPage);
        }
        if (totalPages === 0) totalPages = movies.length >= 10 ? (currentPage + 1) : 1;

        return JSON.stringify({
            items: movies,
            pagination: {
                currentPage: currentPage,
                totalPages: totalPages,
                totalItems: totalItems,
                itemsPerPage: itemsPerPage
            }
        });
    } catch (error) {
        return JSON.stringify({ items: [], pagination: { currentPage: 1, totalPages: 1 } });
    }
}

function parseSearchResponse(apiResponseJson) {
    return parseListResponse(apiResponseJson);
}

function parseMovieDetail(apiResponseJson) {
    try {
        if (!apiResponseJson || !String(apiResponseJson).trim()) return "";
        var response = JSON.parse(apiResponseJson);
        var movie = response.movie || (response.data && response.data.item) || response.data || {};
        if (!movie || (!movie.slug && !movie.name)) return "";

        var rawEpisodes = movie.episodes || response.episodes
            || (response.data && response.data.item && response.data.item.episodes) || [];

        var servers = [];
        if (Array.isArray(rawEpisodes)) {
            rawEpisodes.forEach(function (server) {
                var episodes = [];
                var serverItems = server.items || server.server_data || [];

                if (Array.isArray(serverItems)) {
                    serverItems.forEach(function (ep) {
                        var embed = String(ep.embed || ep.link_embed || "").trim();
                        var m3u8 = String(ep.m3u8 || ep.link_m3u8 || "").trim();
                        var hasDirectM3u8 = m3u8 && /^https?:\/\/[^\s"'<>]+\.m3u8/i.test(m3u8);
                        var link = hasDirectM3u8 ? m3u8 : (embed || m3u8);

                        if (link) {
                            episodes.push({
                                id: link,
                                name: ep.name || ep.episode_name || "",
                                slug: ep.slug || ep.episode_slug || ""
                            });
                        }
                    });
                }

                if (episodes.length > 0) {
                    servers.push({
                        name: server.server_name || server.name || "Server",
                        episodes: episodes
                    });
                }
            });
        }

        var extractGroup = function (categoryObj, groupName) {
            if (!categoryObj) return "";
            for (var key in categoryObj) {
                var group = categoryObj[key];
                if (group && group.group && group.group.name === groupName && group.list && group.list.length > 0) {
                    return group.list.map(function (item) { return item.name; }).join(", ");
                }
            }
            return "";
        };

        var extractedYear = extractGroup(movie.category, "Năm");

        return JSON.stringify({
            id: movie.slug || "",
            title: movie.name || "",
            posterUrl: getImageUrl(movie.thumb_url),
            backdropUrl: getImageUrl(movie.poster_url || movie.thumb_url),
            description: (movie.description || movie.content || "").replace(/<[^>]*>/g, ""),
            year: parseInt(movie.year || extractedYear, 10) || 0,
            rating: parseFloat(movie.view) || 0,
            quality: movie.quality || "",
            servers: servers,
            episode_current: movie.current_episode || movie.episode_current || "",
            lang: movie.language || movie.lang || "",
            casts: movie.casts || movie.actor || "",
            director: movie.director || "",
            category: extractGroup(movie.category, "Thể loại"),
            country: extractGroup(movie.category, "Quốc gia"),
            view: parseInt(movie.view, 10) || 0,
            status: movie.status || ""
        });
    } catch (error) {
        return "";
    }
}

var NGUONC_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
var NGUONC_REF = "https://embed.streamc.xyz/";

function nguoncOrigin(url) {
    var m = /^(https?:\/\/[^\/]+)/i.exec(String(url || ""));
    return m ? m[1] : "";
}

function nguoncEmbedResult(url) {
    var api = String(url || "").split("|")[0];
    return {
        url: api,
        mimeType: "text/html",
        isEmbed: true,
        headers: {
            "Referer": "https://phim.nguonc.com/",
            "Origin": "https://phim.nguonc.com",
            "User-Agent": NGUONC_UA,
            "Accept": "*/*",
            "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7"
        },
        subtitles: []
    };
}

function parseDetailResponse(html, url) {
    var api = String(url || html || "").split("|")[0].trim();
    if (/^https?:\/\/[^\s"'<>]+\.(?:m3u8|mp4)(?:\?|$)/i.test(api)) {
        var orig = nguoncOrigin(api) || "https://phim.nguonc.com";
        return JSON.stringify({
            url: api,
            isEmbed: false,
            mimeType: /\.mp4(?:\?|$)/i.test(api) ? "video/mp4" : "application/x-mpegURL",
            headers: {
                "User-Agent": NGUONC_UA,
                "Referer": orig + "/",
                "Origin": orig
            },
            subtitles: []
        });
    }
    // Immediate 0ms handoff to Meine's native Swift CryptoKit StreamC R25 (aesgcm-v2 + s02d proof/ticket) extractor
    // with automatic clean chromeless WebPlayer fallback (zero wasted synchronous HTTP 400 "hls" POSTs in JSContext!)
    return JSON.stringify(nguoncEmbedResult(api));
}



// Hardcoded Categories (Genres)
function parseCategoriesResponse(apiResponseJson) {
    var genres = [
        { name: "Hành Động", slug: "hanh-dong" },
        { name: "Phiêu Lưu", slug: "phieu-luu" },
        { name: "Hoạt Hình", slug: "hoat-hinh" },
        { name: "Hài", slug: "phim-hai" },
        { name: "Hình Sự", slug: "hinh-su" },
        { name: "Tài Liệu", slug: "tai-lieu" },
        { name: "Chính Kịch", slug: "chinh-kich" },
        { name: "Gia Đình", slug: "gia-dinh" },
        { name: "Giả Tưởng", slug: "gia-tuong" },
        { name: "Lịch Sử", slug: "lich-su" },
        { name: "Kinh Dị", slug: "kinh-di" },
        { name: "Nhạc", slug: "phim-nhac" },
        { name: "Bí Ẩn", slug: "bi-an" },
        { name: "Lãng Mạn", slug: "lang-man" },
        { name: "Khoa Học Viễn Tưởng", slug: "khoa-hoc-vien-tuong" },
        { name: "Gây Cấn", slug: "gay-can" },
        { name: "Chiến Tranh", slug: "chien-tranh" },
        { name: "Tâm Lý", slug: "tam-ly" },
        { name: "Tình Cảm", slug: "tinh-cam" },
        { name: "Cổ Trang", slug: "co-trang" },
        { name: "Miền Tây", slug: "mien-tay" },
        { name: "Phim 18+", slug: "phim-18" }
    ];
    return JSON.stringify(genres);
}

// Hardcoded Countries
function parseCountriesResponse(apiResponseJson) {
    var countries = [
        { name: "Âu Mỹ", value: "au-my" },
        { name: "Anh", value: "anh" },
        { name: "Trung Quốc", value: "trung-quoc" },
        { name: "Indonesia", value: "indonesia" },
        { name: "Việt Nam", value: "viet-nam" },
        { name: "Pháp", value: "phap" },
        { name: "Hồng Kông", value: "hong-kong" },
        { name: "Hàn Quốc", value: "han-quoc" },
        { name: "Nhật Bản", value: "nhat-ban" },
        { name: "Thái Lan", value: "thai-lan" },
        { name: "Đài Loan", value: "dai-loan" },
        { name: "Nga", value: "nga" },
        { name: "Hà Lan", value: "ha-lan" },
        { name: "Philippines", value: "philippines" },
        { name: "Ấn Độ", value: "an-do" },
        { name: "Quốc gia khác", value: "quoc-gia-khac" }
    ];
    return JSON.stringify(countries);
}

// Hardcoded Years
function parseYearsResponse(apiResponseJson) {
    var years = [];
    for (var i = 2026; i >= 2004; i--) {
        years.push({ name: i.toString(), value: i.toString() });
    }
    return JSON.stringify(years);
}

function getImageUrl(path) {
    if (!path) return "";
    if (path.indexOf("http") === 0) return path;
    // Base image URL for NguonC
    return "https://img.phimapi.com/" + path;
}

/* WebView: chặn hook cũ ghi đè parseDetailResponse và ép iframe.
   Plugin tự lo cache + fallback embed nên không cần hook nguoncnew nữa. */
(function () {
    try {
        if (typeof window === "undefined" || typeof document === "undefined" || typeof window.parseDetailResponse !== "function") return;
        Object.defineProperty(window, "parseDetailResponse", {
            value: window.parseDetailResponse,
            configurable: false,
            writable: false
        });
        console.log("[NGUONC] parseDetailResponse locked (direct)");
    } catch (e) {
        console.log("[NGUONC] lock parseDetailResponse fail: " + (e && e.message ? e.message : e));
    }
})();
