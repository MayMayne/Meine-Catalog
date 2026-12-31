"use strict";
const axios = require("axios");

const WEB_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ANDROID_MUSIC_UA = "com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 14)";
const SIMP_UA = "SimpMusicLyrics/1.0";
const YTM_BASE = "https://music.youtube.com/youtubei/v1";
const SIMP_BASE = "https://api-lyrics.simpmusic.org/v1";
const ok = () => true;

function clean(s) {
  return String(s || "")
    .replace(/\.(mp3|flac|m4a|wav|aac|ogg|opus)$/i, "")
    .replace(/^\d{1,3}\s*[-._)]\s*/, "")
    .replace(/\s*[\(\[](?:official\s*(?:music\s*)?(?:video|mv|audio|lyrics?)|lyrics?\s*video|hd|4k|320\s*kbps|lossless|flac)[^\)\]]*[\)\]]/gi, "")
    .replace(/\s+-\s+topic$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function fmtMs(ms) {
  const sec = Math.max(0, Number(ms) || 0) / 1000;
  const m = Math.floor(sec / 60);
  const s = (sec - m * 60).toFixed(2).padStart(5, "0");
  return `[${String(m).padStart(2, "0")}:${s}]`;
}

function extractVideoIdsAndRows(data) {
  const rows = [];
  const seen = new Set();
  function walk(o, depth) {
    if (!o || typeof o !== "object" || depth > 14 || rows.length >= 10) return;
    if (o.musicResponsiveListItemRenderer) {
      const r = o.musicResponsiveListItemRenderer;
      const raw = JSON.stringify(r);
      const m = /"videoId":"([A-Za-z0-9_-]{11})"/.exec(raw);
      if (m && !seen.has(m[1])) {
        seen.add(m[1]);
        const cols = Array.isArray(r.flexColumns) ? r.flexColumns : [];
        const getText = (idx) => {
          const runs = cols[idx]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
          return Array.isArray(runs) ? runs.map((x) => x.text || "").join("").trim() : "";
        };
        const title = getText(0);
        const sub = getText(1);
        const parts = sub.split(/[•·]/).map((x) => x.trim()).filter(Boolean);
        let artist = "";
        let dur = 0;
        for (const p of parts) {
          const dm = /^(\d{1,2}):(\d{2})$/.exec(p);
          if (dm) dur = Number(dm[1]) * 60 + Number(dm[2]);
          else if (!/^(song|video|views|plays|episode)/i.test(p) && !artist) artist = p;
        }
        if (title) {
          rows.push({
            id: "ytm_" + m[1],
            videoId: m[1],
            title,
            artist,
            duration: dur
          });
        }
      }
      return;
    }
    if (Array.isArray(o)) {
      for (const el of o) walk(el, depth + 1);
    } else {
      for (const k of Object.keys(o)) walk(o[k], depth + 1);
    }
  }
  walk(data, 0);
  return rows;
}

function extractTimedLyrics(node) {
  let found = null;
  function walk(o, depth) {
    if (found || !o || typeof o !== "object" || depth > 16) return;
    if (Array.isArray(o.timedLyricsData) && o.timedLyricsData.length > 0) {
      found = { lines: o.timedLyricsData, source: String(o.sourceMessage || "") };
      return;
    }
    if (Array.isArray(o)) {
      for (const el of o) walk(el, depth + 1);
    } else {
      for (const k of Object.keys(o)) walk(o[k], depth + 1);
    }
  }
  walk(node, 0);
  return found;
}

async function searchYTM(query) {
  const q = clean(query);
  if (!q) return [];
  try {
    const r = await axios.post(
      `${YTM_BASE}/search?prettyPrint=false`,
      {
        context: { client: { clientName: "WEB_REMIX", clientVersion: "1.20250101.01.00", hl: "vi", gl: "VN" } },
        query: q
      },
      { headers: { "Content-Type": "application/json", Origin: "https://music.youtube.com", "User-Agent": WEB_UA }, timeout: 6000, validateStatus: ok }
    );
    if (r.status !== 200 || !r.data) return [];
    return extractVideoIdsAndRows(r.data);
  } catch {
    return [];
  }
}

async function fetchSyncedByVideoIdFromSimpMusic(videoId) {
  if (!videoId) return null;
  try {
    const r = await axios.get(`${SIMP_BASE}/${encodeURIComponent(videoId)}`, {
      headers: { "User-Agent": SIMP_UA, Accept: "application/json" },
      timeout: 6000,
      validateStatus: ok
    });
    if (r.status !== 200 || !r.data) return null;
    const j = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
    const arr = Array.isArray(j?.data) ? j.data : (j?.data ? [j.data] : []);
    for (const k of ["richSyncLyrics", "syncedLyrics"]) {
      const hit = arr.find((x) => x && typeof x[k] === "string" && x[k].includes("[") && x[k].trim().length > 20);
      if (hit) return { rawLrc: hit[k].trim(), source: "SimpMusic (by YouTube videoId)" };
    }
  } catch {}
  return null;
}

async function fetchNativeYTMTimedLyrics(videoId) {
  if (!videoId) return null;
  try {
    const nxt = await axios.post(
      `${YTM_BASE}/next?prettyPrint=false`,
      {
        context: { client: { clientName: "ANDROID_MUSIC", clientVersion: "7.27.52", hl: "vi", gl: "VN" } },
        videoId
      },
      { headers: { "Content-Type": "application/json", "User-Agent": ANDROID_MUSIC_UA }, timeout: 5500, validateStatus: ok }
    );
    if (nxt.status !== 200 || !nxt.data) return null;
    const m = /"browseId"\s*:\s*"(MPLYt_[^"]+)"/.exec(JSON.stringify(nxt.data));
    if (!m) return null;

    const br = await axios.post(
      `${YTM_BASE}/browse?prettyPrint=false`,
      {
        context: { client: { clientName: "ANDROID_MUSIC", clientVersion: "7.27.52", hl: "vi", gl: "VN" } },
        browseId: m[1]
      },
      { headers: { "Content-Type": "application/json", "User-Agent": ANDROID_MUSIC_UA }, timeout: 6000, validateStatus: ok }
    );
    if (br.status !== 200 || !br.data) return null;

    const timed = extractTimedLyrics(br.data);
    if (timed && timed.lines.length > 0) {
      const hasCue = timed.lines.some((l) => l && l.cueRange && Number(l.cueRange.startTimeMilliseconds) > 0);
      if (hasCue) {
        const lrc = timed.lines
          .filter((l) => l && l.lyricLine != null)
          .map((l) => `${fmtMs(Number(l.cueRange?.startTimeMilliseconds || 0))}${String(l.lyricLine || "").trim()}`)
          .join("\n")
          .trim();
        if (lrc) return { rawLrc: lrc, source: timed.source || "YouTube Music (cueRange)" };
      }
    }
  } catch {}
  return null;
}

async function fetchLyricsForVideoId(videoId) {
  if (!videoId) return null;
  // 1) Primary synced word-by-word/line-by-line lookup indexed directly by YouTube Music `videoId`
  const simp = await fetchSyncedByVideoIdFromSimpMusic(videoId);
  if (simp && simp.rawLrc) return simp;
  // 2) Secondary native YouTube Music InnerTube `cueRange` timestamps (when Google provides them)
  return await fetchNativeYTMTimedLyrics(videoId);
}

async function search(query, page) {
  if (page && page > 1) return { isEnd: true, data: [] };
  const rows = await searchYTM(query);
  return { isEnd: true, data: rows.slice(0, 8) };
}

async function getLyric(item) {
  if (!item) return { rawLrc: "" };
  let vid = String(item.videoId || "").trim();
  if (!vid && String(item.id || "").startsWith("ytm_")) vid = String(item.id).slice(4);
  if (!vid && item.url) {
    const um = /[?&]v=([A-Za-z0-9_-]{11})/.exec(String(item.url));
    if (um) vid = um[1];
  }
  if (vid) {
    const res = await fetchLyricsForVideoId(vid);
    if (res && res.rawLrc) return { rawLrc: res.rawLrc };
  }
  const q = clean(`${item.title || item.name || ""} ${item.artist || item.singer || ""}`);
  if (!q) return { rawLrc: "" };
  const rows = await searchYTM(q);
  for (const r of rows.slice(0, 4)) {
    const res = await fetchLyricsForVideoId(r.videoId);
    if (res && res.rawLrc) return { rawLrc: res.rawLrc };
  }
  return { rawLrc: "" };
}

module.exports = {
  platform: "YouTube Music Synced Lyrics (ELRC)",
  version: "1.1.0",
  author: "Meine",
  srcUrl: "https://cdn.jsdelivr.net/gh/MayMayne/Meine-Catalog@main/sources/meine/music/mf_lrc_ytmusic.js",
  supportedSearchType: ["music", "lyric"],
  search,
  getLyric
};
