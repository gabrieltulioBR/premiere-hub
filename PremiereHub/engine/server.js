// Premiere Hub Engine 2.8 (v1.1.1) - Background Worker + Auto-Zoom + Auto-Chapters + Auto-Updater (127.0.0.1:47821)
var http = require("http");
var url = require("url");
var fs = require("fs");
var path = require("path");
var os = require("os");
var cp = require("child_process");
var crypto = require("crypto");

var access = require("./local-access");
var waveform = require("./waveform");
var TaskScheduler = require("./task-scheduler");
var AudioAnalysisCache = require("./audio-analysis-cache");
var resourceProfiles = require("./resource-profiles");
var autoZoomPlanner = require("./autozoom-planner");
var leadingSilenceMs = require("./whisper-offset").leadingSilenceMs;
var releaseMetadata = require("./release-metadata");
var updateDownload = require("./update-download");
var readJsonBody = access.readJsonBody;
var PORT = Number(process.env.PREMIERE_HUB_PORT || 47821);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) throw new Error("Porta da Engine invalida.");
var EXT_DIR = path.resolve(__dirname, "..");
var BIN_DIR = path.join(EXT_DIR, "bin");
var DATA_DIR = process.env.PREMIERE_HUB_DATA_DIR || path.join(os.homedir(), ".premiere-hub");
var TEMP_DIR = path.join(DATA_DIR, "scratch");
var THUMB_DIR = path.join(DATA_DIR, "thumbs");
var LIB_FILE = path.join(DATA_DIR, "library.json");
var INDEX_FILE = path.join(DATA_DIR, "index-cache-v2.json");
var UPDATE_STATUS_FILE = path.join(DATA_DIR, "update-status.json");
var AUDIO_CACHE_DIR = path.join(DATA_DIR, "audio-analysis-cache");
var PERFORMANCE_PROFILE_FILE = path.join(DATA_DIR, "performance-profile.json");

try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
try { fs.mkdirSync(THUMB_DIR, { recursive: true }); } catch (e) {}
fs.mkdirSync(TEMP_DIR, { recursive: true });
var manifest = require("../version.json");
var token = access.loadToken(path.join(DATA_DIR, "engine-token"));
var selectedPerformanceProfile = "equilibrado";
try {
  var profileFile = JSON.parse(fs.readFileSync(PERFORMANCE_PROFILE_FILE, "utf8"));
  selectedPerformanceProfile = resourceProfiles.normalize(profileFile && profileFile.profile);
} catch (e) {}
var engineProfile = resourceProfiles.resolve(selectedPerformanceProfile, (os.cpus() || []).length || 4, os.totalmem());
var audioAnalysisCache = new AudioAnalysisCache(AUDIO_CACHE_DIR, Number(process.env.PREMIERE_HUB_AUDIO_CACHE_BYTES) || engineProfile.cacheBytes);

var MEDIA_EXT = {
  video: [".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v", ".mpg", ".mpeg"],
  audio: [".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".aiff"],
  image: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".psd", ".svg"]
};

function getFileKind(name) {
  var ext = path.extname(name).toLowerCase();
  for (var k in MEDIA_EXT) {
    if (MEDIA_EXT[k].indexOf(ext) !== -1) return k;
  }
  return null;
}

function normalizeSearch(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

// ---- AUTO-SHUTDOWN QUANDO O PREMIERE FECHAR ----
var startedAt = Date.now();
var sawPremiereOnce = false;
function checkPremiereAlive() {
  if (process.platform !== "win32") return;
  cp.execFile("tasklist", ["/FI", "IMAGENAME eq Adobe Premiere Pro.exe", "/NH"], { windowsHide: true }, function (err, stdout) {
    if (err) return;
    var running = (stdout || "").toLowerCase().indexOf("adobe premiere pro.exe") !== -1;
    if (running) {
      sawPremiereOnce = true;
    } else if (sawPremiereOnce || (Date.now() - startedAt > 45000)) {
      stopEngine();
    }
  });
}
if (process.argv.indexOf("--watch-premiere") !== -1) setInterval(checkPremiereAlive, 4000);

// ---- BINARY DETECTION + CUDA CHECK ----
function findBinary(name) {
  var isWin = process.platform === "win32";
  var exe = isWin ? name + ".exe" : name;
  var localPath = path.join(BIN_DIR, exe);
  if (fs.existsSync(localPath)) return { path: localPath, source: "bin/" };

  var candidates = [];
  if (isWin) {
    var localApp = process.env.LOCALAPPDATA || "";
    var userProf = process.env.USERPROFILE || "";
    candidates.push(path.join(localApp, "Microsoft", "WinGet", "Links", exe));
    candidates.push(path.join(userProf, ".deno", "bin", exe));
    candidates.push(path.join(localApp, "Programs", "nodejs", exe));
    candidates.push("C:\\Program Files\\nodejs\\" + exe);
    candidates.push("C:\\ffmpeg\\bin\\" + exe);
  }
  for (var i = 0; i < candidates.length; i++) {
    if (candidates[i] && fs.existsSync(candidates[i])) return { path: candidates[i], source: "WinGet/Sys" };
  }
  try {
    var out = cp.execFileSync(isWin ? "where" : "which", [name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    var first = out.trim().split(/\r?\n/)[0];
    if (first && fs.existsSync(first)) return { path: first, source: "PATH" };
  } catch (e) {}
  return null;
}

function findWhisperModel() {
  try {
    var list = fs.readdirSync(BIN_DIR);
    for (var i = 0; i < list.length; i++) {
      if (list[i].endsWith(".bin") && list[i].indexOf("ggml") === 0) return path.join(BIN_DIR, list[i]);
    }
  } catch (e) {}
  return null;
}

function hasCudaWhisper() {
  return fs.existsSync(path.join(BIN_DIR, "ggml-cuda.dll")) || fs.existsSync(path.join(BIN_DIR, "cublas64_12.dll"));
}

// ---- GLOBAL PACK INDEX ----
var globalIndex = [];
var isIndexing = false;

function loadIndexFromDisk() {
  try {
    if (fs.existsSync(INDEX_FILE)) {
      var parsed = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
      if (Array.isArray(parsed)) globalIndex = parsed;
    }
  } catch (e) {}
}

function rebuildGlobalIndex() {
  if (isIndexing) return;
  isIndexing = true;
  try {
    if (!fs.existsSync(LIB_FILE)) { globalIndex = []; isIndexing = false; return; }
    var lib = JSON.parse(fs.readFileSync(LIB_FILE, "utf8"));
    var packs = Array.isArray(lib.packs) ? lib.packs : [];
    var items = [];
    var MAX_ITEMS = 25000;

    function walk(dir, pack, depth) {
      if (depth > 8 || items.length >= MAX_ITEMS) return;
      var entries = [];
      try { entries = fs.readdirSync(dir); } catch (e) { return; }
      for (var i = 0; i < entries.length; i++) {
        if (items.length >= MAX_ITEMS) break;
        var name = entries[i];
        if (name.charAt(0) === ".") continue;
        var full = path.join(dir, name);
        var rel = path.relative(pack.path, full);
        try {
          var st = fs.statSync(full);
          if (st.isDirectory()) {
            items.push({
              name: name,
              searchKey: normalizeSearch(name + " " + rel + " " + pack.name),
              path: full,
              relPath: rel,
              kind: "folder",
              packName: pack.name,
              packPath: pack.path
            });
            walk(full, pack, depth + 1);
          } else {
            var kind = getFileKind(name);
            if (kind) {
              items.push({
                name: name,
                searchKey: normalizeSearch(name + " " + rel + " " + pack.name),
                path: full,
                relPath: rel,
                kind: kind,
                packName: pack.name,
                packPath: pack.path
              });
            }
          }
        } catch (e) {}
      }
    }

    packs.forEach(function (p) {
      if (p && p.path && fs.existsSync(p.path)) {
        items.push({
          name: p.name || path.basename(p.path),
          searchKey: normalizeSearch(p.name || path.basename(p.path)),
          path: p.path,
          relPath: "",
          kind: "folder",
          packName: p.name || path.basename(p.path),
          packPath: p.path,
          isPackRoot: true
        });
        walk(p.path, p, 0);
      }
    });
    globalIndex = items;
    try { fs.writeFileSync(INDEX_FILE, JSON.stringify(globalIndex), "utf8"); } catch (e) {}
  } catch (e) {}
  isIndexing = false;
}

loadIndexFromDisk();
setTimeout(rebuildGlobalIndex, 500);

// ---- VIDEO THUMBNAIL CACHE ----
var thumbInFlight = {};
function getOrCreateThumb(videoPath) {
  return new Promise(function (resolve, reject) {
    if (!localMedia(videoPath) || getFileKind(videoPath) !== "video") return reject(new Error("Arquivo ausente"));
    var hash = crypto.createHash("md5").update(videoPath + ":" + fs.statSync(videoPath).mtimeMs).digest("hex");
    var thumbPath = path.join(THUMB_DIR, hash + ".jpg");
    if (fs.existsSync(thumbPath)) return resolve(thumbPath);
    if (thumbInFlight[hash]) return thumbInFlight[hash].then(resolve, reject);

    if (Object.keys(thumbInFlight).length >= 4) return reject(new Error("Fila de miniaturas ocupada."));
    var ffmpeg = findBinary("ffmpeg");
    if (!ffmpeg) return reject(new Error("ffmpeg ausente"));

    var p = new Promise(function (res2, rej2) {
      execMedia(ffmpeg.path, [
        "-nostdin", "-y", "-ss", "00:00:00.5", "-protocol_whitelist", "file", "-i", videoPath,
        "-frames:v", "1", "-vf", "scale=240:-1", "-q:v", "6", thumbPath
      ], { windowsHide: true, timeout: 8000 }, function (err) {
        if (!err && fs.existsSync(thumbPath)) return res2(thumbPath);
        execMedia(ffmpeg.path, [
          "-nostdin", "-y", "-protocol_whitelist", "file", "-i", videoPath, "-frames:v", "1", "-vf", "scale=240:-1", "-q:v", "6", thumbPath
        ], { windowsHide: true, timeout: 8000 }, function (err2) {
          if (!err2 && fs.existsSync(thumbPath)) res2(thumbPath);
          else rej2(new Error("Falha thumb"));
        });
      });
    });
    thumbInFlight[hash] = p;
    p.finally(function () { delete thumbInFlight[hash]; }).then(resolve, reject);
  });
}

// ---- CAPTION STYLES ----
var CAPTION_STYLES = {
  hormozi: {
    name: "Hormozi Pop",
    font: "Arial Black",
    sizePct: 0.078,
    primary: "&H00FFFFFF",
    highlight: "&H0005CBFF",
    outlineColor: "&H00000000",
    backColor: "&H88000000",
    outline: 5,
    shadow: 3,
    borderStyle: 1,
    uppercase: true,
    anim: "pop_word",
    marginVPct: 0.14
  },
  karaoke: {
    name: "Karaoke Neon",
    font: "Arial Black",
    sizePct: 0.074,
    primary: "&H00FFFFFF",
    highlight: "&H0005CBFF",
    outlineColor: "&H00120800",
    backColor: "&H66000000",
    outline: 4,
    shadow: 2,
    borderStyle: 1,
    uppercase: false,
    anim: "karaoke",
    marginVPct: 0.14
  },
  popup: {
    name: "Pop-Up Punch",
    font: "Impact",
    sizePct: 0.082,
    primary: "&H00FFFFFF",
    highlight: "&H0000E5FF",
    outlineColor: "&H00000000",
    backColor: "&H80000000",
    outline: 5,
    shadow: 4,
    borderStyle: 1,
    uppercase: true,
    anim: "bounce",
    marginVPct: 0.15
  },
  boxed: {
    name: "Boxed CapCut",
    font: "Arial",
    sizePct: 0.066,
    primary: "&H00FFFFFF",
    highlight: "&H0005CBFF",
    outlineColor: "&H30000000",
    backColor: "&HC8000000",
    outline: 10,
    shadow: 0,
    borderStyle: 3,
    uppercase: false,
    anim: "pop_word",
    marginVPct: 0.13
  },
  mrbeast: {
    name: "Impacto Gamer",
    font: "Impact",
    sizePct: 0.086,
    primary: "&H0005CBFF",
    highlight: "&H00FFFFFF",
    outlineColor: "&H00000000",
    backColor: "&HB0000000",
    outline: 6,
    shadow: 5,
    borderStyle: 1,
    uppercase: true,
    anim: "bounce",
    marginVPct: 0.15
  },
  cyber: {
    name: "Cyber Glow",
    font: "Arial Black",
    sizePct: 0.074,
    primary: "&H00FFFF66",
    highlight: "&H00FF66FF",
    outlineColor: "&H00AA0088",
    backColor: "&H66000000",
    outline: 4,
    shadow: 0,
    borderStyle: 1,
    uppercase: true,
    anim: "glow",
    marginVPct: 0.14
  },
  minimal: {
    name: "Minimalista Clean",
    font: "Segoe UI",
    sizePct: 0.060,
    primary: "&H00FFFFFF",
    highlight: "&H00FFFFFF",
    outlineColor: "&H99000000",
    backColor: "&H60000000",
    outline: 2.5,
    shadow: 2,
    borderStyle: 1,
    uppercase: false,
    anim: "fade",
    marginVPct: 0.10
  }
};

function fmtAssTime(sec) {
  if (sec < 0) sec = 0;
  var h = Math.floor(sec / 3600);
  var m = Math.floor((sec % 3600) / 60);
  var s = Math.floor(sec % 60);
  var cs = Math.floor((sec - Math.floor(sec)) * 100);
  return h + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") + "." + String(cs).padStart(2, "0");
}

function fmtSrtTime(sec) {
  if (sec < 0) sec = 0;
  var h = Math.floor(sec / 3600);
  var m = Math.floor((sec % 3600) / 60);
  var s = Math.floor(sec % 60);
  var ms = Math.floor((sec - Math.floor(sec)) * 1000);
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") + "," + String(ms).padStart(3, "0");
}

function escapeAssText(txt) {
  return String(txt || "").replace(/\\/g, "\\\\").replace(/\{/g, "(").replace(/\}/g, ")").replace(/\r?\n/g, "\\N");
}

function parseWhisperWords(jsonPath, srtPath) {
  var words = [];
  try {
    if (fs.existsSync(jsonPath)) {
      var data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
      var segs = data.transcription || [];
      segs.forEach(function (seg) {
        if (Array.isArray(seg.tokens) && seg.tokens.length > 0) {
          var curWord = null;
          seg.tokens.forEach(function (tk) {
            var raw = String(tk.text || "");
            if (!raw || raw.indexOf("[_") === 0) return;
            var t0 = (tk.offsets && typeof tk.offsets.from === "number") ? tk.offsets.from / 1000 : 0;
            var t1 = (tk.offsets && typeof tk.offsets.to === "number") ? tk.offsets.to / 1000 : t0 + 0.2;
            var startsSpace = /^\s/.test(raw);
            var clean = raw.trim();
            if (!clean) return;
            if (!curWord || startsSpace) {
              if (curWord) words.push(curWord);
              curWord = { text: clean, start: t0, end: Math.max(t1, t0 + 0.08) };
            } else {
              curWord.text += clean;
              curWord.end = Math.max(curWord.end, t1);
            }
          });
          if (curWord) words.push(curWord);
        } else if (seg.text && seg.offsets) {
          var s0 = seg.offsets.from / 1000, s1 = seg.offsets.to / 1000;
          var parts = seg.text.trim().split(/\s+/).filter(Boolean);
          var step = (s1 - s0) / Math.max(1, parts.length);
          parts.forEach(function (w, idx) {
            words.push({ text: w, start: s0 + idx * step, end: s0 + (idx + 1) * step });
          });
        }
      });
    }
  } catch (e) {}

  if (words.length === 0 && fs.existsSync(srtPath)) {
    var srt = fs.readFileSync(srtPath, "utf8");
    var blocks = srt.split(/\r?\n\r?\n/);
    function parseSrtT(str) {
      var m = str.match(/(\d+):(\d+):(\d+)[,.](\d+)/);
      if (!m) return 0;
      return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + parseInt(m[4], 10) / 1000;
    }
    blocks.forEach(function (blk) {
      var lines = blk.trim().split(/\r?\n/);
      if (lines.length < 3) return;
      var tm = lines[1].split("-->");
      if (tm.length !== 2) return;
      var s0 = parseSrtT(tm[0]), s1 = parseSrtT(tm[1]);
      var txt = lines.slice(2).join(" ").trim();
      var parts = txt.split(/\s+/).filter(Boolean);
      var step = Math.max(0.05, (s1 - s0) / Math.max(1, parts.length));
      parts.forEach(function (w, idx) {
        words.push({ text: w, start: s0 + idx * step, end: s0 + (idx + 1) * step });
      });
    });
  }
  return words;
}

function groupWordsForMode(words, mode) {
  var maxChars = mode === "shorts" ? 16 : 38;
  var maxWords = mode === "shorts" ? 3 : 8;
  var groups = [];
  var cur = [];
  var curLen = 0;

  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    var gap = cur.length > 0 ? (w.start - cur[cur.length - 1].end) : 0;
    var endsSentence = cur.length > 0 && /[.!?]$/.test(cur[cur.length - 1].text);
    if (cur.length > 0 && (cur.length >= maxWords || curLen + w.text.length + 1 > maxChars || gap > 0.55 || endsSentence)) {
      groups.push(cur);
      cur = [];
      curLen = 0;
    }
    cur.push(w);
    curLen += w.text.length + 1;
  }
  if (cur.length > 0) groups.push(cur);
  return groups;
}

function groupsToEditableSegments(groups) {
  return groups.map(function (grp) {
    return {
      start: grp[0].start,
      end: grp[grp.length - 1].end,
      text: grp.map(function (w) { return w.text; }).join(" ")
    };
  });
}

function segmentsToWords(segments) {
  var words = [];
  (segments || []).forEach(function (seg) {
    var parts = String(seg.text || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return;
    var s0 = Number(seg.start) || 0;
    var s1 = Math.max(s0 + 0.15, Number(seg.end) || (s0 + 0.5));
    var step = (s1 - s0) / parts.length;
    parts.forEach(function (w, idx) {
      words.push({ text: w, start: s0 + idx * step, end: s0 + (idx + 1) * step });
    });
  });
  return words;
}

function writeSrtFromSegments(segments, srtPath) {
  var out = [];
  (segments || []).forEach(function (seg, idx) {
    var txt = String(seg.text || "").trim();
    if (!txt) return;
    out.push(String(idx + 1));
    out.push(fmtSrtTime(seg.start) + " --> " + fmtSrtTime(Math.max(seg.end, seg.start + 0.15)));
    out.push(txt);
    out.push("");
  });
  fs.writeFileSync(srtPath, out.join("\r\n"), "utf8");
}

function buildAssFromGroups(groups, styleId, customPreset, width, height, assPath) {
  var st = CAPTION_STYLES[styleId] || CAPTION_STYLES.hormozi;
  if (customPreset && typeof customPreset === "object") {
    st = Object.assign({}, st, customPreset);
  }
  var baseDim = Math.min(width, height);
  var fontSize = Math.max(32, Math.round(baseDim * (st.sizePct || 0.075)));
  var marginV = Math.max(40, Math.round(height * (st.marginVPct || 0.14)));

  var header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: " + width,
    "PlayResY: " + height,
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Default," + st.font + "," + fontSize + "," + st.primary + "," + st.highlight + "," + st.outlineColor + "," + st.backColor + ",-1,0,0,0,100,100,0,0," + st.borderStyle + "," + st.outline + "," + st.shadow + ",2,40,40," + marginV + ",1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
  ];

  var events = [];
  var lastEnd = 2;
  groups.forEach(function (grp) {
    if (!grp.length) return;
    var gStart = grp[0].start;
    var gEnd = grp[grp.length - 1].end;
    if (gEnd <= gStart) gEnd = gStart + 0.25;
    if (gEnd > lastEnd) lastEnd = gEnd;

    if (st.anim === "pop_word") {
      for (var wi = 0; wi < grp.length; wi++) {
        var wStart = grp[wi].start;
        var wEnd = (wi + 1 < grp.length) ? Math.max(grp[wi].end, grp[wi + 1].start) : gEnd;
        if (wEnd <= wStart) wEnd = wStart + 0.12;
        var lineText = grp.map(function (item, idx) {
          var t = escapeAssText(st.uppercase ? item.text.toUpperCase() : item.text);
          if (idx === wi) {
            return "{\\c" + st.highlight + "\\fscx114\\fscy114\\t(0,90,\\fscx104\\fscy104)}" + t + "{\\r}";
          }
          return t;
        }).join(" ");
        events.push("Dialogue: 0," + fmtAssTime(wStart) + "," + fmtAssTime(wEnd) + ",Default,,0,0,0,," + lineText);
      }
    } else if (st.anim === "karaoke") {
      var kLine = "{\\fscx92\\fscy92\\t(0,80,\\fscx100\\fscy100)}";
      grp.forEach(function (item, idx) {
        var durCs = Math.max(5, Math.round((item.end - item.start) * 100));
        var t = escapeAssText(st.uppercase ? item.text.toUpperCase() : item.text);
        kLine += "{\\kf" + durCs + "}" + t + (idx < grp.length - 1 ? " " : "");
      });
      events.push("Dialogue: 0," + fmtAssTime(gStart) + "," + fmtAssTime(gEnd) + ",Default,,0,0,0,," + kLine);
    } else if (st.anim === "bounce") {
      var bText = grp.map(function (item) {
        return escapeAssText(st.uppercase ? item.text.toUpperCase() : item.text);
      }).join(" ");
      var tag = "{\\fscx78\\fscy78\\t(0,85,\\fscx108\\fscy108)\\t(85,155,\\fscx100\\fscy100)}";
      events.push("Dialogue: 0," + fmtAssTime(gStart) + "," + fmtAssTime(gEnd) + ",Default,,0,0,0,," + tag + bText);
    } else if (st.anim === "glow") {
      var glText = grp.map(function (item) {
        return escapeAssText(st.uppercase ? item.text.toUpperCase() : item.text);
      }).join(" ");
      var glTag = "{\\blur3\\fad(80,80)\\fscx90\\fscy90\\t(0,110,\\fscx100\\fscy100)}";
      events.push("Dialogue: 0," + fmtAssTime(gStart) + "," + fmtAssTime(gEnd) + ",Default,,0,0,0,," + glTag + glText);
    } else {
      var mText = grp.map(function (item) {
        return escapeAssText(st.uppercase ? item.text.toUpperCase() : item.text);
      }).join(" ");
      events.push("Dialogue: 0," + fmtAssTime(gStart) + "," + fmtAssTime(gEnd) + ",Default,,0,0,0,,{\\fad(120,120)}" + mText);
    }
  });

  fs.writeFileSync(assPath, header.concat(events).join("\r\n"), "utf8");
  return lastEnd + 0.8;
}

// ---- JOB QUEUE ----
var jobs = Object.create(null);
var taskScheduler = new TaskScheduler(engineProfile.maxConcurrent, 3);
var jobContext = new (require("async_hooks").AsyncLocalStorage)();
var activeProcesses = new Set();

function registerProcess(child) {
  var job = jobContext.getStore();
  activeProcesses.add(child);
  if (job) job.children.add(child);
  child.once("close", function () {
    activeProcesses.delete(child);
    if (job) job.children.delete(child);
  });
  return child;
}

function requireRunningJob() {
  var job = jobContext.getStore();
  if (job && job.status === "cancelled") throw new Error("Operacao cancelada.");
}

function spawnMedia(binary, args, options) {
  requireRunningJob();
  var child = registerProcess(cp.spawn(binary, args, options));
  var timer = setTimeout(function () { child.kill(); }, 30 * 60 * 1000);
  child.once("close", function () { clearTimeout(timer); });
  return child;
}

function execMedia(binary, args, options, callback) {
  requireRunningJob();
  return registerProcess(cp.execFile(binary, args, Object.assign({ timeout: 30 * 60 * 1000 }, options), callback));
}

function createJob(type) {
  var ids = Object.keys(jobs);
  for (var i = 0; i < ids.length; i++) {
    var previous = jobs[ids[i]];
    if (previous.status !== "running" && !previous.children.size && Date.now() - previous.created > 30 * 60 * 1000) delete jobs[ids[i]];
  }
  if (Object.keys(jobs).some(function (id) { return jobs[id].status === "running" || jobs[id].status === "queued" || jobs[id].children.size; })) {
    throw new Error("Outra operacao da Engine esta em andamento.");
  }
  if (Object.keys(jobs).length >= 100) delete jobs[Object.keys(jobs)[0]];
  var id = crypto.randomUUID();
  var status = "running";
  var job = { id: id, type: type, progress: 2, stage: "Preparando...", result: null, error: null };
  Object.defineProperties(job, {
    children: { value: new Set() },
    created: { value: Date.now() },
    status: {
      enumerable: true,
      get: function () { return status; },
      set: function (next) { if (status !== "cancelled") status = next; }
    }
  });
  jobs[id] = job;
  jobContext.enterWith(job);
  return job;
}

function createQueuedJob(type) {
  var ids = Object.keys(jobs);
  for (var i = 0; i < ids.length; i++) {
    var previous = jobs[ids[i]];
    if (previous.status !== "running" && previous.status !== "queued" && !previous.children.size && Date.now() - previous.created > 30 * 60 * 1000) delete jobs[ids[i]];
  }
  if (Object.keys(jobs).length >= 100) delete jobs[Object.keys(jobs)[0]];
  var busy = Object.keys(jobs).map(function (id) { return jobs[id]; }).filter(function (job) {
    return job.status === "running" || job.status === "queued" || job.children.size;
  });
  if (busy.some(function (job) { return !job.schedulerManaged; })) throw new Error("Outra operacao nao gerenciada da Engine esta em andamento.");
  var id = crypto.randomUUID();
  var status = "queued";
  var job = { id: id, type: type, progress: 0, stage: "Aguardando na fila da Engine...", result: null, error: null };
  Object.defineProperties(job, {
    children: { value: new Set() },
    schedulerManaged: { value: true, enumerable: true },
    created: { value: Date.now(), enumerable: true },
    status: { enumerable: true, get: function () { return status; }, set: function (next) { if (status !== "cancelled") status = next; } }
  });
  jobs[id] = job;
  return job;
}

function localPath(value) {
  if (typeof value !== "string" || !path.isAbsolute(value) || value.length > 4096 || /[\x00-\x1f]/.test(value)) return false;
  if (process.platform === "win32" && (!/^[a-z]:[\\/]/i.test(value) || value.slice(2).includes(":"))) return false;
  return true;
}

function localMedia(value) {
  if (!localPath(value) || !getFileKind(value)) return false;
  try {
    var real = fs.realpathSync(value);
    return localPath(real) && fs.statSync(real).isFile();
  } catch (e) { return false; }
}

function stopEngine() {
  activeProcesses.forEach(function (child) { child.kill(); });
  server.close();
  setTimeout(function () { process.exit(0); }, 250).unref();
}

function parseLayout(rawLayout) {
  var lines = String(rawLayout || "").split(/\r?\n/).filter(Boolean);
  var seqName = (lines.shift() || "Sequencia").replace(/[\\/:*?"<>|]+/g, "_");
  if (lines.length > 96) throw new Error("Limite de 96 clipes de audio por operacao.");
  var strict = lines.length > 0 && lines[0].startsWith("@sequence|");
  var timebase = strict ? Number(lines.shift().split("|")[2]) : 0;
  var clips = [];
  var maxEnd = 0;
  for (var i = 0; i < lines.length; i++) {
    var p = lines[i].split("|");
    if (p.length < 6) continue;
    var clip = {
      track: Math.max(0, parseInt(p[0], 10) || 0),
      start: parseFloat(p[1]),
      end: parseFloat(p[2]),
      inPt: parseFloat(p[3]),
      outPt: parseFloat(p[4]),
      mediaPath: p.slice(5).join("|")
    };
    if (localMedia(clip.mediaPath) && [clip.start, clip.end, clip.inPt, clip.outPt].every(Number.isFinite) &&
        clip.start >= 0 && clip.inPt >= 0 && clip.end <= 14400 && clip.outPt <= 86400 &&
        clip.outPt > clip.inPt && clip.end > clip.start) {
      clips.push(clip);
      if (clip.end > maxEnd) maxEnd = clip.end;
    } else if (strict) {
      throw new Error("Layout contem midia ausente ou fora dos limites de analise.");
    }
  }
  return { seqName: seqName, clips: clips, maxEnd: maxEnd, frameSeconds: timebase > 0 ? timebase / 254016000000 : 0 };
}

function mixSequenceAudio(ffmpegPath, clips, outWav, onProgress, raw) {
  return new Promise(function (resolve, reject) {
    if (!clips || clips.length === 0) return reject(new Error("Nenhum clipe de audio valido na sequencia."));
    var args = ["-nostdin", "-y", "-filter_complex_threads", String(engineProfile.ffmpegThreads)];
    var fcParts = [];
    var labels = [];
    var validCount = 0;
    for (var i = 0; i < clips.length; i++) {
      var c = clips[i];
      args.push("-protocol_whitelist", "file", "-i", c.mediaPath);
      var dur = Math.max(0.05, c.outPt - c.inPt);
      var delayMs = Math.max(0, Math.round(c.start * 1000));
      var lbl = "a" + validCount;
      fcParts.push("[" + validCount + ":a]atrim=start=" + c.inPt.toFixed(4) + ":duration=" + dur.toFixed(4) + ",asetpts=PTS-STARTPTS,adelay=" + delayMs + "|" + delayMs + "[" + lbl + "]");
      labels.push("[" + lbl + "]");
      validCount++;
    }
    var enhance = raw ? "anull" : "highpass=f=80,lowpass=f=7500,loudnorm=I=-16:TP=-1.5:LRA=11";
    if (validCount === 1) {
      fcParts.push(labels[0] + enhance + ",aformat=sample_fmts=s16:sample_rates=16000:channel_layouts=mono[aout]");
    } else {
      fcParts.push(labels.join("") + "amix=inputs=" + validCount + ":duration=longest:dropout_transition=0:normalize=0," + enhance + ",aformat=sample_fmts=s16:sample_rates=16000:channel_layouts=mono[aout]");
    }
    args.push("-filter_complex", fcParts.join(";"), "-map", "[aout]", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", outWav);
    if (onProgress) onProgress(15, "Mixando e limpando voz da sequencia...");
    var proc = spawnMedia(ffmpegPath, args, { windowsHide: true });
    proc.on("error", reject);
    proc.stdout.resume();
    var stderr = "";
    proc.stderr.on("data", function (d) { stderr = (stderr + d.toString()).slice(-256 * 1024); });
    proc.on("close", function (code) {
      if (code === 0 && fs.existsSync(outWav)) return resolve(outWav);
      var errLine = stderr.split(/\r?\n/).filter(function (l) { return l.trim().length > 0; }).slice(-3).join(" | ");
      reject(new Error("Erro FFmpeg ao mixar audio: " + errLine));
    });
  });
}

function renderTransparentOverlay(ffmpegPath, assPath, outMov, width, height, fps, durationSec, onProgress) {
  return new Promise(function (resolve, reject) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 ||
        width > 4096 || height > 4096 || width * height > 8847360 ||
        !Number.isFinite(fps) || fps < 1 || fps > 120 ||
        !Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 3600) {
      return reject(new Error("Formato ou duracao excede o limite do overlay."));
    }
    var args = [
      "-nostdin", "-n", "-filter_threads", "2",
      "-f", "lavfi",
      "-i", "color=c=black@0.0:s=" + width + "x" + height + ":r=" + fps + ":d=" + durationSec.toFixed(2) + ",format=rgba",
      "-vf", "ass=" + path.basename(assPath) + ":alpha=1",
      "-c:v", "qtrle",
      "-pix_fmt", "argb",
      outMov
    ];
    var proc = spawnMedia(ffmpegPath, args, { windowsHide: true, cwd: TEMP_DIR });
    proc.on("error", reject);
    proc.stdout.resume();
    var stderr = "";
    proc.stderr.on("data", function (d) {
      var chunk = d.toString();
      stderr = (stderr + chunk).slice(-256 * 1024);
      var m = chunk.match(/time=(\d+):(\d+):(\d+\.\d+)/);
      if (m && onProgress) {
        var cur = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
        var pct = Math.min(92, Math.round(70 + (cur / Math.max(1, durationSec)) * 22));
        onProgress(pct, "Renderizando legenda animada (" + Math.min(100, Math.round((cur / Math.max(1, durationSec)) * 100)) + "%)...");
      }
    });
    proc.on("close", function (code) {
      try { fs.unlinkSync(assPath); } catch (e) {}
      if (code === 0 && fs.existsSync(outMov)) return resolve(outMov);
      var errLine = stderr.split(/\r?\n/).filter(function (l) { return l.trim().length > 0; }).slice(-3).join(" | ");
      reject(new Error("Erro ao renderizar overlay animado: " + errLine));
    });
  });
}

function detectSilences(ffmpegPath, wavPath, thresholdDb, minDur) {
  return new Promise(function (resolve, reject) {
    var proc = spawnMedia(ffmpegPath, [
      "-i", wavPath, "-af", "silencedetect=noise=" + thresholdDb + "dB:d=" + minDur, "-f", "null", "-"
    ], { windowsHide: true });
    proc.on("error", reject);
    proc.stdout.resume();
    var stderr = "";
    proc.stderr.on("data", function (d) { stderr = (stderr + d.toString()).slice(-256 * 1024); });
    proc.on("close", function (code) {
      if (code !== 0) return reject(new Error("FFmpeg falhou na deteccao de silencio."));
      var silences = [];
      var curStart = null;
      var lines = stderr.split(/\r?\n/);
      for (var i = 0; i < lines.length; i++) {
        var ms = lines[i].match(/silence_start:\s*([0-9.]+)/);
        if (ms) curStart = parseFloat(ms[1]);
        var me = lines[i].match(/silence_end:\s*([0-9.]+)/);
        if (me && curStart !== null) {
          silences.push({ start: curStart, end: parseFloat(me[1]) });
          curStart = null;
        }
      }
      resolve(silences);
    });
  });
}

function analyzeAutoCutFile(ffmpegPath, wavPath, cacheId, params, scheduledJob) {
  scheduledJob.progress = 55;
  scheduledJob.stage = "Detectando silêncios no áudio analisado...";
  return detectSilences(ffmpegPath, wavPath, params.thresholdDb, params.minDuration).then(function (silences) {
    var cuts = [];
    for (var i = 0; i < silences.length; i++) {
      var start = silences[i].start + params.marginBefore;
      var end = silences[i].end - params.marginAfter;
      if (end - start >= params.minSpeech) cuts.push(start.toFixed(3) + "," + end.toFixed(3));
    }
    scheduledJob.progress = 90;
    scheduledJob.stage = cuts.length + " intervalos de silêncio detectados.";
    var waveformData = null;
    try {
      waveformData = waveform.pcm16WaveformFile(wavPath, 800);
    } catch (waveError) { scheduledJob.stage += " Waveform indisponível."; }
    scheduledJob.result = { cutsData: cuts.join(";"), count: cuts.length, waveform: waveformData, cacheId: cacheId || null };
    scheduledJob.progress = 100;
  });
}

function sendJson(res, code, obj) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(obj));
}

var TERMS_FILE = path.join(DATA_DIR, "terms-accepted.json");

function compareSemver(a, b) {
  var pa = String(a || "0.0.0").replace(/^v/i, "").split("-")[0].split(".").map(function (n) { return parseInt(n, 10) || 0; });
  var pb = String(b || "0.0.0").replace(/^v/i, "").split("-")[0].split(".").map(function (n) { return parseInt(n, 10) || 0; });
  var len = Math.max(pa.length, pb.length, 3);
  for (var i = 0; i < len; i++) {
    var va = pa[i] || 0;
    var vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

var updateSources = {
  "cloudflare-worker": "https://premiere-hub-updates.gabrieltuliobr.workers.dev/latest.json",
  "github-pages": "https://gabrieltuliobr.github.io/premiere-hub/latest.json",
  "github-releases": "https://api.github.com/repos/gabrieltulioBR/premiere-hub/releases/latest"
};

async function fetchJsonUrl(targetUrl) {
  if (!Object.values(updateSources).includes(targetUrl)) throw new Error("Origem de atualizacao invalida.");
  var response = await fetch(targetUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: { "User-Agent": "PremiereHub-Updater", "Accept": "application/json" }
  });
  if (!response.ok) {
    await response.body.cancel();
    throw new Error("Falha ao consultar atualizacao.");
  }
  var chunks = [];
  var size = 0;
  for await (var chunk of response.body) {
    size += chunk.length;
    if (size > 512 * 1024) throw new Error("Metadados grandes demais.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function normalizeReleasePayload(data, source) {
  if (!data || typeof data !== "object") return null;
  // Format 1: Cloudflare Worker / GitHub Pages latest.json
  if (data.version && (data.zipUrl || data.url || data.downloadUrl)) {
    return {
      version: String(data.version).replace(/^v/i, ""),
      zipUrl: data.zipUrl || data.url || data.downloadUrl,
      sha256: data.sha256 || "",
      signature: data.signature,
      signatureFormat: data.signatureFormat,
      notes: data.notes || data.changelog || "",
      features: Array.isArray(data.features) ? data.features : [],
      publishedAt: data.publishedAt || "",
      source: source
    };
  }
  // Format 2: GitHub Releases API (/releases/latest)
  if (data.tag_name && Array.isArray(data.assets)) {
    var zipAsset = null;
    for (var i = 0; i < data.assets.length; i++) {
      if (/\.zip$/i.test(data.assets[i].name || "")) {
        zipAsset = data.assets[i];
        break;
      }
    }
    if (zipAsset && zipAsset.browser_download_url) {
      return {
        version: String(data.tag_name).replace(/^v/i, ""),
        zipUrl: zipAsset.browser_download_url,
        sha256: "",
        notes: data.body || data.name || "",
        publishedAt: data.published_at || "",
        source: source
      };
    }
  }
  return null;
}

function checkLatestRelease() {
  var currentVersion = manifest.version || "0.9.0";
  var sources = [
    { name: "cloudflare-worker", url: updateSources["cloudflare-worker"] },
    { name: "github-pages", url: updateSources["github-pages"] },
    { name: "github-releases", url: updateSources["github-releases"] }
  ];

  function tryNext(idx) {
    if (idx >= sources.length) {
      return Promise.resolve({
        ok: true,
        currentVersion: currentVersion,
        latestVersion: currentVersion,
        updateAvailable: false,
        release: null,
        source: "offline",
        message: "Nenhuma atualizacao encontrada no servidor."
      });
    }
    var src = sources[idx];
    if (!src.url) return tryNext(idx + 1);
    return fetchJsonUrl(src.url).then(function (raw) {
      var rel = normalizeReleasePayload(raw, src.name);
      if (!rel || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(rel.version) ||
          rel.zipUrl !== releaseMetadata.packageUrl(rel.version)) return tryNext(idx + 1);
      rel.authenticated = releaseMetadata.verifyRelease(rel, manifest.updatePublicKey);
      var isNewer = compareSemver(rel.version, currentVersion) > 0;
      return {
        ok: true,
        currentVersion: currentVersion,
        latestVersion: rel.version,
        updateAvailable: isNewer && rel.authenticated === true,
        untrustedUpdateAvailable: isNewer && rel.authenticated !== true,
        release: rel,
        source: src.name
      };
    }).catch(function () {
      return tryNext(idx + 1);
    });
  }
  return tryNext(0);
}

async function runSignedUpdate(job, release) {
  var updateDir = path.join(DATA_DIR, "updates");
  fs.mkdirSync(updateDir, { recursive: true });
  var zipPath = path.join(updateDir, "premiere-hub-v" + release.version + "-" + crypto.randomUUID() + ".zip");
  var helper = path.join(EXT_DIR, "engine", "update-installer.ps1");
  try {
    job.stage = "Baixando pacote assinado...";
    job.progress = 5;
    await updateDownload.downloadRelease(release, zipPath, function (ratio) {
      job.progress = Math.round(5 + Math.max(0, Math.min(1, ratio)) * 70);
    });
    job.stage = "Conferindo SHA-256...";
    job.progress = 80;
    var hash = crypto.createHash("sha256");
    var actual = await new Promise(function (resolve, reject) {
      var stream = fs.createReadStream(zipPath);
      stream.on("data", function (chunk) { hash.update(chunk); });
      stream.on("error", reject);
      stream.on("end", function () { resolve(hash.digest("hex")); });
    });
    if (actual !== release.sha256) throw new Error("SHA-256 do pacote não corresponde ao manifesto assinado.");
    if (!fs.existsSync(helper)) throw new Error("Instalador remoto seguro ausente; use instalação manual completa.");
    if (process.platform !== "win32") throw new Error("Instalação remota só está disponível no Windows.");

    var args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", helper,
      "-ZipPath", zipPath, "-ExpectedSha256", release.sha256, "-ExpectedVersion", release.version,
      "-StatusPath", UPDATE_STATUS_FILE, "-WaitForPid", String(process.pid)];
    var installer = cp.spawn("powershell.exe", args, { detached: true, windowsHide: true, stdio: "ignore" });
    var exitTimer = null;
    installer.once("spawn", function () {
      job.status = "awaiting-close";
      job.progress = 98;
      job.stage = "Pacote verificado. Feche o Premiere para concluir a instalação com backup.";
      job.result = { version: release.version, requiresPremiereClose: true };
      exitTimer = setTimeout(function () { process.exit(0); }, 5000);
    });
    installer.once("error", function (error) {
      if (exitTimer) clearTimeout(exitTimer);
      job.status = "error";
      job.error = "Não foi possível iniciar o instalador: " + error.message;
      job.stage = "Falha antes da instalação.";
      try { fs.rmSync(zipPath, { force: true }); } catch (_) {}
    });
    installer.once("exit", function (code) {
      if (code !== 0 && job.status !== "error") {
        if (exitTimer) clearTimeout(exitTimer);
        job.status = "error";
        job.error = "O instalador encerrou antes de preparar a instalação (código " + code + ").";
        job.stage = "Falha antes da instalação.";
        try { fs.rmSync(zipPath, { force: true }); } catch (_) {}
      }
    });
    installer.unref();
  } catch (error) {
    job.status = "error";
    job.error = error.message;
    job.stage = "Atualização interrompida; a instalação atual foi preservada.";
    try { fs.rmSync(zipPath, { force: true }); } catch (_) {}
  }
}

var PT_STOPWORDS = {
  "a":1,"o":1,"e":1,"de":1,"da":1,"do":1,"das":1,"dos":1,"em":1,"no":1,"na":1,"nos":1,"nas":1,
  "um":1,"uma":1,"uns":1,"umas":1,"que":1,"para":1,"pra":1,"com":1,"por":1,"se":1,"eu":1,"tu":1,
  "ele":1,"ela":1,"nos":1,"eles":1,"elas":1,"me":1,"te":1,"se":1,"meu":1,"minha":1,"seu":1,"sua":1,
  "isso":1,"isto":1,"aquilo":1,"esse":1,"essa":1,"este":1,"esta":1,"aqui":1,"ali":1,"la":1,"entao":1,
  "mas":1,"mais":1,"menos":1,"muito":1,"muita":1,"bem":1,"ja":1,"ainda":1,"tambem":1,"so":1,"como":1,
  "quando":1,"onde":1,"porque":1,"pois":1,"tipo":1,"assim":1,"ne":1,"ta":1,"vai":1,"vou":1,"tem":1,
  "ter":1,"ser":1,"foi":1,"era":1,"esta":1,"estou":1,"estao":1,"fazer":1,"faz":1,"ver":1,"aqui":1,
  "agora":1,"gente":1,"galera":1,"pessoal":1,"cara":1,"mano":1,"bom":1,"beleza":1,"certo":1,"sim":1,
  "nao":1,"tudo":1,"todo":1,"toda":1,"cada":1,"ou":1,"nem":1,"ate":1,"sobre":1,"entre":1,"sem":1,
  "the":1,"and":1,"for":1,"that":1,"this":1,"with":1,"you":1,"are":1,"was":1,"have":1,"from":1
};

var TOPIC_CUES = [
  "agora vamos", "proximo passo", "segundo passo", "terceiro passo", "primeiro lugar",
  "outra coisa", "outro ponto", "por fim", "pra finalizar", "conclusao", "resumindo",
  "vamos falar", "vamos ver", "agora sobre", "dica numero", "parte dois", "parte tres",
  "mudando de assunto", "na pratica", "como funciona", "resultado final", "testando"
];

function formatYtTimestamp(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  var h = Math.floor(sec / 3600);
  var m = Math.floor((sec % 3600) / 60);
  var s = sec % 60;
  var mm = (m < 10 ? "0" : "") + m;
  var ss = (s < 10 ? "0" : "") + s;
  return h > 0 ? (h + ":" + mm + ":" + ss) : (mm + ":" + ss);
}

function tokenizeChapterText(txt) {
  return normalizeSearch(txt || "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(function (w) { return w.length >= 3 && !PT_STOPWORDS[w]; });
}

function cosineSimTokens(a, b) {
  if (!a.length || !b.length) return 0;
  var fa = {}, fb = {};
  for (var i = 0; i < a.length; i++) fa[a[i]] = (fa[a[i]] || 0) + 1;
  for (var j = 0; j < b.length; j++) fb[b[j]] = (fb[b[j]] || 0) + 1;
  var dot = 0, na = 0, nb = 0;
  for (var k in fa) {
    na += fa[k] * fa[k];
    if (fb[k]) dot += fa[k] * fb[k];
  }
  for (var k2 in fb) nb += fb[k2] * fb[k2];
  return (na && nb) ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

function extractChapterTitle(blockText, fallbackIndex) {
  var raw = String(blockText || "").replace(/\s+/g, " ").trim();
  if (!raw) return "Parte " + (fallbackIndex + 1);
  // Tenta extrair palavras-chave TF (mantendo acentos originais)
  var origWords = raw.split(/\s+/);
  var freq = {};
  var displayMap = {};
  for (var i = 0; i < origWords.length; i++) {
    var cleanOrig = origWords[i].replace(/^[^\wÀ-ÿ]+|[^\wÀ-ÿ]+$/g, "");
    var norm = normalizeSearch(cleanOrig).replace(/[^a-z0-9]/g, "");
    if (norm.length < 3 || PT_STOPWORDS[norm]) continue;
    freq[norm] = (freq[norm] || 0) + 1;
    if (!displayMap[norm]) displayMap[norm] = cleanOrig;
  }
  var ranked = Object.keys(freq).sort(function (a, b) { return freq[b] - freq[a]; });
  if (ranked.length >= 2) {
    var top = ranked.slice(0, 3).map(function (k) {
      var w = displayMap[k];
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    });
    return top.join(" / ");
  }
  // Fallback: primeira frase curta limpa
  var first = raw.split(/[.!?]/)[0].trim();
  if (first.length > 44) first = first.slice(0, 44).replace(/\s+\S*$/, "");
  return first ? (first.charAt(0).toUpperCase() + first.slice(1)) : ("Capítulo " + (fallbackIndex + 1));
}

function parseSrtSegments(srtRaw) {
  var blocks = String(srtRaw || "").replace(/\r/g, "").split(/\n\n+/);
  var out = [];
  function toSec(ts) {
    var m = String(ts || "").trim().match(/(\d+):(\d+):(\d+)[,\.](\d+)/);
    if (!m) return 0;
    return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + parseInt(m[4], 10) / 1000;
  }
  for (var i = 0; i < blocks.length; i++) {
    var lines = blocks[i].split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
    if (lines.length < 2) continue;
    var timeLineIdx = lines[0].indexOf("-->") !== -1 ? 0 : (lines[1] && lines[1].indexOf("-->") !== -1 ? 1 : -1);
    if (timeLineIdx === -1) continue;
    var parts = lines[timeLineIdx].split("-->");
    var text = lines.slice(timeLineIdx + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    if (!text) continue;
    out.push({ start: toSec(parts[0]), end: toSec(parts[1]), text: text });
  }
  return out;
}

function generateYouTubeChapters(segments, density) {
  if (!segments || !segments.length) {
    return [{ start: 0, timestamp: "00:00", title: "Introdução" }];
  }
  var totalDur = segments[segments.length - 1].end || 0;
  var targetCount = density === "detailed" ? Math.max(4, Math.min(14, Math.round(totalDur / 45)))
    : density === "short" ? Math.max(3, Math.min(6, Math.round(totalDur / 120)))
    : Math.max(3, Math.min(9, Math.round(totalDur / 75)));

  var minGap = Math.max(12, Math.min(45, totalDur / Math.max(2, targetCount + 1)));
  var candidates = [];

  for (var i = 1; i < segments.length; i++) {
    var prev = segments[i - 1];
    var curr = segments[i];
    if (curr.start < 10) continue; // Regra YouTube: capitulo minimo 10s
    var pause = Math.max(0, curr.start - prev.end);
    var prevWin = segments.slice(Math.max(0, i - 4), i).map(function (s) { return s.text; }).join(" ");
    var nextWin = segments.slice(i, Math.min(segments.length, i + 4)).map(function (s) { return s.text; }).join(" ");
    var sim = cosineSimTokens(tokenizeChapterText(prevWin), tokenizeChapterText(nextWin));
    var cueBoost = 0;
    var normCurr = normalizeSearch(curr.text || "");
    for (var c = 0; c < TOPIC_CUES.length; c++) {
      if (normCurr.indexOf(TOPIC_CUES[c]) !== -1) { cueBoost = 0.65; break; }
    }
    // Score: mudanca lexical (1 - sim) + pausa natural + dica de transicao
    var score = (1 - sim) + Math.min(1.0, pause * 0.45) + cueBoost;
    candidates.push({ idx: i, start: curr.start, score: score });
  }

  candidates.sort(function (a, b) { return b.score - a.score; });
  var picked = [0];
  for (var p = 0; p < candidates.length && picked.length < targetCount; p++) {
    var cand = candidates[p];
    var tooClose = false;
    for (var k = 0; k < picked.length; k++) {
      var existingSec = picked[k] === 0 ? 0 : segments[picked[k]].start;
      if (Math.abs(cand.start - existingSec) < minGap) { tooClose = true; break; }
    }
    if (!tooClose && (totalDur - cand.start) >= 10) {
      picked.push(cand.idx);
    }
  }
  picked.sort(function (a, b) { return a - b; });

  var chapters = [];
  for (var b = 0; b < picked.length; b++) {
    var startIdx = picked[b];
    var endIdx = (b + 1 < picked.length) ? picked[b + 1] : segments.length;
    var blockText = segments.slice(startIdx, endIdx).map(function (s) { return s.text; }).join(" ");
    var startSec = b === 0 ? 0 : Math.floor(segments[startIdx].start);
    var title = b === 0 ? "Introdução" : extractChapterTitle(blockText, b);
    chapters.push({
      start: startSec,
      timestamp: formatYtTimestamp(startSec),
      title: title
    });
  }
  return chapters;
}

var server = http.createServer({
  maxHeaderSize: 8192,
  headersTimeout: 5000,
  requestTimeout: 15000
}, function (req, res) {
  var denied = access.authorize(req, PORT, token);
  if (denied) {
    sendJson(res, denied, { ok: false, error: "Acesso local recusado." });
    return;
  }
  var parsedUrl = url.parse(req.url, true);
  var pathname = parsedUrl.pathname;

  if (pathname === "/health") {
    var ffmpeg = findBinary("ffmpeg");
    var ytdlp = findBinary("yt-dlp");
    var whisper = findBinary("whisper-cli");
    var jsRuntime = findBinary("deno") || findBinary("node");
    var modelPath = findWhisperModel();
    sendJson(res, 200, {
      ok: true,
      version: manifest.version,
      engine: manifest.engine,
      updateTrustConfigured: !!manifest.updatePublicKey,
      updateInstallerAvailable: fs.existsSync(path.join(EXT_DIR, "engine", "update-installer.ps1")),
      service: "premiere-hub",
      node: process.version,
      pid: process.pid,
      gpuCuda: hasCudaWhisper(),
      indexedCount: globalIndex.length,
      bins: {
        ffmpeg: ffmpeg,
        ytdlp: ytdlp,
        whisper: whisper,
        jsRuntime: jsRuntime,
        model: modelPath ? { path: modelPath, source: "bin/" } : null
      }
    });
    return;
  }

  if (pathname === "/packs/reindex" && req.method === "POST") {
    rebuildGlobalIndex();
    sendJson(res, 200, { ok: true, count: globalIndex.length });
    return;
  }

  if (pathname === "/packs/search") {
    var q = normalizeSearch(parsedUrl.query.q || "");
    var kind = String(parsedUrl.query.kind || "all");
    if (!q) { sendJson(res, 200, { ok: true, folders: [], files: [] }); return; }
    if (globalIndex.length === 0 && !isIndexing) rebuildGlobalIndex();

    var tokens = q.split(/\s+/).filter(Boolean);
    var folders = [];
    var files = [];

    for (var i = 0; i < globalIndex.length; i++) {
      var it = globalIndex[i];
      var key = it.searchKey || normalizeSearch(it.name);
      var match = true;
      for (var t = 0; t < tokens.length; t++) {
        if (key.indexOf(tokens[t]) === -1) { match = false; break; }
      }
      if (!match) continue;
      if (it.kind === "folder") {
        if (folders.length < 40) folders.push(it);
      } else {
        if (kind !== "all" && it.kind !== kind) continue;
        if (files.length < 120) files.push(it);
      }
    }
    sendJson(res, 200, { ok: true, folders: folders, files: files, indexedCount: globalIndex.length });
    return;
  }

  if (pathname === "/packs/thumb") {
    var vp = parsedUrl.query.path;
    getOrCreateThumb(vp).then(function (tp) {
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" });
      var stream = fs.createReadStream(tp);
      stream.on("error", function () { res.destroy(); });
      stream.pipe(res);
    }).catch(function () {
      res.writeHead(404); res.end();
    });
    return;
  }

  if (pathname.indexOf("/jobs/") === 0) {
    var jid = pathname.slice(6);
    if (req.method === "POST" && jid.endsWith("/cancel")) {
      var pending = jobs[jid.slice(0, -7)];
      if (pending && pending.status === "queued" && taskScheduler.cancel(pending.id)) {
        sendJson(res, 200, { ok: true });
        return;
      }
      if (!pending || pending.status !== "running") {
        sendJson(res, 409, { ok: false, error: "Job sem operacao em andamento." });
        return;
      }
      pending.status = "cancelled";
      pending.children.forEach(function (child) { child.kill(); });
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method !== "GET" || !jobs[jid]) { sendJson(res, 404, { ok: false, error: "Job nao encontrado" }); return; }
    sendJson(res, 200, Object.assign({ ok: true }, jobs[jid]));
    return;
  }

  if (pathname === "/ai/transcribe-sequence" && req.method === "POST") {
    var job;
    readJsonBody(req).then(function (body) {
      var ffmpeg = findBinary("ffmpeg");
      var whisper = findBinary("whisper-cli");
      var model = findWhisperModel();
      if (!ffmpeg || !whisper || !model) {
        sendJson(res, 400, { ok: false, error: "Dependencias ausentes (ffmpeg, whisper-cli ou modelo)." });
        return;
      }
      var parsed = parseLayout(body.layout);
      if (parsed.clips.length === 0) {
        sendJson(res, 400, { ok: false, error: "Nenhum clipe de audio ativo na sequencia." });
        return;
      }

      job = createJob("transcribe");
      sendJson(res, 200, { ok: true, jobId: job.id });

      var outDir = (localPath(body.outDir) ? body.outDir : null) || path.join(os.homedir(), "Documents", "PremiereHub");
      try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
      var stamp = Date.now();
      var tempWav = path.join(TEMP_DIR, "ph_mix_" + stamp + ".wav");
      var baseName = parsed.seqName + "_legenda_" + stamp;
      var outPrefix = path.join(outDir, baseName);
      var srtPath = outPrefix + ".srt";
      var jsonPath = outPrefix + ".json";
      var assPath = path.join(TEMP_DIR, "ph_ass_" + job.id + ".ass");
      var delivery = body.delivery === "animated" ? "animated" : "native";
      var mode = body.mode === "shorts" ? "shorts" : "youtube";
      var styleId = /^[a-z0-9_-]{1,40}$/i.test(body.styleId || "") ? body.styleId : "hormozi";
      var movPath = path.join(outDir, "LegendaAnimada_" + styleId + "_" + parsed.seqName + "_" + stamp + ".mov");
      var seqW = parseInt(body.seqWidth, 10) || 1920;
      var seqH = parseInt(body.seqHeight, 10) || 1080;
      var seqFps = parseFloat(body.seqFps) || 30;
      var maxLen = mode === "shorts" ? "16" : "38";
      var threads = String(engineProfile.whisperThreads);

      mixSequenceAudio(ffmpeg.path, parsed.clips, tempWav, function (pct, stg) {
        job.progress = pct; job.stage = stg;
      }).then(function () {
        job.progress = 26;
        job.stage = hasCudaWhisper() ? "Transcrevendo em PT-BR na GPU NVIDIA..." : "Transcrevendo em PT-BR (Whisper IA)...";
        var wArgs = [
          "-m", model, "-f", tempWav, "-l", "pt", "-ot", String(leadingSilenceMs(tempWav)),
          "-t", threads, "--max-len", maxLen, "--split-on-word",
          "-osrt", "-ojf", "-of", outPrefix, "-pp"
        ];
        var wProc = spawnMedia(whisper.path, wArgs, { cwd: path.dirname(whisper.path), windowsHide: true });
        var wStderr = "";
        wProc.stdout.resume();
        wProc.on("error", function () {
          job.status = "error";
          job.error = "Falha ao iniciar Whisper.";
          try { fs.unlinkSync(tempWav); } catch (e) {}
        });
        wProc.stderr.on("data", function (d) {
          var s = d.toString();
          wStderr += s;
          var m = s.match(/progress\s*=\s*(\d+)%/i);
          if (m) {
            var wp = parseInt(m[1], 10);
            job.progress = Math.min(68, 26 + Math.round(wp * 0.42));
            job.stage = "Transcrevendo falas (" + wp + "%)...";
          }
        });
        wProc.on("close", function (code) {
          if (job.status === "cancelled") {
            [tempWav, srtPath, jsonPath].forEach(function (file) { try { fs.unlinkSync(file); } catch (e) {} });
            return;
          }
          try {
            try { fs.unlinkSync(tempWav); } catch (e) {}
            if (code !== 0 || !fs.existsSync(srtPath)) {
              job.status = "error";
              job.error = "Whisper falhou: " + wStderr.split(/\r?\n/).slice(-2).join(" ");
              return;
            }

            var words = parseWhisperWords(jsonPath, srtPath);
            try { if (fs.existsSync(jsonPath)) fs.unlinkSync(jsonPath); } catch (e) {}
            var groups = groupWordsForMode(words, mode);
            var segments = groupsToEditableSegments(groups);
            if (segments.length > 0) writeSrtFromSegments(segments, srtPath);

            if (delivery === "native") {
              job.progress = 94;
              job.stage = "Legenda .SRT pronta! Criando trilha editavel no Premiere...";
              job.status = "done";
              job.result = {
                srtPath: srtPath, movPath: null, delivery: "native",
                segments: segments, seqName: parsed.seqName, outDir: outDir,
                seqWidth: seqW, seqHeight: seqH, seqFps: seqFps, maxEnd: parsed.maxEnd
              };
              return;
            }

            job.progress = 70;
            job.stage = "Montando animacao (" + ((CAPTION_STYLES[styleId] && CAPTION_STYLES[styleId].name) || styleId) + ")...";
            var totalDur = Math.max(parsed.maxEnd || 0, buildAssFromGroups(groups, styleId, body.customStyle || null, seqW, seqH, assPath));

            renderTransparentOverlay(ffmpeg.path, assPath, movPath, seqW, seqH, seqFps, totalDur, function (pct, stg) {
              job.progress = pct; job.stage = stg;
            }).then(function () {
              job.progress = 95;
              job.stage = "Legenda animada pronta! Inserindo na timeline...";
              job.status = "done";
              job.result = {
                srtPath: srtPath, movPath: movPath, delivery: "animated",
                segments: segments, seqName: parsed.seqName, outDir: outDir,
                seqWidth: seqW, seqHeight: seqH, seqFps: seqFps, maxEnd: parsed.maxEnd
              };
            }).catch(function (err) {
              job.progress = 95;
              job.status = "done";
              job.result = {
                srtPath: srtPath, movPath: null, delivery: "native",
                segments: segments, seqName: parsed.seqName, outDir: outDir,
                seqWidth: seqW, seqHeight: seqH, seqFps: seqFps, maxEnd: parsed.maxEnd,
                warning: err.message
              };
            });
          } catch (err) {
            job.status = "error";
            job.error = err.message;
          }
        });
      }).catch(function (err) {
        try { fs.unlinkSync(tempWav); } catch (e) {}
        job.status = "error";
        job.error = err.message;
      });
    }).catch(function (err) {
      if (!res.headersSent) sendJson(res, 400, { ok: false, error: err.message });
      else if (job) { job.status = "error"; job.error = err.message; }
    });
    return;
  }

  // ---- FAST RE-APPLY STYLE AFTER USER EDITS TEXT (NO RE-TRANSCRIPTION!) ----
  if (pathname === "/ai/rerender-captions" && req.method === "POST") {
    var job;
    readJsonBody(req).then(function (body) {
      var ffmpeg = findBinary("ffmpeg");
      if (!ffmpeg) { sendJson(res, 400, { ok: false, error: "ffmpeg ausente." }); return; }
      var segments = Array.isArray(body.segments) ? body.segments : [];
      if (!segments.length || segments.length > 10000 || !segments.every(function (seg) {
        return seg && Number.isFinite(seg.start) && Number.isFinite(seg.end) && seg.start >= 0 &&
          seg.end > seg.start && seg.end <= 14400 && typeof seg.text === "string" && seg.text.length <= 4096;
      })) { sendJson(res, 400, { ok: false, error: "Segmentos de legenda invalidos." }); return; }

      job = createQueuedJob("rerender");

      var outDir = (localPath(body.outDir) ? body.outDir : null) || path.join(os.homedir(), "Documents", "PremiereHub", "_HubLegendas");
      try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
      var stamp = Date.now();
      var seqName = String(body.seqName || "Sequencia").replace(/[\\/:*?"<>|]+/g, "_");
      var styleId = /^[a-z0-9_-]{1,40}$/i.test(body.styleId || "") ? body.styleId : "hormozi";
      var delivery = body.delivery === "animated" ? "animated" : "native";
      var srtPath = path.join(outDir, seqName + "_editada_" + stamp + ".srt");
      var accepted = taskScheduler.enqueue(job, function (scheduledJob) {
        job.progress = 8; job.stage = "Regenerando legendas editáveis...";
        writeSrtFromSegments(segments, srtPath);
        if (delivery === "native") {
          job.progress = 100; job.stage = "Legenda editável atualizada.";
          job.status = "done";
          job.result = { srtPath: srtPath, movPath: null, delivery: "native" };
          return Promise.resolve();
        }
        var assPath = path.join(TEMP_DIR, "ph_ass_" + job.id + ".ass");
        var movPath = path.join(outDir, "LegendaAnimada_" + styleId + "_" + seqName + "_" + stamp + ".mov");
        var seqW = parseInt(body.seqWidth, 10) || 1920;
        var seqH = parseInt(body.seqHeight, 10) || 1080;
        var seqFps = parseFloat(body.seqFps) || 30;
        var groups = segments.map(function (seg) { return segmentsToWords([seg]); }).filter(function (g) { return g.length > 0; });
        var totalDur = Math.max(Number(body.maxEnd) || 0, buildAssFromGroups(groups, styleId, body.customStyle || null, seqW, seqH, assPath));
        job.progress = 35; job.stage = "Aplicando estilo no texto editado...";
        return renderTransparentOverlay(ffmpeg.path, assPath, movPath, seqW, seqH, seqFps, totalDur, function (pct, stg) {
          job.progress = pct; job.stage = stg;
        }).then(function () {
          job.progress = 96; job.stage = "Legenda animada renderizada.";
          job.status = "done"; job.result = { srtPath: srtPath, movPath: movPath, delivery: "animated" };
        });
      }, function (contextJob, callback) { return jobContext.run(contextJob, callback); });
      if (!accepted) { delete jobs[job.id]; sendJson(res, 429, { ok: false, error: "Fila da Engine cheia; tente novamente." }); return; }
      sendJson(res, 200, { ok: true, jobId: job.id });
    }).catch(function (err) {
      if (!res.headersSent) sendJson(res, 400, { ok: false, error: err.message });
      else if (job) { job.status = "error"; job.error = err.message; }
    });
    return;
  }

  if (pathname === "/ai/autocut-sequence" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var ffmpeg = findBinary("ffmpeg");
      if (!ffmpeg) { sendJson(res, 400, { ok: false, error: "ffmpeg nao encontrado." }); return; }
      var parsed = parseLayout(body.layout);
      if (parsed.clips.length === 0) { sendJson(res, 400, { ok: false, error: "Nenhum clipe de audio ativo." }); return; }
      var requestedTrack = body.analysisTrack === "all" || body.analysisTrack == null ? null : parseInt(body.analysisTrack, 10);
      if (requestedTrack !== null) parsed.clips = parsed.clips.filter(function (clip) { return clip.track === requestedTrack; });
      if (!parsed.clips.length) { sendJson(res, 400, { ok: false, error: "A trilha selecionada não contém áudio ativo." }); return; }

      var margin = typeof body.margin === "number" ? body.margin : 0.18;
      var params = {
        thresholdDb: typeof body.thresholdDb === "number" ? body.thresholdDb : -32,
        minDuration: typeof body.minDuration === "number" ? body.minDuration : 0.45,
        marginBefore: typeof body.marginBefore === "number" ? body.marginBefore : margin,
        marginAfter: typeof body.marginAfter === "number" ? body.marginAfter : margin,
        minSpeech: typeof body.minSpeech === "number" ? body.minSpeech : 0.15
      };
      if (params.thresholdDb < -100 || params.thresholdDb > 0 || params.minDuration < 0.05 || params.minDuration > 60 ||
          params.marginBefore < 0 || params.marginBefore > 30 || params.marginAfter < 0 || params.marginAfter > 30 || params.minSpeech < 0.05 || params.minSpeech > 60) {
        return sendJson(res, 400, { ok: false, error: "Parametros de silencio fora dos limites." });
      }
      var cacheKey = audioAnalysisCache.sequenceKey(parsed.clips, { sampleRate: 16000, channels: 1, mix: "sequence-mix-v1" });
      var job = createQueuedJob("autocut");
      var accepted = taskScheduler.enqueue(job, function (scheduledJob) {
        var tempWav = path.join(TEMP_DIR, "ph_cut_" + scheduledJob.id + ".wav");
        var cached = audioAnalysisCache.get(cacheKey);
        var prepare = cached ? Promise.resolve(cached) : mixSequenceAudio(ffmpeg.path, parsed.clips, tempWav, function (pct, stg) {
          scheduledJob.progress = pct; scheduledJob.stage = stg;
        }, true).then(function () { return audioAnalysisCache.put(cacheKey, tempWav) || { key: cacheKey, path: tempWav }; });
        return prepare.then(function (audio) {
          scheduledJob.stage = cached ? "Áudio de sequência reutilizado do cache." : "Mixagem concluída; analisando o áudio...";
          return analyzeAutoCutFile(ffmpeg.path, audio.path, audio.key, params, scheduledJob);
        }).then(function () {
          try { fs.unlinkSync(tempWav); } catch (e) {}
        }).catch(function (err) {
          try { fs.unlinkSync(tempWav); } catch (e) {}
          throw err;
        });
      }, function (contextJob, callback) { return jobContext.run(contextJob, callback); });
      if (!accepted) { delete jobs[job.id]; sendJson(res, 429, { ok: false, error: "Fila do Auto-Cut cheia; tente novamente em instantes." }); return; }
      sendJson(res, 200, { ok: true, jobId: job.id });
    }).catch(function (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    });
    return;
  }

  if (pathname === "/ai/autocut-recalculate" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var ffmpeg = findBinary("ffmpeg");
      if (!ffmpeg) { sendJson(res, 400, { ok: false, error: "ffmpeg nao encontrado." }); return; }
      var cached = audioAnalysisCache.get(body && body.cacheId);
      if (!cached) { sendJson(res, 410, { ok: false, error: "Áudio em cache expirou ou foi removido; rode a análise novamente." }); return; }
      var margin = typeof body.margin === "number" ? body.margin : 0.18;
      var params = {
        thresholdDb: typeof body.thresholdDb === "number" ? body.thresholdDb : -32,
        minDuration: typeof body.minDuration === "number" ? body.minDuration : 0.45,
        marginBefore: typeof body.marginBefore === "number" ? body.marginBefore : margin,
        marginAfter: typeof body.marginAfter === "number" ? body.marginAfter : margin,
        minSpeech: typeof body.minSpeech === "number" ? body.minSpeech : 0.15
      };
      if (params.thresholdDb < -100 || params.thresholdDb > 0 || params.minDuration < 0.05 || params.minDuration > 60 ||
          params.marginBefore < 0 || params.marginBefore > 30 || params.marginAfter < 0 || params.marginAfter > 30 || params.minSpeech < 0.05 || params.minSpeech > 60) {
        sendJson(res, 400, { ok: false, error: "Parametros de silencio fora dos limites." }); return;
      }
      var job = createQueuedJob("autocut");
      var accepted = taskScheduler.enqueue(job, function (scheduledJob) {
        scheduledJob.stage = "Recalculando cortes sobre áudio em cache...";
        return analyzeAutoCutFile(ffmpeg.path, cached.path, cached.key, params, scheduledJob);
      }, function (contextJob, callback) { return jobContext.run(contextJob, callback); });
      if (!accepted) { delete jobs[job.id]; sendJson(res, 429, { ok: false, error: "Fila do Auto-Cut cheia; tente novamente em instantes." }); return; }
      sendJson(res, 200, { ok: true, jobId: job.id });
    }).catch(function (err) { sendJson(res, 400, { ok: false, error: err.message }); });
    return;
  }



  // ---- v1.1.1: MEDIR RUIDO DO AUDIO (AUTO-CUT 2.0) ----
  if (pathname === "/ai/measure-noise" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var ffmpegBin = findBinary("ffmpeg");
      if (!ffmpegBin) { sendJson(res, 400, { ok: false, error: "ffmpeg nao encontrado." }); return; }
      var parsed = parseLayout(body && body.layout);
      if (!parsed.clips || !parsed.clips.length) {
        sendJson(res, 400, { ok: false, error: "Nenhum audio encontrado na sequência ativa." });
        return;
      }
      var tempWav = path.join(TEMP_DIR, "ph_noise_probe_" + Date.now() + ".wav");
      mixSequenceAudio(ffmpegBin.path, parsed.clips, tempWav, null, true).then(function () {
        return new Promise(function (resolve, reject) {
          execMedia(ffmpegBin.path, ["-i", tempWav, "-af", "volumedetect", "-f", "null", "-"], { windowsHide: true }, function (err, stdout, stderr) {
            try { fs.unlinkSync(tempWav); } catch (e) {}
            var out = (stderr || "") + "\n" + (stdout || "");
            var mMean = out.match(/mean_volume:\s*([-\d.]+)\s*dB/i);
            var mMax = out.match(/max_volume:\s*([-\d.]+)\s*dB/i);
            var meanDb = mMean ? parseFloat(mMean[1]) : -22;
            var maxDb = mMax ? parseFloat(mMax[1]) : -2;
            var recDb = Math.round(Math.max(-44, Math.min(-24, meanDb - 11)));
            resolve({ meanVolume: meanDb, maxVolume: maxDb, recommendedDb: recDb });
          });
        });
      }).then(function (info) {
        sendJson(res, 200, { ok: true, meanVolume: info.meanVolume, maxVolume: info.maxVolume, recommendedDb: info.recommendedDb });
      }).catch(function (err) {
        try { fs.unlinkSync(tempWav); } catch (e) {}
        sendJson(res, 500, { ok: false, error: err.message });
      });
    }).catch(function (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    });
    return;
  }

  // ---- v1.1.1: AUTO-ZOOM INTERVALS (POR FALA / SHORTS / PUNCH) ----
  if (pathname === "/ai/autozoom-sequence" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var parsed = parseLayout(body && body.layout);
      var totalDur = parsed.maxEnd || (body && body.layout && body.layout.duration ? parseFloat(body.layout.duration) : 0);
      if (!totalDur || totalDur < 2) {
        sendJson(res, 400, { ok: false, error: "Sequência muito curta ou vazia para Auto-Zoom." });
        return;
      }
      var requestedTrack = body.analysisTrack === "all" || body.analysisTrack == null ? null : parseInt(body.analysisTrack, 10);
      var analyzedClips = requestedTrack === null ? parsed.clips : parsed.clips.filter(function (clip) { return clip.track === requestedTrack; });
      if (!analyzedClips.length) { sendJson(res, 400, { ok: false, error: "A trilha selecionada não contém clipes para análise." }); return; }
      var plan = autoZoomPlanner.plan(analyzedClips, totalDur, { duration: body.duration, minInterval: body.minInterval,
        baseScale: body.zoomScale, trigger: body.trigger, frameSeconds: parsed.frameSeconds });
      sendJson(res, 200, {
        ok: true,
        count: plan.intervals.length,
        intervalsData: plan.intervalsData,
        intervals: plan.intervals,
        duration: plan.duration,
        zoomDuration: plan.zoomDuration,
        minInterval: plan.minInterval,
        analyzedTrack: requestedTrack
      });
    }).catch(function (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    });
    return;
  }

  // ---- v1.1.1: CAPITULOS AUTOMATICOS YOUTUBE (WHISPER OFFLINE + .TXT) ----
  if (pathname === "/ai/chapters-sequence" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var parsed = parseLayout(body && body.layout);
      if (!parsed.clips || !parsed.clips.length) {
        sendJson(res, 400, { ok: false, error: "Nenhum clipe de audio ativo na sequência." });
        return;
      }
      var projectDir = (localPath(body.projectDir) ? body.projectDir : DATA_DIR);
      var seqName = String(body.seqName || parsed.seqName || "video").replace(/[^\w\-]+/g, "_");
      var density = (body && body.density) || "normal";
      var ffmpegBin = findBinary("ffmpeg");
      var whisperBin = findBinary("whisper-cli");
      var modelPath = findWhisperModel();
      if (!ffmpegBin || !whisperBin || !modelPath) {
        sendJson(res, 400, { ok: false, error: "Dependências ausentes (ffmpeg, whisper-cli ou modelo PT-BR). Rode instalar-tudo.bat." });
        return;
      }
      var job = createQueuedJob("chapters");
      job.progress = 5;
      job.percent = 5;
      var tempWav = path.join(TEMP_DIR, "ph_chap_" + Date.now() + ".wav");
      var outPrefix = path.join(TEMP_DIR, "ph_chap_out_" + Date.now());
      var accepted = taskScheduler.enqueue(job, function (scheduledJob) {
      scheduledJob.stage = "Extraindo áudio da sequência...";
      return mixSequenceAudio(ffmpegBin.path, parsed.clips, tempWav, function (pct, stg) {
        job.progress = pct; job.percent = pct; job.stage = stg;
      }).then(function () {
        job.progress = 32; job.percent = 32;
        job.stage = "Transcrevendo vídeo offline com Whisper IA...";
        return new Promise(function (resolve, reject) {
          var optThreads = String(engineProfile.whisperThreads);
          var args = ["-m", modelPath, "-f", tempWav, "-l", "pt", "-t", optThreads, "-osrt", "-of", outPrefix];
          execMedia(whisperBin.path, args, { windowsHide: true, maxBuffer: 20 * 1024 * 1024 }, function (err) {
            if (err) return reject(new Error("Erro no Whisper: " + err.message));
            resolve(outPrefix + ".srt");
          });
        });
      }).then(function (srtFile) {
        job.progress = 78; job.percent = 78;
        job.stage = "Analisando mudanças de tópico e gerando capítulos...";
        var srtRaw = fs.existsSync(srtFile) ? fs.readFileSync(srtFile, "utf8") : "";
        var segs = parseSrtSegments(srtRaw);
        var chapters = generateYouTubeChapters(segs, density);
        var youtubeText = chapters.map(function (c) { return c.timestamp + " " + c.title; }).join("\n");
        var markersData = chapters.map(function (c) { return c.start + "|" + c.title.replace(/\|/g, "-").replace(/;;/g, "-"); }).join(";;");

        var chapDir = path.join(projectDir, "_HubCapitulos");
        try { fs.mkdirSync(chapDir, { recursive: true }); } catch (e) {}
        var txtPath = path.join(chapDir, seqName + "_capitulos_youtube.txt");
        fs.writeFileSync(txtPath, youtubeText + "\n", "utf8");

        try { fs.unlinkSync(tempWav); } catch (e) {}
        try { fs.unlinkSync(srtFile); } catch (e) {}

        job.progress = 100; job.percent = 100;
        job.stage = "Capítulos prontos!";
        job.status = "done";
        job.result = {
          chapters: chapters,
          youtubeText: youtubeText,
          markersData: markersData,
          txtPath: txtPath
        };
      }).catch(function (err) {
        try { fs.unlinkSync(tempWav); } catch (e) {}
        job.status = "error";
        job.error = err.message || "Erro ao gerar capítulos.";
      });
      }, function (contextJob, callback) { return jobContext.run(contextJob, callback); });
      if (!accepted) { delete jobs[job.id]; sendJson(res, 429, { ok: false, error: "Fila da Engine cheia; tente novamente em instantes." }); return; }
      sendJson(res, 200, { ok: true, jobId: job.id });
    }).catch(function (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    });
    return;
  }

  // ---- v1.1.1: INTEGRACAO VIVA PREMIERE <-> ENGINE 2.7 ----
  if (pathname === "/premiere/sync" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      global.__phPremiereCtx = Object.assign({}, body || {}, { syncedAt: new Date().toISOString() });
      var mem = process.memoryUsage();
      var cpus = engineProfile.cpuCount;
      var optThreads = engineProfile.whisperThreads;
      sendJson(res, 200, {
        ok: true,
        context: global.__phPremiereCtx,
        engine: {
          version: manifest.engine,
          rssMB: Math.round(mem.rss / 1048576),
          heapUsedMB: Math.round(mem.heapUsed / 1048576),
          maxRamMB: engineProfile.maxRamMB,
          cpuThreads: optThreads,
          totalCpus: cpus,
          profile: engineProfile.profile,
          ffmpegThreads: engineProfile.ffmpegThreads,
          taskConcurrency: engineProfile.maxConcurrent,
          cacheLimitMB: Math.round(audioAnalysisCache.maxBytes / 1048576),
          uptimeSec: Math.round(process.uptime())
        }
      });
    }).catch(function (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    });
    return;
  }

  if (pathname === "/engine/performance" && req.method === "GET") {
    sendJson(res, 200, { ok: true, profile: engineProfile.profile, resources: engineProfile,
      scheduler: { active: taskScheduler.active, queued: taskScheduler.queue.length, maxQueued: taskScheduler.maxQueued } });
    return;
  }

  if (pathname === "/engine/performance" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var allowed = ["economico", "equilibrado", "desempenho"];
      if (!body || allowed.indexOf(body.profile) < 0) { sendJson(res, 400, { ok: false, error: "Perfil de desempenho inválido." }); return; }
      if (taskScheduler.active || taskScheduler.queue.length) { sendJson(res, 409, { ok: false, error: "Aguarde a fila da Engine esvaziar antes de trocar o perfil." }); return; }
      selectedPerformanceProfile = body.profile;
      engineProfile = resourceProfiles.resolve(selectedPerformanceProfile, (os.cpus() || []).length || 4, os.totalmem());
      taskScheduler.configure(engineProfile.maxConcurrent, 3);
      audioAnalysisCache.maxBytes = engineProfile.cacheBytes;
      var freedBytes = audioAnalysisCache.prune(0, null);
      try { fs.writeFileSync(PERFORMANCE_PROFILE_FILE, JSON.stringify({ profile: selectedPerformanceProfile }), { encoding: "utf8", mode: 0o600 }); }
      catch (e) { sendJson(res, 500, { ok: false, error: "Não foi possível salvar o perfil local." }); return; }
      sendJson(res, 200, { ok: true, profile: engineProfile.profile, resources: engineProfile,
        cacheFreedMB: +(freedBytes / 1048576).toFixed(2) });
    }).catch(function (err) { sendJson(res, 400, { ok: false, error: err.message }); });
    return;
  }

  if (pathname === "/engine/optimize" && req.method === "POST") {
    try {
      var tmpDir = TEMP_DIR;
      var entries = fs.readdirSync(tmpDir);
      var removed = 0;
      var freedBytes = 0;
      for (var i = 0; i < entries.length; i++) {
        if (/^ph_(cut|chap|noise|trans|lvl|mix|ass)_/i.test(entries[i])) {
          var fp = path.join(tmpDir, entries[i]);
          try {
            var st = fs.statSync(fp);
            if (!st.isFile() || Date.now() - st.mtimeMs < 24 * 60 * 60 * 1000) continue;
            fs.unlinkSync(fp);
            freedBytes += st.size || 0;
            removed++;
          } catch (e) {}
        }
      }
      var cacheFreedBytes = audioAnalysisCache.prune(0, null);
      var mem = process.memoryUsage();
      sendJson(res, 200, {
        ok: true,
        removedFiles: removed,
        freedMB: +((freedBytes + cacheFreedBytes) / 1048576).toFixed(2),
        audioCacheMB: Math.round(audioAnalysisCache.maxBytes / 1048576),
        rssMB: Math.round(mem.rss / 1048576)
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
    return;
  }

  if (pathname === "/system/open-folder" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var target = body && body.path ? String(body.path) : "";
      if (!localPath(target) || !fs.existsSync(target)) {
        sendJson(res, 400, { ok: false, error: "Pasta nao encontrada." });
        return;
      }
      var dir = fs.statSync(target).isDirectory() ? target : path.dirname(target);
      var explorer = cp.spawn("explorer.exe", [dir], { detached: true, stdio: "ignore", windowsHide: true });
      explorer.on("error", function () {});
      explorer.unref();
      sendJson(res, 200, { ok: true, dir: dir });
    }).catch(function (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    });
    return;
  }

  // ---- v1.1.1: CAMADA DE COMPATIBILIDADE UNIVERSAL DE PLUGINS CEP ----
  if (pathname === "/engine/plugins" && req.method === "GET") {
    try {
      var roots = [
        path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Common Files", "Adobe", "CEP", "extensions"),
        path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Adobe", "CEP", "extensions")
      ];
      var seen = {};
      var found = [];
      for (var r = 0; r < roots.length; r++) {
        var dir = roots[r];
        if (!fs.existsSync(dir)) continue;
        var entries = [];
        try { entries = fs.readdirSync(dir); } catch (e) {}
        for (var i = 0; i < entries.length; i++) {
          var folder = entries[i];
          var full = path.join(dir, folder);
          try { if (!fs.statSync(full).isDirectory()) continue; } catch (e) { continue; }
          var manifestPath = path.join(full, "CSXS", "manifest.xml");
          var displayName = folder;
          var ver = "";
          if (fs.existsSync(manifestPath)) {
            try {
              var xml = fs.readFileSync(manifestPath, "utf8");
              var mName = xml.match(/<Menu>([^<]+)<\/Menu>/i) || xml.match(/ExtensionBundleName="([^"]+)"/i);
              var mVer = xml.match(/ExtensionBundleVersion="([^"]+)"/i);
              if (mName && mName[1]) displayName = mName[1].trim();
              if (mVer && mVer[1]) ver = mVer[1].trim();
            } catch (e) {}
          }
          var key = displayName.toLowerCase();
          if (seen[key] || key.indexOf("premiere hub") !== -1) continue;
          seen[key] = true;
          found.push({ name: displayName, version: ver, status: "Detectado", note: "Compatibilidade nao testada." });
        }
      }
      found.sort(function (a, b) { return a.name.localeCompare(b.name); });
      sendJson(res, 200, { ok: true, count: found.length, plugins: found });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
    return;
  }

  if (pathname === "/terms/status") {
    var accepted = null;
    try {
      if (fs.existsSync(TERMS_FILE)) accepted = JSON.parse(fs.readFileSync(TERMS_FILE, "utf8"));
    } catch (e) {}
    sendJson(res, 200, { ok: true, accepted: !!(accepted && accepted.accepted), data: accepted });
    return;
  }

  if (pathname === "/terms/accept" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var payload = {
        accepted: true,
        version: (body && body.version) || "0.9.0",
        acceptedAt: new Date().toISOString()
      };
      try { fs.writeFileSync(TERMS_FILE, JSON.stringify(payload, null, 2), "utf8"); } catch (e) {}
      sendJson(res, 200, { ok: true, data: payload });
    }).catch(function (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    });
    return;
  }

  if (pathname === "/update/check") {
    checkLatestRelease().then(function (info) {
      sendJson(res, 200, info);
    }).catch(function (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    });
    return;
  }

  if (pathname === "/update/apply" && req.method === "POST") {
    if (!manifest.updatePublicKey) {
      sendJson(res, 503, { ok: false, error: "Atualização remota bloqueada: chave de confiança não configurada." });
      return;
    }
    if (!fs.existsSync(path.join(EXT_DIR, "engine", "update-installer.ps1"))) {
      sendJson(res, 503, { ok: false, error: "Atualizador seguro ausente; instale manualmente o pacote completo." });
      return;
    }
    readJsonBody(req).then(function (body) {
      var release = {
        version: body && body.version,
        zipUrl: body && body.zipUrl,
        sha256: body && body.sha256,
        signatureFormat: body && body.signatureFormat,
        signature: body && body.signature,
        notes: body && body.notes,
        features: body && body.features,
        publishedAt: body && body.publishedAt
      };
      if (!releaseMetadata.verifyRelease(release, manifest.updatePublicKey) ||
          compareSemver(release.version, manifest.version) <= 0) {
        sendJson(res, 400, { ok: false, error: "Metadados sem assinatura confiável ou versão não superior." });
        return;
      }
      var job;
      try { job = createJob("signed-update"); }
      catch (err) { sendJson(res, 409, { ok: false, error: err.message }); return; }
      sendJson(res, 202, { ok: true, jobId: job.id, authenticated: true });
      runSignedUpdate(job, release);
    }).catch(function (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    });
    return;
  }

  if (pathname === "/update/status" && req.method === "GET") {
    var updateJob = jobs[parsedUrl.query.jobId];
    if (!updateJob || updateJob.type !== "signed-update") { sendJson(res, 404, { ok: false, error: "Job de atualização não encontrado." }); return; }
    sendJson(res, 200, { ok: true, job: updateJob });
    return;
  }

  if (pathname === "/update/last-status" && req.method === "GET") {
    var lastUpdate = null;
    try { if (fs.existsSync(UPDATE_STATUS_FILE)) lastUpdate = JSON.parse(fs.readFileSync(UPDATE_STATUS_FILE, "utf8")); } catch (_) {}
    sendJson(res, 200, { ok: true, update: lastUpdate });
    return;
  }

  // ---- v1.1.3: TEMPLATE CAMADA DE AJUSTE (.prproj) ----
  if (pathname === "/assets/adj-template-status" && req.method === "GET") {
    var tplPath = path.join(EXT_DIR, "assets", "hub-adjustment-layer.prproj");
    sendJson(res, 200, { ok: true, exists: fs.existsSync(tplPath), path: tplPath });
    return;
  }

  if (pathname === "/assets/install-adj-template" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var srcPath = body && body.sourcePath ? String(body.sourcePath) : "";
      if (!localPath(srcPath) || !fs.statSync(srcPath, { throwIfNoEntry: false })?.isFile() || !/\.prproj$/i.test(srcPath)) {
        sendJson(res, 400, { ok: false, error: "Selecione um arquivo .prproj valido contendo 1 Camada de Ajuste." });
        return;
      }
      var dstPath = path.join(EXT_DIR, "assets", "hub-adjustment-layer.prproj");
      fs.copyFileSync(srcPath, dstPath);
      sendJson(res, 200, { ok: true, path: dstPath });
    }).catch(function (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    });
    return;
  }

  // ---- v1.1.3: NIVELADOR HUB (PIPELINE FFMPEG 4 PASSADAS - ESTILO LEVELATOR 2 / JIVE-VOCALS) ----
  if (pathname === "/audio/leveler" && req.method === "POST") {
    readJsonBody(req).then(function (body) {
      var ff = findBinary("ffmpeg");
      if (!ff || !ff.path) {
        sendJson(res, 400, { ok: false, error: "FFmpeg nao encontrado na Engine." });
        return;
      }
      var mode = (body && body.mode) || "file";
      var targetLufs = parseFloat(body && body.targetLufs);
      if (!Number.isFinite(targetLufs)) targetLufs = -16;
      if (targetLufs < -40 || targetLufs > -8) throw new Error("Alvo LUFS fora do intervalo suportado.");
      var profile = (body && body.profile) || "classic"; // youtube | podcast | natural
      var projectDir = (body && body.projectDir) || "";
      var seqName = String((body && body.seqName) || "sequencia").replace(/[^a-zA-Z0-9_\-]/g, "_");
      var inputFile = (body && body.filePath) ? String(body.filePath) : "";
      var rawLayout = (body && body.layout) ? String(body.layout) : "";

      if (mode === "file" && !localMedia(inputFile)) {
        sendJson(res, 400, { ok: false, error: "Arquivo de audio nao encontrado." });
        return;
      }

      var job = createQueuedJob("leveler");

      function runFf(args) {
        return new Promise(function (resolve, reject) {
          execMedia(ff.path, ["-nostdin", "-threads", String(engineProfile.ffmpegThreads), "-protocol_whitelist", "file"].concat(args), { windowsHide: true, maxBuffer: 25 * 1024 * 1024, timeout: 120000 }, function (err, stdout, stderr) {
            if (err) {
              reject(new Error((stderr || err.message || "Falha no FFmpeg").slice(-350)));
              return;
            }
            resolve({ stdout: stdout || "", stderr: stderr || "" });
          });
        });
      }

      function parseLoudnormJson(stderrText) {
        var idx = stderrText.lastIndexOf("{");
        var end = stderrText.lastIndexOf("}");
        if (idx !== -1 && end > idx) {
          try { return JSON.parse(stderrText.slice(idx, end + 1)); } catch (e) {}
        }
        return null;
      }

      var tmpId = "ph_lvl_" + Date.now();
      var tmpSrcWav = path.join(TEMP_DIR, tmpId + "_src.wav");
      var tmpCleanWav = path.join(TEMP_DIR, tmpId + "_clean.wav");
      var cleanupFiles = [tmpCleanWav];

      var sequenceClips = null;
      if (mode === "sequence") {
        cleanupFiles.push(tmpSrcWav);
        var parsed = parseLayout(rawLayout);
        var clips = (parsed && parsed.clips) || [];
        if (!clips.length) {
          delete jobs[job.id];
          sendJson(res, 400, { ok: false, error: "Nenhum clipe de audio encontrado na sequencia ativa." });
          return;
        }
        sequenceClips = clips;
      }

      var beforeStats = null;
      var pass3Stats = null;

      var accepted = taskScheduler.enqueue(job, function (scheduledJob) {
      job.stage = "Preparando Nivelador Hub..."; job.progress = 5; job.percent = 5;
      var preparePromise = sequenceClips ? mixSequenceAudio(ff.path, sequenceClips, tmpSrcWav, function (p) {
        job.progress = Math.min(24, 12 + Math.round(p * 0.12)); job.percent = job.progress;
      }).then(function () { return tmpSrcWav; }) : Promise.resolve(inputFile);
      return preparePromise.then(function (srcAudio) {
        // PASSADA 1: Analise inicial (LUFS e True Peak reais)
        job.stage = "Passada 1/4: Medindo volume (LUFS) e pico real...";
        job.progress = 28; job.percent = 28;
        return runFf([
          "-hide_banner", "-i", srcAudio,
          "-af", "loudnorm=I=" + targetLufs + ":TP=-1.0:LRA=11:print_format=json",
          "-f", "null", "-"
        ]).then(function (r1) {
          beforeStats = parseLoudnormJson(r1.stderr) || {};
          // PASSADA 2: Limpeza adaptativa (cadeia jive-vocals: highpass -> lowpass -> denoise -> gate -> compressor -> de-esser)
          job.stage = "Passada 2/4: Limpeza de ruido, gate e nivelamento de voz...";
          job.progress = 52; job.percent = 52;
          var chain = [];
          if (profile === "clean") {
            // Modo Voz Limpa + Tirar Ruido (para microfones com chiado/ambiente)
            chain.push("highpass=f=80");
            chain.push("lowpass=f=16000");
            chain.push("afftdn=nf=-26");
            chain.push("agate=threshold=-52dB:ratio=2:attack=15:release=220");
            chain.push("dynaudnorm=f=250:g=15:p=0.92:m=10:r=0.8:n=1:c=1");
            chain.push("acompressor=threshold=-18dB:ratio=2.8:knee=6:attack=12:release=180:makeup=1.5");
            chain.push("equalizer=f=6800:t=q:w=2.2:g=-2.0");
          } else if (profile === "podcast") {
            // Modo Podcast Broadcast (presenca quente + nivelamento firme)
            chain.push("highpass=f=75");
            chain.push("dynaudnorm=f=220:g=13:p=0.93:m=14:r=0.85:n=1:c=1");
            chain.push("acompressor=threshold=-16dB:ratio=3.2:knee=6:attack=10:release=160:makeup=2");
          } else {
            // Modo Levelator Classico (Fiel ao The Levelator 2: zero artefatos metalicos, voz natural e cheia)
            chain.push("highpass=f=75");
            chain.push("dynaudnorm=f=250:g=15:p=0.92:m=12:r=0.8:n=1:c=1");
            chain.push("acompressor=threshold=-18dB:ratio=2.4:knee=6:attack=12:release=180:makeup=1.5");
          }
          return runFf([
            "-y", "-hide_banner", "-i", srcAudio,
            "-af", chain.join(","),
            "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
            tmpCleanWav
          ]);
        });
      }).then(function () {
        // PASSADA 3: Medicao loudnorm JSON no audio tratado
        job.stage = "Passada 3/4: Calculando curva linear de normalizacao...";
        job.progress = 72; job.percent = 72;
        return runFf([
          "-hide_banner", "-i", tmpCleanWav,
          "-af", "loudnorm=I=" + targetLufs + ":TP=-1.0:LRA=11:print_format=json",
          "-f", "null", "-"
        ]);
      }).then(function (r3) {
        pass3Stats = parseLoudnormJson(r3.stderr) || {};
        // PASSADA 4: Normalizacao linear + alimiter -1 dBTP
        job.stage = "Passada 4/4: Aplicando " + targetLufs + " LUFS + limiter (-1 dBTP)...";
        job.progress = 88; job.percent = 88;

        var outBaseDir = localPath(projectDir) && fs.existsSync(projectDir)
          ? path.join(projectDir, "_HubAudio")
          : (mode === "file" ? path.join(path.dirname(inputFile), "_HubAudio") : path.join(os.homedir(), "Documents", "_HubAudio"));
        try { fs.mkdirSync(outBaseDir, { recursive: true }); } catch (e) {}

        var baseName = mode === "file"
          ? path.basename(inputFile, path.extname(inputFile))
          : seqName;
        var outPath = path.join(outBaseDir, baseName.slice(0, 100) + "_nivelado_" + Math.abs(targetLufs) + "LUFS_" + job.id.slice(0, 8) + ".wav");

        var lnFilter = "loudnorm=I=" + targetLufs + ":TP=-1.0:LRA=11:linear=true";
        if (pass3Stats && pass3Stats.input_i && pass3Stats.input_i !== "-inf") {
          lnFilter += ":measured_I=" + pass3Stats.input_i
            + ":measured_LRA=" + (pass3Stats.input_lra || "7.0")
            + ":measured_TP=" + (pass3Stats.input_tp || "-1.0")
            + ":measured_thresh=" + (pass3Stats.input_thresh || "-26.0")
            + ":offset=" + (pass3Stats.target_offset || "0.0");
        }
        lnFilter += ":print_format=json,alimiter=limit=0.891:level=false";

        return runFf([
          "-n", "-hide_banner", "-i", tmpCleanWav,
          "-af", lnFilter,
          "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
          outPath
        ]).then(function (r4) {
          var afterStats = parseLoudnormJson(r4.stderr) || {};
          cleanupFiles.forEach(function (cf) { try { fs.unlinkSync(cf); } catch (e) {} });
          job.progress = 100; job.percent = 100;
          job.stage = "Audio nivelado com sucesso!";
          job.status = "done";
          job.result = {
            outputPath: outPath,
            outputDir: outBaseDir,
            mode: mode,
            targetLufs: targetLufs,
            beforeLufs: beforeStats && beforeStats.input_i ? parseFloat(beforeStats.input_i).toFixed(1) : "N/A",
            beforeTp: beforeStats && beforeStats.input_tp ? parseFloat(beforeStats.input_tp).toFixed(1) : "N/A",
            afterLufs: afterStats && afterStats.output_i ? parseFloat(afterStats.output_i).toFixed(1) : targetLufs.toFixed(1),
            afterTp: afterStats && afterStats.output_tp ? parseFloat(afterStats.output_tp).toFixed(1) : "-1.0"
          };
        });
      }).catch(function (err) {
        cleanupFiles.forEach(function (cf) { try { fs.unlinkSync(cf); } catch (e) {} });
        job.status = "error";
        job.error = err.message || "Erro ao nivelar audio.";
      });
      }, function (contextJob, callback) { return jobContext.run(contextJob, callback); });
      if (!accepted) { delete jobs[job.id]; sendJson(res, 429, { ok: false, error: "Fila da Engine cheia; tente novamente em instantes." }); return; }
      sendJson(res, 200, { ok: true, jobId: job.id });
    }).catch(function (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    });
    return;
  }

  if (pathname === "/engine/shutdown" && req.method === "POST") {
    sendJson(res, 200, { ok: true, restarting: true });
    setTimeout(stopEngine, 120);
    return;
  }

  sendJson(res, 404, { ok: false, error: "Rota desconhecida" });
});

server.on("error", function (err) {
  console.error(JSON.stringify({ event: "engine_listen_failed", code: err.code }));
  process.exitCode = 1;
  server.close();
  process.exit(1);
});

process.once("SIGINT", stopEngine);
process.once("SIGTERM", stopEngine);
server.maxConnections = 48;
server.setTimeout(15000, function (socket) { socket.destroy(); });
server.listen(PORT, "127.0.0.1", function () {
  console.log(JSON.stringify({ event: "engine_listening", port: PORT, version: manifest.version }));
});
