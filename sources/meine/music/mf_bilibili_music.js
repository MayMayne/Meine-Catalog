"use strict";

var axios = require("axios");

var DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function cleanText(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function fixPic(u) {
  var s = String(u || "").trim();
  if (!s) return "";
  if (s.indexOf("//") === 0) s = "https:" + s;
  else if (s.indexOf("http://") === 0) s = s.replace("http://", "https://");
  return s;
}

function parseDurStr(s) {
  var parts = String(s || "").split(":");
  if (parts.length === 2) return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
  if (parts.length === 3) return (parseInt(parts[0], 10) || 0) * 3600 + (parseInt(parts[1], 10) || 0) * 60 + (parseInt(parts[2], 10) || 0);
  return 0;
}

function getBiliAuthStatus() {
  try {
    if (typeof __meineMusicAuthStatus === "function") {
      var st = __meineMusicAuthStatus("mf_bilibili_music");
      if (st && typeof st === "object") return st;
    }
  } catch (e) {}
  return { signedIn: false, userId: "" };
}

function isBiliAuthSignedIn() {
  return !!getBiliAuthStatus().signedIn;
}

function biliHeaders() {
  var hdrs = {
    "User-Agent": DESKTOP_UA,
    "Referer": "https://www.bilibili.com/"
  };
  // Only supply anonymous fallback buvid3 when NOT signed in so authenticated SESSDATA/bili_jct cookies are never clobbered
  if (!isBiliAuthSignedIn()) {
    hdrs["Cookie"] = "buvid3=meine-bili-music-v1";
  }
  return hdrs;
}

async function searchBili(keyword, page) {
  var res = await axios.get("https://api.bilibili.com/x/web-interface/search/type", {
    params: { search_type: "video", keyword: keyword, page: page || 1, page_size: 25 },
    headers: biliHeaders(),
    timeout: 7500
  });
  var list = (res.data && res.data.data && Array.isArray(res.data.data.result)) ? res.data.data.result : [];
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var v = list[i];
    if (!v || !v.bvid) continue;
    var dur = parseDurStr(v.duration);
    if (dur > 0 && dur < 45) continue;
    out.push({
      id: String(v.bvid),
      bvid: String(v.bvid),
      title: cleanText(v.title),
      artist: cleanText(v.author || "Bilibili"),
      album: cleanText(v.typename || "Bilibili Audio"),
      artwork: fixPic(v.pic),
      duration: dur
    });
  }
  return out;
}

async function fetchBiliForYou(mode) {
  var out = [];
  try {
    if (mode === "bili_foryou_rcmd") {
      var r = null;
      try {
        r = await axios.get("https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd", {
          params: { ps: 30, fresh_idx: 1, feed_version: "V8" },
          headers: biliHeaders(),
          timeout: 7500
        });
      } catch (e1) {}
      var items = (r && r.data && r.data.data && Array.isArray(r.data.data.item)) ? r.data.data.item : [];
      if (!items.length) {
        var r2 = await axios.get("https://api.bilibili.com/x/web-interface/index/top/feed/rcmd", {
          params: { ps: 30 },
          headers: biliHeaders(),
          timeout: 7500
        });
        items = (r2.data && r2.data.data && Array.isArray(r2.data.data.item)) ? r2.data.data.item : [];
      }
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || !it.bvid) continue;
        var dur = Number(it.duration || 0);
        if (dur > 0 && dur < 45) continue;
        out.push({
          id: String(it.bvid),
          bvid: String(it.bvid),
          title: cleanText(it.title),
          artist: cleanText((it.owner && it.owner.name) || "Bilibili"),
          album: "Bilibili · Đề xuất cá nhân",
          artwork: fixPic(it.pic),
          duration: dur
        });
      }
      return out;
    }

    if (mode === "bili_foryou_fav") {
      var mid = String(getBiliAuthStatus().userId || "").trim();
      if (!mid) {
        var navRes = await axios.get("https://api.bilibili.com/x/web-interface/nav", {
          headers: biliHeaders(),
          timeout: 6500
        });
        mid = String((navRes.data && navRes.data.data && navRes.data.data.mid) || "").trim();
      }
      if (!mid) return [];
      var fRes = await axios.get("https://api.bilibili.com/x/v3/fav/folder/created/list-all", {
        params: { up_mid: mid },
        headers: biliHeaders(),
        timeout: 6500
      });
      var folders = (fRes.data && fRes.data.data && Array.isArray(fRes.data.data.list)) ? fRes.data.data.list : [];
      if (!folders.length) return [];
      var pickedFolder = folders[0];
      for (var fi = 0; fi < folders.length; fi++) {
        if (/(music|nhạc|音乐|歌|ost)/i.test(String(folders[fi].title || ""))) {
          pickedFolder = folders[fi];
          break;
        }
      }
      var resList = await axios.get("https://api.bilibili.com/x/v3/fav/resource/list", {
        params: { media_id: pickedFolder.id, pn: 1, ps: 30, platform: "web" },
        headers: biliHeaders(),
        timeout: 7500
      });
      var medias = (resList.data && resList.data.data && Array.isArray(resList.data.data.medias)) ? resList.data.data.medias : [];
      for (var mi = 0; mi < medias.length; mi++) {
        var m = medias[mi];
        var bvid = String((m && (m.bvid || m.bv_id)) || "");
        if (!bvid) continue;
        var mDur = Number((m && m.duration) || 0);
        if (mDur > 0 && mDur < 45) continue;
        out.push({
          id: bvid,
          bvid: bvid,
          title: cleanText(m.title),
          artist: cleanText((m.upper && m.upper.name) || "Bilibili"),
          album: cleanText(pickedFolder.title || "Bilibili Favorites"),
          artwork: fixPic(m.cover),
          duration: mDur
        });
      }
      return out;
    }
  } catch (e) {}
  return out;
}

module.exports = {
  platform: "Bilibili Audio (OST & Cover)",
  author: "Meine Audio Team",
  version: "1.1.0",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    var groups = [];
    if (isBiliAuthSignedIn()) {
      groups.push({
        title: "Đề xuất cho bạn",
        data: [
          { id: "bili_foryou_rcmd", title: "Đề xuất cá nhân Bilibili", description: "Gợi ý âm nhạc & video cá nhân hóa từ tài khoản Bilibili của bạn", coverImg: "https://i0.hdslb.com/bfs/archive/bili_music_vpop.jpg" },
          { id: "bili_foryou_fav", title: "Bộ sưu tập yêu thích (Favorites)", description: "Các bản nhạc & video đã lưu trong thư mục Yêu thích Bilibili", coverImg: "https://i0.hdslb.com/bfs/archive/bili_music_anime.jpg" }
        ]
      });
    }

    groups.push({
      title: "Bilibili Audio Full M4A",
      data: [
        { id: "vpop_mv", title: "V-Pop & Nhạc Việt Full MV Audio", description: "Âm thanh Full M4A từ các bản nhạc Việt & Cover chất lượng cao", coverImg: "https://i0.hdslb.com/bfs/archive/bili_music_vpop.jpg" },
        { id: "anime_ost", title: "Anime OST & J-Pop Hi-Res", description: "Nhạc phim Anime, OP/ED & J-Pop đầy đủ không cắt ghép", coverImg: "https://i0.hdslb.com/bfs/archive/bili_music_anime.jpg" },
        { id: "cpop_hot", title: "Nhạc Hoa (C-Pop) & Cổ Phong", description: "Nhạc Hoa, OST phim Trung Quốc & Cổ Phong Full M4A", coverImg: "https://i0.hdslb.com/bfs/archive/bili_music_cpop.jpg" },
        { id: "lofi_piano", title: "Piano, Lofi & Study Chill", description: "Nhạc không lời, Piano & Lofi thư giãn chất lượng cao", coverImg: "https://i0.hdslb.com/bfs/archive/bili_music_lofi.jpg" }
      ]
    });
    return groups;
  },

  getTopListDetail: async function (topListItem) {
    var id = (topListItem && topListItem.id) || "vpop_mv";
    if (id.indexOf("bili_foryou_") === 0 && isBiliAuthSignedIn()) {
      var personal = await fetchBiliForYou(id);
      if (personal.length) {
        return { isEnd: true, musicList: personal };
      }
    }
    var qMap = {
      vpop_mv: "V-Pop 越南歌曲 MV",
      anime_ost: "Anime OST OP ED Full Hi-Res",
      cpop_hot: "华语流行 热歌 MV",
      lofi_piano: "Lofi Piano Chill Music"
    };
    var list = await searchBili(qMap[id] || qMap.vpop_mv, 1);
    return { isEnd: true, musicList: list };
  },

  search: async function (query, page, type) {
    if (type && type !== "music") return { isEnd: true, data: [] };
    var q = cleanText(query);
    if (!q) return { isEnd: true, data: [] };
    var list = await searchBili(q, Number(page || 1));
    return { isEnd: list.length < 15, data: list };
  },

  getMediaSource: async function (musicItem) {
    if (!musicItem) return null;
    var bvid = String(musicItem.bvid || musicItem.id || "");
    if (!bvid) return null;
    var vr = await axios.get("https://api.bilibili.com/x/web-interface/view", {
      params: { bvid: bvid },
      headers: { "User-Agent": DESKTOP_UA, "Referer": "https://www.bilibili.com/" },
      timeout: 6500
    });
    var cid = vr.data && vr.data.data && vr.data.data.cid;
    if (!cid) return null;
    var pr = await axios.get("https://api.bilibili.com/x/player/playurl", {
      params: { bvid: bvid, cid: cid, fnval: 16, fnver: 0, fourk: 0 },
      headers: { "User-Agent": DESKTOP_UA, "Referer": "https://www.bilibili.com/" },
      timeout: 6500
    });
    var audios = pr.data && pr.data.data && pr.data.data.dash && Array.isArray(pr.data.data.dash.audio) ? pr.data.data.dash.audio : [];
    if (!audios.length) return null;
    audios.sort(function (a, b) { return (b.bandwidth || 0) - (a.bandwidth || 0); });
    var url = audios[0].baseUrl || audios[0].base_url;
    if (!url || String(url).indexOf("http") !== 0) return null;
    return {
      url: String(url),
      headers: {
        "Referer": "https://www.bilibili.com/",
        "User-Agent": DESKTOP_UA
      }
    };
  }
};
