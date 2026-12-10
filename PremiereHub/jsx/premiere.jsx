// Premiere Hub v0.8.0 - ExtendScript Host (Premiere Pro 2018/2019 - 2025+)

function _phFindOrCreateBin(rootBin, binName) {
  for (var i = 0; i < rootBin.children.numItems; i++) {
    var item = rootBin.children[i];
    if (item && item.type === ProjectItemType.BIN && item.name === binName) return item;
  }
  return rootBin.createBin(binName);
}

function _phFindItemByPath(bin, normTarget) {
  for (var i = 0; i < bin.children.numItems; i++) {
    var child = bin.children[i];
    if (!child) continue;
    if (child.type === ProjectItemType.BIN) {
      var found = _phFindItemByPath(child, normTarget);
      if (found) return found;
    } else {
      try {
        var mp = child.getMediaPath();
        if (mp && mp.replace(/\\/g, "/").toLowerCase() === normTarget) return child;
      } catch (e) {}
    }
  }
  return null;
}

function phVerifyItemInBin(binName, fileName) {
  try {
    if (!app.project) return "NO";
    var root = app.project.rootItem;
    var bin = binName ? _phFindOrCreateBin(root, binName) : root;
    var targetLower = String(fileName || "").toLowerCase();
    for (var i = 0; i < bin.children.numItems; i++) {
      var child = bin.children[i];
      if (child && String(child.name || "").toLowerCase() === targetLower) return "YES";
    }
    return "NO";
  } catch (e) { return "NO"; }
}

function phGetProjectDir() {
  try {
    if (!app.project || !app.project.path) return "";
    var f = new File(app.project.path);
    return f.parent ? f.parent.fsName : "";
  } catch (e) { return ""; }
}

function phGetSequenceInfo() {
  try {
    if (!app.project || !app.project.activeSequence) return "ERR:Nenhuma sequencia ativa.";
    var seq = app.project.activeSequence;
    var w = 1920, h = 1080, fps = 30;
    try {
      var st = seq.getSettings();
      if (st) {
        if (st.videoFrameWidth > 0) w = st.videoFrameWidth;
        if (st.videoFrameHeight > 0) h = st.videoFrameHeight;
        if (st.videoFrameRate && st.videoFrameRate.seconds > 0) {
          fps = Math.round((1 / st.videoFrameRate.seconds) * 100) / 100;
        }
      }
    } catch (e) {}
    if (!w || !h) {
      try { w = seq.frameSizeHorizontal || 1920; h = seq.frameSizeVertical || 1080; } catch (e2) {}
    }
    if (fps < 10 || fps > 120) fps = 30;
    return "OK:" + w + "|" + h + "|" + fps + "|" + (seq.name || "Sequencia");
  } catch (e) { return "ERR:" + e.toString(); }
}

function phImportFile(filePath, binName, insertOnTimeline) {
  try {
    if (!app.project) return "ERR:Nenhum projeto aberto no Premiere.";
    var f = new File(filePath);
    if (!f.exists) return "ERR:Arquivo nao encontrado: " + filePath;

    var root = app.project.rootItem;
    var targetBin = binName ? _phFindOrCreateBin(root, binName) : root;
    var normTarget = f.fsName.replace(/\\/g, "/").toLowerCase();

    var importedItem = _phFindItemByPath(targetBin, normTarget);
    if (!importedItem) {
      var ok = app.project.importFiles([f.fsName], true, targetBin, false);
      if (!ok) return "ERR:Premiere nao conseguiu importar: " + f.name;
      importedItem = _phFindItemByPath(targetBin, normTarget);
    }

    if (insertOnTimeline && importedItem && app.project.activeSequence) {
      var seq = app.project.activeSequence;
      var pos = seq.getPlayerPosition();
      var ext = f.name.split(".").pop().toLowerCase();
      var isAudio = (ext === "mp3" || ext === "wav" || ext === "ogg" || ext === "m4a" || ext === "aac" || ext === "flac" || ext === "aiff");

      if (isAudio) {
        var aTrackIdx = Math.min(1, seq.audioTracks.numTracks - 1);
        if (aTrackIdx < 0) aTrackIdx = 0;
        seq.audioTracks[aTrackIdx].overwriteClip(importedItem, pos);
      } else {
        var vTrackIdx = seq.videoTracks.numTracks > 1 ? 1 : 0;
        var aTrackIdx2 = seq.audioTracks.numTracks > 1 ? 1 : 0;
        seq.insertClip(importedItem, pos, vTrackIdx, aTrackIdx2);
      }
      return "OK:Importado e inserido na timeline: " + f.name;
    }

    return "OK:Importado no projeto (" + (binName || "Raiz") + "): " + f.name;
  } catch (e) { return "ERR:" + e.toString(); }
}

function phCreateCaptionTrackFromSrt(srtPath, binName) {
  try {
    if (!app.project) return "ERR:Nenhum projeto aberto.";
    if (!app.project.activeSequence) return "ERR:Nenhuma sequencia ativa.";
    var f = new File(srtPath);
    if (!f.exists) return "ERR:SRT nao encontrado: " + srtPath;

    var root = app.project.rootItem;
    var targetBin = binName ? _phFindOrCreateBin(root, binName) : root;
    var normTarget = f.fsName.replace(/\\/g, "/").toLowerCase();

    var srtItem = _phFindItemByPath(targetBin, normTarget);
    if (!srtItem) {
      app.project.importFiles([f.fsName], true, targetBin, false);
      srtItem = _phFindItemByPath(targetBin, normTarget);
    }
    if (!srtItem) return "ERR:Nao foi possivel localizar o .SRT importado.";

    var seq = app.project.activeSequence;
    if (typeof seq.createCaptionTrack === "function") {
      var created = false;
      try { created = seq.createCaptionTrack(srtItem, 0, "Subtitle"); } catch (e1) {}
      if (!created) {
        try { created = seq.createCaptionTrack(srtItem, 0); } catch (e2) {}
      }
      if (created) return "OK:Legenda editavel criada direto na trilha de Legendas (C1)!";
    }
    return "OK:Arquivo .SRT importado em " + (binName || "_HubLegendas") + " (arraste para a timeline).";
  } catch (e) { return "ERR:" + e.toString(); }
}

function phImportOverlayToTopTrack(filePath, binName) {
  try {
    if (!app.project) return "ERR:Nenhum projeto aberto.";
    if (!app.project.activeSequence) return "ERR:Nenhuma sequencia ativa.";
    var f = new File(filePath);
    if (!f.exists) return "ERR:Overlay nao encontrado: " + filePath;

    var root = app.project.rootItem;
    var targetBin = binName ? _phFindOrCreateBin(root, binName) : root;
    var normTarget = f.fsName.replace(/\\/g, "/").toLowerCase();

    var importedItem = _phFindItemByPath(targetBin, normTarget);
    if (!importedItem) {
      var ok = app.project.importFiles([f.fsName], true, targetBin, false);
      if (!ok) return "ERR:Falha ao importar overlay animado.";
      importedItem = _phFindItemByPath(targetBin, normTarget);
    }
    if (!importedItem) return "ERR:Item de overlay nao localizado na Bin.";

    var seq = app.project.activeSequence;
    var targetTrackIdx = seq.videoTracks.numTracks - 1;
    for (var vt = 1; vt < seq.videoTracks.numTracks; vt++) {
      if (seq.videoTracks[vt].clips.numItems === 0 && !seq.videoTracks[vt].isLocked()) {
        targetTrackIdx = vt;
        break;
      }
    }
    if (targetTrackIdx < 0) targetTrackIdx = 0;
    var tZero = new Time();
    tZero.seconds = 0;
    seq.videoTracks[targetTrackIdx].overwriteClip(importedItem, tZero);
    return "OK:Legenda animada inserida na trilha V" + (targetTrackIdx + 1) + "!";
  } catch (e) { return "ERR:" + e.toString(); }
}

function phApplyMogrtCaptions(mogrtPath, segmentsDataStr) {
  try {
    if (!app.project || !app.project.activeSequence) return "ERR:Abra uma sequencia ativa no Premiere.";
    var f = new File(mogrtPath);
    if (!f.exists) return "ERR:Arquivo MOGRT nao encontrado: " + mogrtPath;

    var seq = app.project.activeSequence;
    var vTrackIdx = seq.videoTracks.numTracks > 1 ? 1 : 0;
    for (var vt = 1; vt < seq.videoTracks.numTracks; vt++) {
      if (seq.videoTracks[vt].clips.numItems === 0 && !seq.videoTracks[vt].isLocked()) {
        vTrackIdx = vt;
        break;
      }
    }
    var aTrackIdx = seq.audioTracks.numTracks > 1 ? 1 : 0;
    var TICKS_PER_SEC = 254016000000;
    var rows = String(segmentsDataStr || "").split("\n");
    var inserted = 0;
    var textEdited = 0;

    for (var i = 0; i < rows.length; i++) {
      if (!rows[i]) continue;
      var parts = rows[i].split("|");
      if (parts.length < 3) continue;
      var s = parseFloat(parts[0]);
      var e = parseFloat(parts[1]);
      var txt = parts.slice(2).join("|");
      if (isNaN(s) || isNaN(e) || e <= s || !txt) continue;

      var startTicks = Math.round(s * TICKS_PER_SEC).toString();
      var clip = seq.importMGT(f.fsName, startTicks, vTrackIdx, aTrackIdx);
      if (!clip) continue;
      inserted++;

      try {
        var endT = new Time();
        endT.seconds = e;
        clip.end = endT;
      } catch (errEnd) {}

      try {
        var mgtComp = clip.getMGTComponent();
        if (mgtComp && mgtComp.properties) {
          var props = mgtComp.properties;
          for (var p = 0; p < props.numProperties; p++) {
            var pr = props[p];
            var dn = String(pr.displayName || "").toLowerCase();
            var isTextName = (dn.indexOf("text") !== -1 || dn.indexOf("texto") !== -1 || dn.indexOf("caption") !== -1 || dn.indexOf("legenda") !== -1 || dn.indexOf("title") !== -1 || dn.indexOf("line 1") !== -1);
            var curVal = "";
            try { curVal = String(pr.getValue()); } catch (eGet) {}
            if (isTextName || curVal.indexOf("textEditValue") !== -1) {
              if (curVal.indexOf("textEditValue") !== -1) {
                var replaced = curVal.replace(/"textEditValue"\s*:\s*"[^"]*"/, '"textEditValue":"' + txt.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"');
                pr.setValue(replaced, true);
              } else {
                pr.setValue(txt, true);
              }
              textEdited++;
              break;
            }
          }
        }
      } catch (errProp) {}
    }

    if (inserted === 0) return "ERR:Nao foi possivel inserir clipes MOGRT na timeline.";
    if (textEdited === 0) {
      return "OK:" + inserted + " clipes MOGRT inseridos em V" + (vTrackIdx + 1) + " (aviso: esse .mogrt foi exportado do Premiere e bloqueia texto via script — use um .mogrt do After Effects para preenchimento automatico).";
    }
    return "OK:" + textEdited + " legendas MOGRT animadas e editaveis criadas em V" + (vTrackIdx + 1) + "!";
  } catch (e) { return "ERR:" + e.toString(); }
}

function phImportMogrtAtPlayhead(mogrtPath) {
  try {
    if (!app.project || !app.project.activeSequence) return "ERR:Abra uma sequencia para inserir o MOGRT.";
    var f = new File(mogrtPath);
    if (!f.exists) return "ERR:Arquivo MOGRT nao encontrado.";
    var seq = app.project.activeSequence;
    var pos = seq.getPlayerPosition();
    var vTrackIdx = seq.videoTracks.numTracks > 1 ? 1 : 0;
    var aTrackIdx = seq.audioTracks.numTracks > 1 ? 1 : 0;
    var clip = seq.importMGT(f.fsName, pos.ticks, vTrackIdx, aTrackIdx);
    if (clip) return "OK:Preset MOGRT inserido na timeline (V" + (vTrackIdx + 1) + ")!";
    return "ERR:Premiere nao conseguiu inserir esse MOGRT.";
  } catch (e) { return "ERR:" + e.toString(); }
}

function phGetSequenceAudioLayout() {
  try {
    if (!app.project || !app.project.activeSequence) return "ERR:Nenhuma sequencia ativa no Premiere.";
    var seq = app.project.activeSequence;
    var seqName = seq.name || "Sequencia";
    var lines = [];

    for (var t = 0; t < seq.audioTracks.numTracks; t++) {
      var track = seq.audioTracks[t];
      if (!track) continue;
      try { if (track.isMuted && track.isMuted()) continue; } catch (e) {}

      for (var c = 0; c < track.clips.numItems; c++) {
        var clip = track.clips[c];
        if (!clip || !clip.projectItem) continue;
        try { if (clip.disabled) continue; } catch (e) {}
        var mp = "";
        try { mp = clip.projectItem.getMediaPath(); } catch (e) {}
        if (!mp || mp.length === 0) continue;

        var st = 0, en = 0, inp = 0, outp = 0;
        try {
          st = clip.start.seconds; en = clip.end.seconds;
          inp = clip.inPoint.seconds; outp = clip.outPoint.seconds;
        } catch (e) { continue; }

        if (outp <= inp || en <= st) continue;
        lines.push(t + "|" + st.toFixed(4) + "|" + en.toFixed(4) + "|" + inp.toFixed(4) + "|" + outp.toFixed(4) + "|" + mp);
      }
    }
    if (lines.length === 0) return "ERR:Nenhum clipe de audio ativo encontrado na sequencia '" + seqName + "'.";
    return "OK:" + seqName + "\n" + lines.join("\n");
  } catch (e) { return "ERR:" + e.toString(); }
}

function phAutoCutTimeline(cutsDataStr, closeGaps) {
  try {
    if (!app.project || !app.project.activeSequence) return "ERR:Nenhuma sequencia ativa.";
    app.enableQE();
    var seq = app.project.activeSequence;
    var qeSeq = qe.project.getActiveSequence();
    if (!qeSeq) return "ERR:QE Sequence indisponivel.";

    var parts = cutsDataStr ? cutsDataStr.split(";") : [];
    var cuts = [];
    for (var i = 0; i < parts.length; i++) {
      var ab = parts[i].split(",");
      if (ab.length === 2) {
        var s = parseFloat(ab[0]), e = parseFloat(ab[1]);
        if (!isNaN(s) && !isNaN(e) && e > s) cuts.push({ start: s, end: e });
      }
    }
    if (cuts.length === 0) return "OK:Nenhum silencio longo encontrado para cortar!";

    var TICKS_PER_SEC = 254016000000;
    function razorAtSec(sec) {
      seq.setPlayerPosition(Math.round(sec * TICKS_PER_SEC).toString());
      var tc = qeSeq.CTI.timecode;
      for (var v = 0; v < qeSeq.numVideoTracks; v++) {
        try { if (!seq.videoTracks[v].isLocked()) qeSeq.getVideoTrackAt(v).razor(tc); } catch (err) {}
      }
      for (var a = 0; a < qeSeq.numAudioTracks; a++) {
        try { if (!seq.audioTracks[a].isLocked()) qeSeq.getAudioTrackAt(a).razor(tc); } catch (err) {}
      }
    }

    for (var k = 0; k < cuts.length; k++) { razorAtSec(cuts[k].start); razorAtSec(cuts[k].end); }

    function isInsideCut(midSec) {
      for (var m = 0; m < cuts.length; m++) {
        if (midSec > (cuts[m].start + 0.015) && midSec < (cuts[m].end - 0.015)) return true;
      }
      return false;
    }

    for (var vt = 0; vt < seq.videoTracks.numTracks; vt++) {
      var vTrack = seq.videoTracks[vt];
      if (vTrack.isLocked()) continue;
      for (var vc = vTrack.clips.numItems - 1; vc >= 0; vc--) {
        var vClip = vTrack.clips[vc];
        if (isInsideCut((vClip.start.seconds + vClip.end.seconds) * 0.5)) { try { vClip.remove(false, false); } catch (e) {} }
      }
    }
    for (var at = 0; at < seq.audioTracks.numTracks; at++) {
      var aTrack = seq.audioTracks[at];
      if (aTrack.isLocked()) continue;
      for (var ac = aTrack.clips.numItems - 1; ac >= 0; ac--) {
        var aClip = aTrack.clips[ac];
        if (isInsideCut((aClip.start.seconds + aClip.end.seconds) * 0.5)) { try { aClip.remove(false, false); } catch (e) {} }
      }
    }

    if (closeGaps) {
      function shiftTrackClips(track) {
        if (track.isLocked()) return;
        for (var idx = 0; idx < track.clips.numItems; idx++) {
          var cl = track.clips[idx];
          var st = cl.start.seconds;
          var shift = 0;
          for (var cIdx = 0; cIdx < cuts.length; cIdx++) {
            if (st >= cuts[cIdx].end - 0.03) shift += (cuts[cIdx].end - cuts[cIdx].start);
          }
          if (shift > 0.001) {
            try { var newT = new Time(); newT.seconds = Math.max(0, st - shift); cl.start = newT; } catch (e) {}
          }
        }
      }
      for (var vt2 = 0; vt2 < seq.videoTracks.numTracks; vt2++) shiftTrackClips(seq.videoTracks[vt2]);
      for (var at2 = 0; at2 < seq.audioTracks.numTracks; at2++) shiftTrackClips(seq.audioTracks[at2]);
    }

    return "OK:Auto-Cut aplicado (" + cuts.length + " silencios cortados na timeline)!";
  } catch (e) { return "ERR:" + e.toString(); }
}


// ============================================================================
// v0.9.1: AUTO-ZOOM (CAMADA DE AJUSTE V2/V3 OU DIRETO NO CLIPE V1)
// ============================================================================
function _phFindAdjustmentLayer(bin) {
  if (!bin || !bin.children) return null;
  for (var i = 0; i < bin.children.numItems; i++) {
    var item = bin.children[i];
    if (item.type === ProjectItemType.BIN) {
      var found = _phFindAdjustmentLayer(item);
      if (found) return found;
    } else {
      var nm = String(item.name || "").toLowerCase();
      if (nm.indexOf("camada de ajuste") !== -1 || nm.indexOf("adjustment layer") !== -1) {
        return item;
      }
    }
  }
  return null;
}

function _phFindTransformVideoEffect() {
  try {
    app.enableQE();
    if (!qe || !qe.project) return null;
    var names = ["Transformar", "Transform", "Transformieren", "Transformer", "Trasforma"];
    for (var i = 0; i < names.length; i++) {
      try {
        var fx = qe.project.getVideoEffectByName(names[i]);
        if (fx && fx.name) return fx;
      } catch (e) {}
    }
    try {
      var list = qe.project.getVideoEffectList();
      if (list && list.length) {
        for (var j = 0; j < list.length; j++) {
          var nm = String(list[j] || "");
          var low = nm.toLowerCase();
          if (low === "transformar" || low === "transform") {
            var fx2 = qe.project.getVideoEffectByName(nm);
            if (fx2 && fx2.name) return fx2;
          }
        }
      }
    } catch (e) {}
  } catch (e) {}
  return null;
}

function _phAddTransformToTrackClip(trackIdx, targetStartSec) {
  try {
    app.enableQE();
    var qeSeq = qe.project.getActiveSequence();
    if (!qeSeq) return false;
    var fx = _phFindTransformVideoEffect();
    if (!fx) return false;
    var qeTrack = qeSeq.getVideoTrackAt(trackIdx);
    if (!qeTrack) return false;
    var numItems = qeTrack.numItems;
    for (var i = 0; i < numItems; i++) {
      var item = qeTrack.getItemAt(i);
      if (!item) continue;
      var itemType = "";
      try { itemType = String(item.type || ""); } catch (e) {}
      if (itemType === "Empty") continue;
      var stSec = -999;
      try {
        if (item.start && typeof item.start.secs !== "undefined") stSec = parseFloat(item.start.secs);
        else if (item.start && typeof item.start.seconds !== "undefined") stSec = parseFloat(item.start.seconds);
      } catch (e) {}
      if (Math.abs(stSec - targetStartSec) < 0.25) {
        item.addVideoEffect(fx);
        return true;
      }
    }
  } catch (e) {}
  return false;
}

function _phHasTransformEffect(clip) {
  if (!clip || !clip.components) return false;
  for (var c = 0; c < clip.components.numItems; c++) {
    var comp = clip.components[c];
    var mn = String(comp.matchName || "").toLowerCase();
    var dn = String(comp.displayName || "").toLowerCase();
    if (mn.indexOf("geometry2") !== -1 || dn === "transformar" || dn === "transform") return true;
  }
  return false;
}

function _phGetScaleParam(clip, requireTransform) {
  if (!clip || !clip.components) return null;

  // Passo 1: Procura prioritariamente o efeito Transformar / Transform (AE.ADBE Geometry2)
  for (var c = 0; c < clip.components.numItems; c++) {
    var comp = clip.components[c];
    var mn = String(comp.matchName || "").toLowerCase();
    var dn = String(comp.displayName || "").toLowerCase();
    if (mn.indexOf("geometry2") !== -1 || dn === "transformar" || dn === "transform") {
      for (var p = 0; p < comp.properties.numItems; p++) {
        var prop = comp.properties[p];
        var pmn = String(prop.matchName || "").toLowerCase();
        var pn = String(prop.displayName || "").toLowerCase();
        if (pmn.indexOf("geometry2-0003") !== -1 || pn === "scale" || pn === "escala" || pn === "scale height" || pn === "altura da escala") {
          if (pn.indexOf("uniform") === -1 && pn.indexOf("uniforme") === -1) {
            return prop;
          }
        }
      }
    }
  }

  if (requireTransform) return null;

  // Passo 2 (somente para clipe direto na V1): fallback para Motion / Movimento
  for (var c2 = 0; c2 < clip.components.numItems; c2++) {
    var comp2 = clip.components[c2];
    var dn2 = String(comp2.displayName || "").toLowerCase();
    var mn2 = String(comp2.matchName || "").toLowerCase();
    if (mn2.indexOf("aemotion") !== -1 || dn2 === "motion" || dn2 === "movimento") {
      for (var p2 = 0; p2 < comp2.properties.numItems; p2++) {
        var prop2 = comp2.properties[p2];
        var pn2 = String(prop2.displayName || "").toLowerCase();
        if (pn2 === "scale" || pn2 === "escala" || pn2 === "scale height") {
          if (pn2.indexOf("uniform") === -1 && pn2.indexOf("uniforme") === -1) {
            return prop2;
          }
        }
      }
    }
  }
  return null;
}

function _phAddSingleKey(prop, secVal, val, interpType) {
  var beforeCount = 0;
  try { var kb = prop.getKeys(); beforeCount = kb ? kb.length : 0; } catch (e) {}

  try {
    prop.addKey(secVal);
    prop.setValueAtKey(secVal, val, 1);
    try { prop.setInterpolationTypeAtKey(secVal, interpType, 1); } catch (e1) {}
  } catch (e) {}

  var afterCount = beforeCount;
  try { var ka = prop.getKeys(); afterCount = ka ? ka.length : 0; } catch (e) {}

  if (afterCount <= beforeCount) {
    try {
      var tObj = new Time();
      tObj.seconds = secVal;
      prop.addKey(tObj);
      prop.setValueAtKey(tObj, val, 1);
      try { prop.setInterpolationTypeAtKey(tObj, interpType, 1); } catch (e2) {}
    } catch (e) {}
  }
}

function _phFindSafeFreeTrackIndex(seq, preferredIdx, intervals) {
  var numV = seq.videoTracks ? seq.videoTracks.numTracks : 1;
  for (var t = Math.min(preferredIdx, numV - 1); t < numV; t++) {
    var tr = seq.videoTracks[t];
    if (!tr) continue;
    try { if (tr.isLocked && tr.isLocked()) continue; } catch (e) {}
    var hasOverlap = false;
    for (var c = 0; c < tr.clips.numItems; c++) {
      var cl = tr.clips[c];
      for (var k = 0; k < intervals.length; k++) {
        if (cl.start.seconds < intervals[k].end && cl.end.seconds > intervals[k].start) {
          hasOverlap = true;
          break;
        }
      }
      if (hasOverlap) break;
    }
    if (!hasOverlap) return t;
  }
  return Math.min(preferredIdx, numV - 1);
}

function _phApplySmoothZoomToClip(clip, startSec, endSec, zoomPct, styleMode, requireTransform) {
  var scaleProp = _phGetScaleParam(clip, !!requireTransform);
  if (!scaleProp) return false;
  try {
    var clipStart = (clip.start && typeof clip.start.seconds !== "undefined") ? clip.start.seconds : startSec;
    var clipIn = (clip.inPoint && typeof clip.inPoint.seconds !== "undefined") ? clip.inPoint.seconds : 0;
    var baseOffset = clipIn - clipStart;

    var dur = Math.max(0.45, endSec - startSec);
    var ramp = styleMode === "punch"
      ? Math.min(0.12, dur * 0.18)
      : (styleMode === "shorts" ? Math.min(0.22, dur * 0.22) : Math.min(0.45, dur * 0.28));

    var t0 = Math.max(0, startSec + baseOffset);
    var t1 = Math.max(t0 + 0.04, startSec + ramp + baseOffset);
    var t2 = Math.max(t1 + 0.08, endSec - ramp + baseOffset);
    var t3 = Math.max(t2 + 0.04, endSec + baseOffset);

    scaleProp.setTimeVarying(true);
    _phAddSingleKey(scaleProp, t0, 100, 5);
    _phAddSingleKey(scaleProp, t1, zoomPct, 5);
    _phAddSingleKey(scaleProp, t2, zoomPct, 5);
    _phAddSingleKey(scaleProp, t3, 100, 5);

    try {
      var allKeys = scaleProp.getKeys();
      if (allKeys && allKeys.length) {
        for (var ki = 0; ki < allKeys.length; ki++) {
          try { scaleProp.setInterpolationTypeAtKey(allKeys[ki], 5, 1); } catch (eI) {}
        }
      }
    } catch (eK) {}

    return true;
  } catch (e) {
    return false;
  }
}

function phApplyAutoZoom(targetMode, styleMode, zoomPct, intervalsStr) {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return "ERR:Nenhuma sequencia ativa no Premiere.";
    var zVal = parseFloat(zoomPct) || 118;
    var intervals = [];
    if (intervalsStr) {
      var parts = String(intervalsStr).split(";");
      for (var i = 0; i < parts.length; i++) {
        var ab = parts[i].split("|");
        if (ab.length === 2) {
          var s = parseFloat(ab[0]);
          var e = parseFloat(ab[1]);
          if (!isNaN(s) && !isNaN(e) && e > s + 0.3) {
            intervals.push({ start: s, end: e });
          }
        }
      }
    }

    var applied = 0;
    var fallbackNote = "";

    if (targetMode === "adjustment") {
      var adjItem = _phFindAdjustmentLayer(app.project.rootItem);
      if (!adjItem) {
        try {
          app.enableQE();
          if (qe && qe.project && typeof qe.project.newAdjustmentLayer === "function") {
            qe.project.newAdjustmentLayer();
            adjItem = _phFindAdjustmentLayer(app.project.rootItem);
          }
        } catch (e) {}
      }

      if (adjItem) {
        if (intervals.length === 0) {
          return "ERR:Nenhum trecho de zoom calculado para esta sequencia.";
        }
        var targetTrackIdx = _phFindSafeFreeTrackIndex(seq, 1, intervals);
        var vTrack = seq.videoTracks[targetTrackIdx];

        for (var k = 0; k < intervals.length; k++) {
          var seg = intervals[k];
          var tStart = new Time();
          tStart.seconds = seg.start;
          vTrack.overwriteClip(adjItem, tStart.ticks);

          var placedClip = null;
          for (var c = vTrack.clips.numItems - 1; c >= 0; c--) {
            var cl = vTrack.clips[c];
            if (Math.abs(cl.start.seconds - seg.start) < 0.2) {
              try {
                var tEnd = new Time();
                tEnd.seconds = seg.end;
                cl.end = tEnd;
              } catch (eEnd) {}
              placedClip = cl;
              break;
            }
          }

          if (placedClip) {
            if (!_phHasTransformEffect(placedClip)) {
              _phAddTransformToTrackClip(targetTrackIdx, seg.start);
            }
            for (var c2 = vTrack.clips.numItems - 1; c2 >= 0; c2--) {
              if (Math.abs(vTrack.clips[c2].start.seconds - seg.start) < 0.2) {
                placedClip = vTrack.clips[c2];
                break;
              }
            }
            if (_phApplySmoothZoomToClip(placedClip, seg.start, seg.end, zVal, styleMode, true)) {
              applied++;
            }
          }
        }
        if (applied > 0) {
          return "OK:Auto-Zoom animado (Transformar + Keyframes Bezier " + zVal + "%) aplicado em " + applied + " blocos na trilha V" + (targetTrackIdx + 1) + "!";
        }
        fallbackNote = " (Transformar animado aplicado na V1)";
      } else {
        fallbackNote = " (Sem Camada de Ajuste no projeto: aplicado direto na V1 com Transformar + Keyframes)";
      }
    }

    var v1 = seq.videoTracks[0];
    if (!v1 || v1.clips.numItems === 0) return "ERR:Nenhum clipe encontrado na trilha V1.";

    if (styleMode === "punch") {
      for (var j = 0; j < v1.clips.numItems; j++) {
        if (j % 2 === 1) {
          var cj = v1.clips[j];
          if (!_phHasTransformEffect(cj)) _phAddTransformToTrackClip(0, cj.start.seconds);
          cj = v1.clips[j];
          if (_phApplySmoothZoomToClip(cj, cj.start.seconds, cj.end.seconds, zVal, "punch", false)) {
            applied++;
          }
        }
      }
      return "OK:Auto-Zoom Punch-In animado (" + zVal + "% com Keyframes) aplicado em " + applied + " clipes da V1!" + fallbackNote;
    } else {
      for (var m = 0; m < intervals.length; m++) {
        var iv = intervals[m];
        for (var n = 0; n < v1.clips.numItems; n++) {
          var vc = v1.clips[n];
          if (vc.start.seconds <= iv.start + 0.05 && vc.end.seconds >= iv.end - 0.05) {
            if (!_phHasTransformEffect(vc)) _phAddTransformToTrackClip(0, vc.start.seconds);
            vc = v1.clips[n];
            if (_phApplySmoothZoomToClip(vc, iv.start, iv.end, zVal, styleMode, false)) {
              applied++;
            }
            break;
          }
        }
      }
      if (applied === 0) {
        for (var q = 0; q < v1.clips.numItems; q++) {
          var cq = v1.clips[q];
          if (cq.end.seconds - cq.start.seconds >= 1.5 && q % 2 === 1) {
            if (!_phHasTransformEffect(cq)) _phAddTransformToTrackClip(0, cq.start.seconds);
            cq = v1.clips[q];
            if (_phApplySmoothZoomToClip(cq, cq.start.seconds, cq.end.seconds, zVal, styleMode, false)) applied++;
          }
        }
      }
      return "OK:Auto-Zoom animado (" + zVal + "% com Keyframes Bezier) aplicado em " + applied + " momentos da V1!" + fallbackNote;
    }
  } catch (err) {
    return "ERR:" + err.toString();
  }
}

// ============================================================================
// v0.9.5: CAPITULOS AUTOMATICOS -> BARRAS COLORIDAS ESTENDIDAS (SPAN MARKERS)
// ============================================================================
function phAddChapterMarkers(chaptersDataStr) {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return "ERR:Nenhuma sequencia ativa.";
    if (!chaptersDataStr) return "ERR:Nenhum capitulo para marcar.";

    // Remove marcadores antigos criados pelo Premiere Hub para nao duplicar
    try {
      var existing = seq.markers;
      if (existing && existing.numMarkers > 0) {
        var toDelete = [];
        var cur = existing.getFirstMarker();
        while (cur) {
          if (cur.comments && String(cur.comments).indexOf("Premiere Hub") !== -1) {
            toDelete.push(cur);
          }
          cur = existing.getNextMarker(cur);
        }
        for (var d = 0; d < toDelete.length; d++) {
          try { existing.deleteMarker(toDelete[d]); } catch (e) {}
        }
      }
    } catch (e) {}

    // Duracao total da sequencia em segundos (para estender o ultimo capitulo ate o final!)
    var seqDurSec = 0;
    try {
      var endT = seq.end;
      if (typeof endT === "string" || typeof endT === "number") {
        seqDurSec = parseFloat(endT) / 254016000000;
      } else if (endT && typeof endT.seconds !== "undefined") {
        seqDurSec = parseFloat(endT.seconds);
      }
    } catch (e) {}

    var raw = String(chaptersDataStr).replace(/\r/g, "");
    var lines = raw.indexOf(";;") !== -1 ? raw.split(";;") : raw.split("\n");
    var items = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line) continue;
      var parts = line.split("|");
      if (parts.length < 2) continue;
      var sec = parseFloat(parts[0]);
      var title = parts.slice(1).join(" - ");
      if (isNaN(sec)) continue;
      items.push({ start: sec, title: title });
    }
    if (items.length === 0) return "ERR:Nenhum capitulo valido encontrado.";

    // Paleta viva alternada no Premiere: 0=Verde, 5=Rosa, 2=Roxo, 1=Vermelho, 4=Ciano, 3=Laranja, 6=Branco
    var palette = [0, 5, 2, 1, 4, 3, 6];
    var added = 0;
    for (var k = 0; k < items.length; k++) {
      var startSec = items[k].start;
      var nextStart = (k + 1 < items.length) ? items[k + 1].start : seqDurSec;
      var endSec = (k + 1 < items.length)
        ? Math.max(startSec + 0.5, nextStart - 0.04)
        : Math.max(startSec + 1.0, seqDurSec);

      var mk = seq.markers.createMarker(startSec);
      // Comment Marker com mk.end = segundos (numero!) desenha a barra longa colorida com o titulo na regua!
      try { mk.setTypeAsComment(); } catch (e) {}
      mk.name = items[k].title;
      mk.comments = "Capitulo YouTube (Premiere Hub)";
      try { mk.end = endSec; } catch (e) {}
      try { mk.setColorByIndex(palette[k % palette.length]); } catch (e) {}
      added++;
    }
    return "OK:" + added + " barras de capitulos estendidas criadas na timeline!";
  } catch (err) {
    return "ERR:" + err.toString();
  }
}

function phGetPremiereContext() {
  try {
    var projName = (app.project && app.project.name) ? String(app.project.name) : "";
    var projPath = (app.project && app.project.path) ? String(app.project.path) : "";
    var seq = app.project ? app.project.activeSequence : null;
    if (!seq) {
      return "OK:" + projName + "|" + projPath + "||0|0|0|0|0|0|0";
    }
    var seqName = String(seq.name || "Sequencia");
    var w = 1920, h = 1080, fps = 30, dur = 0;
    try {
      var st = seq.getSettings();
      if (st) {
        if (st.videoFrameWidth) w = st.videoFrameWidth;
        if (st.videoFrameHeight) h = st.videoFrameHeight;
        if (st.videoFrameRate && st.videoFrameRate.seconds > 0) fps = Math.round(1 / st.videoFrameRate.seconds);
      }
    } catch (e) {}
    try {
      var endT = seq.end;
      if (typeof endT === "string" || typeof endT === "number") {
        dur = parseFloat(endT) / 254016000000;
      } else if (endT && endT.seconds) {
        dur = endT.seconds;
      }
    } catch (e) {}
    var vTracks = seq.videoTracks ? seq.videoTracks.numTracks : 0;
    var aTracks = seq.audioTracks ? seq.audioTracks.numTracks : 0;
    var hasAdj = 0;
    try { hasAdj = _phFindAdjustmentLayer(app.project.rootItem) ? 1 : 0; } catch (e) {}
    return "OK:" + projName.replace(/\|/g, "-") + "|" + projPath.replace(/\|/g, "-") + "|" + seqName.replace(/\|/g, "-") + "|" + w + "|" + h + "|" + fps + "|" + dur.toFixed(1) + "|" + vTracks + "|" + aTracks + "|" + hasAdj;
  } catch (e) {
    return "ERR:" + e.toString();
  }
}

function phCheckLockedTracks() {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return "OK:0";
    var locked = [];
    for (var v = 0; v < seq.videoTracks.numTracks; v++) {
      if (seq.videoTracks[v].isLocked && seq.videoTracks[v].isLocked()) locked.push("V" + (v + 1));
    }
    for (var a = 0; a < seq.audioTracks.numTracks; a++) {
      if (seq.audioTracks[a].isLocked && seq.audioTracks[a].isLocked()) locked.push("A" + (a + 1));
    }
    return locked.length > 0 ? "LOCKED:" + locked.join(",") : "OK:0";
  } catch (e) {
    return "OK:0";
  }
}
