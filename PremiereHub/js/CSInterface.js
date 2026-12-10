function CSInterface() {}
CSInterface.prototype.evalScript = function (script, callback) {
  if (window.__adobe_cep__) {
    window.__adobe_cep__.evalScript(script, callback || function () {});
  } else if (callback) {
    callback("ERR:Ambiente CEP indisponivel.");
  }
};
CSInterface.prototype.getSystemPath = function (pathType) {
  if (window.__adobe_cep__) {
    var path = decodeURI(window.__adobe_cep__.getSystemPath(pathType));
    if (path.indexOf("file:///") === 0) path = path.slice(8);
    return path;
  }
  return "";
};
CSInterface.prototype.openURLInDefaultBrowser = function (url) {
  if (window.__adobe_cep__) window.__adobe_cep__.openURLInDefaultBrowser(url);
};
var SystemPath = {
  USER_DATA: "userData",
  COMMON_FILES: "commonFiles",
  MY_DOCUMENTS: "myDocuments",
  APPLICATION: "application",
  EXTENSION: "extension",
  HOST_APPLICATION: "hostApplication"
};
