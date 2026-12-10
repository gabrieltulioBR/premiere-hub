(function () {
  var cs = new CSInterface();
  var fs = require("fs");
  var path = require("path");
  var os = require("os");
  var cp = require("child_process");
  var http = require("http");

  var EXT_DIR = cs.getSystemPath(SystemPath.EXTENSION) || path.resolve(__dirname, "..");
  var DATA_DIR = path.join(os.homedir(), ".premiere-hub");
  var LIB_FILE = path.join(DATA_DIR, "library.json");
  var PASTE_HIST_FILE = path.join(DATA_DIR, "paste-history.json");
  var PRESETS_DIR = path.join(EXT_DIR, "presets");
  var ENGINE_SCRIPT = path.join(EXT_DIR, "engine", "server.js");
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
    autocut:  { icon: "&#9986;", title: "Calma, estamos fazendo seu Auto-Cut!", warn: "Não mexa na timeline enquanto cortamos os silêncios." },
    chapters: { icon: "&#128209;", title: "Calma, estamos montando seus Capítulos!", warn: "Não mexa no Premiere — gerando .TXT e barras coloridas." },
    autozoom: { icon: "&#127909;", title: "Aplicando Auto-Zoom Cinematográfico!", warn: "Segura a mão fora da timeline — animando keyframes Bezier." },
    captions: { icon: "&#128172;", title: "Criando suas Legendas IA Offline!", warn: "Não mexa no Premiere enquanto a mágica acontece." },
    download: { icon: "&#11015;", title: "Baixando & Preparando Mídia Web MP4...", warn: "Convertendo arquivo pronto para edição no Premiere." },
    default:  { icon: "&#9889;", title: "Premiere Hub trabalhando...", warn: "Calma — não mexa no Premiere enquanto isso!" }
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
  function engineCall(endpoint, payload) {
    return new Promise(function (resolve, reject) {
      var body = payload ? JSON.stringify(payload) : null;
      var req = http.request({
        hostname: "127.0.0.1",
        port: ENGINE_PORT,
        path: endpoint,
        method: payload ? "POST" : "GET",
        timeout: 8000,
        headers: body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {}
      }, function (res) {
        var data = "";
        res.on("data", function (c) { data += c; });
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

  function ensureEngineRunning() {
    return engineCall("/health").then(function (r) {
      updateEngineBadge(true, r && r.gpuCuda);
      return r;
    }).catch(function () {
      updateEngineBadge(false, false);
      return new Promise(function (resolve) {
        try {
          var child = cp.spawn(findNodeExe(), [ENGINE_SCRIPT], { detached: true, stdio: "ignore", windowsHide: true });
          child.unref();
        } catch (e) {}
        setTimeout(function () {
          engineCall("/health").then(function (r2) {
            updateEngineBadge(true, r2 && r2.gpuCuda);
            resolve(r2);
          }).catch(function () {
            updateEngineBadge(false, false);
            resolve(null);
          });
        }, 1100);
      });
    });
  }

  function pollJob(jobId, onTick) {
    return new Promise(function (resolve, reject) {
      function step() {
        engineCall("/jobs/" + jobId).then(function (j) {
          if (onTick) onTick(j);
          if (j.status === "done") return resolve(j);
          if (j.status === "error") return reject(new Error(j.error || "Erro na Engine"));
          setTimeout(step, 350);
        }).catch(reject);
      }
      step();
    });
  }

  // ---- STATE ----
  var isInternalDrag = false;
  var state = {
    packs: [],
    shortcuts: [],
    currentPack: null,
    currentDir: null,
    filter: "all",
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
      }
    } catch (e) {}
  }

  function saveLibrary() {
    try {
      fs.writeFileSync(LIB_FILE, JSON.stringify({ packs: state.packs, shortcuts: state.shortcuts }, null, 2), "utf8");
      engineCall("/packs/reindex", {}).catch(function () {});
    } catch (e) {}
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
      chip.innerHTML = "<span>&#9733; " + sc.name + '</span><span class="unpin" title="Remover">&times;</span>';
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

  // ---- TABS ----
  function switchTab(tabName) {
    var tabs = document.querySelectorAll(".tab");
    var panels = document.querySelectorAll(".panel");
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle("active", tabs[i].getAttribute("data-tab") === tabName);
    for (var j = 0; j < panels.length; j++) panels[j].classList.toggle("active", panels[j].id === "tab-" + tabName);
    if (tabName === "ai") refreshDeps();
  }
  var tabBtns = document.querySelectorAll(".tab");
  for (var tb = 0; tb < tabBtns.length; tb++) {
    tabBtns[tb].addEventListener("click", function () { switchTab(this.getAttribute("data-tab")); });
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
    var fileUrl = "file:///" + item.path.replace(/\\/g, "/");
    if (item.kind === "video") st.innerHTML = '<video controls autoplay loop src="' + encodeURI(fileUrl) + '"></video>';
    else if (item.kind === "audio") st.innerHTML = '<audio controls autoplay src="' + encodeURI(fileUrl) + '"></audio>';
    else if (item.kind === "image") st.innerHTML = '<img src="' + encodeURI(fileUrl) + '">';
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
      '<div class="folder-name" title="' + fObj.name + '">' + fObj.name + '</div>' +
      '<div class="folder-meta">' + (fObj.meta || fObj.packName || "Pasta") + '</div>';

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

  function buildMediaCard(it) {
    var card = document.createElement("div");
    card.className = "media-card";
    var thumbHtml = '<span class="media-badge">' + it.kind + '</span><span class="drag-pill">Arraste</span>';
    if (it.kind === "image") {
      thumbHtml += '<img loading="lazy" src="' + encodeURI("file:///" + it.path.replace(/\\/g, "/")) + '">';
    } else if (it.kind === "video") {
      thumbHtml += '<img loading="lazy" src="http://127.0.0.1:' + ENGINE_PORT + '/packs/thumb?path=' + encodeURIComponent(it.path) + '" onerror="this.style.display=\'none\'">';
    } else {
      thumbHtml += '<div style="font-size:22px;color:var(--yellow);">&#9835;</div>';
    }
    card.innerHTML =
      '<div class="media-thumb">' + thumbHtml + '</div>' +
      '<div class="media-body">' +
      '<div class="media-name" title="' + it.name + '">' + it.name + '</div>' +
      '<div class="media-btns">' +
      '<button class="prev">Ver</button>' +
      '<button class="imp">Projeto</button>' +
      '<button class="ins">Timeline</button>' +
      '</div></div>';

    attachPremiereDrag(card, it.path);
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
          if (kind && (state.filter === "all" || state.filter === kind)) mediaFiles.push({ name: name, path: full, kind: kind });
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
      chip.innerHTML = '<span>' + fname + '</span><span style="color:var(--yellow);font-size:9.5px;">' + ext.slice(1).toUpperCase() + '</span>';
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
        return '<option value="' + path.join(PRESETS_DIR, f).replace(/"/g, "&quot;") + '">' + f + '</option>';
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
    var ed = document.getElementById("caption-editor");
    var list = document.getElementById("ed-list");
    list.innerHTML = "";
    (transcriptObj.segments || []).forEach(function (seg, idx) {
      var row = document.createElement("div");
      row.className = "ed-row";
      row.innerHTML = '<span class="ed-time">' + fmtSecMini(seg.start) + '</span><input type="text" class="ed-input" data-idx="' + idx + '">';
      var inp = row.querySelector("input");
      inp.value = seg.text;
      inp.addEventListener("input", function () {
        state.lastTranscript.segments[idx].text = this.value;
      });
      list.appendChild(row);
    });
    ed.classList.add("open");
  }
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
    setWorkLock(true, 4, "Conectando na Engine 2.6...");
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

  function addPasteHistory(filePath) {
    prunePasteHistory();
    pasteHistory.unshift({ path: filePath, name: path.basename(filePath), createdAt: Date.now() });
    if (pasteHistory.length > 40) pasteHistory = pasteHistory.slice(0, 40);
    savePasteHistory();
    renderPasteHistory();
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
        '<div class="media-name" title="' + it.name + '">' + it.name + '</div>' +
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
        btn.disabled = false;
        if (err || (stdout || "").indexOf("SAVED") === -1) { setStatus("Nenhuma imagem encontrada no Ctrl+C.", "err"); return; }
        addPasteHistory(outFile);
        cs.evalScript('phImportFile("' + escJsx(outFile) + '", "_HubAssets", true)', function (r) {
          setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
        });
      });
    });
  });

  // ---- WEB MP4 DOWNLOAD ----
  on("btn-download-web", "click", function () {
    var u = document.getElementById("web-url").value.trim();
    if (!u) { setStatus("Cole um link primeiro.", "err"); return; }
    var fmt = document.getElementById("web-format").value;
    var qual = document.getElementById("web-quality").value;

    setWorkLock(true, 10, "Verificando Engine e yt-dlp...");
    ensureEngineRunning().then(function (health) {
      if (!health || !health.bins || !health.bins.ytdlp || !health.bins.ffmpeg) {
        setWorkLock(false); setStatus("yt-dlp ou ffmpeg ausente.", "err"); return;
      }
      cs.evalScript("phGetProjectDir()", function (projDir) {
        var outDir = projDir ? path.join(projDir, "_HubWeb") : path.join(os.homedir(), "Documents", "PremiereHub", "_HubWeb");
        try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) {}
        var stamp = Date.now();
        var rawTpl = path.join(outDir, "raw_" + stamp + ".%(ext)s");
        var args = ["--no-playlist", "-o", rawTpl];
        if (health.bins.jsRuntime) {
          var rtName = health.bins.jsRuntime.path.toLowerCase().indexOf("deno") !== -1 ? "deno:" : "node:";
          args.push("--js-runtimes", rtName + health.bins.jsRuntime.path);
        }
        if (fmt === "mp3") {
          args.push("-x", "--audio-format", "mp3", "--ffmpeg-location", path.dirname(health.bins.ffmpeg.path), u);
        } else {
          var qSel = qual === "720" ? "bv*[height<=720]+ba/b[height<=720]" : (qual === "1080" ? "bv*[height<=1080]+ba/b[height<=1080]" : "bv*+ba/b");
          args.push("-f", qSel, "--merge-output-format", "mp4", "--ffmpeg-location", path.dirname(health.bins.ffmpeg.path), u);
        }

        setWorkLock(true, 35, "Baixando mídia da web...");
        cp.execFile(health.bins.ytdlp.path, args, { windowsHide: true }, function (err) {
          if (err) { setWorkLock(false); setStatus("Erro ao baixar vídeo. Verifique o link.", "err"); return; }
          var files = fs.readdirSync(outDir).filter(function (f) { return f.indexOf("raw_" + stamp) === 0; });
          if (!files.length) { setWorkLock(false); setStatus("Arquivo baixado não encontrado.", "err"); return; }
          var rawFile = path.join(outDir, files[0]);
          if (fmt === "mp3") {
            setWorkLock(true, 92, "Importando MP3 no Premiere...");
            cs.evalScript('phImportFile("' + escJsx(rawFile) + '", "_HubWeb", true)', function (r) {
              setWorkLock(false); setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
            });
            return;
          }
          var finalMp4 = path.join(outDir, "web_" + stamp + ".mp4");
          setWorkLock(true, 72, "Convertendo para H.264 + AAC (Premiere)...");
          cp.execFile(health.bins.ffmpeg.path, [
            "-y", "-i", rawFile, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k", finalMp4
          ], { windowsHide: true }, function (err2) {
            try { fs.unlinkSync(rawFile); } catch (e) {}
            if (err2 || !fs.existsSync(finalMp4)) { setWorkLock(false); setStatus("Erro na conversão H.264.", "err"); return; }
            setWorkLock(true, 95, "Importando MP4 no Premiere...");
            cs.evalScript('phImportFile("' + escJsx(finalMp4) + '", "_HubWeb", true)', function (r) {
              setWorkLock(false); setStatus(r.replace(/^(OK|ERR):/, ""), r.indexOf("OK:") === 0 ? "ok" : "err");
            });
          });
        });
      });
    });
  });

  // ---- AUTO-CUT ----
  on("btn-autocut", "click", function () {
    setWorkLock(true, 5, "Conectando na Engine 2.6...");
    ensureEngineRunning().then(function (health) {
      if (!health || !health.ok) { setWorkLock(false); setStatus("Engine offline.", "err"); return; }
      cs.evalScript("phGetSequenceAudioLayout()", function (layoutRes) {
        if (!layoutRes || layoutRes.indexOf("OK:") !== 0) {
          setWorkLock(false); setStatus((layoutRes || "Abra uma sequencia.").replace(/^ERR:/, ""), "err"); return;
        }
        var th = parseFloat(document.getElementById("cut-threshold").value) || -32;
        var mg = parseFloat(document.getElementById("cut-margin").value) || 0.18;
        var closeGaps = document.getElementById("cut-close-gaps").checked;
        engineCall("/ai/autocut-sequence", {
          layout: layoutRes.slice(3), thresholdDb: th, minDuration: 0.45, margin: mg
        }).then(function (startRes) {
          if (!startRes || !startRes.ok) throw new Error((startRes && startRes.error) || "Erro no Auto-Cut.");
          return pollJob(startRes.jobId, function (j) { setWorkLock(true, j.progress, j.stage); });
        }).then(function (doneJob) {
          setWorkLock(true, 95, "Cortando silêncios direto na timeline...");
          cs.evalScript('phAutoCutTimeline("' + escJsx(doneJob.result.cutsData) + '", ' + (closeGaps ? "true" : "false") + ')', function (cutRes) {
            setWorkLock(false);
            setStatus(cutRes.replace(/^(OK|ERR):/, ""), cutRes.indexOf("OK:") === 0 ? "ok" : "err");
          });
        }).catch(function (err) {
          setWorkLock(false); setStatus(err.message || "Erro no Auto-Cut.", "err");
        });
      });
    });
  });


  // ---- v1.0.0: MEDIR RUIDO REAL (AUTO-CUT 2.0) ----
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

  // ---- v1.0.0: AUTO-ZOOM (CAMADA DE AJUSTE V2/V3 OU DIRETO NO CLIPE) ----
  var selectedZoomStyle = "smooth";
  var zCards = document.querySelectorAll("#zoom-style-cards .cut-card");
  for (var zi = 0; zi < zCards.length; zi++) {
    (function (card) {
      card.addEventListener("click", function () {
        for (var j = 0; j < zCards.length; j++) zCards[j].classList.remove("active");
        card.classList.add("active");
        selectedZoomStyle = card.getAttribute("data-zstyle") || "smooth";
      });
    })(zCards[zi]);
  }

  on("btn-autozoom", "click", function () {
    var target = (document.getElementById("zoom-target") || {}).value || "adjustment";
    var scale = (document.getElementById("zoom-scale") || {}).value || "118";
    setWorkLock(true, 20, "Calculando pontos de Auto-Zoom na sequência...");
    cs.evalScript("phGetSequenceAudioLayout()", function (rawLayout) {
      if (!rawLayout || rawLayout.indexOf("OK:") !== 0) {
        setWorkLock(false);
        setStatus((rawLayout || "Abra uma sequência ativa primeiro.").replace(/^ERR:/, ""), "err");
        return;
      }
      var layoutStr = rawLayout.slice(3);
      ensureEngineRunning().then(function () {
        return engineCall("/ai/autozoom-sequence", { layout: layoutStr, style: selectedZoomStyle });
      }).then(function (r) {
        if (!r || !r.ok) throw new Error((r && r.error) || "Erro ao calcular zoom.");
        setWorkLock(true, 75, "Aplicando Auto-Zoom no Adobe Premiere...");
        var cmd = 'phApplyAutoZoom("' + escJsx(target) + '", "' + escJsx(selectedZoomStyle) + '", ' + Number(scale) + ', "' + escJsx(r.intervalsData || "") + '")';
        cs.evalScript(cmd, function (res) {
          setWorkLock(false);
          setStatus(String(res || "").replace(/^(OK|ERR):/, ""), String(res || "").indexOf("OK:") === 0 ? "ok" : "err");
        });
      }).catch(function (err) {
        setWorkLock(false);
        setStatus(err.message || "Erro no Auto-Zoom.", "err");
      });
    });
  });

  // ---- v1.0.0: CAPITULOS AUTOMATICOS YOUTUBE (IA OFFLINE) ----
  var lastChaptersMarkersData = "";
  var lastChaptersTxtPath = "";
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
    out.select();
    try { document.execCommand("copy"); } catch (e) {}
    setStatus("Capítulos copiados! Agora é só colar na descrição do YouTube.", "ok");
  });

  on("btn-mark-chapters", "click", function () {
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

  // ---- v1.0.0: SUB-ABAS DA ABA LEGENDAS/IA ----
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

  // ---- v1.0.0: INTEGRACAO VIVA PREMIERE <-> ENGINE 2.7 ----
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
        return '<div class="st-item"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>';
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
        if (showToast) setStatus("Premiere sincronizado com a Engine 2.8!", "ok");
      }).catch(function () {
        renderBridgeGrid(ctx, null);
      });
    });
  }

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
      if (cntEl) cntEl.textContent = list.length + " plugins • Coexistência Ativa";
      if (!list.length) {
        listEl.innerHTML = '<div class="plugin-row"><span class="plugin-row-name">Nenhum outro plugin CEP detectado.</span><span class="plugin-pill-ok">Pronto</span></div>';
        return;
      }
      listEl.innerHTML = list.map(function (pl) {
        return '<div class="plugin-row"><div><div class="plugin-row-name">' + pl.name + (pl.version ? ' <span style="color:var(--muted);font-weight:400;">v' + pl.version + '</span>' : '') + '</div><div class="plugin-row-note">' + pl.note + '</div></div><span class="plugin-pill-ok">Compatível</span></div>';
      }).join("");
    }).catch(function () {
      if (cntEl) cntEl.textContent = "Engine offline";
    });
  }

  setTimeout(function () { syncPremiereContext(false); loadInstalledPluginsCompat(); }, 1200);
  setInterval(function () { syncPremiereContext(false); }, 25000);

  // ---- DEPENDENCIES ----
  function refreshDeps() {
    var box = document.getElementById("deps-grid");
    if (!box) return;
    ensureEngineRunning().then(function (h) {
      if (!h || !h.ok) {
        box.innerHTML = '<div class="status-item" style="grid-column:span 2;"><span>Engine 2.6</span><span class="dot-miss">Offline</span></div>';
        return;
      }
      var rows = [
        ["Engine 2.6", (h.gpuCuda ? "GPU CUDA" : "CPU") + " (" + (h.indexedCount || 0) + ")"],
        ["ffmpeg", h.bins && h.bins.ffmpeg ? h.bins.ffmpeg.source : null],
        ["yt-dlp", h.bins && h.bins.ytdlp ? h.bins.ytdlp.source : null],
        ["deno / node", h.bins && h.bins.jsRuntime ? h.bins.jsRuntime.source : null],
        ["whisper-cli", h.bins && h.bins.whisper ? h.bins.whisper.source : null],
        ["Modelo PT-BR", h.bins && h.bins.model ? "OK (bin/)" : null]
      ];
      box.innerHTML = rows.map(function (r) {
        return '<div class="status-item"><span>' + r[0] + '</span><span class="' + (r[1] ? "dot-ok" : "dot-miss") + '">' + (r[1] || "Ausente") + '</span></div>';
      }).join("");
    });
  }
  on("btn-reload-deps", "click", refreshDeps);

  // ---- v0.9 AUTO-UPDATER (CLOUDFLARE WEBSOCKET + GITHUB PAGES FALLBACK) ----
  var APP_VERSION = "1.0.0";
  var pendingRelease = null;
  var wsClient = null;
  var wsReconnectTimer = null;
  var wsRetryMs = 5000;

  function readLocalManifest() {
    try {
      if (fs && path) {
        var raw = fs.readFileSync(path.join(EXT_DIR, "version.json"), "utf8");
        return JSON.parse(raw);
      }
    } catch (e) {}
    return {
      version: APP_VERSION,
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
    if (!release || !release.version) return;
    pendingRelease = release;
    var banner = document.getElementById("update-banner");
    var txt = document.getElementById("update-banner-text");
    if (txt) {
      txt.innerHTML = 'Nova versão <b>v' + release.version + '</b> disponível!';
    }
    if (banner) banner.classList.add("show");
  }

  function openUpdateScreen(release) {
    var rel = release || pendingRelease;
    if (!rel) return;
    pendingRelease = rel;
    var scr = document.getElementById("update-screen");
    var sub = document.getElementById("upd-modal-sub");
    var notes = document.getElementById("upd-notes");
    var progWrap = document.getElementById("upd-prog-wrap");
    var actIdle = document.getElementById("upd-actions-idle");
    var actDone = document.getElementById("upd-actions-done");
    if (sub) sub.textContent = "v" + APP_VERSION + " -> v" + rel.version + (rel.source ? " (" + rel.source + ")" : "");
    if (notes) notes.textContent = rel.notes || "Melhorias de desempenho, correções e novos recursos no Premiere Hub.";
    if (progWrap) progWrap.style.display = "none";
    if (actIdle) actIdle.style.display = "flex";
    if (actDone) actDone.style.display = "none";
    if (scr) scr.classList.add("show");
  }

  function closeUpdateScreen() {
    var scr = document.getElementById("update-screen");
    if (scr) scr.classList.remove("show");
  }

  function startApplyUpdate() {
    if (!pendingRelease || !pendingRelease.zipUrl) {
      setStatus("Link do pacote de atualização ausente.", "err");
      return;
    }
    var progWrap = document.getElementById("upd-prog-wrap");
    var fill = document.getElementById("upd-prog-fill");
    var stageTxt = document.getElementById("upd-stage-text");
    var pctTxt = document.getElementById("upd-pct-text");
    var actIdle = document.getElementById("upd-actions-idle");
    var actDone = document.getElementById("upd-actions-done");
    if (progWrap) progWrap.style.display = "block";
    if (actIdle) actIdle.style.display = "none";
    if (fill) fill.style.width = "5%";
    if (stageTxt) stageTxt.textContent = "Conectando ao servidor de atualização...";
    if (pctTxt) pctTxt.textContent = "5%";

    ensureEngineRunning().then(function () {
      return engineCall("/update/apply", {
        zipUrl: pendingRelease.zipUrl,
        sha256: pendingRelease.sha256 || "",
        version: pendingRelease.version
      });
    }).then(function (res) {
      if (!res || !res.ok || !res.jobId) {
        throw new Error((res && res.error) || "Não foi possível iniciar a atualização.");
      }
      var jobId = res.jobId;
      var poll = setInterval(function () {
        engineGet("/update/status?jobId=" + encodeURIComponent(jobId)).then(function (st) {
          if (!st || !st.ok || !st.job) return;
          var j = st.job;
          var p = Math.max(0, Math.min(100, j.percent || 0));
          if (fill) fill.style.width = p + "%";
          if (stageTxt) stageTxt.textContent = j.stage || "Atualizando...";
          if (pctTxt) pctTxt.textContent = p + "%";
          if (j.status === "done") {
            clearInterval(poll);
            if (actDone) actDone.style.display = "flex";
            setStatus("Premiere Hub v" + pendingRelease.version + " instalado! Clique em Recarregar.", "ok");
          } else if (j.status === "error") {
            clearInterval(poll);
            if (stageTxt) stageTxt.textContent = "Erro: " + (j.error || "Falha ao atualizar.");
            if (actIdle) actIdle.style.display = "flex";
            setStatus("Erro na atualização: " + (j.error || ""), "err");
          }
        }).catch(function () {
          // Se a Engine ja estiver reiniciando aos 100%, conclui suavemente
          if (pctTxt && parseInt(pctTxt.textContent, 10) >= 94) {
            clearInterval(poll);
            if (fill) fill.style.width = "100%";
            if (stageTxt) stageTxt.textContent = "Atualização concluída! Pronto para recarregar.";
            if (pctTxt) pctTxt.textContent = "100%";
            if (actDone) actDone.style.display = "flex";
          }
        });
      }, 450);
    }).catch(function (err) {
      if (stageTxt) stageTxt.textContent = err.message || "Falha ao atualizar.";
      if (actIdle) actIdle.style.display = "flex";
      setStatus(err.message || "Falha ao atualizar.", "err");
    });
  }

  function checkUpdatesHttp(manual) {
    if (manual) setStatus("Verificando atualizações...", "");
    return ensureEngineRunning().then(function () {
      return engineGet("/update/check");
    }).then(function (info) {
      if (info && info.ok && info.updateAvailable && info.release) {
        showUpdateBanner(info.release);
        if (manual) openUpdateScreen(info.release);
      } else if (manual) {
        setStatus("Premiere Hub v" + APP_VERSION + " já está na última versão (Engine 2.6).", "ok");
      }
      return info;
    }).catch(function () {
      if (manual) setStatus("Não foi possível verificar atualizações agora (modo offline).", "");
    });
  }

  function connectUpdateSocket() {
    var manifest = readLocalManifest();
    var wsUrl = manifest && manifest.updateWsUrl;
    if (!wsUrl || typeof WebSocket === "undefined") return;
    try {
      if (wsClient) { try { wsClient.close(); } catch (e) {} }
      wsClient = new WebSocket(wsUrl);
      wsClient.onopen = function () {
        wsRetryMs = 5000;
        try { wsClient.send(JSON.stringify({ type: "hello", version: APP_VERSION })); } catch (e) {}
      };
      wsClient.onmessage = function (ev) {
        try {
          var msg = JSON.parse(ev.data);
          if ((msg.type === "latest" || msg.type === "update_available") && msg.release) {
            if (compareVer(msg.release.version, APP_VERSION) > 0) {
              msg.release.source = "tempo real (WebSocket)";
              showUpdateBanner(msg.release);
            }
          } else if (msg.type === "announcement" && msg.message) {
            setStatus((msg.title ? msg.title + ": " : "") + msg.message, "ok");
          }
        } catch (e) {}
      };
      wsClient.onclose = function () {
        clearTimeout(wsReconnectTimer);
        wsRetryMs = Math.min(60000, Math.round(wsRetryMs * 1.6));
        wsReconnectTimer = setTimeout(connectUpdateSocket, wsRetryMs);
      };
      wsClient.onerror = function () {
        try { wsClient.close(); } catch (e) {}
      };
    } catch (e) {}
  }

  on("btn-check-update", "click", function () { checkUpdatesHttp(true); });
  on("btn-open-update-screen", "click", function () { openUpdateScreen(pendingRelease); });
  on("btn-dismiss-update", "click", function () {
    var b = document.getElementById("update-banner");
    if (b) b.classList.remove("show");
  });
  on("btn-upd-cancel", "click", closeUpdateScreen);
  on("btn-upd-start", "click", startApplyUpdate);
  on("btn-upd-reload", "click", function () {
    ensureEngineRunning().then(function () { location.reload(); }).catch(function () { location.reload(); });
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
    setTimeout(closeSplash, 6600);
  })();

  // ---- BOOT ----
  loadLibrary();
  loadPasteHistory();
  renderPasteHistory();
  renderShortcuts();
  renderPacks();
  listUserPresets();
  checkTermsAcceptance();
  ensureEngineRunning().then(function () {
    engineCall("/packs/reindex", {}).catch(function () {});
    checkUpdatesHttp(false);
    connectUpdateSocket();
    setInterval(function () { checkUpdatesHttp(false); }, 30 * 60 * 1000);
  });
})();
