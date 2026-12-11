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

function _phEmptyUnlockedTrack(tracks, first, last, step) {
  for (var i = first; step > 0 ? i <= last : i >= last; i += step) {
    var track = tracks[i];
    if (track && typeof track.isLocked === "function" && !track.isLocked() &&
        track.clips.numItems === 0 && (!track.transitions || track.transitions.numItems === 0)) return i;
  }
  return -1;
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
        var aTrackIdx = _phEmptyUnlockedTrack(seq.audioTracks, 0, seq.audioTracks.numTracks - 1, 1);
        if (aTrackIdx < 0) return "ERR:Midia no projeto. Crie uma trilha de audio vazia e desbloqueada.";
        var audioTrack = seq.audioTracks[aTrackIdx];
        if (!audioTrack.overwriteClip(importedItem, pos.ticks) || audioTrack.clips.numItems !== 1) {
          return "ERR:Premiere nao confirmou a insercao do audio.";
        }
      } else {
        var vTrackIdx = seq.videoTracks.numTracks > 1 ? 1 : 0;
        var aTrackIdx2 = seq.audioTracks.numTracks > 1 ? 1 : 0;
        if (!seq.videoTracks[vTrackIdx] || !seq.audioTracks[aTrackIdx2] ||
            typeof seq.videoTracks[vTrackIdx].isLocked !== "function" || seq.videoTracks[vTrackIdx].isLocked() ||
            typeof seq.audioTracks[aTrackIdx2].isLocked !== "function" || seq.audioTracks[aTrackIdx2].isLocked() ||
            pos.seconds < Number(seq.end) / 254016000000 || !isFinite(Number(seq.end))) {
          return "ERR:Midia importada no projeto. Para inserir aqui, arraste-a para a trilha desejada.";
        }
        if (!seq.insertClip(importedItem, pos, vTrackIdx, aTrackIdx2)) return "ERR:Premiere nao confirmou a insercao." ;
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
    var targetTrackIdx = _phEmptyUnlockedTrack(seq.videoTracks, seq.videoTracks.numTracks - 1, 1, -1);
    if (targetTrackIdx < 0) return "ERR:Overlay importado. Crie uma trilha de video vazia e desbloqueada acima de V1.";
    var track = seq.videoTracks[targetTrackIdx];
    if (!track.overwriteClip(importedItem, "0") || track.clips.numItems !== 1) {
      return "ERR:Premiere nao confirmou a insercao do overlay.";
    }
    return "OK:Legenda animada inserida na trilha V" + (targetTrackIdx + 1) + "!";
  } catch (e) { return "ERR:" + e.toString(); }
}

function phApplyMogrtCaptions(mogrtPath, segmentsDataStr) {
  try {
    if (!app.project || !app.project.activeSequence) return "ERR:Abra uma sequencia ativa no Premiere.";
    var f = new File(mogrtPath);
    if (!f.exists) return "ERR:Arquivo MOGRT nao encontrado: " + mogrtPath;

    var seq = app.project.activeSequence;
    var vTrackIdx = _phEmptyUnlockedTrack(seq.videoTracks, 1, seq.videoTracks.numTracks - 1, 1);
    var aTrackIdx = _phEmptyUnlockedTrack(seq.audioTracks, 1, seq.audioTracks.numTracks - 1, 1);
    if (vTrackIdx < 0 || aTrackIdx < 0) return "ERR:Crie trilhas de video e audio vazias e desbloqueadas acima de V1/A1.";
    var occupiedUntil = 0;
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
      if (!isFinite(s) || !isFinite(e) || s < 0 || e <= s || !txt) continue;
      if (s < occupiedUntil || seq.audioTracks[aTrackIdx].clips.numItems > 0) {
        return "ERR:Conflito com um MOGRT ja inserido. Revise as trilhas de destino.";
      }

      var startTicks = Math.round(s * TICKS_PER_SEC).toString();
      var clip = seq.importMGT(f.fsName, startTicks, vTrackIdx, aTrackIdx);
      if (!clip) continue;
      inserted++;

      try {
        var endT = new Time();
        endT.seconds = e;
        clip.end = endT;
      } catch (errEnd) { return "ERR:Nao foi possivel ajustar a duracao do MOGRT inserido."; }
      occupiedUntil = clip.end.seconds;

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
    var vTrackIdx = _phEmptyUnlockedTrack(seq.videoTracks, 1, seq.videoTracks.numTracks - 1, 1);
    var aTrackIdx = _phEmptyUnlockedTrack(seq.audioTracks, 1, seq.audioTracks.numTracks - 1, 1);
    if (vTrackIdx < 0 || aTrackIdx < 0) return "ERR:Crie trilhas de video e audio vazias e desbloqueadas acima de V1/A1.";
    var clip = seq.importMGT(f.fsName, pos.ticks, vTrackIdx, aTrackIdx);
    if (clip) return "OK:Preset MOGRT inserido na timeline (V" + (vTrackIdx + 1) + ")!";
    return "ERR:Premiere nao conseguiu inserir esse MOGRT.";
  } catch (e) { return "ERR:" + e.toString(); }
}

function phGetSequenceAudioLayout(strict) {
  try {
    if (!app.project || !app.project.activeSequence) return "ERR:Nenhuma sequencia ativa no Premiere.";
    var seq = app.project.activeSequence;
    var seqName = seq.name || "Sequencia";
    var lines = [];
    if (strict) lines.push("@sequence|" + seq.sequenceID);
    var audioCount = 0;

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
        if (!mp || mp.length === 0) {
          if (strict) return "ERR:Sequencia contem audio aninhado, offline ou sem caminho de midia.";
          continue;
        }
        if (strict && (!(new File(mp)).exists || typeof clip.getSpeed !== "function" ||
            Math.abs(clip.getSpeed() - 1) > 0.001 || (clip.isSpeedReversed && clip.isSpeedReversed()))) {
          return "ERR:Audio offline, invertido ou com velocidade alterada impede analise sincronizada.";
        }

        var st = 0, en = 0, inp = 0, outp = 0;
        try {
          st = clip.start.seconds; en = clip.end.seconds;
          inp = clip.inPoint.seconds; outp = clip.outPoint.seconds;
        } catch (e) { continue; }

        if (outp <= inp || en <= st) continue;
        if (strict && Math.abs((en - st) - (outp - inp)) > 0.05) {
          return "ERR:Duracao do audio na timeline difere da midia de origem.";
        }
        audioCount++;
        lines.push(t + "|" + st.toFixed(4) + "|" + en.toFixed(4) + "|" + inp.toFixed(4) + "|" + outp.toFixed(4) + "|" + mp);
      }
    }
    if (audioCount === 0) return "ERR:Nenhum clipe de audio ativo encontrado na sequencia '" + seqName + "'.";
    return "OK:" + seqName + "\n" + lines.join("\n");
  } catch (e) { return "ERR:" + e.toString(); }
}

function _phFrameCuts(raw, frameSeconds) {
  if (!isFinite(frameSeconds) || frameSeconds <= 0) throw new Error("Timebase invalida.");
  var parts = raw ? String(raw).split(";") : [];
  var cuts = [];
  var previousEnd = 0;
  for (var i = 0; i < parts.length; i++) {
    var pair = parts[i].split(",");
    var start = Number(pair[0]), end = Number(pair[1]);
    if (pair.length !== 2 || !pair[0] || !pair[1] || !isFinite(start) || !isFinite(end) ||
        start < previousEnd || end <= start) throw new Error("Plano de cortes invalido.");
    previousEnd = end;
    var first = Math.round(start / frameSeconds);
    var last = Math.round(end / frameSeconds);
    if (last > first) cuts.push({ start: first * frameSeconds, end: last * frameSeconds });
  }
  return cuts;
}

function phAutoCutTimeline(cutsDataStr, closeGaps, sourceLayout) {
  try {
    if (!app.project || !app.project.activeSequence) return "ERR:Nenhuma sequencia ativa.";
    var original = app.project.activeSequence;
    if (sourceLayout && phGetSequenceAudioLayout(true) !== "OK:" + sourceLayout) return "ERR:A sequencia mudou durante a analise.";

    var TICKS_PER_SEC = 254016000000;
    var frameSeconds = Number(original.timebase) / TICKS_PER_SEC;
    var cuts = _phFrameCuts(cutsDataStr, frameSeconds);
    if (cuts.length === 0) return "OK:Nenhum silencio longo encontrado para cortar!";

    var collections = [original.videoTracks, original.audioTracks];
    for (var group = 0; group < collections.length; group++) {
      for (var t = 0; t < collections[group].numTracks; t++) {
        var track = collections[group][t];
        if (!track || typeof track.isLocked !== "function" || track.isLocked()) {
          return "ERR:Auto-Cut requer todas as trilhas desbloqueadas para preservar a sincronizacao.";
        }
      }
    }
    if (typeof original.clone !== "function" || typeof app.project.openSequence !== "function") {
      return "ERR:Duplicacao segura indisponivel nesta versao do Premiere.";
    }
    var before = {};
    for (var n = 0; n < app.project.sequences.numSequences; n++) before[app.project.sequences[n].sequenceID] = true;
    if (!original.clone()) return "ERR:Premiere nao confirmou a duplicacao.";
    var clone = null;
    for (var j = 0; j < app.project.sequences.numSequences; j++) {
      var candidate = app.project.sequences[j];
      if (!before[candidate.sequenceID]) {
        if (clone) return "ERR:Nao foi possivel identificar uma unica copia.";
        clone = candidate;
      }
    }
    if (!clone || clone.sequenceID === original.sequenceID) return "ERR:Copia da sequencia nao identificada.";
    app.project.openSequence(clone.sequenceID);
    var seq = app.project.activeSequence;
    if (!seq || seq.sequenceID !== clone.sequenceID) return "ERR:Premiere nao abriu a copia da sequencia.";
    app.enableQE();
    var qeSeq = qe.project.getActiveSequence();
    if (!qeSeq || qeSeq.numVideoTracks !== seq.videoTracks.numTracks || qeSeq.numAudioTracks !== seq.audioTracks.numTracks) {
      return "ERR:QE Sequence indisponivel ou inconsistente.";
    }
    function razorAtSec(sec) {
      seq.setPlayerPosition(Math.round(sec * TICKS_PER_SEC).toString());
      var tc = qeSeq.CTI.timecode;
      for (var v = 0; v < qeSeq.numVideoTracks; v++) {
        qeSeq.getVideoTrackAt(v).razor(tc);
      }
      for (var a = 0; a < qeSeq.numAudioTracks; a++) {
        qeSeq.getAudioTrackAt(a).razor(tc);
      }
    }

    if (Number(seq.timebase) !== Number(original.timebase)) return "ERR:Timebase da copia inconsistente.";
    for (var k = 0; k < cuts.length; k++) { razorAtSec(cuts[k].start); razorAtSec(cuts[k].end); }

    function isInsideCut(clip) {
      var start = clip.start.seconds;
      var end = clip.end.seconds;
      for (var m = 0; m < cuts.length; m++) {
        var cut = cuts[m];
        if (start >= cut.start - frameSeconds && end <= cut.end + frameSeconds &&
            end > cut.start + frameSeconds && start < cut.end - frameSeconds) return true;
        if (start < cut.end - frameSeconds && end > cut.start + frameSeconds) {
          throw new Error("QE nao separou todos os limites. Reveja a copia antes de continuar.");
        }
      }
      return false;
    }

    // Preflight all tracks before removing any item from the copy.
    var copiedTracks = [seq.videoTracks, seq.audioTracks];
    for (var groupIdx = 0; groupIdx < copiedTracks.length; groupIdx++) {
      var tracks = copiedTracks[groupIdx];
      for (var trackIdx = 0; trackIdx < tracks.numTracks; trackIdx++) {
        for (var itemIdx = 0; itemIdx < tracks[trackIdx].clips.numItems; itemIdx++) {
          isInsideCut(tracks[trackIdx].clips[itemIdx]);
        }
      }
    }

    for (var vt = 0; vt < seq.videoTracks.numTracks; vt++) {
      var vTrack = seq.videoTracks[vt];
      if (vTrack.isLocked()) continue;
      for (var vc = vTrack.clips.numItems - 1; vc >= 0; vc--) {
        var vClip = vTrack.clips[vc];
        if (isInsideCut(vClip)) vClip.remove(false, false);
      }
    }
    for (var at = 0; at < seq.audioTracks.numTracks; at++) {
      var aTrack = seq.audioTracks[at];
      if (aTrack.isLocked()) continue;
      for (var ac = aTrack.clips.numItems - 1; ac >= 0; ac--) {
        var aClip = aTrack.clips[ac];
        if (isInsideCut(aClip)) aClip.remove(false, false);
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
            if (st >= cuts[cIdx].end - frameSeconds * 0.01) shift += (cuts[cIdx].end - cuts[cIdx].start);
          }
          if (shift > 0.001) {
            var newT = new Time();
            newT.seconds = Math.max(0, st - shift);
            cl.start = newT;
            if (Math.abs(cl.start.seconds - newT.seconds) > frameSeconds) {
              throw new Error("Premiere nao confirmou o reposicionamento na copia.");
            }
          }
        }
      }
      for (var vt2 = 0; vt2 < seq.videoTracks.numTracks; vt2++) shiftTrackClips(seq.videoTracks[vt2]);
      for (var at2 = 0; at2 < seq.audioTracks.numTracks; at2++) shiftTrackClips(seq.audioTracks[at2]);
    }

    return "OK:Auto-Cut executado na copia \"" + seq.name + "\" (" + cuts.length + " intervalos). Revise os cortes e a sincronizacao.";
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
      // Ativa "Dimensionar uniformemente" / "Uniform Scale" (properties[2]) para que Dimensionar altura de zoom uniforme!
      try {
        if (comp.properties.numItems > 2) {
          var uniProp = comp.properties[2];
          var uniName = String(uniProp.displayName || "").toLowerCase();
          if (uniName.indexOf("uniform") !== -1 || uniName.indexOf("dimensionar uniform") !== -1) {
            uniProp.setValue(true, 1);
          }
        }
      } catch (eU) {}

      // Procura por nome (PT-BR: "Dimensionar altura", EN: "Scale Height" / "Scale", ES/FR/DE)
      for (var p = 0; p < comp.properties.numItems; p++) {
        var prop = comp.properties[p];
        var pmn = String(prop.matchName || "").toLowerCase();
        var pn = String(prop.displayName || "").toLowerCase();
        if (pn.indexOf("uniform") !== -1) continue;
        if (
          pmn.indexOf("geometry2-0003") !== -1 ||
          pn === "dimensionar altura" ||
          pn === "scale height" ||
          pn === "altura da escala" ||
          pn === "scale" ||
          pn === "escala"
        ) {
          return prop;
        }
      }
      // Fallback garantido por indice oficial do AE.ADBE Geometry2: properties[3] = Dimensionar altura / Scale Height
      if (comp.properties.numItems > 3) {
        return comp.properties[3];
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
        if (pn2.indexOf("uniform") !== -1) continue;
        if (pn2 === "scale" || pn2 === "escala" || pn2 === "dimensionar altura" || pn2 === "scale height") {
          return prop2;
        }
      }
      if (comp2.properties.numItems > 1) return comp2.properties[1];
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

function phApplyAutoZoom(targetMode, styleMode, zoomPct, intervalsStr, templatePrprojPath) {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return "ERR:Nenhuma sequencia ativa no Premiere.";
    var zVal = parseFloat(zoomPct) || 118;
    if (!isFinite(zVal) || zVal < 100 || zVal > 250) return "ERR:Escala fora do intervalo de 100 a 250%.";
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
      // v1.1.3: Importa silenciosamente o template hub-adjustment-layer.prproj para _HubAssets
      if (!adjItem && templatePrprojPath) {
        try {
          var tplFile = new File(templatePrprojPath);
          if (tplFile.exists) {
            var hubBin = _phFindOrCreateBin(app.project.rootItem, "_HubAssets");
            app.project.importFiles([templatePrprojPath], true, hubBin, false);
            adjItem = _phFindAdjustmentLayer(hubBin) || _phFindAdjustmentLayer(app.project.rootItem);
          }
        } catch (eTpl) {}
      }

      if (adjItem) {
        if (intervals.length === 0) {
          return "ERR:Nenhum trecho de zoom calculado para esta sequencia.";
        }
        intervals.sort(function (a, b) { return a.start - b.start; });
        var minimumGap = Number(seq.timebase) / 254016000000;
        if (!(minimumGap > 0)) return "ERR:Timebase indisponivel para Auto-Zoom.";
        for (var n = 0; n < intervals.length; n++) {
          if (intervals[n].start < 0 || (n && intervals[n].start < intervals[n - 1].end + minimumGap)) {
            return "ERR:Intervalos de zoom sem separacao segura entre clipes.";
          }
        }
        var targetTrackIdx = _phEmptyUnlockedTrack(seq.videoTracks, 1, seq.videoTracks.numTracks - 1, 1);
        if (targetTrackIdx < 0) return "ERR:Crie uma trilha de video vazia e desbloqueada acima de V1.";
        var vTrack = seq.videoTracks[targetTrackIdx];

        for (var k = 0; k < intervals.length; k++) {
          var seg = intervals[k];
          var tStart = new Time();
          tStart.seconds = seg.start;
          for (var occupied = 0; occupied < vTrack.clips.numItems; occupied++) {
            if (Number(vTrack.clips[occupied].end.ticks) > Number(tStart.ticks)) {
              return "ERR:Sobreposicao na trilha de ajuste. Operacao interrompida.";
            }
          }
          if (!vTrack.overwriteClip(adjItem, tStart.ticks)) return "ERR:Premiere nao confirmou a camada de ajuste.";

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
    if (typeof v1.isLocked !== "function" || v1.isLocked()) return "ERR:Trilha V1 bloqueada ou estado desconhecido.";

    // Se houver varios intervalos calculados, aplica todos nos clipes da V1 que cobrem cada intervalo
    // (funciona perfeitamente mesmo quando a V1 tem apenas 1 unico clipe inteiro e nao ha Camada de Ajuste!)
    if (intervals.length > 0) {
      for (var m = 0; m < intervals.length; m++) {
        var iv = intervals[m];
        for (var n = 0; n < v1.clips.numItems; n++) {
          var vc = v1.clips[n];
          if (vc.start.seconds <= iv.start + 0.12 && vc.end.seconds >= iv.end - 0.12) {
            if (!_phHasTransformEffect(vc)) _phAddTransformToTrackClip(0, vc.start.seconds);
            vc = v1.clips[n];
            if (_phApplySmoothZoomToClip(vc, iv.start, iv.end, zVal, styleMode, false)) {
              applied++;
            }
            break;
          }
        }
      }
    }

    // Fallback extra: se a sequencia tiver cortes curtos que nao casaram com os intervalos
    if (applied === 0) {
      for (var q = 0; q < v1.clips.numItems; q++) {
        var cq = v1.clips[q];
        if (v1.clips.numItems === 1 || q % 2 === 1) {
          var cDur = cq.end.seconds - cq.start.seconds;
          if (cDur >= 0.6) {
            if (!_phHasTransformEffect(cq)) _phAddTransformToTrackClip(0, cq.start.seconds);
            cq = v1.clips[q];
            var zs = cq.start.seconds + Math.min(0.4, cDur * 0.12);
            var ze = cq.end.seconds - Math.min(0.4, cDur * 0.12);
            if (_phApplySmoothZoomToClip(cq, zs, ze, zVal, styleMode, false)) applied++;
          }
        }
      }
    }
    if (applied === 0) return "ERR:Nao foi possivel aplicar keyframes de zoom na trilha V1.";
    return "OK:Auto-Zoom animado (" + zVal + "% com Keyframes) aplicado em " + applied + " momento(s) da V1!" + fallbackNote;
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

// ============================================================================
// v1.1.0: HUB EASE STUDIO — CURVAS CUBIC-BEZIER NO CLIPE SELECIONADO
// ============================================================================
function _phCubicBezierY(t, x1, y1, x2, y2) {
  // Resolve x(u) = t por Newton-Raphson e retorna y(u)
  function bx(u) { return 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u; }
  function bdx(u) { return 3 * (1 - u) * (1 - u) * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u * u * (1 - x2); }
  function by(u) { return 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u; }
  var u = t;
  for (var i = 0; i < 6; i++) {
    var dx = bdx(u);
    if (Math.abs(dx) < 1e-5) break;
    u = u - (bx(u) - t) / dx;
    if (u < 0) u = 0;
    if (u > 1) u = 1;
  }
  return by(u);
}

function _phFindSelectedVideoClip(seq) {
  for (var v = seq.videoTracks.numTracks - 1; v >= 0; v--) {
    var tr = seq.videoTracks[v];
    if (!tr) continue;
    for (var c = 0; c < tr.clips.numItems; c++) {
      var cl = tr.clips[c];
      try { if (cl.isSelected && cl.isSelected()) return cl; } catch (e) {}
    }
  }
  return null;
}

function _phFindParamByTarget(clip, targetParam) {
  if (targetParam === "transform_scale") return _phGetScaleParam(clip, true) || _phGetScaleParam(clip, false);
  if (targetParam === "motion_scale") return _phGetScaleParam(clip, false);

  for (var c = 0; c < clip.components.numItems; c++) {
    var comp = clip.components[c];
    var dn = String(comp.displayName || "").toLowerCase();
    var mn = String(comp.matchName || "").toLowerCase();
    for (var p = 0; p < comp.properties.numItems; p++) {
      var prop = comp.properties[p];
      var pn = String(prop.displayName || "").toLowerCase();
      if (targetParam === "opacity" && (pn === "opacity" || pn === "opacidade")) return prop;
      if (targetParam === "rotation" && (pn === "rotation" || pn === "rotação" || pn === "rotacao")) return prop;
      if (targetParam === "position" && (pn === "position" || pn === "posição" || pn === "posicao")) {
        if (mn.indexOf("geometry2") !== -1 || dn === "transformar" || dn === "transform" || mn.indexOf("aemotion") !== -1 || dn === "motion" || dn === "movimento") {
          return prop;
        }
      }
    }
  }
  return null;
}

function _phRemoveKeySafe(prop, keyTime) {
  try { prop.removeKey(keyTime); return true; } catch (e1) {}
  try {
    var tObj = new Time();
    tObj.seconds = (typeof keyTime === "object" && typeof keyTime.seconds !== "undefined") ? keyTime.seconds : parseFloat(keyTime);
    prop.removeKey(tObj);
    return true;
  } catch (e2) {}
  return false;
}

function _phGetSequenceFrameDur(seq) {
  try {
    var st = seq.getSettings();
    if (st && st.videoFrameRate && st.videoFrameRate.seconds > 0) {
      return st.videoFrameRate.seconds;
    }
  } catch (e) {}
  return 1 / 30;
}

function phResetClipKeyframesToTwo(targetParam) {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return "ERR:Nenhuma sequencia ativa.";
    var clip = _phFindSelectedVideoClip(seq);
    if (!clip) return "ERR:Selecione 1 clipe (ou Camada de Ajuste) na timeline primeiro!";
    var prop = _phFindParamByTarget(clip, targetParam || "transform_scale");
    if (!prop) return "ERR:Parametro nao encontrado no clipe selecionado.";
    var keys = null;
    try { keys = prop.getKeys(); } catch (e) {}
    if (!keys || keys.length <= 2) return "OK:O parametro ja esta limpo com " + (keys ? keys.length : 0) + " keyframe(s).";

    var removed = 0;
    for (var i = keys.length - 2; i >= 1; i--) {
      if (_phRemoveKeySafe(prop, keys[i])) removed++;
    }
    try {
      var remain = prop.getKeys();
      if (remain && remain.length) {
        for (var r = 0; r < remain.length; r++) {
          try { prop.setInterpolationTypeAtKey(remain[r], 0, 1); } catch (eI) {}
        }
      }
    } catch (eR) {}
    return "OK:Limpeza concluida! " + removed + " keyframe(s) intermediario(s) removidos (restaram 2 ancoras).";
  } catch (err) {
    return "ERR:" + err.toString();
  }
}

function phApplyEaseCurveToSelectedClip(x1, y1, x2, y2, targetParam) {
  try {
    var seq = app.project.activeSequence;
    if (!seq) return "ERR:Nenhuma sequencia ativa.";
    var clip = _phFindSelectedVideoClip(seq);
    if (!clip) return "ERR:Selecione 1 clipe (ou Camada de Ajuste) na timeline primeiro!";

    var prop = _phFindParamByTarget(clip, targetParam || "transform_scale");
    if (!prop) return "ERR:Parametro nao encontrado no clipe selecionado.";

    var keys = null;
    try { keys = prop.getKeys(); } catch (e) {}
    if (!keys || keys.length < 2) {
      return "ERR:Adicione pelo menos 2 keyframes nesse parametro antes de aplicar a curva!";
    }

    // Le os tempos e valores originais
    var orig = [];
    for (var i = 0; i < keys.length; i++) {
      var tSec = (typeof keys[i] === "object" && typeof keys[i].seconds !== "undefined") ? keys[i].seconds : parseFloat(keys[i]);
      var val = null;
      try { val = prop.getValueAtKey(keys[i]); } catch (eV) {
        try { val = prop.getValueAtKey(tSec); } catch (eV2) {}
      }
      if (!isNaN(tSec) && val !== null && typeof val !== "undefined") {
        orig.push({ t: tSec, v: val, rawKey: keys[i] });
      }
    }
    if (orig.length < 2) return "ERR:Nao foi possivel ler os keyframes existentes.";

    // v1.1.3: Alinhamento exato a grade de FPS real da sequencia (30fps / 60fps / 23.976fps)
    var frameDur = _phGetSequenceFrameDur(seq);
    var fpsRound = Math.round(1 / frameDur);
    var added = 0;

    for (var k = 0; k < orig.length - 1; k++) {
      var a = orig[k];
      var b = orig[k + 1];
      var dt = b.t - a.t;
      if (dt < frameDur * 2) continue;

      try { prop.setInterpolationTypeAtKey(a.t, 0, 1); } catch (eA) {}
      try { prop.setInterpolationTypeAtKey(b.t, 0, 1); } catch (eB) {}

      var totalFrames = Math.max(2, Math.round(dt / frameDur));
      var steps = Math.min(16, totalFrames);
      var lastSnapped = a.t;

      for (var s = 1; s < steps; s++) {
        var rawTs = a.t + (dt * s) / steps;
        var snappedTs = Math.round(rawTs / frameDur) * frameDur;
        if (snappedTs <= lastSnapped + frameDur * 0.4 || snappedTs >= b.t - frameDur * 0.4) continue;
        var u = (snappedTs - a.t) / dt;
        var ease = _phCubicBezierY(u, x1, y1, x2, y2);
        var nv;
        if (a.v instanceof Array && b.v instanceof Array) {
          nv = [];
          for (var d = 0; d < a.v.length; d++) {
            nv.push(a.v[d] + (b.v[d] - a.v[d]) * ease);
          }
        } else {
          nv = Number(a.v) + (Number(b.v) - Number(a.v)) * ease;
        }
        _phAddSingleKey(prop, snappedTs, nv, 0);
        lastSnapped = snappedTs;
        added++;
      }
    }

    return "OK:Curva Bezier (" + x1.toFixed(2) + ", " + y1.toFixed(2) + ", " + x2.toFixed(2) + ", " + y2.toFixed(2) + ") aplicada em " + added + " frames @" + fpsRound + "fps!";
  } catch (err) {
    return "ERR:" + err.toString();
  }
}

// ============================================================================
// v1.1.3: NIVELADOR HUB -> IMPORTAR WAV NIVELADO EM TRILHA LIVRE (SINCRONIZADO)
// ============================================================================
function phImportLeveledAudioToTimeline(filePath, binName, sourceLayout) {
  try {
    if (sourceLayout && phGetSequenceAudioLayout(true) !== "OK:" + sourceLayout) return "ERR:A sequencia mudou. O WAV processado esta disponivel para insercao manual.";
    var seq = app.project && app.project.activeSequence;
    if (!seq) return "ERR:Nenhuma sequencia ativa no Premiere.";
    var targetBin = _phFindOrCreateBin(app.project.rootItem, binName || "_HubAudio");
    var normTarget = String(filePath).replace(/\\/g, "/").toLowerCase();
    var existing = _phFindItemByPath(targetBin, normTarget) || _phFindItemByPath(app.project.rootItem, normTarget);
    if (!existing) {
      app.project.importFiles([filePath], true, targetBin, false);
      existing = _phFindItemByPath(targetBin, normTarget) || _phFindItemByPath(app.project.rootItem, normTarget);
    }
    if (!existing) return "ERR:Audio nivelado importado no projeto, mas nao localizado no bin _HubAudio.";

    var targetIdx = _phEmptyUnlockedTrack(seq.audioTracks, 1, seq.audioTracks.numTracks - 1, 1);
    if (targetIdx < 0) return "ERR:WAV importado no projeto. Crie uma trilha de audio vazia e desbloqueada acima de A1.";
    var track = seq.audioTracks[targetIdx];
    if (!track.overwriteClip(existing, "0") || track.clips.numItems !== 1) {
      return "ERR:Premiere nao confirmou a insercao do WAV.";
    }
    return "OK:Audio nivelado inserido sincronizado na trilha A" + (targetIdx + 1) + " (00:00:00)!";
  } catch (err) {
    return "ERR:" + err.toString();
  }
}
