"use strict";

function TaskScheduler(maxConcurrent, maxQueued) {
  this.maxConcurrent = Math.max(1, Math.min(4, Number(maxConcurrent) || 1));
  this.maxQueued = Math.max(0, Math.min(20, Number(maxQueued) || 0));
  this.queue = [];
  this.active = 0;
}

TaskScheduler.prototype.enqueue = function (job, runner, runInContext) {
  if (this.queue.length >= this.maxQueued) return false;
  this.queue.push({ job: job, runner: runner, runInContext: runInContext });
  job.status = "queued";
  job.stage = "Aguardando na fila da Engine...";
  job.progress = 0;
  this.pump();
  return true;
};

TaskScheduler.prototype.configure = function (maxConcurrent, maxQueued) {
  this.maxConcurrent = Math.max(1, Math.min(2, Number(maxConcurrent) || 1));
  this.maxQueued = Math.max(0, Math.min(20, Number(maxQueued) || 0));
  this.pump();
};

TaskScheduler.prototype.cancel = function (jobId) {
  var index = this.queue.findIndex(function (item) { return item.job.id === jobId; });
  if (index < 0) return false;
  var item = this.queue.splice(index, 1)[0];
  item.job.status = "cancelled";
  item.job.stage = "Cancelado antes do processamento.";
  item.job.finishedAt = Date.now();
  this.pump();
  return true;
};

TaskScheduler.prototype.pump = function () {
  var scheduler = this;
  while (scheduler.active < scheduler.maxConcurrent && scheduler.queue.length) {
    var item = scheduler.queue.shift();
    if (item.job.status === "cancelled") continue;
    (function (queued) {
    scheduler.active++;
    queued.job.status = "running";
    queued.job.startedAt = Date.now();
    queued.job.stage = "Iniciando tarefa...";
    Promise.resolve().then(function () {
      return queued.runInContext(queued.job, function () { return queued.runner(queued.job); });
    }).catch(function (error) {
      if (queued.job.status !== "cancelled") {
        queued.job.status = "error";
        queued.job.error = error && error.message ? error.message : "Falha na tarefa.";
      }
    }).then(function () {
      if (queued.job.status === "running") queued.job.status = "done";
      queued.job.finishedAt = Date.now();
      scheduler.active--;
      scheduler.pump();
    });
    })(item);
  }
};

module.exports = TaskScheduler;
