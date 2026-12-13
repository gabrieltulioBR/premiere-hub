(function () {
  var cs = new CSInterface();
  var fs = require("fs");
  var path = require("path");
  var os = require("os");
  var crypto = require("crypto");
  var cp = require("child_process");
  var http = require("http");
  var https = require("https");
  var cloudSocket = window.PremiereHubCloudSocket;

  var EXT_DIR = cs.getSystemPath(SystemPath.EXTENSION) || path.resolve(__dirname, "..");
  var DATA_DIR = path.join(os.homedir(), ".premiere-hub");
  var LIB_FILE = path.join(DATA_DIR, "library.json");
  var PASTE_HIST_FILE = path.join(DATA_DIR, "paste-history.json");
  var PRESETS_DIR = path.join(EXT_DIR, "presets");
  var ENGINE_SCRIPT = path.join(EXT_DIR, "engine", "server.js");
  var captionSegments = require(path.join(EXT_DIR, "engine", "caption-segments.js"));
  var chapterEdit = require(path.join(EXT_DIR, "engine", "chapter-edit.js"));
  var ENGINE_PORT = 47821;

  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
  try { fs.mkdirSync(PRESETS_DIR, { recursive: true }); } catch (e) {}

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

  function normalizeText(str) {
    return String(str || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  }

  function escJsx(s) {
    return String(s || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "").replace(/\n/g, "\\n");
  }

  function on(id, ev, fn) {
    var el = document.getElementById(id);
    if (el) el.addEventListener(ev, fn);
  }

  function setStatus(msg, type) {
    var el = document.getElementById("status-bar");
    if (!el) return;
    el.textContent = msg;
    el.className = "footer" + (type ? " " + type : "");
  }

  var _wlTimerId = null;
  var _wlStartMs = 0;
  var WL_PROFILES = {
    autocut:  { icon: '<img src="./assets/icons/icon-autocut.png" alt="">', title: "Calma, estamos fazendo seu Auto-Cut!", warn: "Não mexa na timeline enquanto cortamos os silêncios." },
    chapters: { icon: '<img src="./assets/icons/icon-chapters.png" alt="">', title: "Calma, estamos montando seus Capítulos!", warn: "Não mexa no Premiere — gerando .TXT e barras coloridas." },
    autozoom: { icon: '<img src="./assets/icons/icon-autozoom.png" alt="">', title: "Aplicando Auto-Zoom Cinematográfico!", warn: "Segura a mão fora da timeline — animando keyframes Bezier." },
    curves:   { icon: '<img src="./assets/icons/icon-curves.png" alt="">', title: "Aplicando Curva Bezier (FPS Real)!", warn: "Ajustando keyframes na grade exata de frames do Premiere." },
    leveler:  { icon: '<img src="./assets/icons/icon-leveler.png" alt="">', title: "Nivelador Hub tratando sua voz...", warn: "Rodando 4 passadas FFmpeg (limpeza, gate, LUFS e limiter)." },
    captions: { icon: '<img src="./assets/icons/icon-captions.png" alt="">', title: "Criando suas Legendas IA Offline!", warn: "Não mexa no Premiere enquanto a mágica acontece." },
    download: { icon: '<img src="./assets/icons/icon-webmp4.png" alt="">', title: "Baixando & Preparando Mídia Web MP4...", warn: "Convertendo arquivo pronto para edição no Premiere." },
    default:  { icon: '<img src="./assets/icons/icon-engine.png" alt="">', title: "Premiere Hub trabalhando...", warn: "Calma — não mexa no Premiere enquanto isso!" }
  };

  function _detectWlProfile(stage, explicitMode) {
    if (explicitMode && WL_PROFILES[explicitMode]) return WL_PROFILES[explicitMode];
    var s = String(stage || "").toLowerCase();
    if (s.indexOf("capítul") !== -1 || s.indexOf("capitul") !== -1 || s.indexOf("marcador") !== -1) return WL_PROFILES.chapters;
    if (s.indexOf("zoom") !== -1) return WL_PROFILES.autozoom;
    if (s.indexOf("silêncio") !== -1 || s.indexOf("silencio") !== -1 || s.indexOf("corte") !== -1 || s.indexOf("auto-cut") !== -1) return WL_PROFILES.autocut;
    if (s.indexOf("legend") !== -1 || s.indexOf("transcrev") !== -1 || s.indexOf(".srt") !== -1) return WL_PROFILES.captions;
    if (s.indexOf("baix") !== -1 || s.indexOf("mp4") !== -1) return WL_PROFILES.download;
    return WL_PROFILES.default;
  }

  function setWorkLock(show, pct, stage, mode) {
    var el = document.getElementById("work-lock");
    if (!el) return;
    if (!show) {
      el.classList.remove("show");
      if (_wlTimerId) { clearInterval(_wlTimerId); _wlTimerId = null; }
      return;
    }
    var prof = _detectWlProfile(stage, mode);
    var badgeEl = document.getElementById("wl-badge");
    var titleEl = document.getElementById("wl-title");
    var warnEl  = document.getElementById("wl-warn");
    var timerEl = document.getElementById("wl-timer");
    if (badgeEl) badgeEl.innerHTML = prof.icon;
    if (titleEl) titleEl.textContent = prof.title;
    if (warnEl)  warnEl.textContent  = prof.warn;
    if (typeof pct === "number") {
      var pVal = Math.max(0, Math.min(100, Math.round(pct)));
      document.getElementById("lock-bar").style.width = pVal + "%";
      document.getElementById("lock-pct").textContent = pVal + "%";
    }
    if (stage) document.getElementById("lock-stage").textContent = stage;
    if (!el.classList.contains("show")) {
      _wlStartMs = Date.now();
      if (timerEl) timerEl.textContent = "Tempo decorrido: 00:00";
      if (_wlTimerId) clearInterval(_wlTimerId);
      _wlTimerId = setInterval(function () {
        var sec = Math.floor((Date.now() - _wlStartMs) / 1000);
        var mm = String(Math.floor(sec / 60)).padStart(2, "0");
        var ss = String(sec % 60).padStart(2, "0");
        if (timerEl) timerEl.textContent = "Tempo decorrido: " + mm + ":" + ss;
      }, 500);
    }
    el.classList.add("show");
  }

  // ---- ENGINE COMMUNICATION ----
  function engineHeaders() {
    var token = fs.readFileSync(path.join(DATA_DIR, "engine-token"), "utf8").trim();
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Autenticacao da Engine indisponivel.");
    return { "Authorization": "Bearer " + token };
  }

  function htmlText(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function loadVideoThumb(img, filePath) {
    try {
      var req = http.get({
        hostname: "127.0.0.1", port: ENGINE_PORT,
        path: "/packs/thumb?path=" + encodeURIComponent(filePath),
        headers: engineHeaders(), timeout: 12000
      }, function (res) {
        if (res.statusCode !== 200 || res.headers["content-type"] !== "image/jpeg") { res.resume(); return; }
        var chunks = [], bytes = 0;
        res.on("data", function (chunk) {
          bytes += chunk.length;
          if (bytes > 4 * 1024 * 1024) res.destroy();
          else chunks.push(chunk);
        });
        res.on("error", function () {});
        res.on("end", function () {
          if (!document.documentElement.contains(img)) return;
          var src = URL.createObjectURL(new Blob(chunks, { type: "image/jpeg" }));
          img.onload = img.onerror = function () { URL.revokeObjectURL(src); };
          img.src = src;
        });
      });
      req.on("timeout", function () { req.destroy(); });
      req.on("error", function () {});
    } catch (e) {}
  }

  function engineCall(endpoint, payload) {
    return new Promise(function (resolve, reject) {
      var body = payload ? JSON.stringify(payload) : null;
      var headers = engineHeaders();
      if (body) {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = Buffer.byteLength(body);
      }
      var req = http.request({
        hostname: "127.0.0.1",
        port: ENGINE_PORT,
        path: endpoint,
        method: payload ? "POST" : "GET",
        timeout: 8000,
        headers: headers
      }, function (res) {
        var data = "";
        res.on("data", function (c) {
          data += c;
          if (data.length > 8 * 1024 * 1024) {
            req.destroy();
            reject(new Error("Resposta da Engine grande demais."));
          }
        });
        res.on("error", reject);
        res.on("end", function () {
          try { resolve(JSON.parse(data)); } catch (e) { resolve({ ok: false }); }
        });
      });
      req.on("error", reject);
      req.on("timeout", function () { req.destroy(); reject(new Error("timeout")); });
      if (body) req.write(body);
      req.end();
    });
  }

  function engineGet(endpoint) { return engineCall(endpoint); }

  function updateEngineBadge(online, isGpu) {
    var b = document.getElementById("engine-badge");
    if (!b) return;
    b.className = "badge" + (online ? " on" : "");
    b.textContent = online ? (isGpu ? "Engine GPU" : "Engine ON") : "Engine OFF";
  }

  function findNodeExe() {
    var candidates = [
      "C:\\Program Files\\nodejs\\node.exe",
      path.join(process.env.LOCALAPPDATA || "", "Programs", "nodejs", "node.exe")
    ];
    for (var i = 0; i < candidates.length; i++) {
      if (fs.existsSync(candidates[i])) return candidates[i];
    }
    return "node";
  }

  var engineStartup = null;
  function ensureEngineRunning() {
    if (engineStartup) return engineStartup;
    engineStartup = startEngineIfNeeded().then(function (health) {
      engineStartup = null;
      return health;
    }, function () {
      engineStartup = null;
      return null;
    });
    return engineStartup;
  }

  function startEngineIfNeeded() {
    return engineCall("/health").then(function (r) {
      if (!r || !r.ok || r.service !== "premiere-hub") throw new Error("Porta da Engine indisponivel.");
      updateEngineBadge(true, r.gpuCuda);
      return r;
    }).catch(function () {
      updateEngineBadge(false, false);
      return new Promise(function (resolve) {
        try {
          var child = cp.spawn(findNodeExe(), [ENGINE_SCRIPT, "--watch-premiere"], { detached: true, stdio: "ignore", windowsHide: true });
          child.on("error", function () {});
          child.unref();
        } catch (e) {}
        setTimeout(function () {
          engineCall("/health").then(function (r2) {
            if (!r2 || !r2.ok || r2.service !== "premiere-hub") throw new Error("Porta da Engine indisponivel.");
            updateEngineBadge(true, r2.gpuCuda);
            resolve(r2);
          }).catch(function () {
            updateEngineBadge(false, false);
            resolve(null);
          });
        }, 1100);
      });
    });
  }

  var cancellableJob = null;
  function pollJob(jobId, onTick) {
    cancellableJob = jobId;
    return new Promise(function (resolve, reject) {
      function step() {
        engineCall("/jobs/" + jobId).then(function (j) {
          if (onTick) onTick(j);
          if (!j.ok || (j.status !== "running" && j.status !== "queued")) { if (cancellableJob === jobId) cancellableJob = null; }
          if (j.status === "cancelled") return reject(new Error("Operacao cancelada."));
          if (!j.ok) return reject(new Error(j.error || "Job indisponivel."));
          if (j.status === "done") return resolve(j);
          if (j.status === "error") return reject(new Error(j.error || "Erro na Engine"));
          setTimeout(step, 350);
        }).catch(function (error) {
          if (cancellableJob === jobId) cancellableJob = null;
          reject(error);
        });
      }
      step();
    });
  }

  // ---- STATE ----
  var isInternalDrag = false;
  var state = {
    packs: [],
    shortcuts: [],
    mediaMeta: Object.create(null),
    currentPack: null,
    currentDir: null,
    filter: "all",
    tagQuery: "",
    globalQuery: "",
    captionDelivery: "native",
    captionMode: "shorts",
    captionStyle: "hormozi",
    customStyleJson: null,
    lastTranscript: null
  };

  function loadLibrary() {
    try {
      if (fs.existsSync(LIB_FILE)) {
        var raw = JSON.parse(fs.readFileSync(LIB_FILE, "utf8"));
        if (Array.isArray(raw.packs)) state.packs = raw.packs;
        if (Array.isArray(raw.shortcuts)) state.shortcuts = raw.shortcuts;
        if (raw.mediaMeta && typeof raw.mediaMeta === "object" && !Array.isArray(raw.mediaMeta)) state.mediaMeta = raw.mediaMeta;
      }
    } catch (e) {}
  }

  function persistLibrary() {
    try {
      fs.writeFileSync(LIB_FILE, JSON.stringify({ packs: state.packs, shortcuts: state.shortcuts, mediaMeta: state.mediaMeta }, null, 2), "utf8");
      return true;
    } catch (e) {}
    return false;
  }

  function saveLibrary() {
    if (persistLibrary()) engineCall("/packs/reindex", {}).catch(function () {});
  }

  function mediaMetaFor(filePath) {
    var key = String(filePath || "").toLowerCase();
    var meta = state.mediaMeta[key];
    if (!meta || typeof meta !== "object") meta = state.mediaMeta[key] = { favorite: false, tags: [] };
    if (!Array.isArray(meta.tags)) meta.tags = [];
    return meta;
  }

  function toggleMediaFavorite(filePath) {
    var meta = mediaMetaFor(filePath);
    meta.favorite = !meta.favorite;
    persistLibrary();
  }

  function editMediaTags(filePath) {
    var meta = mediaMetaFor(filePath);
    var answer = window.prompt("Tags deste arquivo, separadas por vírgula:", meta.tags.join(", "));
    if (answer === null) return;
    var unique = Object.create(null);
    meta.tags = answer.split(",").map(function (tag) { return tag.trim().slice(0, 32); }).filter(function (tag) {
      var normalized = normalizeText(tag);
      if (!normalized || unique[normalized]) return false;
      unique[normalized] = true;
      return true;
    }).slice(0, 12);
    persistLibrary();
    renderPacks();
  }

  function addPackFolder(dirPath) {
    var norm = dirPath.toLowerCase();
    for (var i = 0; i < state.packs.length; i++) {
      if (state.packs[i].path.toLowerCase() === norm) return false;
    }
    state.packs.push({ name: path.basename(dirPath) || dirPath, path: dirPath });
    return true;
  }

  function isPinned(dirPath) {
    var n = dirPath.toLowerCase();
    return state.shortcuts.some(function (s) { return s.path.toLowerCase() === n; });
  }

  function toggleShortcut(dirPath, packObj) {
    var n = dirPath.toLowerCase();
    var idx = state.shortcuts.findIndex(function (s) { return s.path.toLowerCase() === n; });
    if (idx !== -1) state.shortcuts.splice(idx, 1);
    else state.shortcuts.push({ name: path.basename(dirPath) || dirPath, path: dirPath, packPath: packObj ? packObj.path : dirPath, packName: packObj ? packObj.name : path.basename(dirPath) });
    saveLibrary();
    renderShortcuts();
  }

  function renderShortcuts() {
    var bar = document.getElementById("shortcuts-bar");
    if (!bar) return;
    bar.innerHTML = "";
    state.shortcuts.forEach(function (sc, idx) {
      var chip = document.createElement("div");
      chip.className = "shortcut-chip";
      chip.innerHTML = "<span>&#9733; " + htmlText(sc.name) + '</span><span class="unpin" title="Remover">&times;</span>';
      chip.querySelector(".unpin").addEventListener("click", function (ev) {
        ev.stopPropagation();
        state.shortcuts.splice(idx, 1);
        saveLibrary(); renderShortcuts(); renderPacks();
      });
      chip.addEventListener("click", function () {
        state.globalQuery = "";
        var gEl = document.getElementById("global-pack-search");
        if (gEl) gEl.value = "";
        state.currentPack = { name: sc.packName || sc.name, path: sc.packPath || sc.path };
        state.currentDir = sc.path;
        state.filter = "all";
        updateFilterPills();
        renderPacks();
      });
      bar.appendChild(chip);
    });
  }

  // ---- v1.1.3: NAVEGACAO 4 CATEGORIAS + DOCK DE ICONES MINIMALISTAS ----
  var TOOL_TO_CAT = {
    packs: "midia", paste: "midia", web: "midia",
    legendas: "ia", autocut: "ia", autozoom: "ia", capitulos: "ia",
    nivelador: "audio_motion", curvas: "audio_motion",
    engine: "sistema"
  };
  var CAT_DEFAULT_TOOL = {
    midia: "packs", ia: "legendas", audio_motion: "nivelador", sistema: "engine"
  };
  var lastToolByCat = Object.assign({}, CAT_DEFAULT_TOOL);

  function selectTool(toolId) {
    if (!TOOL_TO_CAT[toolId]) toolId = "packs";
    var cat = TOOL_TO_CAT[toolId];
    lastToolByCat[cat] = toolId;

    var catBtns = document.querySelectorAll("#cat-nav .cat-btn");
    for (var c = 0; c < catBtns.length; c++) {
      catBtns[c].classList.toggle("active", catBtns[c].getAttribute("data-cat") === cat);
    }
    var dockBtns = document.querySelectorAll("#tool-dock .tool-btn");
    var visibleCount = 0;
    for (var d = 0; d < dockBtns.length; d++) {
      var matchCat = dockBtns[d].getAttribute("data-cat") === cat;
      dockBtns[d].style.display = matchCat ? "flex" : "none";
      dockBtns[d].classList.toggle("active", dockBtns[d].getAttribute("data-tool") === toolId);
      if (matchCat) visibleCount++;
    }
    var dockEl = document.getElementById("tool-dock");
    if (dockEl) dockEl.classList.toggle("hidden", visibleCount <= 1);

    var panels = document.querySelectorAll(".panel");
    var isTopPanel = (toolId === "packs" || toolId === "paste" || toolId === "web");
    var targetPanelId = isTopPanel ? ("tab-" + toolId) : "tab-ai";
    for (var p = 0; p < panels.length; p++) {
      panels[p].classList.toggle("active", panels[p].id === targetPanelId);
    }

    if (!isTopPanel) {
      var panes = document.querySelectorAll("#tab-ai .ai-subpane");
      for (var sp = 0; sp < panes.length; sp++) {
        panes[sp].classList.toggle("active", panes[sp].id === "subpane-" + toolId);
      }
      if (toolId === "engine") {
        refreshDeps();
        syncPremiereContext(false);
        loadInstalledPluginsCompat();
      } else if (toolId === "autozoom") {
        if (typeof refreshAdjTemplateStatus === "function") refreshAdjTemplateStatus();
      }
    }
    try { localStorage.setItem("ph_active_tool", toolId); } catch (e) {}
    requestAnimationFrame(updateGlassNavSliders);
  }

  function switchTab(tabName) {
    if (tabName === "ai") selectTool(lastToolByCat.ia || "legendas");
    else selectTool(tabName);
  }

  var catNavBtns = document.querySelectorAll("#cat-nav .cat-btn");
  for (var cn = 0; cn < catNavBtns.length; cn++) {
    (function (b) {
      b.addEventListener("click", function () {
        var c = b.getAttribute("data-cat") || "midia";
        selectTool(lastToolByCat[c] || CAT_DEFAULT_TOOL[c] || "packs");
      });
    })(catNavBtns[cn]);
  }
  var dockToolBtns = document.querySelectorAll("#tool-dock .tool-btn");
  for (var dt = 0; dt < dockToolBtns.length; dt++) {
    (function (b) {
      b.addEventListener("click", function () {
        selectTool(b.getAttribute("data-tool") || "packs");
      });
    })(dockToolBtns[dt]);
  }

  // ---- PREVIEW DRAWER ----
  function closePreview() {
    var d = document.getElementById("preview-drawer");
    var st = document.getElementById("preview-stage");
    if (d) d.classList.remove("open");
    if (st) st.innerHTML = "";
  }
  on("btn-close-preview", "click", closePreview);

  function openPreview(item) {
    var d = document.getElementById("preview-drawer");
    var st = document.getElementById("preview-stage");
    document.getElementById("preview-title").textContent = item.name;
    st.innerHTML = "";
    var tag = { video: "video", audio: "audio", image: "img" }[item.kind];
    if (!tag) return;
    var media = document.createElement(tag);
    media.src = encodeURI("file:///" + item.path.replace(/\\/g, "/")).replace(/#/g, "%23");
    if (tag !== "img") {
      media.controls = true;
      media.autoplay = true;
      media.loop = tag === "video";
    }
    st.appendChild(media);
    d.classList.add("open");
  }

  // ---- PACKS CARDS + DIRECT CEP DRAG TO TIMELINE ----
  function attachPremiereDrag(el, filePath) {
    el.setAttribute("draggable", "true");
    el.addEventListener("dragstart", function (ev) {
      isInternalDrag = true;
      try {
        ev.dataTransfer.effectAllowed = "copy";
        ev.dataTransfer.setData("com.adobe.cep.dnd.file.0", filePath);
        ev.dataTransfer.setData("text/plain", filePath);
      } catch (e) {}
    });
    el.addEventListener("dragend", function () {
      setTimeout(function () { isInternalDrag = false; }, 120);
    });
  }

  function folderSvg() {
    return '<svg class="folder-icon" viewBox="0 0 64 52" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M4 10C4 6.686 6.686 4 10 4H24.5L30 11H54C57.314 11 60 13.686 60 17V42C60 45.314 57.314 48 54 48H10C6.686 48 4 45.314 4 42V10Z" fill="#D4A300"/>' +
      '<path d="M4 17C4 14.791 5.791 13 8 13H56C58.209 13 60 14.791 60 17V42C60 45.314 57.314 48 54 48H10C6.686 48 4 45.314 4 42V17Z" fill="#FFCB05"/></svg>';
  }

  function buildFolderCard(fObj, isPackRoot, packIdx) {
    var card = document.createElement("div");
    card.className = "folder-card";
    var pinned = isPinned(fObj.path);
    var actionsHtml = '<button class="icon-btn folder-pin' + (pinned ? " pinned" : "") + '" title="Fixar atalho">&#9733;</button>';
    if (isPackRoot) actionsHtml += '<button class="icon-btn folder-remove" title="Remover Pack">&times;</button>';
    card.innerHTML =
      '<div class="folder-top">' + folderSvg() + '<div class="folder-actions">' + actionsHtml + '</div></div>' +
      '<div class="folder-name" title="' + htmlText(fObj.name) + '">' + htmlText(fObj.name) + '</div>' +
      '<div class="folder-meta">' + htmlText(fObj.meta || fObj.packName || "Pasta") + '</div>';

    card.querySelector(".folder-pin").addEventListener("click", function (ev) {
      ev.stopPropagation();
      toggleShortcut(fObj.path, fObj.packObj || state.currentPack || { name: fObj.name, path: fObj.path });
      renderPacks();
    });
    if (isPackRoot) {
      card.querySelector(".folder-remove").addEventListener("click", function (ev) {
        ev.stopPropagation();
        state.packs.splice(packIdx, 1);
        saveLibrary(); renderPacks();
      });
    }
    card.addEventListener("click", function () {
      closePreview();
      state.globalQuery = "";
      var gEl = document.getElementById("global-pack-search");
      if (gEl) gEl.value = "";
      state.currentPack = fObj.packObj || { name: fObj.packName || fObj.name, path: fObj.packPath || fObj.path };
      state.currentDir = fObj.path;
      state.filter = "all";
      updateFilterPills();
      renderPacks();
    });
    return card;
  }

  var thumbObserver;
  function buildMediaCard(it) {
    var card = document.createElement("div");
    card.className = "media-card";
    var meta = mediaMetaFor(it.path);
    var tagSummary = meta.tags.length ? meta.tags.map(htmlText).join(" · ") : "Sem tags";
    var thumbHtml = '<span class="media-badge">' + it.kind + '</span><span class="drag-pill">Arraste</span>';
    if (it.kind === "image") {
      thumbHtml += '<img loading="lazy" src="' + encodeURI("file:///" + it.path.replace(/\\/g, "/")) + '">';
    } else if (it.kind === "video") {
      thumbHtml += '<img class="engine-thumb" alt="">';
    } else {
      thumbHtml += '<div style="font-size:22px;color:var(--yellow);">&#9835;</div>';
    }
    card.innerHTML =
      '<div class="media-thumb">' + thumbHtml + '</div>' +
      '<div class="media-body">' +
      '<div class="media-topline"><div class="media-name" title="' + htmlText(it.name) + '">' + htmlText(it.name) + '</div><button type="button" class="media-favorite' + (meta.favorite ? ' active' : '') + '" title="Favoritar mídia" aria-label="Favoritar mídia">' + (meta.favorite ? '&#9733;' : '&#9734;') + '</button></div>' +
      '<div class="media-tags" title="' + htmlText(tagSummary) + '">' + htmlText(tagSummary) + '</div>' +
      '<div class="media-btns">' +
      '<button class="prev">Ver</button>' +
      '<button class="tags">Tags</button>' +
      '<button class="imp">Projeto</button>' +
      '<button class="ins">Timeline</button>' +
      '</div></div>';

    var videoThumb = card.querySelector(".engine-thumb");
    if (videoThumb) {
      if (typeof IntersectionObserver === "function") {
        if (!thumbObserver) thumbObserver = new IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) return;
            thumbObserver.unobserve(entry.target);
            loadVideoThumb(entry.target, entry.target.dataset.mediaPath);
          });
        });
        videoThumb.dataset.mediaPath = it.path;
        thumbObserver.observe(videoThumb);
      } else {
        setTimeout(function () { loadVideoThumb(videoThumb, it.path); }, 0);
      }
    }
    attachPremiereDrag(card, it.path);
    card.querySelector(".media-favorite").addEventListener("click", function (ev) {
      ev.stopPropagation();
      toggleMediaFavorite(it.path);
      var button = this;
      button.classList.toggle("active", !!mediaMetaFor(it.path).favorite);
      button.innerHTML = mediaMetaFor(it.path).favorite ? "&#9733;" : "&#9734;";
      if (state.filter === "favorites") renderPacks();
    });
    card.querySelector(".tags").addEventListener("click", function (ev) {
      ev.stopPropagation();
      editMediaTags(it.path);
      var currentMeta = mediaMetaFor(it.path);
      var tagsLabel = card.querySelector(".media-tags");
      var currentTags = currentMeta.tags.length ? currentMeta.tags.join(" · ") : "Sem tags";
      if (tagsLabel) { tagsLabel.textContent = currentTags; tagsLabel.title = currentTags; }
    });
    card.querySelector(".media-thumb").addEventListener("click", function () { openPreview(it); });
    card.querySelector(".prev").addEventListener("click", function () { openPreview(it); });
    card.querySelector(".imp").addEventListener("click", function () {
      cs.evalScript('phImportFile("' + escJsx(it.path) + '", "_HubPacks", false)', function (r) {
        setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
      });
    });
    card.querySelector(".ins").addEventListener("click", function () {
      cs.evalScript('phImportFile("' + escJsx(it.path) + '", "_HubPacks", true)', function (r) {
        setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
      });
    });
    return card;
  }

  function localSearchFallback(qRaw) {
    var tokens = normalizeText(qRaw).split(/\s+/).filter(Boolean);
    var folders = [], files = [];
    function matchKey(str) {
      var k = normalizeText(str);
      for (var t = 0; t < tokens.length; t++) if (k.indexOf(tokens[t]) === -1) return false;
      return true;
    }
    function walk(dir, pack, depth) {
      if (depth > 6 || (folders.length >= 40 && files.length >= 100)) return;
      var entries = [];
      try { entries = fs.readdirSync(dir); } catch (e) { return; }
      for (var i = 0; i < entries.length; i++) {
        var name = entries[i];
        if (name.charAt(0) === ".") continue;
        var full = path.join(dir, name);
        try {
          var st = fs.statSync(full);
          if (st.isDirectory()) {
            if (folders.length < 40 && matchKey(name + " " + pack.name)) folders.push({ name: name, path: full, kind: "folder", packName: pack.name, packPath: pack.path });
            walk(full, pack, depth + 1);
          } else {
            var kind = getFileKind(name);
            if (kind && files.length < 100 && matchKey(name + " " + path.relative(pack.path, full))) files.push({ name: name, path: full, kind: kind, packName: pack.name, packPath: pack.path });
          }
        } catch (e) {}
      }
    }
    state.packs.forEach(function (p) {
      if (!p || !p.path || !fs.existsSync(p.path)) return;
      if (folders.length < 40 && matchKey(p.name)) folders.push({ name: p.name, path: p.path, kind: "folder", packName: p.name, packPath: p.path });
      walk(p.path, p, 0);
    });
    return { folders: folders, files: files };
  }

  function renderSearchResults(q, folders, files) {
    var foldersGrid = document.getElementById("folders-grid");
    var filesGrid = document.getElementById("files-grid");
    var emptyEl = document.getElementById("packs-empty");
    document.getElementById("explorer-header").style.display = "none";
    document.getElementById("explorer-filters").style.display = "none";
    foldersGrid.innerHTML = "";
    filesGrid.innerHTML = "";
    if (folders.length === 0 && files.length === 0) {
      emptyEl.textContent = 'Nenhuma pasta ou arquivo encontrado para "' + q + '".';
      emptyEl.style.display = "block";
      return;
    }
    emptyEl.style.display = "none";
    var fFrag = document.createDocumentFragment();
    folders.forEach(function (fd) {
      fFrag.appendChild(buildFolderCard({ name: fd.name, path: fd.path, packName: fd.packName, packPath: fd.packPath, meta: fd.packName ? ("Pack: " + fd.packName) : "Pasta" }, false, -1));
    });
    foldersGrid.appendChild(fFrag);
    var mFrag = document.createDocumentFragment();
    files.forEach(function (it) { mFrag.appendChild(buildMediaCard(it)); });
    filesGrid.appendChild(mFrag);
    setStatus(folders.length + " pastas e " + files.length + ' arquivos encontrados para "' + q + '".');
  }

  var globalSearchTimer = null;
  on("global-pack-search", "input", function () {
    var q = this.value.trim();
    state.globalQuery = q;
    clearTimeout(globalSearchTimer);
    if (!q) { renderPacks(); return; }
    globalSearchTimer = setTimeout(function () {
      engineCall("/packs/search?q=" + encodeURIComponent(q)).then(function (res) {
        var folders = (res && res.folders) || [], files = (res && res.files) || [];
        if (folders.length === 0 && files.length === 0 && (!res || !res.indexedCount)) {
          var loc = localSearchFallback(q);
          renderSearchResults(q, loc.folders, loc.files);
        } else {
          renderSearchResults(q, folders, files);
        }
      }).catch(function () {
        var loc = localSearchFallback(q);
        renderSearchResults(q, loc.folders, loc.files);
      });
    }, 120);
  });

  function updateFilterPills() {
    var pills = document.querySelectorAll(".pill");
    for (var i = 0; i < pills.length; i++) pills[i].classList.toggle("active", pills[i].getAttribute("data-filter") === state.filter);
  }
  var pills = document.querySelectorAll(".pill");
  for (var p = 0; p < pills.length; p++) {
    pills[p].addEventListener("click", function () { state.filter = this.getAttribute("data-filter"); updateFilterPills(); renderPacks(); });
  }
  on("pack-tag-filter", "input", function () { state.tagQuery = normalizeText(this.value); renderPacks(); });

  function renderPacks() {
    if (state.globalQuery) return;
    var foldersGrid = document.getElementById("folders-grid");
    var filesGrid = document.getElementById("files-grid");
    var emptyEl = document.getElementById("packs-empty");
    var expHeader = document.getElementById("explorer-header");
    var expFilters = document.getElementById("explorer-filters");
    foldersGrid.innerHTML = "";
    filesGrid.innerHTML = "";

    if (!state.currentDir) {
      expHeader.style.display = "none";
      expFilters.style.display = "none";
      if (state.packs.length === 0) {
        emptyEl.textContent = "Arraste uma pasta de Pack aqui ou clique em + Pack para começar.";
        emptyEl.style.display = "block";
        return;
      }
      emptyEl.style.display = "none";
      state.packs.forEach(function (pack, idx) {
        foldersGrid.appendChild(buildFolderCard({ name: pack.name, path: pack.path, packObj: pack, meta: pack.path }, true, idx));
      });
      return;
    }

    expHeader.style.display = "flex";
    expFilters.style.display = "flex";
    document.getElementById("breadcrumb").textContent = state.currentDir;

    var entries = [];
    try { entries = fs.readdirSync(state.currentDir); } catch (e) {}
    var subDirs = [], mediaFiles = [];
    for (var i = 0; i < entries.length; i++) {
      var name = entries[i];
      if (name.charAt(0) === ".") continue;
      var full = path.join(state.currentDir, name);
      try {
        var st = fs.statSync(full);
        if (st.isDirectory()) subDirs.push({ name: name, path: full, packObj: state.currentPack, meta: "Subpasta" });
        else {
          var kind = getFileKind(name);
          var metadata = kind ? mediaMetaFor(full) : null;
          var kindMatches = state.filter === "all" || state.filter === "favorites" || state.filter === kind;
          var favoriteMatches = state.filter !== "favorites" || !!(metadata && metadata.favorite);
          var tagMatches = !state.tagQuery || !!(metadata && metadata.tags.some(function (tag) { return normalizeText(tag).indexOf(state.tagQuery) !== -1; }));
          if (kind && kindMatches && favoriteMatches && tagMatches) mediaFiles.push({ name: name, path: full, kind: kind });
        }
      } catch (e) {}
    }
    if (subDirs.length === 0 && mediaFiles.length === 0) {
      emptyEl.textContent = "Pasta vazia neste filtro.";
      emptyEl.style.display = "block";
      return;
    }
    emptyEl.style.display = "none";
    subDirs.forEach(function (d) { foldersGrid.appendChild(buildFolderCard(d, false, -1)); });
    mediaFiles.forEach(function (m) { filesGrid.appendChild(buildMediaCard(m)); });
  }

  on("btn-back", "click", function () {
    closePreview();
    if (!state.currentDir || !state.currentPack || state.currentDir.toLowerCase() === state.currentPack.path.toLowerCase()) {
      state.currentDir = null; state.currentPack = null;
    } else {
      state.currentDir = path.dirname(state.currentDir);
    }
    renderPacks();
  });
  on("btn-pin-current", "click", function () { if (state.currentDir) { toggleShortcut(state.currentDir, state.currentPack); renderPacks(); } });
  on("btn-new-folder", "click", function () {
    var box = document.getElementById("new-folder-box");
    box.style.display = box.style.display === "flex" ? "none" : "flex";
    document.getElementById("new-folder-input").focus();
  });
  on("btn-create-folder-ok", "click", function () {
    var raw = document.getElementById("new-folder-input").value.trim().replace(/[\\/:*?"<>|]/g, "");
    if (!raw || !state.currentDir) return;
    try {
      fs.mkdirSync(path.join(state.currentDir, raw), { recursive: true });
      document.getElementById("new-folder-input").value = "";
      document.getElementById("new-folder-box").style.display = "none";
      saveLibrary(); renderPacks(); setStatus("Pasta criada: " + raw, "ok");
    } catch (e) { setStatus("Erro ao criar pasta.", "err"); }
  });
  on("btn-add-pack", "click", function () {
    if (window.cep && window.cep.fs && window.cep.fs.showOpenDialogEx) {
      var res = window.cep.fs.showOpenDialogEx(false, true, "Escolha a pasta do seu Pack");
      if (res && res.data && res.data[0] && addPackFolder(res.data[0])) { saveLibrary(); renderPacks(); setStatus("Pack adicionado e indexado!", "ok"); }
      return;
    }
    cp.execFile("powershell", ["-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $f=New-Object System.Windows.Forms.FolderBrowserDialog; if($f.ShowDialog() -eq 'OK'){Write-Output $f.SelectedPath}"], { windowsHide: true }, function (err, stdout) {
      var p = (stdout || "").trim();
      if (p && fs.existsSync(p) && addPackFolder(p)) { saveLibrary(); renderPacks(); setStatus("Pack adicionado e indexado!", "ok"); }
    });
  });

  // ---- PRESETS GALLERY ----
  function listUserPresets() {
    var listEl = document.getElementById("user-presets-list");
    if (!listEl) return;
    listEl.innerHTML = "";
    var files = [];
    try { files = fs.readdirSync(PRESETS_DIR); } catch (e) {}
    files.filter(function (f) {
      var e = path.extname(f).toLowerCase();
      return e === ".mogrt" || e === ".prtextstyle" || e === ".json" || e === ".ass";
    }).forEach(function (fname) {
      var full = path.join(PRESETS_DIR, fname);
      var ext = path.extname(fname).toLowerCase();
      var chip = document.createElement("div");
      chip.className = "preset-chip";
      chip.innerHTML = '<span>' + htmlText(fname) + '</span><span style="color:var(--yellow);font-size:9.5px;">' + htmlText(ext.slice(1).toUpperCase()) + '</span>';
      attachPremiereDrag(chip, full);
      chip.addEventListener("click", function () {
        if (ext === ".mogrt") {
          cs.evalScript('phImportMogrtAtPlayhead("' + escJsx(full) + '")', function (r) {
            setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
          });
        } else if (ext === ".prtextstyle") {
          cs.evalScript('phImportFile("' + escJsx(full) + '", "_HubPresets", false)', function (r) {
            setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
          });
        } else if (ext === ".json") {
          try {
            state.customStyleJson = JSON.parse(fs.readFileSync(full, "utf8"));
            setStatus("Estilo JSON selecionado: " + fname, "ok");
          } catch (e) { setStatus("JSON de estilo invalido.", "err"); }
        }
      });
      listEl.appendChild(chip);
    });
    refreshMogrtSelect();
  }

  function importPresetFiles(filePaths) {
    var count = 0;
    filePaths.forEach(function (fp) {
      var ext = path.extname(fp).toLowerCase();
      if (ext === ".mogrt" || ext === ".prtextstyle" || ext === ".json" || ext === ".ass") {
        try { fs.copyFileSync(fp, path.join(PRESETS_DIR, path.basename(fp))); count++; } catch (e) {}
      }
    });
    if (count > 0) { listUserPresets(); setStatus(count + " preset(s) adicionado(s)!", "ok"); }
    return count;
  }

  on("preset-drop", "click", function () {
    if (window.cep && window.cep.fs && window.cep.fs.showOpenDialogEx) {
      var res = window.cep.fs.showOpenDialogEx(true, false, "Selecione presets (.mogrt, .prtextstyle, .json)", "", ["mogrt", "prtextstyle", "json", "ass"]);
      if (res && res.data && res.data.length) importPresetFiles(res.data);
    }
  });

  // ---- GLOBAL DRAG & DROP SHIELD (IGNORES INTERNAL DRAGS OUT TO TIMELINE!) ----
  var dragDepth = 0;
  var dropOverlay = document.getElementById("drop-overlay");
  window.addEventListener("dragenter", function (e) {
    if (isInternalDrag) return;
    e.preventDefault();
    dragDepth++;
    dropOverlay.classList.add("show");
  });
  window.addEventListener("dragover", function (e) { if (!isInternalDrag) e.preventDefault(); });
  window.addEventListener("dragleave", function (e) {
    if (isInternalDrag) return;
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.remove("show");
  });
  window.addEventListener("drop", function (e) {
    if (isInternalDrag) return;
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.remove("show");
    var files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    var presetList = [], packAdded = 0;
    for (var i = 0; i < files.length; i++) {
      var fp = files[i].path;
      if (!fp || !fs.existsSync(fp)) continue;
      var ext = path.extname(fp).toLowerCase();
      if (ext === ".mogrt" || ext === ".prtextstyle" || ext === ".json" || ext === ".ass") presetList.push(fp);
      else {
        try {
          var st = fs.statSync(fp);
          if (addPackFolder(st.isDirectory() ? fp : path.dirname(fp))) packAdded++;
        } catch (err) {}
      }
    }
    if (presetList.length > 0) { switchTab("ai"); importPresetFiles(presetList); }
    if (packAdded > 0) { switchTab("packs"); saveLibrary(); state.currentPack = null; state.currentDir = null; renderPacks(); setStatus("Pack adicionado e indexado!", "ok"); }
  });

  // ---- CAPTION DELIVERY TOGGLE (NATIVE EDITABLE vs ANIMATED) ----
  function refreshMogrtSelect() {
    var sel = document.getElementById("mogrt-preset-select");
    if (!sel) return;
    var files = [];
    try { files = fs.readdirSync(PRESETS_DIR).filter(function (f) { return path.extname(f).toLowerCase() === ".mogrt"; }); } catch (e) {}
    if (!files.length) {
      sel.innerHTML = '<option value="">Arraste um preset .mogrt (After Effects) abaixo primeiro</option>';
    } else {
      sel.innerHTML = files.map(function (f) {
        return '<option value="' + htmlText(path.join(PRESETS_DIR, f)) + '">' + htmlText(f) + '</option>';
      }).join("");
    }
  }

  function setDelivery(deliv) {
    state.captionDelivery = deliv;
    document.getElementById("deliv-native").classList.toggle("active", deliv === "native");
    document.getElementById("deliv-mogrt").classList.toggle("active", deliv === "mogrt");
    document.getElementById("deliv-animated").classList.toggle("active", deliv === "animated");
    document.getElementById("animated-styles-wrap").style.display = "block";
    document.getElementById("mogrt-select-wrap").style.display = deliv === "mogrt" ? "block" : "none";
    if (deliv === "mogrt") refreshMogrtSelect();
  }
  on("deliv-native", "click", function () { setDelivery("native"); });
  on("deliv-mogrt", "click", function () { setDelivery("mogrt"); });
  on("deliv-animated", "click", function () { setDelivery("animated"); });

  // ---- CAPTION MODE + HOVER POP-UP ----
  var popupEl = document.getElementById("mode-popup");
  var popupTag = document.getElementById("mode-popup-tag");
  var popupText = document.getElementById("mode-popup-text");
  var popupTimer = null;
  var SHORTS_SEQ = ["HOJE", "A GENTE", "VAI ZERAR", "ESSE JOGO!"];
  var YT_SEQ = ["Hoje a gente vai testar esse novo\nsistema de legendas sincronizadas.", "Fica muito mais limpo para vídeos\nlongos no YouTube."];

  function startModePopup(mode, anchorEl) {
    clearInterval(popupTimer);
    var rect = anchorEl.getBoundingClientRect();
    popupEl.style.left = Math.max(10, Math.min(window.innerWidth - 255, rect.left)) + "px";
    popupEl.style.top = Math.max(10, rect.top - 120) + "px";
    popupTag.textContent = mode === "shorts" ? "Exemplo: Legenda Cortada (Shorts)" : "Exemplo: Legenda Completa (YouTube)";
    var seq = mode === "shorts" ? SHORTS_SEQ : YT_SEQ;
    var idx = 0;
    function renderFrame() {
      popupText.className = "mode-popup-text " + (mode === "shorts" ? "shorts-demo" : "yt-demo");
      popupText.innerHTML = seq[idx].replace(/\n/g, "<br>");
      idx = (idx + 1) % seq.length;
    }
    renderFrame();
    popupEl.classList.add("show");
    popupTimer = setInterval(renderFrame, mode === "shorts" ? 520 : 1400);
  }
  function stopModePopup() { clearInterval(popupTimer); popupEl.classList.remove("show"); }

  ["mode-shorts", "mode-youtube"].forEach(function (id) {
    var el = document.getElementById(id);
    if (!el) return;
    var mode = el.getAttribute("data-mode");
    el.addEventListener("mouseenter", function () { startModePopup(mode, el); });
    el.addEventListener("mouseleave", stopModePopup);
    el.addEventListener("click", function () {
      state.captionMode = mode;
      document.getElementById("mode-shorts").classList.toggle("active", mode === "shorts");
      document.getElementById("mode-youtube").classList.toggle("active", mode === "youtube");
    });
  });

  // ---- STYLE CARDS ----
  var styleCards = document.querySelectorAll(".style-card");
  for (var sc = 0; sc < styleCards.length; sc++) {
    styleCards[sc].addEventListener("click", function () {
      for (var k = 0; k < styleCards.length; k++) styleCards[k].classList.remove("active");
      this.classList.add("active");
      state.captionStyle = this.getAttribute("data-style");
      state.customStyleJson = null;
    });
  }

  // ---- AUTO-CUT VISUAL PRESETS ----
  var cutCards = document.querySelectorAll(".cut-card");
  for (var cc = 0; cc < cutCards.length; cc++) {
    cutCards[cc].addEventListener("click", function () {
      for (var j = 0; j < cutCards.length; j++) cutCards[j].classList.remove("active");
      this.classList.add("active");
      document.getElementById("cut-threshold").value = this.getAttribute("data-db");
      document.getElementById("cut-margin").value = this.getAttribute("data-margin");
    });
  }
  on("btn-toggle-adv", "click", function () {
    var box = document.getElementById("adv-cut-box");
    box.style.display = box.style.display === "grid" ? "none" : "grid";
  });

  // ---- INLINE CAPTION TEXT EDITOR ----
  function fmtSecMini(s) {
    var m = Math.floor(s / 60), r = Math.floor(s % 60);
    return String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
  }

  function openCaptionEditor(transcriptObj) {
    state.lastTranscript = transcriptObj;
    renderCaptionEditor();
    document.getElementById("caption-editor").classList.add("open");
  }
  function renderCaptionEditor() {
    var ed = document.getElementById("caption-editor");
    var list = document.getElementById("ed-list");
    list.innerHTML = "";
    (state.lastTranscript.segments || []).forEach(function (seg, idx) {
      var row = document.createElement("div");
      row.className = "ed-row";
      var start = document.createElement("input");
      start.type = "number"; start.min = "0"; start.step = "0.01"; start.className = "ed-time-input";
      start.setAttribute("aria-label", "Início do segmento em segundos"); start.value = Number(seg.start).toFixed(2);
      var end = document.createElement("input");
      end.type = "number"; end.min = "0"; end.step = "0.01"; end.className = "ed-time-input";
      end.setAttribute("aria-label", "Fim do segmento em segundos"); end.value = Number(seg.end).toFixed(2);
      var inp = document.createElement("input");
      inp.type = "text"; inp.className = "ed-input"; inp.setAttribute("aria-label", "Texto da legenda");
      inp.value = seg.text;
      inp.addEventListener("input", function () {
        state.lastTranscript.segments[idx].text = this.value;
        updateCaptionEditorStats();
      });
      start.addEventListener("change", function () { state.lastTranscript.segments[idx].start = Number(this.value); updateCaptionEditorStats(); });
      end.addEventListener("change", function () { state.lastTranscript.segments[idx].end = Number(this.value); updateCaptionEditorStats(); });
      row.appendChild(start); row.appendChild(end); row.appendChild(inp);
      var split = document.createElement("button"); split.type = "button"; split.className = "btn-mini ed-action"; split.textContent = "Dividir";
      split.addEventListener("click", function () {
        var value = window.prompt("Informe o horário exato da divisão em segundos. Esse ponto será usado nas duas novas legendas.", "");
        if (value === null || value.trim() === "") return;
        try {
          state.lastTranscript.segments = captionSegments.splitSegment(state.lastTranscript.segments, idx, Number(value));
          renderCaptionEditor(); updateCaptionEditorStats();
        } catch (e) { setStatus(e.message, "err"); }
      });
      row.appendChild(split);
      if (idx > 0) {
        var merge = document.createElement("button"); merge.type = "button"; merge.className = "btn-mini ed-action"; merge.textContent = "Unir ↑";
        merge.title = "Unir este segmento ao anterior";
        merge.addEventListener("click", function () {
          try {
            state.lastTranscript.segments = captionSegments.mergeWithPrevious(state.lastTranscript.segments, idx);
            renderCaptionEditor(); updateCaptionEditorStats();
          } catch (e) { setStatus(e.message, "err"); }
        });
        row.appendChild(merge);
      }
      list.appendChild(row);
    });
    updateCaptionEditorStats();
  }
  function updateCaptionEditorStats() {
    var segs = state.lastTranscript && state.lastTranscript.segments || [];
    var words = 0, chars = 0, invalid = 0;
    for (var i = 0; i < segs.length; i++) {
      var text = String(segs[i].text || "").trim();
      if (text) words += text.split(/\s+/).length;
      chars += text.length;
      if (!isFinite(Number(segs[i].start)) || !isFinite(Number(segs[i].end)) || Number(segs[i].start) < 0 || Number(segs[i].end) <= Number(segs[i].start) || Number(segs[i].end) > 14400) invalid++;
    }
    var target = document.getElementById("caption-edit-stats");
    if (target) target.textContent = segs.length + " segmentos · " + words + " palavras · " + chars + " caracteres" + (invalid ? " · " + invalid + " horários inválidos" : "");
  }
  on("btn-caption-replace", "click", function () {
    if (!state.lastTranscript) return;
    var find = document.getElementById("caption-find").value;
    if (!find) { setStatus("Digite o texto que deseja buscar.", "err"); return; }
    var replacement = document.getElementById("caption-replace").value;
    var result = captionSegments.replaceText(state.lastTranscript.segments, find, replacement);
    state.lastTranscript.segments = result.segments;
    var inputs = document.querySelectorAll("#ed-list .ed-row .ed-input");
    for (var i = 0; i < inputs.length; i++) inputs[i].value = state.lastTranscript.segments[i].text;
    updateCaptionEditorStats();
    setStatus(result.count + " ocorrência(s) substituída(s).", "ok");
  });
  on("btn-close-editor", "click", function () { document.getElementById("caption-editor").classList.remove("open"); });

  function applyCaptionResultToPremiere(result, onDone) {
    var srtPath = result.srtPath;
    var movPath = result.movPath;
    var srtName = path.basename(srtPath);

    if (state.captionDelivery === "mogrt") {
      var mogrtPath = (document.getElementById("mogrt-preset-select") || {}).value || "";
      if (!mogrtPath || !fs.existsSync(mogrtPath)) {
        setWorkLock(false);
        setStatus("Arraste um arquivo .mogrt na área de Presets para usar o modo MOGRT.", "err");
        return;
      }
      var segs = (result.segments || (state.lastTranscript && state.lastTranscript.segments) || []);
      var packed = segs.map(function (sg) {
        return Number(sg.start || 0).toFixed(3) + "|" + Number(sg.end || 0).toFixed(3) + "|" + String(sg.text || "").replace(/[\r\n]+/g, " ");
      }).join("\n");
      setWorkLock(true, 96, "Inserindo " + segs.length + " legendas MOGRT editáveis na timeline...");
      cs.evalScript('phApplyMogrtCaptions("' + escJsx(mogrtPath) + '", "' + escJsx(packed) + '")', function (mRes) {
        setWorkLock(true, 100, "Concluído!");
        setTimeout(function () {
          setWorkLock(false);
          setStatus(mRes.replace(/^(OK|ERR):/, ""), mRes.indexOf("OK:") === 0 ? "ok" : "err");
          if (onDone) onDone();
        }, 300);
      });
      return;
    }

    if (result.delivery === "native" || !movPath) {
      setWorkLock(true, 96, "Criando trilha de legenda editável (C1)...");
      cs.evalScript('phCreateCaptionTrackFromSrt("' + escJsx(srtPath) + '", "_HubLegendas")', function (cRes) {
        setWorkLock(true, 100, "Concluído!");
        setTimeout(function () {
          setWorkLock(false);
          setStatus(cRes.replace(/^(OK|ERR):/, ""), cRes.indexOf("OK:") === 0 ? "ok" : "err");
          if (onDone) onDone();
        }, 300);
      });
      return;
    }

    setWorkLock(true, 96, "Inserindo legenda animada na timeline (V2)...");
    cs.evalScript('phImportFile("' + escJsx(srtPath) + '", "_HubLegendas", false)', function () {
      cs.evalScript('phImportOverlayToTopTrack("' + escJsx(movPath) + '", "_HubLegendas")', function (ovRes) {
        var tries = 0;
        function verifyBin() {
          cs.evalScript('phVerifyItemInBin("_HubLegendas", "' + escJsx(srtName) + '")', function (v) {
            if (v === "YES" || tries >= 10) {
              setWorkLock(true, 100, "Concluído!");
              setTimeout(function () {
                setWorkLock(false);
                setStatus(ovRes.indexOf("OK:") === 0 ? ovRes.slice(3) : "Legenda pronta em _HubLegendas!", "ok");
                if (onDone) onDone();
              }, 300);
            } else {
              tries++;
              setTimeout(verifyBin, 220);
            }
          });
        }
        verifyBin();
      });
    });
  }

  function runReapply(targetDelivery) {
    if (!state.lastTranscript) return;
    var validation = captionSegments.validate(state.lastTranscript.segments);
    if (!validation.ok) { updateCaptionEditorStats(); setStatus(validation.error, "err"); return; }
    if (targetDelivery === "mogrt") {
      applyCaptionResultToPremiere({ delivery: "mogrt", segments: state.lastTranscript.segments, srtPath: state.lastTranscript.srtPath || "" });
      return;
    }
    setWorkLock(true, 15, targetDelivery === "animated" ? "Aplicando animação ao texto editado..." : "Atualizando trilha .SRT...");
    engineCall("/ai/rerender-captions", {
      segments: state.lastTranscript.segments,
      outDir: state.lastTranscript.outDir,
      seqName: state.lastTranscript.seqName,
      seqWidth: state.lastTranscript.seqWidth,
      seqHeight: state.lastTranscript.seqHeight,
      seqFps: state.lastTranscript.seqFps,
      maxEnd: state.lastTranscript.maxEnd,
      delivery: targetDelivery,
      styleId: state.captionStyle,
      customStyle: state.customStyleJson
    }).then(function (startRes) {
      if (!startRes || !startRes.ok) throw new Error((startRes && startRes.error) || "Erro ao aplicar estilo.");
      return pollJob(startRes.jobId, function (j) { setWorkLock(true, j.progress, j.stage); });
    }).then(function (doneJob) {
      var prevDeliv = state.captionDelivery;
      state.captionDelivery = targetDelivery;
      applyCaptionResultToPremiere(doneJob.result, function () { state.captionDelivery = prevDeliv; });
    }).catch(function (err) {
      setWorkLock(false);
      setStatus(err.message || "Erro ao aplicar legenda.", "err");
    });
  }

  on("btn-reapply-captions", "click", function () {
    runReapply(state.captionDelivery === "mogrt" ? "mogrt" : "animated");
  });
  on("btn-reapply-srt", "click", function () { runReapply("native"); });

  function parseSrtFileToSegments(srtPath) {
    var content = fs.readFileSync(srtPath, "utf8");
    var blocks = content.split(/\r?\n\r?\n/);
    var segs = [];
    function toSec(str) {
      var m = str.match(/(\d+):(\d+):(\d+)[,.](\d+)/);
      if (!m) return 0;
      return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + parseInt(m[4], 10) / 1000;
    }
    blocks.forEach(function (blk) {
      var lines = blk.trim().split(/\r?\n/);
      if (lines.length < 3) return;
      var tm = lines[1].split("-->");
      if (tm.length !== 2) return;
      var txt = lines.slice(2).join(" ").trim();
      if (txt) segs.push({ start: toSec(tm[0]), end: toSec(tm[1]), text: txt });
    });
    return segs;
  }

  on("btn-load-srt", "click", function () {
    if (!(window.cep && window.cep.fs && window.cep.fs.showOpenDialogEx)) return;
    var res = window.cep.fs.showOpenDialogEx(false, false, "Escolha um arquivo .SRT para aplicar animação", "", ["srt"]);
    if (!res || !res.data || !res.data[0]) return;
    var srtFile = res.data[0];
    var segs = parseSrtFileToSegments(srtFile);
    if (!segs.length) { setStatus("Nenhuma legenda válida encontrada nesse .SRT.", "err"); return; }
    cs.evalScript("phGetSequenceInfo()", function (infoRes) {
      var seqW = 1920, seqH = 1080, seqFps = 30, seqName = path.basename(srtFile, ".srt");
      if (infoRes && infoRes.indexOf("OK:") === 0) {
        var pts = infoRes.slice(3).split("|");
        seqW = parseInt(pts[0], 10) || 1920;
        seqH = parseInt(pts[1], 10) || 1080;
        seqFps = parseFloat(pts[2]) || 30;
        if (pts[3]) seqName = pts[3];
      }
      var maxEnd = segs[segs.length - 1].end + 0.6;
      openCaptionEditor({
        srtPath: srtFile,
        segments: segs,
        outDir: path.dirname(srtFile),
        seqName: seqName,
        seqWidth: seqW,
        seqHeight: seqH,
        seqFps: seqFps,
        maxEnd: maxEnd
      });
      setStatus(segs.length + " legendas carregadas! Escolha o estilo e clique em Aplicar Animação (V2).", "ok");
    });
  });

  // ---- GERAR LEGENDAS ----
  on("btn-gen-captions", "click", function () {
    setWorkLock(true, 4, "Conectando na Engine...");
    ensureEngineRunning().then(function (health) {
      if (!health || !health.ok) { setWorkLock(false); setStatus("Engine offline.", "err"); return; }
      cs.evalScript("phGetSequenceInfo()", function (infoRes) {
        var seqW = 1920, seqH = 1080, seqFps = 30;
        if (infoRes && infoRes.indexOf("OK:") === 0) {
          var pts = infoRes.slice(3).split("|");
          seqW = parseInt(pts[0], 10) || 1920;
          seqH = parseInt(pts[1], 10) || 1080;
          seqFps = parseFloat(pts[2]) || 30;
        }
        cs.evalScript("phGetSequenceAudioLayout()", function (layoutRes) {
          if (!layoutRes || layoutRes.indexOf("OK:") !== 0) {
            setWorkLock(false);
            setStatus((layoutRes || "Abra uma sequencia.").replace(/^ERR:/, ""), "err");
            return;
          }
          cs.evalScript("phGetProjectDir()", function (projDir) {
            var outDir = projDir ? path.join(projDir, "_HubLegendas") : path.join(os.homedir(), "Documents", "PremiereHub", "_HubLegendas");
            engineCall("/ai/transcribe-sequence", {
              layout: layoutRes.slice(3),
              outDir: outDir,
              delivery: state.captionDelivery,
              mode: state.captionMode,
              styleId: state.captionStyle,
              customStyle: state.customStyleJson,
              seqWidth: seqW,
              seqHeight: seqH,
              seqFps: seqFps
            }).then(function (startRes) {
              if (!startRes || !startRes.ok) throw new Error((startRes && startRes.error) || "Falha ao iniciar.");
              return pollJob(startRes.jobId, function (j) { setWorkLock(true, j.progress, j.stage); });
            }).then(function (doneJob) {
              if (doneJob.result && doneJob.result.segments && doneJob.result.segments.length) {
                openCaptionEditor(doneJob.result);
              }
              applyCaptionResultToPremiere(doneJob.result);
            }).catch(function (err) {
              setWorkLock(false);
              setStatus(err.message || "Erro na transcrição.", "err");
            });
          });
        });
      });
    });
  });

  // ---- HISTÓRICO 24H DE IMAGENS COLADAS ----
  var PASTE_TTL_MS = 24 * 60 * 60 * 1000;
  var pasteHistory = [];

  function loadPasteHistory() {
    try {
      if (fs.existsSync(PASTE_HIST_FILE)) {
        var raw = JSON.parse(fs.readFileSync(PASTE_HIST_FILE, "utf8"));
        if (Array.isArray(raw)) pasteHistory = raw;
      }
    } catch (e) { pasteHistory = []; }
    prunePasteHistory();
  }

  function prunePasteHistory() {
    var now = Date.now();
    var before = pasteHistory.length;
    pasteHistory = pasteHistory.filter(function (it) {
      return it && it.path && (now - (it.createdAt || 0) < PASTE_TTL_MS) && fs.existsSync(it.path);
    });
    if (pasteHistory.length !== before) savePasteHistory();
  }

  function savePasteHistory() {
    try { fs.writeFileSync(PASTE_HIST_FILE, JSON.stringify(pasteHistory.slice(0, 40), null, 2), "utf8"); } catch (e) {}
  }

  function hashPasteFile(filePath) {
    return new Promise(function (resolve, reject) {
      var hash = crypto.createHash("sha256");
      var stream = fs.createReadStream(filePath);
      stream.on("data", function (chunk) { hash.update(chunk); });
      stream.on("error", reject);
      stream.on("end", function () { resolve(hash.digest("hex")); });
    });
  }

  function addPasteHistory(filePath) {
    prunePasteHistory();
    return hashPasteFile(filePath).then(function (digest) {
      var index = 0;
      function findMatch() {
        if (index >= pasteHistory.length) return Promise.resolve(null);
        var item = pasteHistory[index++];
        if (item.sha256) return Promise.resolve(item.sha256 === digest ? item : null).then(function (match) { return match || findMatch(); });
        return hashPasteFile(item.path).then(function (oldDigest) {
          item.sha256 = oldDigest;
          return oldDigest === digest ? item : findMatch();
        }).catch(function () { return findMatch(); });
      }
      return findMatch().then(function (match) {
        if (match) {
          if (path.resolve(match.path) !== path.resolve(filePath)) { try { fs.unlinkSync(filePath); } catch (e) {} }
          match.createdAt = Date.now();
          match.sha256 = digest;
          pasteHistory = [match].concat(pasteHistory.filter(function (item) { return item !== match; }));
          savePasteHistory();
          renderPasteHistory();
          return { path: match.path, duplicate: true };
        }
        pasteHistory.unshift({ path: filePath, name: path.basename(filePath), createdAt: Date.now(), sha256: digest });
        if (pasteHistory.length > 40) pasteHistory = pasteHistory.slice(0, 40);
        savePasteHistory();
        renderPasteHistory();
        return { path: filePath, duplicate: false };
      });
    });
  }

  function formatAgo(ts) {
    var mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (mins < 1) return "agora";
    if (mins < 60) return "há " + mins + " min";
    var hrs = Math.floor(mins / 60);
    return "há " + hrs + "h";
  }

  function renderPasteHistory() {
    prunePasteHistory();
    var grid = document.getElementById("paste-history-grid");
    var empty = document.getElementById("paste-history-empty");
    if (!grid || !empty) return;
    grid.innerHTML = "";
    if (pasteHistory.length === 0) {
      empty.style.display = "block";
      return;
    }
    empty.style.display = "none";
    pasteHistory.forEach(function (it, idx) {
      var card = document.createElement("div");
      card.className = "media-card";
      var imgUrl = encodeURI("file:///" + it.path.replace(/\\/g, "/"));
      card.innerHTML =
        '<div class="media-thumb">' +
        '<span class="media-badge">' + formatAgo(it.createdAt) + '</span>' +
        '<span class="drag-pill">Arraste</span>' +
        '<img loading="lazy" src="' + imgUrl + '">' +
        '</div>' +
        '<div class="media-body">' +
        '<div class="media-name" title="' + htmlText(it.name) + '">' + htmlText(it.name) + '</div>' +
        '<div class="media-btns">' +
        '<button class="ins">Timeline</button>' +
        '<button class="del" title="Remover do histórico">&times;</button>' +
        '</div></div>';
      attachPremiereDrag(card, it.path);
      card.querySelector(".ins").addEventListener("click", function () {
        cs.evalScript('phImportFile("' + escJsx(it.path) + '", "_HubAssets", true)', function (r) {
          setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
        });
      });
      card.querySelector(".del").addEventListener("click", function () {
        pasteHistory.splice(idx, 1);
        savePasteHistory();
        renderPasteHistory();
      });
      grid.appendChild(card);
    });
  }

  on("btn-clear-paste-history", "click", function () {
    pasteHistory = [];
    savePasteHistory();
    renderPasteHistory();
    setStatus("Histórico de imagens coladas limpo.", "ok");
  });

  // ---- COLAR IMAGEM ----
  on("btn-paste-img", "click", function () {
    var btn = this;
    btn.disabled = true;
    cs.evalScript("phGetProjectDir()", function (projDir) {
      var outDir = projDir ? path.join(projDir, "_HubAssets") : path.join(os.homedir(), "Documents", "PremiereHub", "_HubAssets");
      try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
      var outFile = path.join(outDir, "img_" + Date.now() + ".png");
      var ps = "Add-Type -AssemblyName System.Windows.Forms; $i=[System.Windows.Forms.Clipboard]::GetImage(); if($i){$i.Save('" + outFile.replace(/'/g, "''") + "',[System.Drawing.Imaging.ImageFormat]::Png); Write-Output 'SAVED'}";
      cp.execFile("powershell", ["-NoProfile", "-STA", "-Command", ps], { windowsHide: true }, function (err, stdout) {
        if (err || (stdout || "").indexOf("SAVED") === -1) { btn.disabled = false; setStatus("Nenhuma imagem encontrada no Ctrl+C.", "err"); return; }
        addPasteHistory(outFile).then(function (pasted) {
          btn.disabled = false;
          cs.evalScript('phImportFile("' + escJsx(pasted.path) + '", "_HubAssets", true)', function (r) {
            var message = r.replace(/^(OK|ERR):/, "");
            if (pasted.duplicate) message = "Imagem idêntica reutilizada do histórico. " + message;
            setStatus(message, r.indexOf("OK:") === 0 ? "ok" : "err");
          });
        }).catch(function () {
          btn.disabled = false;
          pasteHistory.unshift({ path: outFile, name: path.basename(outFile), createdAt: Date.now() });
          if (pasteHistory.length > 40) pasteHistory = pasteHistory.slice(0, 40);
          savePasteHistory(); renderPasteHistory();
          cs.evalScript('phImportFile("' + escJsx(outFile) + '", "_HubAssets", true)', function (r) {
            var message = r.replace(/^(OK|ERR):/, "");
            setStatus("Imagem inserida; não foi possível verificar duplicatas. " + message, r.indexOf("OK:") === 0 ? "ok" : "err");
          });
        });
      });
    });
  });

  // ---- WEB MP4 DOWNLOAD ----
  var webOperation = null;

  function cancelWebDownload() {
    var operation = webOperation;
    if (!operation || !operation.child || !operation.child.pid) return false;
    var child = operation.child;
    operation.cancelled = true;
    cp.execFile(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
      ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, function (err) {
        if (err && child.exitCode === null) child.kill();
      });
    return true;
  }

  on("btn-download-web", "click", function () {
    if (webOperation) return;
    var u = document.getElementById("web-url").value.trim();
    var link;
    try { link = new URL(u); } catch (e) {}
    if (!link || link.protocol !== "https:" || link.username || link.password || link.port ||
        ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].indexOf(link.hostname) < 0) {
      setStatus("Use um link HTTPS do YouTube.", "err"); return;
    }
    u = link.href;
    var fmt = document.getElementById("web-format").value;
    var qual = document.getElementById("web-quality").value;

    setWorkLock(true, 10, "Verificando Engine e yt-dlp...");
    ensureEngineRunning().then(function (health) {
      if (!health || !health.bins || !health.bins.ytdlp || !health.bins.ffmpeg) {
        setWorkLock(false); setStatus("yt-dlp ou ffmpeg ausente.", "err"); return;
      }
      cs.evalScript("phGetProjectDir()", function (projDir) {
        var outDir = projDir && path.isAbsolute(projDir) ? path.join(projDir, "_HubWeb") : path.join(os.homedir(), "Documents", "PremiereHub", "_HubWeb");
        if (webOperation) return;
        try { fs.mkdirSync(outDir, { recursive: true }); }
        catch (e) { setWorkLock(false); setStatus("Nao foi possivel criar a pasta de download.", "err"); return; }
        var stamp = Date.now() + "_" + require("crypto").randomBytes(4).toString("hex");
        var operation = { cancelled: false, child: null };
        webOperation = operation;
        function finishWeb(error) {
          webOperation = null;
          operation.child = null;
          if (error) { setWorkLock(false); setStatus(error, "err"); }
        }
        function cleanWebPartial() {
          try {
            fs.readdirSync(outDir).forEach(function (name) {
              if (name.indexOf("raw_" + stamp + ".") === 0 || name === "web_" + stamp + ".mp4") {
                try { fs.unlinkSync(path.join(outDir, name)); } catch (e) {}
              }
            });
          } catch (e) {}
        }
        var rawTpl = path.join(outDir, "raw_" + stamp + ".%(ext)s");
        var args = ["--ignore-config", "--no-playlist", "--max-filesize", "1G", "--socket-timeout", "20", "--newline", "-o", rawTpl];
        if (health.bins.jsRuntime) {
          var rtName = health.bins.jsRuntime.path.toLowerCase().indexOf("deno") !== -1 ? "deno:" : "node:";
          args.push("--js-runtimes", rtName + health.bins.jsRuntime.path);
        }
        if (fmt === "mp3") {
          args.push("-x", "--audio-format", "mp3", "--ffmpeg-location", path.dirname(health.bins.ffmpeg.path), "--", u);
        } else {
          var qSel = qual === "720" ? "bv*[height<=720]+ba/b[height<=720]" : (qual === "1080" ? "bv*[height<=1080]+ba/b[height<=1080]" : "bv*+ba/b");
          args.push("-f", qSel, "--merge-output-format", "mp4", "--ffmpeg-location", path.dirname(health.bins.ffmpeg.path), "--", u);
        }

        setWorkLock(true, 35, "Baixando mídia da web...");
        operation.child = cp.execFile(health.bins.ytdlp.path, args, { windowsHide: true, timeout: 20 * 60 * 1000 }, function (err) {
          if (operation.cancelled || err) {
            cleanWebPartial();
            return finishWeb(operation.cancelled ? "Download cancelado." : "Falha do yt-dlp ao baixar o video.");
          }
          var files;
          try {
            files = fs.readdirSync(outDir).filter(function (f) {
              return f.indexOf("raw_" + stamp + ".") === 0 && /\.(mp3|mp4|webm|mkv|m4a)$/i.test(f);
            });
          } catch (e) { return finishWeb("Pasta de download indisponivel."); }
          if (files.length !== 1) {
            cleanWebPartial();
            return finishWeb("Nao foi possivel identificar o arquivo baixado.");
          }
          var rawFile = path.join(outDir, files[0]);
          if (fmt === "mp3") {
            finishWeb();
            setWorkLock(true, 92, "Importando MP3 no Premiere...");
            cs.evalScript('phImportFile("' + escJsx(rawFile) + '", "_HubWeb", true)', function (r) {
              setWorkLock(false); setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
            });
            return;
          }
          var finalMp4 = path.join(outDir, "web_" + stamp + ".mp4");
          setWorkLock(true, 72, "Convertendo para H.264 + AAC (Premiere)...");
          operation.child = cp.execFile(health.bins.ffmpeg.path, [
            "-nostdin", "-n", "-protocol_whitelist", "file", "-i", rawFile, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k", finalMp4
          ], { windowsHide: true, timeout: 20 * 60 * 1000 }, function (err2) {
            if (operation.cancelled || err2 || !fs.existsSync(finalMp4)) {
              cleanWebPartial();
              return finishWeb(operation.cancelled ? "Conversao cancelada." : "Erro na conversao H.264.");
            }
            try { fs.unlinkSync(rawFile); } catch (e) {}
            finishWeb();
            setWorkLock(true, 95, "Importando MP4 no Premiere...");
            cs.evalScript('phImportFile("' + escJsx(finalMp4) + '", "_HubWeb", true)', function (r) {
              setWorkLock(false); setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
            });
          });
        });
        operation.child.stdout.on("data", function (chunk) {
          if (operation.cancelled) return;
          var match = String(chunk).match(/\[download\]\s+([0-9.]+)%/);
          if (match) {
            var progress = Number(match[1]);
            setWorkLock(true, 35 + Math.min(35, progress * 0.35), "Download " + progress + "%");
          }
        });
      });
    });
  });

  // ---- AUTO-CUT ----
  var autoCutReview = null;
  var autoCutWaveform = null;
  var autoCutLayout = "";
  var autoCutCacheId = null;
  var autoCutRequest = 0;
  function drawAutoCutWaveform(data, cutsData) {
    var canvas = document.getElementById("autocut-waveform");
    if (!canvas || !canvas.getContext) return;
    var width = Math.max(1, canvas.clientWidth || 320);
    var height = 82;
    var ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    var ctx = canvas.getContext("2d");
    ctx.scale(ratio, ratio);
    ctx.fillStyle = "#111116";
    ctx.fillRect(0, 0, width, height);
    if (!data || !data.peaks || !data.peaks.length || !data.duration) {
      ctx.fillStyle = "#898995";
      ctx.font = "11px sans-serif";
      ctx.fillText("Waveform indisponível para este áudio", 10, 44);
      return;
    }
    var cuts = String(cutsData || "").split(";");
    ctx.fillStyle = "rgba(255, 77, 90, 0.26)";
    for (var c = 0; c < cuts.length; c++) {
      var range = cuts[c].split(",");
      var start = Number(range[0]);
      var end = Number(range[1]);
      if (!isFinite(start) || !isFinite(end) || end <= start) continue;
      ctx.fillRect(Math.max(0, start / data.duration * width), 0, Math.max(1, (end - start) / data.duration * width), height);
    }
    ctx.fillStyle = "#ffcb05";
    var step = width / data.peaks.length;
    for (var i = 0; i < data.peaks.length; i++) {
      var amplitude = Math.max(1, data.peaks[i] * (height * 0.46));
      ctx.fillRect(i * step, (height - amplitude) / 2, Math.max(1, step * 0.72), amplitude);
    }
  }
  function updateAutoCutReview() {
    if (!autoCutReview) return;
    var selected = PHAutoCutIntervals.selected(autoCutReview).filter(function (cut) { return isFinite(cut.start) && isFinite(cut.end) && cut.start >= 0 && cut.end > cut.start; });
    var cutsData = selected.map(function (cut) { return cut.start.toFixed(3) + "," + cut.end.toFixed(3); }).join(";");
    drawAutoCutWaveform(autoCutWaveform, cutsData);
    var summary = PHAutoCutIntervals.estimate(autoCutReview, autoCutWaveform ? autoCutWaveform.duration : 0);
    var estimate = document.getElementById("autocut-estimate");
    if (estimate) estimate.textContent = summary.count + " cortes selecionados · " + summary.removed.toFixed(2) + "s removidos · duração final estimada: " + summary.finalDuration.toFixed(2) + "s";
  }
  function showAutoCutReview(cutsData, waveformData, layout, cacheId) {
    var list = document.getElementById("autocut-review");
    var actions = document.getElementById("autocut-review-actions");
    var estimate = document.getElementById("autocut-estimate");
    if (!list || !actions || !estimate) return;
    autoCutLayout = layout;
    autoCutWaveform = waveformData;
    autoCutCacheId = cacheId || null;
    autoCutReview = PHAutoCutIntervals.parse(cutsData);
    list.textContent = "";
    autoCutReview.forEach(function (cut, index) {
      var row = document.createElement("div"); row.className = "autocut-cut-row";
      var check = document.createElement("input"); check.type = "checkbox"; check.checked = true; check.setAttribute("aria-label", "Incluir corte " + (index + 1));
      var start = document.createElement("input"); start.type = "number"; start.min = "0"; start.max = "14400"; start.step = "0.001"; start.value = cut.start.toFixed(3); start.title = "Início do intervalo em segundos";
      var end = document.createElement("input"); end.type = "number"; end.min = "0"; end.max = "14400"; end.step = "0.001"; end.value = cut.end.toFixed(3); end.title = "Fim do intervalo em segundos";
      check.addEventListener("change", function () { cut.enabled = check.checked; updateAutoCutReview(); });
      function changed() { cut.start = Number(start.value); cut.end = Number(end.value); updateAutoCutReview(); }
      start.addEventListener("change", changed); end.addEventListener("change", changed);
      row.appendChild(check); row.appendChild(start); row.appendChild(end); list.appendChild(row);
    });
    list.style.display = autoCutReview.length ? "block" : "none";
    actions.style.display = autoCutReview.length || autoCutCacheId ? "flex" : "none";
    document.getElementById("btn-autocut-apply").style.display = autoCutReview.length ? "" : "none";
    document.getElementById("btn-autocut-recalc").style.display = autoCutCacheId ? "" : "none";
    estimate.style.display = autoCutReview.length ? "block" : "none";
    updateAutoCutReview();
  }
  function applyAutoCutReview() {
    var cutsData;
    try { cutsData = PHAutoCutIntervals.serialize(autoCutReview || []); }
    catch (validationError) { setStatus(validationError.message, "err"); return; }
    var summary = PHAutoCutIntervals.estimate(autoCutReview, autoCutWaveform ? autoCutWaveform.duration : 0);
    var seconds = summary.removed;
    if (!window.confirm("Aplicar " + summary.count + " cortes (" + seconds.toFixed(2) + "s) em uma cópia da sequência ativa?")) return;
    setWorkLock(true, 95, "Cortando silêncios na cópia da timeline...");
    cs.evalScript('phAutoCutTimeline("' + escJsx(cutsData) + '", ' + (document.getElementById("cut-close-gaps").checked ? "true" : "false") + ', "' + escJsx(autoCutLayout) + '")', function (cutRes) {
      setWorkLock(false);
      setStatus(cutRes.replace(/^(OK|ERR):/, ""), cutRes.indexOf("OK:") === 0 ? "ok" : "err");
    });
  }
  on("btn-autocut-apply", "click", applyAutoCutReview);
  on("btn-autocut-recalc", "click", function () {
    if (!autoCutCacheId) { setStatus("Esta análise não possui áudio reutilizável; rode o Auto-Cut novamente.", "err"); return; }
    var request = ++autoCutRequest;
    var margin = parseFloat(document.getElementById("cut-margin").value);
    if (!isFinite(margin)) margin = 0.18;
    setWorkLock(true, 5, "Recalculando os cortes sem remixar o áudio...");
    engineCall("/ai/autocut-recalculate", { cacheId: autoCutCacheId,
      thresholdDb: parseFloat(document.getElementById("cut-threshold").value), minDuration: 0.45, margin: margin
    }).then(function (startRes) {
      if (!startRes || !startRes.ok) throw new Error((startRes && startRes.error) || "Não foi possível recalcular.");
      return pollJob(startRes.jobId, function (j) { setWorkLock(true, j.progress, j.stage); });
    }).then(function (doneJob) {
      setWorkLock(false);
      if (request !== autoCutRequest) return;
      showAutoCutReview(doneJob.result.cutsData, doneJob.result.waveform, autoCutLayout, doneJob.result.cacheId);
      setStatus(autoCutReview.length ? "Análise atualizada sobre o áudio em cache. Revise os intervalos." : "Nenhum silêncio para cortar.", "ok");
    }).catch(function (error) { setWorkLock(false); setStatus(error.message || "Falha ao recalcular Auto-Cut.", "err"); });
  });
  function discardAutoCutReview() {
    autoCutRequest++;
    showAutoCutReview("", null, "", null);
  }
  on("btn-autocut-discard", "click", discardAutoCutReview);
  on("cut-analysis-track", "change", discardAutoCutReview);
  on("btn-autocut", "click", function () {
    discardAutoCutReview();
    var request = autoCutRequest;
    setWorkLock(true, 5, "Conectando na Engine...");
    ensureEngineRunning().then(function (health) {
      if (!health || !health.ok) { setWorkLock(false); setStatus("Engine offline.", "err"); return; }
      cs.evalScript("phGetSequenceAudioLayout(true)", function (layoutRes) {
        if (!layoutRes || layoutRes.indexOf("OK:") !== 0) {
          setWorkLock(false); setStatus((layoutRes || "Abra uma sequencia.").replace(/^ERR:/, ""), "err"); return;
        }
        var layoutStr = layoutRes.slice(3);
        var analysisSelect = document.getElementById("cut-analysis-track");
        var analysisTrack = analysisSelect ? analysisSelect.value : "all";
        if (analysisSelect) {
          var previousTrack = analysisSelect.value; var availableTracks = Object.create(null);
          layoutStr.split(/\r?\n/).slice(1).forEach(function (line) {
            if (line.indexOf("@sequence|") === 0) return;
            var track = parseInt(line.split("|")[0], 10);
            if (isFinite(track) && track >= 0) availableTracks[track] = true;
          });
          analysisSelect.innerHTML = '<option value="all">Todas as trilhas de áudio</option>';
          Object.keys(availableTracks).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (track) {
            var option = document.createElement("option"); option.value = track; option.textContent = "Somente trilha A" + (Number(track) + 1); analysisSelect.appendChild(option);
          });
          if (Array.prototype.some.call(analysisSelect.options, function (option) { return option.value === previousTrack; })) analysisSelect.value = previousTrack;
          analysisTrack = analysisSelect.value;
        }
        var th = parseFloat(document.getElementById("cut-threshold").value) || -32;
        var mg = parseFloat(document.getElementById("cut-margin").value);
        if (!isFinite(mg)) mg = 0.18;
        engineCall("/ai/autocut-sequence", {
          layout: layoutStr, thresholdDb: th, minDuration: 0.45, margin: mg, analysisTrack: analysisTrack
        }).then(function (startRes) {
          if (!startRes || !startRes.ok) throw new Error((startRes && startRes.error) || "Erro no Auto-Cut.");
          return pollJob(startRes.jobId, function (j) { setWorkLock(true, j.progress, j.stage); });
        }).then(function (doneJob) {
          if (request !== autoCutRequest) { setWorkLock(false); return; }
          showAutoCutReview(doneJob.result.cutsData, doneJob.result.waveform, layoutStr, doneJob.result.cacheId);
          setWorkLock(false);
          setStatus(autoCutReview.length ? "Revise os intervalos, edite limites ou desative cortes antes de aplicar." : "Nenhum silêncio para cortar.", "ok");
        }).catch(function (err) {
          setWorkLock(false); setStatus(err.message || "Erro no Auto-Cut.", "err");
        });
      });
    });
  });


  // ---- v1.1.1: MEDIR RUIDO REAL (AUTO-CUT 2.0) ----
  on("btn-measure-noise", "click", function () {
    setStatus("Medindo piso de ruído real do microfone...", "");
    cs.evalScript("phGetSequenceAudioLayout()", function (rawLayout) {
      if (!rawLayout || rawLayout.indexOf("OK:") !== 0) {
        setStatus((rawLayout || "Abra uma sequência com áudio primeiro.").replace(/^ERR:/, ""), "err");
        return;
      }
      var layoutStr = rawLayout.slice(3);
      ensureEngineRunning().then(function () {
        return engineCall("/ai/measure-noise", { layout: layoutStr });
      }).then(function (r) {
        if (!r || !r.ok) { setStatus((r && r.error) || "Erro ao medir ruído.", "err"); return; }
        var sel = document.getElementById("cut-threshold");
        if (sel) {
          var opt = document.createElement("option");
          opt.value = String(r.recommendedDb);
          opt.textContent = "Calibrado (" + r.recommendedDb + " dB)";
          sel.appendChild(opt);
          sel.value = String(r.recommendedDb);
        }
        var adv = document.getElementById("adv-cut-box");
        if (adv) adv.style.display = "grid";
        setStatus("Ruído medido! Limiar ideal: " + r.recommendedDb + " dB (média " + r.meanVolume.toFixed(1) + " dB).", "ok");
      }).catch(function (err) {
        setStatus(err.message || "Falha ao medir ruído.", "err");
      });
    });
  });

  // ---- v1.1.1: AUTO-ZOOM (CAMADA DE AJUSTE V2/V3 OU DIRETO NO CLIPE) ----
  var selectedZoomStyle = "smooth";
  var zCards = document.querySelectorAll("#zoom-style-cards .cut-card");
  for (var zi = 0; zi < zCards.length; zi++) {
    (function (card) {
      card.addEventListener("click", function () {
        for (var j = 0; j < zCards.length; j++) zCards[j].classList.remove("active");
        card.classList.add("active");
        selectedZoomStyle = card.getAttribute("data-zstyle") || "smooth";
        invalidateAutoZoomPreview();
      });
    })(zCards[zi]);
  }

  var lastAutoZoomPlan = null;
  function renderAutoZoomPlan(plan) {
    var canvas = document.getElementById("autozoom-preview");
    var summary = document.getElementById("autozoom-plan-summary");
    if (!canvas || !plan) return;
    var width = Math.max(1, canvas.clientWidth || 320), height = 58, ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    var ctx = canvas.getContext("2d"); ctx.scale(ratio, ratio); ctx.fillStyle = "#111116"; ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#40404c"; ctx.fillRect(8, height / 2 - 1, width - 16, 2);
    var intervals = plan.intervals || [];
    for (var i = 0; i < intervals.length; i++) {
      var x = 8 + intervals[i].start / plan.duration * (width - 16);
      var w = Math.max(3, (intervals[i].end - intervals[i].start) / plan.duration * (width - 16));
      ctx.fillStyle = intervals[i].type === "pause" ? "#ff7f50" : "#ffcb05";
      ctx.fillRect(x, 12, w, 34);
      ctx.fillStyle = "#171717"; ctx.font = "9px sans-serif"; ctx.fillText(String(intervals[i].scale) + "%", x + 2, 33);
    }
    canvas.style.display = "block";
    if (summary) {
      var cuts = intervals.filter(function (item) { return item.type === "cut"; }).length;
      summary.textContent = intervals.length + " movimentos planejados · " + cuts + " gatilhos de corte · " + (intervals.length - cuts) + " pausas · duração " + Number(plan.zoomDuration).toFixed(1) + "s · intervalo mínimo " + Number(plan.minInterval).toFixed(1) + "s";
      summary.style.display = "block";
    }
  }
  function invalidateAutoZoomPreview() {
    lastAutoZoomPlan = null;
    var apply = document.getElementById("btn-autozoom-apply");
    if (apply) apply.style.display = "none";
  }
  ["zoom-target", "zoom-scale", "zoom-trigger", "zoom-duration", "zoom-min-interval", "zoom-analysis-track"].forEach(function (id) {
    on(id, "change", invalidateAutoZoomPreview);
  });
  on("btn-autozoom", "click", function () {
    setWorkLock(true, 20, "Planejando movimentos a partir dos cortes e pausas...");
    cs.evalScript("phGetSequenceAudioLayout(true)", function (rawLayout) {
      if (!rawLayout || rawLayout.indexOf("OK:") !== 0) {
        setWorkLock(false); setStatus((rawLayout || "Abra uma sequência ativa primeiro.").replace(/^ERR:/, ""), "err"); return;
      }
      var layoutStr = rawLayout.slice(3);
      var trackSelect = document.getElementById("zoom-analysis-track");
      if (trackSelect) {
        var oldValue = trackSelect.value; var tracks = Object.create(null);
        layoutStr.split(/\r?\n/).slice(1).forEach(function (line) {
          if (line.indexOf("@sequence|") === 0) return;
          var track = parseInt(line.split("|")[0], 10);
          if (isFinite(track) && track >= 0) tracks[track] = true;
        });
        trackSelect.innerHTML = '<option value="all">Analisar todas as trilhas de áudio</option>';
        Object.keys(tracks).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (track) {
          var option = document.createElement("option"); option.value = track; option.textContent = "Analisar trilha A" + (Number(track) + 1); trackSelect.appendChild(option);
        });
        if (Array.prototype.some.call(trackSelect.options, function (option) { return option.value === oldValue; })) trackSelect.value = oldValue;
      }
      ensureEngineRunning().then(function () {
        return engineCall("/ai/autozoom-sequence", {
          layout: layoutStr, style: selectedZoomStyle,
          analysisTrack: trackSelect ? trackSelect.value : "all",
          trigger: (document.getElementById("zoom-trigger") || {}).value || "both",
          duration: Number((document.getElementById("zoom-duration") || {}).value) || 3.2,
          minInterval: Number((document.getElementById("zoom-min-interval") || {}).value) || 6,
          zoomScale: Number((document.getElementById("zoom-scale") || {}).value) || 118
        });
      }).then(function (result) {
        if (!result || !result.ok) throw new Error((result && result.error) || "Erro ao planejar Auto-Zoom.");
        lastAutoZoomPlan = { result: result, layout: layoutStr, target: (document.getElementById("zoom-target") || {}).value || "adjustment",
          style: selectedZoomStyle, scale: Number((document.getElementById("zoom-scale") || {}).value) || 118,
          template: path.join(EXT_DIR, "assets", "hub-adjustment-layer.prproj") };
        renderAutoZoomPlan(result);
        var apply = document.getElementById("btn-autozoom-apply");
        if (apply) apply.style.display = result.count ? "block" : "none";
        setWorkLock(false);
        setStatus(result.count ? "Plano temporal pronto. Revise a prévia antes de aplicar." : "Nenhum corte ou pausa elegível para zoom nessa seleção.", result.count ? "ok" : "");
      }).catch(function (err) { setWorkLock(false); setStatus(err.message || "Erro ao planejar Auto-Zoom.", "err"); });
    });
  });
  on("btn-autozoom-apply", "click", function () {
    if (!lastAutoZoomPlan || !lastAutoZoomPlan.result.intervalsData) return;
    if (!window.confirm("Aplicar " + lastAutoZoomPlan.result.count + " movimentos pré-visualizados à sequência? O Premiere rejeitará a aplicação se ela tiver mudado desde a análise.")) return;
    setWorkLock(true, 75, "Aplicando o plano revisado no Adobe Premiere...");
    var plan = lastAutoZoomPlan;
    var cmd = 'phApplyAutoZoom("' + escJsx(plan.target) + '", "' + escJsx(plan.style) + '", ' + plan.scale + ', "' + escJsx(plan.result.intervalsData) + '", "' + escJsx(plan.template) + '", "' + escJsx(plan.layout) + '")';
    cs.evalScript(cmd, function (res) {
      setWorkLock(false); setStatus(String(res || "").replace(/^(OK|ERR):/, ""), String(res || "").indexOf("OK:") === 0 ? "ok" : "err");
    });
  });

  // ---- v1.1.1: CAPITULOS AUTOMATICOS YOUTUBE (IA OFFLINE) ----
  var lastChaptersMarkersData = "";
  var lastChaptersTxtPath = "";
  function saveEditedChapters() {
    var out = document.getElementById("chapters-output");
    if (!out) throw new Error("Editor de capítulos indisponível.");
    var parsed = chapterEdit.parseYoutubeChapterText(out.value);
    lastChaptersMarkersData = parsed.markersData;
    out.value = parsed.text;
    if (lastChaptersTxtPath) fs.writeFileSync(lastChaptersTxtPath, parsed.text + "\n", "utf8");
    return parsed;
  }
  on("btn-gen-chapters", "click", function () {
    var density = (document.getElementById("chap-density") || {}).value || "normal";
    setWorkLock(true, 8, "Lendo sequência ativa para gerar capítulos...");
    cs.evalScript("phGetSequenceAudioLayout()", function (rawLayout) {
      if (!rawLayout || rawLayout.indexOf("OK:") !== 0) {
        setWorkLock(false);
        setStatus((rawLayout || "Abra uma sequência ativa.").replace(/^ERR:/, ""), "err");
        return;
      }
      var layoutStr = rawLayout.slice(3);
      var parsedSeqName = (layoutStr.split(/\r?\n/)[0] || "video").trim();
      cs.evalScript("phGetProjectDir()", function (projDir) {
        ensureEngineRunning().then(function () {
          return engineCall("/ai/chapters-sequence", {
            layout: layoutStr,
            projectDir: (projDir && projDir.indexOf("ERR:") !== 0) ? projDir : "",
            seqName: parsedSeqName,
            density: density
          });
        }).then(function (startRes) {
          if (!startRes || !startRes.ok || !startRes.jobId) throw new Error((startRes && startRes.error) || "Erro ao iniciar capítulos.");
          return pollJob(startRes.jobId, function (j) {
            setWorkLock(true, j.progress || j.percent || 15, j.stage || "Gerando capítulos...");
          });
        }).then(function (doneJob) {
          var res = doneJob.result || {};
          lastChaptersMarkersData = res.markersData || "";
          var box = document.getElementById("chapters-box");
          var out = document.getElementById("chapters-output");
          var info = document.getElementById("chapters-path-info");
          lastChaptersTxtPath = res.txtPath || "";
          if (out) out.value = res.youtubeText || "";
          if (info) info.textContent = "Salvo em: " + (res.txtPath || "_HubCapitulos");
          if (box) box.style.display = "block";

          var autoMarkEl = document.getElementById("chap-auto-markers");
          var shouldMark = !autoMarkEl || autoMarkEl.checked;
          if (shouldMark && lastChaptersMarkersData) {
            setWorkLock(true, 95, "Inserindo marcadores de capítulos na timeline...");
            cs.evalScript('phAddChapterMarkers("' + escJsx(lastChaptersMarkersData) + '")', function (mkRes) {
              setWorkLock(false);
              setStatus("Capítulos prontos + .TXT salvo! " + String(mkRes || "").replace(/^(OK|ERR):/, ""), "ok");
            });
          } else {
            setWorkLock(false);
            setStatus("Capítulos prontos + .TXT salvo na pasta do projeto!", "ok");
          }
        }).catch(function (err) {
          setWorkLock(false);
          setStatus(err.message || "Erro ao gerar capítulos.", "err");
        });
      });
    });
  });

  on("btn-copy-chapters", "click", function () {
    var out = document.getElementById("chapters-output");
    if (!out || !out.value) return;
    try { saveEditedChapters(); } catch (e) { setStatus(e.message, "err"); return; }
    out.select();
    try { document.execCommand("copy"); } catch (e) {}
    setStatus("Capítulos copiados! Agora é só colar na descrição do YouTube.", "ok");
  });

  on("btn-save-chapters", "click", function () {
    try {
      var result = saveEditedChapters();
      setStatus(result.chapters.length + " capítulos validados e salvos; os marcadores usam os horários editados.", "ok");
    } catch (e) { setStatus(e.message, "err"); }
  });

  on("btn-mark-chapters", "click", function () {
    try { saveEditedChapters(); } catch (e) { setStatus(e.message, "err"); return; }
    if (!lastChaptersMarkersData) { setStatus("Gere os capítulos primeiro.", "err"); return; }
    cs.evalScript('phAddChapterMarkers("' + escJsx(lastChaptersMarkersData) + '")', function (mkRes) {
      setStatus(String(mkRes || "").replace(/^(OK|ERR):/, ""), String(mkRes || "").indexOf("OK:") === 0 ? "ok" : "err");
    });
  });

  on("btn-open-chapters-dir", "click", function () {
    if (!lastChaptersTxtPath) { setStatus("Gere os capítulos primeiro para abrir a pasta.", "err"); return; }
    ensureEngineRunning().then(function () {
      return engineCall("/system/open-folder", { path: lastChaptersTxtPath });
    }).then(function () {
      setStatus("Pasta _HubCapitulos aberta no Explorer!", "ok");
    }).catch(function (err) {
      setStatus(err.message || "Nao foi possivel abrir a pasta.", "err");
    });
  });

  // ---- v1.1.1: SUB-ABAS DA ABA LEGENDAS/IA ----
  function switchAiSubtab(name) {
    var btns = document.querySelectorAll("#ai-subtabs .ai-subtab");
    var panes = document.querySelectorAll("#tab-ai .ai-subpane");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("active", btns[i].getAttribute("data-subtab") === name);
    }
    for (var j = 0; j < panes.length; j++) {
      panes[j].classList.toggle("active", panes[j].id === "subpane-" + name);
    }
    try { localStorage.setItem("ph_ai_subtab", name); } catch (e) {}
    if (name === "engine") { syncPremiereContext(false); loadInstalledPluginsCompat(); }
  }

  var subBtns = document.querySelectorAll("#ai-subtabs .ai-subtab");
  for (var sb = 0; sb < subBtns.length; sb++) {
    (function (btn) {
      btn.addEventListener("click", function () {
        switchAiSubtab(btn.getAttribute("data-subtab") || "legendas");
      });
    })(subBtns[sb]);
  }
  try {
    var savedSub = localStorage.getItem("ph_ai_subtab");
    if (savedSub && document.getElementById("subpane-" + savedSub)) switchAiSubtab(savedSub);
  } catch (e) {}

  // ---- v1.1.1: INTEGRACAO VIVA PREMIERE <-> ENGINE 2.7 ----
  function renderBridgeGrid(ctx, eng) {
    var dot = document.getElementById("live-bridge-dot");
    var txt = document.getElementById("live-bridge-text");
    var grid = document.getElementById("bridge-grid");
    var hasSeq = ctx && ctx.sequenceName;
    if (dot) dot.className = hasSeq ? "live-dot" : "live-dot idle";
    if (txt) {
      if (hasSeq) {
        txt.textContent = (ctx.projectName || "Projeto") + " • " + ctx.sequenceName + " (" + ctx.width + "x" + ctx.height + " @ " + ctx.fps + "fps • " + ctx.duration + "s)";
      } else if (ctx && ctx.projectName) {
        txt.textContent = ctx.projectName + " • Nenhuma sequência ativa";
      } else {
        txt.textContent = "Premiere conectado • Abra um projeto ou sequência";
      }
    }
    if (grid) {
      var rows = [
        ["Projeto", (ctx && ctx.projectName) ? ctx.projectName : "Nenhum"],
        ["Sequência", hasSeq ? ctx.sequenceName : "Nenhuma ativa"],
        ["Formato", hasSeq ? (ctx.width + "x" + ctx.height + " @ " + ctx.fps + "fps") : "-"],
        ["RAM Engine", eng ? (eng.rssMB + " / " + eng.maxRamMB + " MB") : "-"],
        ["Threads IA", eng ? (eng.cpuThreads + " de " + eng.totalCpus + " núcleos") : "-"],
        ["Camada Ajuste", (ctx && ctx.hasAdjustmentLayer) ? "Pronta" : "Não criada"]
      ];
      grid.innerHTML = rows.map(function (r) {
        return '<div class="st-item"><span>' + r[0] + '</span><b>' + htmlText(r[1]) + '</b></div>';
      }).join("");
    }
  }

  function syncPremiereContext(showToast) {
    cs.evalScript("phGetPremiereContext()", function (raw) {
      var ctx = { projectName: "", projectPath: "", sequenceName: "", width: 0, height: 0, fps: 0, duration: 0, videoTracks: 0, audioTracks: 0, hasAdjustmentLayer: false };
      if (raw && raw.indexOf("OK:") === 0) {
        var p = raw.slice(3).split("|");
        ctx = {
          projectName: (p[0] || "").replace(/\.prproj$/i, ""),
          projectPath: p[1] || "",
          sequenceName: p[2] || "",
          width: parseInt(p[3], 10) || 0,
          height: parseInt(p[4], 10) || 0,
          fps: parseInt(p[5], 10) || 0,
          duration: parseFloat(p[6]) || 0,
          videoTracks: parseInt(p[7], 10) || 0,
          audioTracks: parseInt(p[8], 10) || 0,
          hasAdjustmentLayer: p[9] === "1"
        };
      }
      ensureEngineRunning().then(function () {
        return engineCall("/premiere/sync", ctx);
      }).then(function (res) {
        renderBridgeGrid(ctx, res && res.engine);
        return engineGet("/engine/performance").then(function (performance) {
          var select = document.getElementById("engine-performance-profile");
          var details = document.getElementById("engine-profile-details");
          if (select && performance && performance.ok) select.value = performance.profile;
          if (details && performance && performance.resources) {
            details.textContent = performance.resources.whisperThreads + " threads Whisper · " + performance.resources.ffmpegThreads + " FFmpeg · " + performance.resources.maxConcurrent + " tarefa(s) simultânea(s) · cache " + performance.resources.cacheBytes / 1073741824 + " GB";
          }
        }).catch(function () {}).then(function () {
        if (showToast) setStatus("Premiere sincronizado com a Engine!", "ok");
        });
      }).catch(function () {
        renderBridgeGrid(ctx, null);
      });
    });
  }

  on("engine-performance-profile", "change", function () {
    var select = this;
    engineCall("/engine/performance", { profile: select.value }).then(function (result) {
      if (!result || !result.ok) throw new Error((result && result.error) || "Falha ao aplicar perfil.");
      var config = result.resources || {};
      var details = document.getElementById("engine-profile-details");
      if (details) details.textContent = config.whisperThreads + " threads Whisper · " + config.ffmpegThreads + " FFmpeg · " + config.maxConcurrent + " tarefa(s) simultânea(s) · cache " + (config.cacheBytes / 1073741824).toFixed(1) + " GB";
      setStatus("Perfil " + result.profile + " aplicado e salvo localmente.", "ok");
    }).catch(function (err) {
      setStatus(err.message || "Não foi possível trocar o perfil.", "err");
      syncPremiereContext(false);
    });
  });

  on("btn-sync-premiere", "click", function () { syncPremiereContext(true); });
  on("btn-optimize-engine", "click", function () {
    ensureEngineRunning().then(function () {
      return engineCall("/engine/optimize", {});
    }).then(function (r) {
      setStatus("Cache limpo (" + (r.removedFiles || 0) + " arquivos, " + (r.freedMB || 0) + " MB liberados). RAM: " + (r.rssMB || 0) + " MB.", "ok");
      syncPremiereContext(false);
    }).catch(function (err) {
      setStatus(err.message || "Erro ao otimizar Engine.", "err");
    });
  });


  function loadInstalledPluginsCompat() {
    var listEl = document.getElementById("plugins-compat-list");
    var cntEl = document.getElementById("plugins-compat-count");
    if (!listEl) return;
    ensureEngineRunning().then(function () {
      return engineGet("/engine/plugins");
    }).then(function (r) {
      if (!r || !r.ok) return;
      var list = r.plugins || [];
      if (cntEl) cntEl.textContent = list.length + " plugins detectados";
      if (!list.length) {
        listEl.innerHTML = '<div class="plugin-row"><span class="plugin-row-name">Nenhum outro plugin CEP detectado.</span><span class="plugin-pill-ok">Pronto</span></div>';
        return;
      }
      listEl.innerHTML = list.map(function (pl) {
        return '<div class="plugin-row"><div><div class="plugin-row-name">' + htmlText(pl.name) + (pl.version ? ' <span style="color:var(--muted);font-weight:400;">v' + htmlText(pl.version) + '</span>' : '') + '</div><div class="plugin-row-note">' + htmlText(pl.note) + '</div></div><span class="plugin-pill-ok">Detectado</span></div>';
      }).join("");
    }).catch(function () {
      if (cntEl) cntEl.textContent = "Engine offline";
    });
  }


  // ---- v1.1.1: HUB EASE STUDIO (ARRASTAVEL + PREVIEW REAL + PRESETS + FAVORITOS) ----
  var DEFAULT_EASE_PRESETS = [
    { id: "snappy_yt", name: "Snappy YT", cat: "rapido", x1: 0.16, y1: 1.00, x2: 0.30, y2: 1.00 },
    { id: "expo_out", name: "Expo Out", cat: "rapido", x1: 0.12, y1: 0.98, x2: 0.20, y2: 1.00 },
    { id: "impacto", name: "Impacto In-Out", cat: "rapido", x1: 0.85, y1: 0.00, x2: 0.15, y2: 1.00 },
    { id: "cinema", name: "Cinema Suave", cat: "suave", x1: 0.25, y1: 0.10, x2: 0.25, y2: 1.00 },
    { id: "ease_io", name: "Suave In-Out", cat: "suave", x1: 0.42, y1: 0.00, x2: 0.58, y2: 1.00 },
    { id: "pop_over", name: "Pop Overshoot", cat: "elastico", x1: 0.34, y1: 1.38, x2: 0.64, y2: 1.00 },
    { id: "bounce_in", name: "Antecipação", cat: "elastico", x1: 0.60, y1: -0.32, x2: 0.35, y2: 1.25 },
    { id: "elastic_snap", name: "Elastic Snap", cat: "elastico", x1: 0.18, y1: 1.48, x2: 0.24, y2: 0.92 },
    { id: "soft_bounce", name: "Bounce Suave", cat: "elastico", x1: 0.28, y1: 1.22, x2: 0.42, y2: 0.96 },
    { id: "anticipate_out", name: "Antecipação Out", cat: "elastico", x1: 0.42, y1: -0.22, x2: 0.22, y2: 1.12 },
    { id: "smooth_stop", name: "Parada Cinemática", cat: "suave", x1: 0.18, y1: 0.74, x2: 0.24, y2: 1.00 },
    { id: "linear", name: "Linear Limpo", cat: "suave", x1: 0.00, y1: 0.00, x2: 1.00, y2: 1.00 }
  ];

  var currentEase = { x1: 0.16, y1: 1.0, x2: 0.30, y2: 1.0 };
  var activeEaseId = "snappy_yt";
  var activeEaseCat = "all";
  var customEasePresets = [];
  var favEaseIds = {};

  try { customEasePresets = JSON.parse(localStorage.getItem("ph_custom_curves") || "[]") || []; } catch (e) {}
  try { favEaseIds = JSON.parse(localStorage.getItem("ph_fav_curves") || "{}") || {}; } catch (e) {}

  function _evalBezierY(t, x1, y1, x2, y2) {
    function bx(u) { return 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u; }
    function bdx(u) { return 3 * (1 - u) * (1 - u) * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u * u * (1 - x2); }
    function by(u) { return 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u; }
    var u = t;
    for (var i = 0; i < 6; i++) {
      var dx = bdx(u);
      if (Math.abs(dx) < 1e-5) break;
      u = Math.max(0, Math.min(1, u - (bx(u) - t) / dx));
    }
    return by(u);
  }

  var _easeAnimRaf = null;
  var _easeAnimStart = 0;
  function runEasePreviewLoop() {
    if (_easeAnimRaf) cancelAnimationFrame(_easeAnimRaf);
    _easeAnimStart = performance.now();
    function tick(now) {
      var cycle = ((now - _easeAnimStart) % 1450) / 1450;
      var t = cycle < 0.72 ? (cycle / 0.72) : 1.0;
      var y = _evalBezierY(t, currentEase.x1, currentEase.y1, currentEase.x2, currentEase.y2);
      var dot = document.getElementById("ease-preview-dot");
      var box = document.getElementById("ease-scale-box");
      if (dot) dot.style.left = "calc(" + Math.max(-5, Math.min(105, y * 100)).toFixed(1) + "% - " + (y * 18).toFixed(1) + "px)";
      if (box) box.style.transform = "scale(" + (0.65 + y * 0.50).toFixed(3) + ")";
      _easeAnimRaf = requestAnimationFrame(tick);
    }
    _easeAnimRaf = requestAnimationFrame(tick);
  }

  function updateEaseGraph() {
    var x0 = 15, y0 = 108, w = 190, h = 86;
    var cx1 = x0 + currentEase.x1 * w;
    var cy1 = y0 - currentEase.y1 * h;
    var cx2 = x0 + currentEase.x2 * w;
    var cy2 = y0 - currentEase.y2 * h;
    var pathEl = document.getElementById("ease-path");
    var h1El = document.getElementById("ease-h1");
    var h2El = document.getElementById("ease-h2");
    var p1El = document.getElementById("ease-p1");
    var p2El = document.getElementById("ease-p2");
    var lbl  = document.getElementById("ease-coords-label");
    var x1Input = document.getElementById("ease-x1");
    var y1Input = document.getElementById("ease-y1");
    var x2Input = document.getElementById("ease-x2");
    var y2Input = document.getElementById("ease-y2");
    if (pathEl) pathEl.setAttribute("d", "M 15 108 C " + cx1.toFixed(1) + " " + cy1.toFixed(1) + ", " + cx2.toFixed(1) + " " + cy2.toFixed(1) + ", 205 22");
    if (h1El) { h1El.setAttribute("x2", cx1.toFixed(1)); h1El.setAttribute("y2", cy1.toFixed(1)); }
    if (h2El) { h2El.setAttribute("x2", cx2.toFixed(1)); h2El.setAttribute("y2", cy2.toFixed(1)); }
    if (p1El) { p1El.setAttribute("cx", cx1.toFixed(1)); p1El.setAttribute("cy", cy1.toFixed(1)); }
    if (p2El) { p2El.setAttribute("cx", cx2.toFixed(1)); p2El.setAttribute("cy", cy2.toFixed(1)); }
    if (lbl) lbl.textContent = currentEase.x1.toFixed(2) + ", " + currentEase.y1.toFixed(2) + ", " + currentEase.x2.toFixed(2) + ", " + currentEase.y2.toFixed(2);
    if (x1Input) x1Input.value = currentEase.x1.toFixed(2);
    if (y1Input) y1Input.value = currentEase.y1.toFixed(2);
    if (x2Input) x2Input.value = currentEase.x2.toFixed(2);
    if (y2Input) y2Input.value = currentEase.y2.toFixed(2);
    runEasePreviewLoop();
  }

  ["x1", "y1", "x2", "y2"].forEach(function (axis) {
    var input = document.getElementById("ease-" + axis);
    if (!input) return;
    input.addEventListener("change", function () {
      var minimum = axis.charAt(0) === "x" ? 0 : -0.5;
      var maximum = axis.charAt(0) === "x" ? 1 : 1.5;
      var value = Number(input.value);
      if (!isFinite(value)) value = currentEase[axis];
      currentEase[axis] = Math.max(minimum, Math.min(maximum, value));
      activeEaseId = "";
      updateEaseGraph();
      renderEaseLibrary();
    });
  });

  function renderEaseLibrary() {
    var lib = document.getElementById("ease-library");
    if (!lib) return;
    var all = customEasePresets.concat(DEFAULT_EASE_PRESETS);
    var filtered = all.filter(function (p) {
      if (activeEaseCat === "all") return true;
      if (activeEaseCat === "fav") return !!favEaseIds[p.id];
      if (activeEaseCat === "custom") return p.cat === "custom";
      return p.cat === activeEaseCat;
    });
    // Favoritos primeiro
    filtered.sort(function (a, b) {
      return (favEaseIds[b.id] ? 1 : 0) - (favEaseIds[a.id] ? 1 : 0);
    });
    if (!filtered.length) {
      lib.innerHTML = '<div style="grid-column:1/-1;font-size:10.5px;color:var(--muted);padding:10px;text-align:center;">Nenhum preset nesta categoria ainda.</div>';
      return;
    }
    lib.innerHTML = filtered.map(function (p) {
      var mx1 = (2 + p.x1 * 28).toFixed(1);
      var my1 = (19 - p.y1 * 16).toFixed(1);
      var mx2 = (2 + p.x2 * 28).toFixed(1);
      var my2 = (19 - p.y2 * 16).toFixed(1);
      var isFav = !!favEaseIds[p.id];
      var isAct = activeEaseId === p.id;
      return '<div class="ease-lib-item' + (isAct ? ' active' : '') + '" data-eid="' + htmlText(p.id) + '">' +
        '<svg class="ease-lib-mini" viewBox="0 0 32 22"><path d="M 2 19 C ' + mx1 + ' ' + my1 + ', ' + mx2 + ' ' + my2 + ', 30 3" fill="none" stroke="#ffcb05" stroke-width="2" stroke-linecap="round"/></svg>' +
        '<div class="ease-lib-info"><div class="ease-lib-name">' + htmlText(p.name) + '</div><div class="ease-lib-cat">' + htmlText(p.cat === "custom" ? "Meu Preset" : p.cat) + '</div></div>' +
        '<button class="ease-fav-btn' + (isFav ? ' fav' : '') + '" data-favid="' + htmlText(p.id) + '" title="Favoritar">' + (isFav ? '&#9733;' : '&#9734;') + '</button>' +
        '</div>';
    }).join("");

    var cards = lib.querySelectorAll(".ease-lib-item");
    for (var i = 0; i < cards.length; i++) {
      (function (el) {
        el.addEventListener("click", function (ev) {
          if (ev.target && ev.target.getAttribute("data-favid")) return;
          var id = el.getAttribute("data-eid");
          var found = all.filter(function (x) { return x.id === id; })[0];
          if (found) {
            activeEaseId = found.id;
            currentEase = { x1: found.x1, y1: found.y1, x2: found.x2, y2: found.y2 };
            updateEaseGraph();
            renderEaseLibrary();
          }
        });
      })(cards[i]);
    }
    var favs = lib.querySelectorAll(".ease-fav-btn");
    for (var f = 0; f < favs.length; f++) {
      (function (fb) {
        fb.addEventListener("click", function (ev) {
          ev.stopPropagation();
          var fid = fb.getAttribute("data-favid");
          favEaseIds[fid] = !favEaseIds[fid];
          try { localStorage.setItem("ph_fav_curves", JSON.stringify(favEaseIds)); } catch (e) {}
          renderEaseLibrary();
        });
      })(favs[f]);
    }
  }

  // Arrastar bolinhas P1 e P2 direto no SVG!
  var _dragHandle = null;
  var easeSvg = document.getElementById("ease-svg");
  if (easeSvg) {
    function _svgCoords(ev) {
      var rect = easeSvg.getBoundingClientRect();
      var sx = ((ev.clientX - rect.left) / rect.width) * 220;
      var sy = ((ev.clientY - rect.top) / rect.height) * 130;
      var nx = Math.max(0, Math.min(1, (sx - 15) / 190));
      var ny = Math.max(-0.45, Math.min(1.45, (108 - sy) / 86));
      return { x: +nx.toFixed(2), y: +ny.toFixed(2) };
    }
    easeSvg.addEventListener("mousedown", function (ev) {
      var pt = _svgCoords(ev);
      var d1 = Math.hypot(pt.x - currentEase.x1, pt.y - currentEase.y1);
      var d2 = Math.hypot(pt.x - currentEase.x2, pt.y - currentEase.y2);
      _dragHandle = d1 <= d2 ? "p1" : "p2";
      activeEaseId = "";
      if (_dragHandle === "p1") { currentEase.x1 = pt.x; currentEase.y1 = pt.y; }
      else { currentEase.x2 = pt.x; currentEase.y2 = pt.y; }
      updateEaseGraph();
    });
    window.addEventListener("mousemove", function (ev) {
      if (!_dragHandle) return;
      var pt = _svgCoords(ev);
      if (_dragHandle === "p1") { currentEase.x1 = pt.x; currentEase.y1 = pt.y; }
      else { currentEase.x2 = pt.x; currentEase.y2 = pt.y; }
      updateEaseGraph();
    });
    window.addEventListener("mouseup", function () {
      if (_dragHandle) { _dragHandle = null; renderEaseLibrary(); }
    });
  }

  // Categorias da barra de listas
  var catBtns = document.querySelectorAll("#ease-cat-bar .ease-cat-btn");
  for (var cb = 0; cb < catBtns.length; cb++) {
    (function (b) {
      b.addEventListener("click", function () {
        for (var k = 0; k < catBtns.length; k++) catBtns[k].classList.remove("active");
        b.classList.add("active");
        activeEaseCat = b.getAttribute("data-cat") || "all";
        renderEaseLibrary();
      });
    })(catBtns[cb]);
  }

  // Salvar preset personalizado
  on("btn-save-ease-preset", "click", function () {
    var inp = document.getElementById("ease-new-name");
    var name = inp ? String(inp.value || "").trim() : "";
    if (!name) { setStatus("Digite um nome para o seu preset de curva primeiro.", "err"); return; }
    var id = "custom_" + Date.now();
    customEasePresets.unshift({
      id: id,
      name: name,
      cat: "custom",
      x1: currentEase.x1,
      y1: currentEase.y1,
      x2: currentEase.x2,
      y2: currentEase.y2
    });
    favEaseIds[id] = true;
    activeEaseId = id;
    try {
      localStorage.setItem("ph_custom_curves", JSON.stringify(customEasePresets));
      localStorage.setItem("ph_fav_curves", JSON.stringify(favEaseIds));
    } catch (e) {}
    if (inp) inp.value = "";
    renderEaseLibrary();
    setStatus("Preset '" + name + "' salvo e favoritado no Hub Ease Studio!", "ok");
  });

  on("btn-apply-ease", "click", function () {
    var targetParam = (document.getElementById("ease-param-select") || {}).value || "transform_scale";
    setWorkLock(true, 45, "Aplicando curva Cubic-Bezier alinhada ao FPS real...", "curves");
    var cmd = "phApplyEaseCurveToSelectedClip(" + currentEase.x1 + ", " + currentEase.y1 + ", " + currentEase.x2 + ", " + currentEase.y2 + ', "' + escJsx(targetParam) + '")';
    cs.evalScript(cmd, function (res) {
      setWorkLock(false);
      setStatus(String(res || "").replace(/^(OK|ERR):/, ""), String(res || "").indexOf("OK:") === 0 ? "ok" : "err");
    });
  });

  on("btn-reset-ease", "click", function () {
    var targetParam = (document.getElementById("ease-param-select") || {}).value || "transform_scale";
    setWorkLock(true, 55, "Limpando keyframes intermediários da curva...", "curves");
    if (!window.confirm("Remover os keyframes intermediarios do parametro selecionado?")) return;
    cs.evalScript('phResetClipKeyframesToTwo("' + escJsx(targetParam) + '")', function (res) {
      setWorkLock(false);
      setStatus(String(res || "").replace(/^(OK|ERR):/, ""), String(res || "").indexOf("OK:") === 0 ? "ok" : "err");
    });
  });

  // ---- v1.1.3: AUTO-ZOOM TEMPLATE .PRPROJ STATUS & INSTALADOR 1 CLIQUE ----
  function refreshAdjTemplateStatus() {
    var bar = document.getElementById("adj-tpl-bar");
    var stEl = document.getElementById("adj-tpl-status");
    var btnEl = document.getElementById("btn-install-adj-tpl");
    if (!bar || !stEl) return;
    ensureEngineRunning().then(function () {
      return engineGet("/assets/adj-template-status");
    }).then(function (r) {
      if (r && r.ok && r.exists) {
        bar.classList.add("ready");
        stEl.textContent = "Camada de Ajuste automática: Template .prproj pronto!";
        if (btnEl) btnEl.textContent = "Trocar .prproj";
      } else {
        bar.classList.remove("ready");
        stEl.textContent = "Sem template .prproj (usa V1 ou Camada do projeto)";
        if (btnEl) btnEl.textContent = "Instalar .prproj";
      }
    }).catch(function () {});
  }

  on("btn-install-adj-tpl", "click", function () {
    var fi = document.getElementById("adj-tpl-file-input");
    if (fi) fi.click();
  });
  on("adj-tpl-file-input", "change", function (ev) {
    var file = ev.target && ev.target.files && ev.target.files[0];
    if (!file || !file.path) return;
    ensureEngineRunning().then(function () {
      return engineCall("/assets/install-adj-template", { sourcePath: file.path });
    }).then(function (r) {
      if (r && r.ok) {
        setStatus("Template hub-adjustment-layer.prproj instalado! Auto-Zoom agora cria Camada de Ajuste sozinho.", "ok");
        refreshAdjTemplateStatus();
      } else {
        setStatus((r && r.error) || "Erro ao instalar template.", "err");
      }
    }).catch(function (err) {
      setStatus(err.message || "Erro ao instalar template.", "err");
    });
    ev.target.value = "";
  });

  // ---- v1.1.3: NIVELADOR HUB (ARRASTA & SOLTA + 1 CLIQUE NA TIMELINE) ----
  var lastLeveledResult = null;

  on("leveler-profile", "change", function () {
    var prof = (document.getElementById("leveler-profile") || {}).value;
    var lufsEl = document.getElementById("leveler-target-lufs");
    if (lufsEl) {
      if (prof === "podcast") lufsEl.value = "-14";
      else lufsEl.value = "-16";
    }
  });

  function runLevelerJob(payload) {
    setWorkLock(true, 10, "Iniciando Nivelador Hub (4 passadas FFmpeg)...", "leveler");
    ensureEngineRunning().then(function () {
      return engineCall("/audio/leveler", payload).then(function (r) {
        // Se uma Engine antiga ainda estiver rodando na porta 47821, reinicia automaticamente!
        if (r && !r.ok && String(r.error || "").indexOf("Rota desconhecida") !== -1) {
          setWorkLock(true, 8, "Atualizando Engine local para v2.9.4...", "leveler");
          return engineCall("/engine/shutdown", {}).catch(function () {}).then(function () {
            return new Promise(function (res) { setTimeout(res, 700); });
          }).then(function () {
            return ensureEngineRunning();
          }).then(function () {
            return engineCall("/audio/leveler", payload);
          });
        }
        return r;
      });
    }).then(function (r) {
      if (!r || !r.ok || !r.jobId) {
        throw new Error((r && r.error) || "Falha ao iniciar Nivelador Hub (reinicie o Premiere para atualizar a Engine).");
      }
      return pollJob(r.jobId, function (j) {
        if (!j) return;
        setWorkLock(true, j.progress || j.percent || 25, j.stage || "Nivelando voz...", "leveler");
      });
    }).then(function (j) {
      setWorkLock(false);
      if (!j || !j.result) throw new Error("Resultado do Nivelador vazio.");
      lastLeveledResult = j.result;
      var resBox = document.getElementById("leveler-result");
      if (resBox) resBox.style.display = "block";
      var bVal = document.getElementById("lvl-before-val");
      var bTp  = document.getElementById("lvl-before-tp");
      var aVal = document.getElementById("lvl-after-val");
      var aTp  = document.getElementById("lvl-after-tp");
      var pInf = document.getElementById("leveler-path-info");
      if (bVal) bVal.textContent = j.result.beforeLufs + " LUFS";
      if (bTp)  bTp.textContent  = "Antes (Pico: " + j.result.beforeTp + " dB)";
      if (aVal) aVal.textContent = j.result.afterLufs + " LUFS";
      if (aTp)  aTp.textContent  = "Depois (Pico: " + j.result.afterTp + " dB)";
      if (pInf) pInf.textContent = "Salvo em: " + j.result.outputPath;

      if (payload.mode === "sequence") {
        cs.evalScript('phImportLeveledAudioToTimeline("' + escJsx(j.result.outputPath) + '", "_HubAudio", "' + escJsx(payload.layout) + '")', function (insRes) {
          var ok = String(insRes || "").indexOf("OK:") === 0;
          setStatus("Voz nivelada (" + j.result.beforeLufs + " -> " + j.result.afterLufs + " LUFS)! " + String(insRes || "").replace(/^(OK|ERR):/, ""), ok ? "ok" : "err");
        });
      } else {
        setStatus("Áudio nivelado (" + j.result.beforeLufs + " -> " + j.result.afterLufs + " LUFS) salvo em _HubAudio!", "ok");
      }
    }).catch(function (err) {
      setWorkLock(false);
      setStatus((err && err.message) || "Erro no Nivelador Hub.", "err");
    });
  }

  on("btn-wl-cancel", "click", function () {
    if (cancelWebDownload()) { setStatus("Cancelando download ou conversao...", ""); return; }
    if (!cancellableJob) {
      setStatus("Aguarde uma etapa cancelavel.", "");
      return;
    }
    engineCall("/jobs/" + cancellableJob + "/cancel", {}).then(function (result) {
      if (!result.ok) throw new Error(result.error);
      setStatus("Cancelando operacao...", "");
    }).catch(function (err) { setStatus(err.message, "err"); });
  });

  function levelExternalFile(filePath) {
    if (!filePath) return;
    var profile = (document.getElementById("leveler-profile") || {}).value || "classic";
    var targetLufs = parseFloat((document.getElementById("leveler-target-lufs") || {}).value || "-16");
    cs.evalScript("phGetProjectDir()", function (projDir) {
      var cleanDir = (projDir && projDir.indexOf("ERR:") !== 0) ? String(projDir).trim() : "";
      runLevelerJob({
        mode: "file",
        filePath: filePath,
        projectDir: cleanDir,
        profile: profile,
        targetLufs: targetLufs
      });
    });
  }

  var lvlDrop = document.getElementById("leveler-dropzone");
  if (lvlDrop) {
    lvlDrop.addEventListener("click", function () {
      var fi = document.getElementById("leveler-file-input");
      if (fi) fi.click();
    });
    lvlDrop.addEventListener("dragover", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      lvlDrop.classList.add("dragover");
    });
    lvlDrop.addEventListener("dragleave", function () {
      lvlDrop.classList.remove("dragover");
    });
    lvlDrop.addEventListener("drop", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      lvlDrop.classList.remove("dragover");
      var f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      if (f && f.path) levelExternalFile(f.path);
    });
  }
  on("leveler-file-input", "change", function (ev) {
    var f = ev.target && ev.target.files && ev.target.files[0];
    if (f && f.path) levelExternalFile(f.path);
    ev.target.value = "";
  });

  on("btn-leveler-timeline", "click", function () {
    var profile = (document.getElementById("leveler-profile") || {}).value || "classic";
    var targetLufs = parseFloat((document.getElementById("leveler-target-lufs") || {}).value || "-16");
    setWorkLock(true, 6, "Lendo trilhas de áudio da sequência ativa...", "leveler");
    cs.evalScript("phGetSequenceAudioLayout(true)", function (rawLayout) {
      if (!rawLayout || rawLayout.indexOf("OK:") !== 0) {
        setWorkLock(false);
        setStatus(String(rawLayout || "Nenhuma sequência ativa no Premiere.").replace(/^ERR:/, ""), "err");
        return;
      }
      var layoutStr = rawLayout.slice(3);
      cs.evalScript("phGetProjectDir()", function (projDir) {
        cs.evalScript("phGetSequenceInfo()", function (seqInfo) {
          var seqName = "sequencia";
          if (seqInfo && seqInfo.indexOf("OK:") === 0) {
            seqName = String(seqInfo.slice(3).split("|")[0] || "sequencia");
          }
          runLevelerJob({
            mode: "sequence",
            layout: layoutStr,
            projectDir: (projDir && projDir.indexOf("ERR:") !== 0) ? String(projDir).trim() : "",
            seqName: seqName,
            profile: profile,
            targetLufs: targetLufs
          });
        });
      });
    });
  });

  on("btn-leveler-insert", "click", function () {
    if (!lastLeveledResult || !lastLeveledResult.outputPath) return;
    cs.evalScript('phImportLeveledAudioToTimeline("' + escJsx(lastLeveledResult.outputPath) + '", "_HubAudio")', function (res) {
      setStatus(String(res || "").replace(/^(OK|ERR):/, ""), String(res || "").indexOf("OK:") === 0 ? "ok" : "err");
    });
  });

  on("btn-leveler-open-dir", "click", function () {
    if (!lastLeveledResult || !lastLeveledResult.outputPath) return;
    ensureEngineRunning().then(function () {
      return engineCall("/system/open-folder", { path: lastLeveledResult.outputPath });
    }).then(function () {
      setStatus("Pasta _HubAudio aberta no Explorer!", "ok");
    }).catch(function (err) {
      setStatus(err.message || "Erro ao abrir pasta.", "err");
    });
  });

  setTimeout(function () { updateEaseGraph(); renderEaseLibrary(); }, 400);
  setTimeout(function () { syncPremiereContext(false); loadInstalledPluginsCompat(); }, 1200);
  setInterval(function () { syncPremiereContext(false); }, 25000);

  // ---- DEPENDENCIES ----
  function refreshDeps() {
    var box = document.getElementById("deps-grid");
    if (!box) return;
    ensureEngineRunning().then(function (h) {
      if (!h || !h.ok) {
        box.innerHTML = '<div class="status-item" style="grid-column:span 2;"><span>Engine</span><span class="dot-miss">Offline</span></div>';
        return;
      }
      var rows = [
        ["Engine " + h.engine, (h.gpuCuda ? "GPU CUDA" : "CPU") + " (" + (h.indexedCount || 0) + ")"],
        ["ffmpeg", h.bins && h.bins.ffmpeg ? h.bins.ffmpeg.source : null],
        ["yt-dlp", h.bins && h.bins.ytdlp ? h.bins.ytdlp.source : null],
        ["deno / node", h.bins && h.bins.jsRuntime ? h.bins.jsRuntime.source : null],
        ["whisper-cli", h.bins && h.bins.whisper ? h.bins.whisper.source : null],
        ["Modelo PT-BR", h.bins && h.bins.model ? "OK (bin/)" : null]
      ];
      box.innerHTML = rows.map(function (r) {
        return '<div class="status-item"><span>' + r[0] + '</span><span class="' + (r[1] ? "dot-ok" : "dot-miss") + '">' + htmlText(r[1] || "Ausente") + '</span></div>';
      }).join("");
    });
  }
  on("btn-reload-deps", "click", refreshDeps);

  // ---- v0.9 AUTO-UPDATER (CLOUDFLARE WEBSOCKET + GITHUB PAGES FALLBACK) ----
  var APP_VERSION = readLocalManifest().version;
  document.getElementById("hub-version").textContent = "v" + APP_VERSION;
  var pendingRelease = null;
  var cloudSocketController = null;
  var cloudSocketState = "Conectando";
  var cloudHealthState = "Aguardando consulta";
  var cloudLatestVersion = "-";
  var cloudOnlineClients = "-";
  var cloudLastCheck = "-";
  var updateTrustState = "Ainda não verificado";
  var updateInstallerAvailable = false;
  var latestUpdateHistory = "Nenhuma atualização aplicada";
  var updateHistory = [];
  try {
    var storedHistory = JSON.parse(localStorage.getItem("ph_update_history") || "[]");
    if (Array.isArray(storedHistory)) updateHistory = storedHistory.slice(0, 5);
    if (updateHistory.length && updateHistory[0].message) latestUpdateHistory = updateHistory[0].message;
  } catch (e) {}

  function recordUpdateHistory(message) {
    latestUpdateHistory = String(message || "Atualização");
    updateHistory.unshift({ message: latestUpdateHistory, at: new Date().toLocaleString() });
    updateHistory = updateHistory.slice(0, 5);
    try { localStorage.setItem("ph_update_history", JSON.stringify(updateHistory)); } catch (e) {}
    renderCloudStatus();
  }

  function readLocalManifest() {
    try {
      if (fs && path) {
        var raw = fs.readFileSync(path.join(EXT_DIR, "version.json"), "utf8");
        return JSON.parse(raw);
      }
    } catch (e) {}
    return {
      version: "indisponível",
      updateWsUrl: "wss://premiere-hub-updates.gabrieltuliobr.workers.dev/ws"
    };
  }

  function compareVer(a, b) {
    var pa = String(a || "0.0.0").replace(/^v/i, "").split("-")[0].split(".").map(function (n) { return parseInt(n, 10) || 0; });
    var pb = String(b || "0.0.0").replace(/^v/i, "").split("-")[0].split(".").map(function (n) { return parseInt(n, 10) || 0; });
    for (var i = 0; i < 3; i++) {
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    }
    return 0;
  }

  function showUpdateBanner(release) {
    if (!release || release.authenticated !== true || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(release.version)) return;
    pendingRelease = release;
    var banner = document.getElementById("update-banner");
    var txt = document.getElementById("update-banner-text");
    if (txt) {
      txt.textContent = "Nova versão v" + release.version + " disponível!";
    }
    if (banner) banner.classList.add("show");
  }

  function openUpdateScreen(release) {
    var rel = release || pendingRelease;
    if (!rel || rel.authenticated !== true) return;
    pendingRelease = rel;
    var scr = document.getElementById("update-screen");
    var sub = document.getElementById("upd-modal-sub");
    var notes = document.getElementById("upd-notes");
    var progWrap = document.getElementById("upd-prog-wrap");
    var actIdle = document.getElementById("upd-actions-idle");
    var actDone = document.getElementById("upd-actions-done");
    var startButton = document.getElementById("btn-upd-start");
    if (sub) sub.textContent = "v" + APP_VERSION + " -> v" + rel.version + (rel.source ? " (" + rel.source + ")" : "");
    if (notes) notes.textContent = rel.notes || "Melhorias de desempenho, correções e novos recursos no Premiere Hub.";
    if (progWrap) progWrap.style.display = "none";
    if (actIdle) actIdle.style.display = "flex";
    if (actDone) actDone.style.display = "none";
    if (startButton) {
      startButton.disabled = !(rel.authenticated === true && updateInstallerAvailable);
      startButton.textContent = startButton.disabled ? "Instalação remota indisponível" : "Baixar e Instalar";
      startButton.title = startButton.disabled ? "Instale manualmente o pacote completo; a instalação remota segura não está disponível nesta versão." : "Baixar e conferir pacote assinado, depois fechar o Premiere para instalar.";
    }
    if (scr) scr.classList.add("show");
  }

  function closeUpdateScreen() {
    var scr = document.getElementById("update-screen");
    if (scr) scr.classList.remove("show");
  }

  function startApplyUpdate() {
    if (!pendingRelease || pendingRelease.authenticated !== true || !updateInstallerAvailable) {
      setStatus("Instalação remota indisponível: assinatura confiável ou instalador local ausente.", "err");
      return;
    }
    var progWrap = document.getElementById("upd-prog-wrap");
    var fill = document.getElementById("upd-prog-fill");
    var stage = document.getElementById("upd-stage-text");
    var pct = document.getElementById("upd-pct-text");
    var idle = document.getElementById("upd-actions-idle");
    var done = document.getElementById("upd-actions-done");
    var confirmed = window.confirm("Baixar e verificar Premiere Hub v" + pendingRelease.version + "? A instalação só termina depois que você fechar o Premiere.");
    if (!confirmed) return;
    if (progWrap) progWrap.style.display = "block";
    if (idle) idle.style.display = "none";
    if (done) done.style.display = "none";
    if (fill) fill.style.width = "3%";
    if (pct) pct.textContent = "3%";
    if (stage) stage.textContent = "Validando metadados assinados...";
    var release = pendingRelease;
    ensureEngineRunning().then(function () {
      return engineCall("/update/apply", {
        version: release.version, zipUrl: release.zipUrl, sha256: release.sha256,
        signatureFormat: release.signatureFormat, signature: release.signature,
        notes: release.notes, features: release.features, publishedAt: release.publishedAt
      });
    }).then(function (result) {
      if (!result || !result.ok || !result.jobId) throw new Error((result && result.error) || "Não foi possível iniciar a atualização.");
      var jobId = result.jobId;
      var finished = false;
      var poll = setInterval(function () {
        engineGet("/update/status?jobId=" + encodeURIComponent(jobId)).then(function (status) {
          if (!status || !status.ok || !status.job) return;
          var job = status.job;
          var progress = Math.max(0, Math.min(100, job.progress || 0));
          if (fill) fill.style.width = progress + "%";
          if (pct) pct.textContent = progress + "%";
          if (stage) stage.textContent = job.stage || "Atualizando...";
          if (job.status === "awaiting-close") {
            finished = true;
            clearInterval(poll);
            if (done) done.style.display = "flex";
            var reload = document.getElementById("btn-upd-reload");
            if (reload) reload.textContent = "Entendi, vou fechar o Premiere";
            recordUpdateHistory("v" + release.version + " autenticada; aguardando fechar o Premiere");
            updateTrustState = "Assinatura válida; pacote baixado e conferido";
            setStatus("Pacote v" + release.version + " conferido. Feche o Premiere para concluir com backup; depois abra novamente.", "ok");
          } else if (job.status === "error") {
            finished = true;
            clearInterval(poll);
            if (idle) idle.style.display = "flex";
            recordUpdateHistory("Falha em v" + release.version + ": " + (job.error || "instalação cancelada; versão atual preservada"));
            setStatus(job.error || "Falha na atualização; a instalação atual foi preservada.", "err");
          }
        }).catch(function () {
          if (!finished && parseInt(pct && pct.textContent, 10) >= 95) {
            finished = true;
            clearInterval(poll);
            if (stage) stage.textContent = "Feche o Premiere para concluir a instalação validada.";
            if (done) done.style.display = "flex";
          }
        });
      }, 450);
    }).catch(function (error) {
      if (idle) idle.style.display = "flex";
      if (stage) stage.textContent = error.message || "Falha ao atualizar.";
      setStatus(error.message || "Falha ao iniciar atualização.", "err");
    });
  }

  function renderCloudStatus() {
    var grid = document.getElementById("cloud-grid");
    if (!grid) return;
    var rows = [
      ["Engine local", document.getElementById("engine-badge") ? document.getElementById("engine-badge").textContent : "-"],
      ["WebSocket Cloudflare", cloudSocketState],
      ["Servidor Cloudflare", cloudHealthState],
      ["Versão publicada", cloudLatestVersion],
      ["Painéis conectados", cloudOnlineClients],
      ["Confiança da atualização", updateTrustState],
      ["Instalador remoto", updateInstallerAvailable ? "Disponível" : "Instalação manual"],
      ["Última atualização", latestUpdateHistory],
      ["Última consulta", cloudLastCheck]
    ];
    grid.innerHTML = rows.map(function (r) {
      return '<div class="st-item"><span>' + htmlText(r[0]) + '</span><b>' + htmlText(r[1]) + '</b></div>';
    }).join("");
    var history = document.getElementById("update-history");
    if (history) history.textContent = updateHistory.length ? "Histórico de atualizações\n" + updateHistory.map(function (item) { return item.at + " — " + item.message; }).join("\n") : "Histórico de atualizações: vazio";
  }

  function refreshCloudStatus() {
    var manifest = readLocalManifest();
    var latestUrl = manifest && manifest.updateWorkerHttpUrl;
    if (latestUrl !== "https://premiere-hub-updates.gabrieltuliobr.workers.dev/latest.json") {
      cloudHealthState = "URL do serviço não reconhecida";
      cloudLastCheck = new Date().toLocaleString();
      renderCloudStatus();
      return Promise.resolve();
    }
    cloudHealthState = "Consultando";
    renderCloudStatus();
    return new Promise(function (resolve) {
      var req = https.get("https://premiere-hub-updates.gabrieltuliobr.workers.dev/health", { timeout: 8000 }, function (res) {
        var raw = "";
        res.on("data", function (chunk) {
          raw += chunk;
          if (raw.length > 32768) req.destroy(new Error("Resposta grande demais"));
        });
        res.on("end", function () {
          cloudLastCheck = new Date().toLocaleString();
          try {
            var data = JSON.parse(raw);
            if (res.statusCode !== 200 || data.ok !== true || data.service !== "premiere-hub-updates") throw new Error("Resposta inválida");
            cloudHealthState = "Online";
            cloudLatestVersion = data.latestVersion || "Nenhuma";
            cloudOnlineClients = typeof data.onlineClients === "number" ? String(data.onlineClients) : "Indisponível";
          } catch (e) { cloudHealthState = "Resposta inválida"; }
          renderCloudStatus();
          resolve();
        });
        res.on("error", function () { cloudHealthState = "Falha de rede"; cloudLastCheck = new Date().toLocaleString(); renderCloudStatus(); resolve(); });
      });
      req.on("timeout", function () { req.destroy(new Error("timeout")); });
      req.on("error", function () { cloudHealthState = "Falha de rede"; cloudLastCheck = new Date().toLocaleString(); renderCloudStatus(); resolve(); });
    });
  }

  function checkUpdatesHttp(manual) {
    if (manual) setStatus("Verificando atualizações...", "");
    return ensureEngineRunning().then(function (health) {
      updateInstallerAvailable = !!(health && health.updateInstallerAvailable);
      return engineGet("/update/check");
    }).then(function (info) {
      if (info && info.ok && info.updateAvailable && info.release) {
        updateTrustState = "Assinatura Ed25519 válida";
        showUpdateBanner(info.release);
        if (manual) openUpdateScreen(info.release);
      } else if (info && info.ok && info.untrustedUpdateAvailable) {
        updateTrustState = "Versão encontrada; assinatura ausente ou inválida";
        if (manual) setStatus("Há uma versão mais nova, mas os metadados não têm uma assinatura confiável. A instalação foi bloqueada.", "err");
      } else if (manual) {
        updateTrustState = info && info.ok ? "Metadados verificados; nenhuma versão nova" : "Consulta indisponível";
        setStatus(info && info.ok && info.source !== "offline" ? "Premiere Hub v" + APP_VERSION + " está atualizado." : "Nenhuma fonte de atualização respondeu com metadados válidos.", "");
      }
      cloudLastCheck = new Date().toLocaleString();
      if (info && info.latestVersion) cloudLatestVersion = info.latestVersion;
      renderCloudStatus();
      return info;
    }).catch(function () {
      updateTrustState = "Consulta indisponível";
      cloudLastCheck = new Date().toLocaleString();
      renderCloudStatus();
      if (manual) setStatus("Não foi possível verificar atualizações agora (modo offline).", "");
    });
  }

  function connectUpdateSocket() {
    var manifest = readLocalManifest();
    var wsUrl = manifest && manifest.updateWsUrl;
    if (wsUrl !== "wss://premiere-hub-updates.gabrieltuliobr.workers.dev/ws" || typeof WebSocket === "undefined") return;
    if (cloudSocketController) cloudSocketController.close();
    cloudSocketController = cloudSocket.createUpdateSocket({
      url: wsUrl,
      version: APP_VERSION,
      onState: function (value) { cloudSocketState = value; renderCloudStatus(); },
      onRelease: function (release) {
        if (release && compareVer(release.version, APP_VERSION) > 0) checkUpdatesHttp(false);
      },
      onAnnouncement: function (title, message) { setStatus(title + ": " + message, "ok"); }
    });
    cloudSocketController.connect();
  }

  on("btn-check-update", "click", function () { checkUpdatesHttp(true); });
  on("btn-refresh-cloud", "click", function () { refreshCloudStatus().then(function () { return checkUpdatesHttp(true); }); });
  on("btn-open-update-screen", "click", function () { openUpdateScreen(pendingRelease); });
  on("btn-dismiss-update", "click", function () {
    var b = document.getElementById("update-banner");
    if (b) b.classList.remove("show");
  });
  on("btn-upd-cancel", "click", closeUpdateScreen);
  on("btn-upd-start", "click", startApplyUpdate);
  on("btn-upd-reload", "click", function () {
    if (latestUpdateHistory.indexOf("aguardando fechar") !== -1) {
      closeUpdateScreen();
      setStatus("Feche o Premiere para concluir a atualização; reabra após o instalador confirmar sucesso.", "ok");
      return;
    }
    ensureEngineRunning().then(function () { location.reload(); }).catch(function () { location.reload(); });
  });
  window.addEventListener("beforeunload", function () {
    if (cloudSocketController) cloudSocketController.close();
  });

  // ---- FIRST-LAUNCH TERMS MODAL ("EU ACEITO") ----
  function checkTermsAcceptance() {
    var modal = document.getElementById("terms-modal");
    var chk = document.getElementById("chk-accept-terms");
    var btn = document.getElementById("btn-accept-terms");
    if (!modal || !chk || !btn) return;
    if (localStorage.getItem("ph_terms_accepted") === "yes") return;

    chk.addEventListener("change", function () { btn.disabled = !chk.checked; });
    btn.addEventListener("click", function () {
      if (!chk.checked) return;
      localStorage.setItem("ph_terms_accepted", "yes");
      modal.classList.remove("show");
      ensureEngineRunning().then(function () {
        engineCall("/terms/accept", { version: APP_VERSION }).catch(function () {});
      }).catch(function () {});
      setStatus("Termos aceitos! Bem-vindo ao Premiere Hub v" + APP_VERSION + ".", "ok");
    });

    // Verifica tambem na Engine se ja foi aceito em outra sessao
    ensureEngineRunning().then(function () {
      return engineGet("/terms/status");
    }).then(function (st) {
      if (st && st.ok && st.accepted) {
        localStorage.setItem("ph_terms_accepted", "yes");
      } else {
        modal.classList.add("show");
      }
    }).catch(function () {
      modal.classList.add("show");
    });
  }


  // ---- SPLASH SCREEN ----
  (function initSplash() {
    var sp = document.getElementById("splash-screen");
    var vid = document.getElementById("splash-video");
    if (!sp) return;
    var closed = false;
    function closeSplash() {
      if (closed) return;
      closed = true;
      sp.classList.add("hide");
      setTimeout(function () { if (sp && sp.parentNode) sp.style.display = "none"; }, 480);
    }
    on("btn-skip-splash", "click", closeSplash);
    if (vid) {
      vid.addEventListener("ended", closeSplash);
      vid.addEventListener("error", closeSplash);
      var p = vid.play();
      if (p && p.catch) p.catch(closeSplash);
    }
    // Allow the original intro to finish, but never leave the panel trapped on it.
    setTimeout(closeSplash, 12000);
  })();


  function _moveGlassSlider(sliderId, containerEl, activeEl) {
    var sl = document.getElementById(sliderId);
    if (!sl || !containerEl || !activeEl || activeEl.style.display === "none") {
      if (sl) sl.style.opacity = "0";
      return;
    }
    var cRect = containerEl.getBoundingClientRect();
    var aRect = activeEl.getBoundingClientRect();
    if (!aRect.width) return;
    sl.style.opacity = "1";
    sl.style.width = aRect.width.toFixed(1) + "px";
    sl.style.transform = "translateX(" + (aRect.left - cRect.left - 4).toFixed(1) + "px)";
  }

  function updateGlassNavSliders() {
    var catNav = document.getElementById("cat-nav");
    var actCat = catNav && catNav.querySelector(".cat-btn.active");
    _moveGlassSlider("cat-pill-slider", catNav, actCat);
    var dock = document.getElementById("tool-dock");
    var actTool = dock && dock.querySelector(".tool-btn.active");
    if (dock && !dock.classList.contains("hidden") && actTool) {
      var sl = document.getElementById("tool-pill-slider");
      var dRect = dock.getBoundingClientRect();
      var tRect = actTool.getBoundingClientRect();
      if (sl && tRect.width) {
        sl.style.opacity = "1";
        sl.style.width = tRect.width.toFixed(1) + "px";
        sl.style.transform = "translateX(" + (tRect.left - dRect.left - 5).toFixed(1) + "px)";
      }
    }
  }
  window.addEventListener("resize", function () { requestAnimationFrame(updateGlassNavSliders); });

  // ---- BOOT ----
  try { var _st = localStorage.getItem("ph_active_tool"); if (_st) selectTool(_st); else selectTool("packs"); } catch (e) { selectTool("packs"); }
  loadLibrary();
  loadPasteHistory();
  renderPasteHistory();
  renderShortcuts();
  renderPacks();
  listUserPresets();
  renderCloudStatus();
  checkTermsAcceptance();
  ensureEngineRunning().then(function () {
    engineCall("/packs/reindex", {}).catch(function () {});
    engineGet("/update/last-status").then(function (result) {
      if (result && result.update && result.update.state && result.update.updatedAt) {
        var seen = localStorage.getItem("ph_update_status_seen");
        if (seen !== result.update.updatedAt) {
          localStorage.setItem("ph_update_status_seen", result.update.updatedAt);
          recordUpdateHistory("v" + result.update.version + ": " + result.update.message);
          if (result.update.state === "installed" || result.update.state === "failed") setStatus(result.update.message, result.update.state === "installed" ? "ok" : "err");
        }
      }
    }).catch(function () {});
    checkUpdatesHttp(false);
    connectUpdateSocket();
    refreshCloudStatus();
    setInterval(function () { checkUpdatesHttp(false); }, 30 * 60 * 1000);
    setInterval(refreshCloudStatus, 5 * 60 * 1000);
  });
})();
