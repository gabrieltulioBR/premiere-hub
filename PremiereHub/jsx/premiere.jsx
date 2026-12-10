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

function _phGetScaleParam(clip) {
  if (!clip || !clip.components) return null;
  for (var c = 0; c < clip.components.numItems; c++) {
    var comp = clip.components[c];
    var dn = String(comp.displayName || "").toLowerCase();
    var mn = String(comp.matchName || "").toLowerCase();
    // Prefere Transform (Transformar) se ja aplicado, senao usa Motion (Movimento)
    if (mn.indexOf("aetransform") !== -1 || dn.indexOf("transform") !== -1 || mn.indexOf("aemotion") !== -1 || dn === "motion" || dn === "movimento") {
      for (var p = 0; p < comp.properties.numItems; p++) {
        var prop = comp.properties[p];
        var pn = String(prop.displayName || "").toLowerCase();
        if (pn === "scale" || pn === "escala" || pn === "scale height") {
          return prop;
        }
      }
    }
  }
  return null;
}

function _phApplySmoothZoomToClip(clip, startSec, endSec, zoomPct, isPunch) {
  var scaleProp = _phGetScaleParam(clip);
  if (!scaleProp) return false;
  try {
    if (isPunch) {
      scaleProp.setTimeVarying(false);
      scaleProp.setValue(zoomPct, true);
      return true;
    }
    scaleProp.setTimeVarying(true);
    var dur = Math.max(0.4, endSec - startSec);
    var ramp = Math.min(0.32, dur * 0.25);
    var t0 = startSec;
    var t1 = startSec + ramp;
    var t2 = Math.max(t1 + 0.1, endSec - ramp);
    var t3 = endSec;

    scaleProp.addKey(t0); scaleProp.setValueAtKey(t0, 100, true);
    scaleProp.addKey(t1); scaleProp.setValueAtKey(t1, zoomPct, true);
    scaleProp.addKey(t2); scaleProp.setValueAtKey(t2, zoomPct, true);
    scaleProp.addKey(t3); scaleProp.setValueAtKey(t3, 100, true);

    // 4 = Bezier (Ease-In / Ease-Out suave)
    try { scaleProp.setInterpolationTypeAtKey(t0, 4, true); } catch (e) {}
    try { scaleProp.setInterpolationTypeAtKey(t1, 4, true); } catch (e) {}
    try { scaleProp.setInterpolationTypeAtKey(t2, 4, true); } catch (e) {}
    try { scaleProp.setInterpolationTypeAtKey(t3, 4, true); } catch (e) {}
    return true;
  } catch (e) {
    return false;
  }
}

function phApplyAutoZoom(targetMode, styleMode, zoomPct, intervalsStr) {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return "ERR:Nenhuma sequência ativa no Premiere.";
    var zVal = parseFloat(zoomPct) || 115;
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

    // MODO 1: CAMADA DE AJUSTE (V2/V3)
    if (targetMode === "adjustment") {
      var adjItem = _phFindAdjustmentLayer(app.project.rootItem);
      if (!adjItem) {
        return "ERR:Nenhuma Camada de Ajuste encontrada no projeto. Crie 1x em Arquivo > Novo > Camada de Ajuste (ou use o modo Direto no Clipe).";
      }
      if (intervals.length === 0) {
        return "ERR:Nenhum trecho de zoom calculado para esta sequência.";
      }
      var targetTrackIdx = Math.min(1, seq.videoTracks.numTracks - 1);
      if (seq.videoTracks.numTracks > 2 && seq.videoTracks[1].clips.numItems > 0) {
        targetTrackIdx = 2;
      }
      var vTrack = seq.videoTracks[targetTrackIdx];

      for (var k = 0; k < intervals.length; k++) {
        var seg = intervals[k];
        var tStart = new Time();
        tStart.seconds = seg.start;
        vTrack.overwriteClip(adjItem, tStart.ticks);

        // Localiza o clipe recem inserido e ajusta duracao + keyframes de Scale
        for (var c = vTrack.clips.numItems - 1; c >= 0; c--) {
          var cl = vTrack.clips[c];
          if (Math.abs(cl.start.seconds - seg.start) < 0.15) {
            try {
              var tEnd = new Time();
              tEnd.seconds = seg.end;
              cl.end = tEnd;
            } catch (eEnd) {}
            if (_phApplySmoothZoomToClip(cl, seg.start, seg.end, zVal, styleMode === "punch")) {
              applied++;
            }
            break;
          }
        }
      }
      return "OK:Auto-Zoom aplicado em " + applied + " blocos de Camada de Ajuste (V" + (targetTrackIdx + 1) + ") com escala " + zVal + "%.";
    }

    // MODO 2: DIRETO NO CLIPE (V1)
    var v1 = seq.videoTracks[0];
    if (!v1 || v1.clips.numItems === 0) return "ERR:Nenhum clipe encontrado na trilha V1.";

    if (styleMode === "punch") {
      // Alterna 100% e zoomPct a cada corte da V1 (estilo YouTube classico)
      for (var j = 0; j < v1.clips.numItems; j++) {
        if (j % 2 === 1) {
          if (_phApplySmoothZoomToClip(v1.clips[j], v1.clips[j].start.seconds, v1.clips[j].end.seconds, zVal, true)) {
            applied++;
          }
        }
      }
      return "OK:Auto-Zoom Punch-In (" + zVal + "%) aplicado em " + applied + " clipes alternados da V1.";
    } else {
      // Zoom suave com Ease nos momentos detectados
      for (var m = 0; m < intervals.length; m++) {
        var iv = intervals[m];
        for (var n = 0; n < v1.clips.numItems; n++) {
          var vc = v1.clips[n];
          if (vc.start.seconds <= iv.start + 0.05 && vc.end.seconds >= iv.end - 0.05) {
            if (_phApplySmoothZoomToClip(vc, iv.start, iv.end, zVal, false)) {
              applied++;
            }
            break;
          }
        }
      }
      if (applied === 0) {
        // Fallback: aplica em todos os clipes da V1 com duracao >= 1.5s
        for (var q = 0; q < v1.clips.numItems; q++) {
          var c2 = v1.clips[q];
          if (c2.end.seconds - c2.start.seconds >= 1.5 && q % 2 === 1) {
            if (_phApplySmoothZoomToClip(c2, c2.start.seconds, c2.end.seconds, zVal, false)) applied++;
          }
        }
      }
      return "OK:Auto-Zoom Suave (Ease " + zVal + "%) aplicado em " + applied + " momentos da timeline.";
    }
  } catch (err) {
    return "ERR:" + err.toString();
  }
}

// ============================================================================
// v0.9.1: CAPITULOS AUTOMATICOS -> MARCADORES COLORIDOS NA TIMELINE
// ============================================================================
function phAddChapterMarkers(chaptersDataStr) {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return "ERR:Nenhuma sequência ativa.";
    if (!chaptersDataStr) return "ERR:Nenhum capítulo para marcar.";
    var lines = String(chaptersDataStr).split("\n");
    var added = 0;
    for (var i = 0; i < lines.length; i++) {
      var parts = lines[i].split("|");
      if (parts.length < 2) continue;
      var sec = parseFloat(parts[0]);
      var title = parts[1];
      if (isNaN(sec)) continue;
      var mk = seq.markers.createMarker(sec);
      mk.name = title;
      mk.comments = "Capítulo YouTube (Premiere Hub)";
      try { mk.setColorByIndex(i % 2 === 0 ? 5 : 2); } catch (e) {}
      added++;
    }
    return "OK:" + added + " marcadores de capítulos adicionados na timeline!";
  } catch (err) {
    return "ERR:" + err.toString();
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
