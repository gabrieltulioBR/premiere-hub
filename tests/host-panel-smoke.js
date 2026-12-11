// Opt-in smoke test for the installed panel in the disposable Premiere project.
const path = require("node:path");
const assert = require("node:assert/strict");
const project = path.resolve(__dirname, ".scratch-host-ptbr", "PH-Homologacao.prproj");

async function inspect() {
  const targets = await (await fetch("http://127.0.0.1:8092/json/list")).json();
  const target = targets.find(t => t.type === "page" && t.title === "Premiere Hub" &&
    t.url.toLowerCase().endsWith("/premierehub/index.html"));
  assert.ok(target, "Painel instalado indisponivel");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const timeout = setTimeout(() => socket.close(), 60000);
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    const answer = new Promise((resolve, reject) => {
      socket.addEventListener("message", event => {
        const data = JSON.parse(event.data);
        if (data.id === 1) resolve(data);
      });
      socket.addEventListener("close", () => reject(new Error("CEP desconectou")));
    });
    let timelineCode = "";
    if (process.argv.includes("--timeline")) {
      const script = require("node:fs").readFileSync(path.join(__dirname, "host-timeline.jsx"), "utf8");
      timelineCode = "(" + script.trim() + ")(" + JSON.stringify(path.dirname(project)) + ")";
    }
    const expression = `(async function () {
      const jsx = code => new Promise(resolve => new CSInterface().evalScript(code, resolve));
      const active = await jsx("app.project ? app.project.path : ''");
      const normalized = String(active).replace(/\\\\/g, "/").toLowerCase();
      const expected = ${JSON.stringify(project.split(path.sep).join("/").toLowerCase())};
      if (normalized !== expected && normalized.replace(/(ph-homologacao)_[0-9]+\\.prproj$/, "$1.prproj") !== expected) {
        const disposable = String(active).match(/(?:^|[\\\\/])(PH-Homologacao(?:_[0-9]+)?\\.prproj)$/i);
        return {projectMatches: false, disposableName: disposable && disposable[1],
          hostResult: !active ? "sem projeto" : (active === "EvalScript error." ? "falha no ExtendScript" : "outro caminho")};
      }
      const original = document.querySelector("#tool-dock .tool-btn.active");
      const tabs = [];
      for (const button of document.querySelectorAll("#tool-dock .tool-btn")) {
        button.click();
        const id = button.getAttribute("data-tool");
        const panel = document.querySelector(".panel.active");
        const sub = document.querySelector("#tab-ai .ai-subpane.active");
        tabs.push({id, active: !!panel && (panel.id === "tab-" + id || (panel.id === "tab-ai" && !!sub && sub.id === "subpane-" + id))});
      }
      if (original) original.click();
      return {projectMatches: true, fixture: normalized.split("/").pop(), badge: document.getElementById("engine-badge").textContent, tabs,
        hostVersion: await jsx("app.version"), sequence: await jsx("phGetSequenceInfo()"),
        timeline: ${timelineCode ? "await jsx(" + JSON.stringify(timelineCode) + ")" : "null"}};
    })()`;
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    const response = await answer;
    if (response.error || response.result.exceptionDetails) throw new Error("Falha de avaliacao no painel CEP");
    const report = response.result.result.value;
    console.log(JSON.stringify(report, null, 2));
    assert.ok(report.projectMatches, "Somente o projeto descartavel e permitido");
    assert.match(report.badge, /Engine (ON|GPU)/);
    assert.equal(report.tabs.length, 10);
    assert.ok(report.tabs.every(t => t.active));
    if (timelineCode) assert.ok(report.timeline.startsWith("OK "), "Revise o resultado do ensaio de timeline");
  } finally { clearTimeout(timeout); socket.close(); }
}
inspect().catch(error => { console.error(error.message); process.exitCode = 1; });
