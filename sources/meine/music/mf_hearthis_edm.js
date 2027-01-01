"use strict";

var axios = require("axios");

var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

function cleanText(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeHearthisURL(raw) {
  var u = String(raw || "").trim();
  if (!u) return "";
  return u
    .replace(/^http:\/\//i, "https://")
    .replace(/^https:\/\/(?:www\.)?hearthis\.app\//i, "https://hearthis.at/");
}

function pickArtwork(t) {
  var raw =
    (t && (t.artwork_url_retina || t.artwork_url || t.thumb_hires || t.thumb)) ||
    (t && t.user && (t.user.avatar_url || t.user.background_url)) ||
    "";
  return String(raw || "").trim().replace(/^http:\/\//i, "https://");
}

function mapTrack(t, albumFallback) {
  if (!t || !t.stream_url) return null;
  if (t.private == 1 || t.private === true || t.fan_exclusive_play == 1 || t.fan_exclusive_play === true) {
    return null;
  }
  var dur = parseInt(t.duration, 10) || 0;
  if (dur > 0 && dur < 45) return null;
  var streamUrl = normalizeHearthisURL(t.stream_url);
  if (!streamUrl || /preview\.hearthis\.at/i.test(streamUrl)) return null;
  return {
    id: String(t.id || ""),
    title: cleanText(t.title || ""),
    artist: cleanText((t.user && (t.user.username || t.user.permalink)) || "Hearthis DJ"),
    album: cleanText(t.genre || albumFallback || "Hearthis.at 320k"),
    artwork: pickArtwork(t),
    duration: dur,
    _streamUrl: streamUrl,
    _uri: String(t.uri || "").trim().replace(/^http:\/\//i, "https://")
  };
}

function readHeader(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  var lower = name.toLowerCase();
  var keys = Object.keys(headers);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lower) {
      var val = headers[keys[i]];
      return Array.isArray(val) ? String(val[0] || "") : String(val || "");
    }
  }
  return "";
}

function resolveRelativeURL(base, loc) {
  var l = String(loc || "").trim();
  if (!l) return "";
  if (/^https?:\/\//i.test(l)) return normalizeHearthisURL(l);
  if (l.indexOf("//") === 0) return normalizeHearthisURL("https:" + l);
  var m = String(base || "").match(/^(https?:\/\/[^\/]+)/i);
  if (m && l.indexOf("/") === 0) return normalizeHearthisURL(m[1] + l);
  return normalizeHearthisURL(l);
}

async function resolveDirectMP3(startUrl) {
  var cur = normalizeHearthisURL(startUrl);
  if (!cur) return "";
  if (/^https:\/\/stream\d*\.hearthis\.at\/.+\.(?:mp3|m4a|aac|flac)(?:\?|$)/i.test(cur)) {
    return cur;
  }

  for (var hop = 0; hop < 4; hop++) {
    try {
      var res = await axios.head(cur, {
        maxRedirects: 0,
        headers: { "User-Agent": UA },
        validateStatus: function (s) { return s >= 200 && s < 400; },
        timeout: 5500
      });
      var loc = readHeader(res && res.headers, "location");
      if (loc && res.status >= 300 && res.status < 400) {
        var nextUrl = resolveRelativeURL(cur, loc);
        if (!nextUrl || nextUrl === cur) break;
        cur = nextUrl;
        if (/^https:\/\/stream\d*\.hearthis\.at\/.+\.(?:mp3|m4a|aac|flac)(?:\?|$)/i.test(cur)) {
          return cur;
        }
        continue;
      }
      var finalUrl =
        (res && res.request && res.request.res && res.request.res.responseUrl) ||
        cur;
      var ct = readHeader(res && res.headers, "content-type").toLowerCase();
      if (res.status >= 200 && res.status < 300 && (ct.indexOf("audio/") >= 0 || /\.(?:mp3|m4a|aac|flac)(?:\?|$)/i.test(finalUrl))) {
        return normalizeHearthisURL(finalUrl);
      }
      break;
    } catch (err) {
      var errRes = err && err.response;
      var errLoc = readHeader(errRes && errRes.headers, "location");
      if (errLoc && errRes && errRes.status >= 300 && errRes.status < 400) {
        var nextErrUrl = resolveRelativeURL(cur, errLoc);
        if (!nextErrUrl || nextErrUrl === cur) break;
        cur = nextErrUrl;
        if (/^https:\/\/stream\d*\.hearthis\.at\/.+\.(?:mp3|m4a|aac|flac)(?:\?|$)/i.test(cur)) {
          return cur;
        }
        continue;
      }
      break;
    }
  }

  return /\.(?:mp3|m4a|aac|flac)(?:\?|$)/i.test(cur) ? cur : "";
}

async function fetchFreshStreamURL(musicItem) {
  var uri = musicItem && musicItem._uri ? String(musicItem._uri) : "";
  if (!uri || !/^https:\/\/api-v2\.hearthis\.at\//i.test(uri)) return "";
  try {
    var res = await axios.get(uri, {
      headers: { "User-Agent": UA },
      timeout: 6500
    });
    var d = res && res.data;
    if (d && d.stream_url && d.private != 1 && d.fan_exclusive_play != 1) {
      return normalizeHearthisURL(d.stream_url);
    }
  } catch (e) {}
  return "";
}

var FALLBACK_COVER = "https://img.hearthis.at/1/4/7/_/uploads/11040714/image_track/11426929/w500_h500_q70_ptrue_v2_----cropped_1728472746741.jpg";

module.exports = {
  platform: "Hearthis.at 320k (EDM & Remix)",
  author: "Meine Audio Team",
  version: "1.1.0",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    return [
      {
        title: "Hearthis.at 320k Full Sets & Remix",
        data: [
          {
            id: "vinahouse",
            title: "Vinahouse & Vietnam Remix",
            description: "Nonstop, Vinahouse & Remix Việt Nam Full 320kbps MP3",
            coverImg: FALLBACK_COVER
          },
          {
            id: "popular",
            title: "EDM & Club Thịnh Hành",
            description: "Các bản mix & track EDM nghe nhiều nhất trên Hearthis.at",
            coverImg: "https://img.hearthis.at/6/1/3/_/uploads/9708763/image_track/14825127/w500_h500_q70_ptrue_v2_----cropped_1798397223316.jpg"
          },
          {
            id: "lofi_chill",
            title: "Deep House & Chill Mix",
            description: "Deep House, Lo-Fi & Chillout chất lượng 320kbps",
            coverImg: "https://img.hearthis.at/8/2/4/_/uploads/11060421/image_track/14815044/w500_h500_q70_ptrue_v2_m1797715485----cropped_1797715483428.jpg?m=1797715485"
          }
        ]
      }
    ];
  },

  getTopListDetail: async function (topListItem, page) {
    var id = (topListItem && topListItem.id) || "vinahouse";
    var p = Math.max(1, parseInt(page, 10) || 1);
    var url = "https://api-v2.hearthis.at/feed/";
    var params = { type: "popular", page: p, count: 20 };
    if (id === "vinahouse") {
      url = "https://api-v2.hearthis.at/search/";
      params = { t: "vinahouse", page: p, count: 20 };
    } else if (id === "lofi_chill") {
      url = "https://api-v2.hearthis.at/search/";
      params = { t: "chill", page: p, count: 20 };
    }
    var res = await axios.get(url, { params: params, headers: { "User-Agent": UA }, timeout: 8000 });
    var arr = Array.isArray(res.data) ? res.data : [];
    var list = arr.map(function (t) { return mapTrack(t, topListItem && topListItem.title); }).filter(Boolean);
    return { isEnd: arr.length < 15, musicList: list };
  },

  search: async function (query, page, type) {
    if (type && type !== "music") return { isEnd: true, data: [] };
    var q = cleanText(query);
    if (!q) return { isEnd: true, data: [] };
    var p = Math.max(1, parseInt(page, 10) || 1);
    var lowQ = q.toLowerCase();
    var res;
    if (lowQ === "热门" || lowQ === "hot" || lowQ === "trending" || lowQ === "popular") {
      res = await axios.get("https://api-v2.hearthis.at/feed/", {
        params: { type: "popular", page: p, count: 20 },
        headers: { "User-Agent": UA },
        timeout: 8000
      });
    } else {
      res = await axios.get("https://api-v2.hearthis.at/search/", {
        params: { t: q, page: p, count: 20 },
        headers: { "User-Agent": UA },
        timeout: 8000
      });
    }
    var arr = Array.isArray(res.data) ? res.data : [];
    var data = arr.map(function (t) { return mapTrack(t, "Hearthis.at 320k"); }).filter(Boolean);
    return { isEnd: arr.length < 15, data: data };
  },

  getMediaSource: async function (musicItem) {
    if (!musicItem) return null;
    var candidate = normalizeHearthisURL(musicItem._streamUrl || musicItem.url || "");
    var directMp3 = candidate ? await resolveDirectMP3(candidate) : "";

    if (!directMp3 && musicItem._uri) {
      var fresh = await fetchFreshStreamURL(musicItem);
      if (fresh) {
        candidate = fresh;
        directMp3 = await resolveDirectMP3(fresh);
      }
    }

    if (directMp3 && !/preview\.hearthis\.at/i.test(directMp3)) {
      return { url: directMp3, headers: {} };
    }
    if (candidate && !/preview\.hearthis\.at/i.test(candidate)) {
      return { url: candidate, headers: { "User-Agent": UA } };
    }
    return null;
  }
};
