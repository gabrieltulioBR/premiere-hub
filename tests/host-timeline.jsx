function testTimeline(directory) {
  var project = app.project;
  var doc = new File(project.path);
  var scratch = new Folder(directory);
  if (doc.parent.fsName.toLowerCase() !== scratch.fsName.toLowerCase() ||
      !/^PH-Homologacao(_[0-9]+)?\.prproj$/i.test(doc.name) ||
      (app.projects && app.projects.numProjects !== 1)) return "Projeto de teste exclusivo requerido";
  var media = new File(directory + "/Sequencia-PTBR.mp4");
  var wav = new File(directory + "/_HubAudio/Sequencia-PTBR_nivelado_16LUFS_2ef3ac4a.wav");
  var srt = new File(directory + "/verificado-2416/PTBR_legenda_1796952298050.srt");
  if (!media.exists || !wav.exists || !srt.exists) return "Fixture ausente";
  var rows = [];
  var pass = true;
  function check(name, result, valid) {
    rows.push(name + " " + result);
    if (!valid) pass = false;
  }
  function bounds(track) {
    var parts = [];
    for (var c = 0; c < track.clips.numItems; c++) {
      var item = track.clips[c];
      parts.push([item.start.ticks,item.end.ticks,item.inPoint.ticks,item.outPoint.ticks].join(","));
    }
    return parts.join(";");
  }
  try {
    var bin = _phFindOrCreateBin(project.rootItem, "_PH_Homologacao_116");
    var imported = phImportFile(media.fsName, bin.name, false);
    var item = _phFindItemByPath(bin, media.fsName.replace(/\\/g,"/").toLowerCase());
    if (!item) return "Importacao " + imported;
    var seq = project.createNewSequenceFromClips("PH-1.1.6-" + new Date().getTime(), [item], bin);
    if (!seq || project.activeSequence.sequenceID !== seq.sequenceID) return "Sequencia sintetica inativa";
    var sourceV = bounds(seq.videoTracks[0]);
    var sourceA = bounds(seq.audioTracks[0]);
    var layout = phGetSequenceAudioLayout(true);
    var cut = layout.indexOf("OK:") === 0 ? phAutoCutTimeline("0.120,0.880;7.104,8.874", false, layout.substr(3)) : layout;
    var copy = project.activeSequence;
    var frame = Number(seq.timebase);
    function kept(track) {
      var frames = [];
      for (var i = 0; i < track.clips.numItems; i++) frames.push(Math.round(Number(track.clips[i].start.ticks) / frame) + "-" + Math.round(Number(track.clips[i].end.ticks) / frame));
      return frames.join(",");
    }
    var ends = Math.round(Number(seq.videoTracks[0].clips[0].end.ticks) / frame);
    var expected = "0-4,26-213" + (ends > 266 ? ",266-" + ends : "");
    var video = kept(copy.videoTracks[0]), audio = kept(copy.audioTracks[0]);
    check("Auto-Cut", cut + " V=" + video + " A=" + audio + " esperado=" + expected,
      cut.indexOf("OK:") === 0 && copy.sequenceID !== seq.sequenceID && video === expected && audio === expected);
    check("Original preservada", seq.name, bounds(seq.videoTracks[0]) === sourceV && bounds(seq.audioTracks[0]) === sourceA);
    project.openSequence(seq.sequenceID);
    if (project.activeSequence.sequenceID !== seq.sequenceID) return "Sequencia sintetica nao confirmada";
    var chapters = phAddChapterMarkers("0|Inicio;;3|Fim");
    check("Capitulos", chapters, seq.markers.numMarkers === 2 && seq.markers.getFirstMarker().name === "Inicio");
    var caps = phCreateCaptionTrackFromSrt(srt.fsName, bin.name);
    check("SRT", caps, caps.indexOf("OK:Legenda editavel") === 0);
    var level = phImportLeveledAudioToTimeline(wav.fsName, bin.name);
    var inserted = false;
    for (var t = 1; t < seq.audioTracks.numTracks; t++) {
      var clips = seq.audioTracks[t].clips;
      if (clips.numItems === 1 && clips[0].start.seconds === 0 &&
          clips[0].projectItem.getMediaPath().toLowerCase() === wav.fsName.toLowerCase()) inserted = true;
    }
    check("Nivelador", level, inserted && bounds(seq.audioTracks[0]) === sourceA && level.indexOf("OK:") === 0);
  } catch (error) { check("Excecao", String(error), false); }
  return (pass ? "OK " : "FALHA ") + rows.join("\n");
}
