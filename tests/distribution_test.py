"""Exercise the shipped installers from extracted ZIPs, independent of the checkout."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from package_release import baseline

meta = json.loads((ROOT / "PremiereHub/version.json").read_bytes())
dist = ROOT / "dist" / meta["version"]
release = json.loads((dist / "update.json").read_bytes())


def install(package, extensions, *args, expect=True):
    result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-File",
                             str(package / "INSTALL.ps1"), "-ExtensionsRoot", str(extensions), *args],
                            cwd=package, capture_output=True)
    if (result.returncode == 0) != expect:
        raise AssertionError(result.stdout + result.stderr)


def check_runtime(root, index):
    for item in index["files"]:
        assert hashlib.sha256((root / item["path"]).read_bytes()).hexdigest() == item["sha256"], item["path"]


with tempfile.TemporaryDirectory(prefix="premiere-hub-distribution-") as temp:
    lab = Path(temp)
    for kind in ("full", "incremental"):
        artifact = dist / release[kind]["file"]
        assert hashlib.sha256(artifact.read_bytes()).hexdigest() == release[kind]["sha256"]
        with zipfile.ZipFile(artifact) as archive:
            archive.extractall(lab / kind)
    full, delta = lab / "full", lab / "incremental"
    index = json.loads((delta / "package.json").read_bytes())
    assert release["channel"] == index["channel"] == ("manual" if meta.get("updatePublicKey", "").strip() else "local-candidate")
    assert release["remoteInstall"] is False
    assert index["remoteInstall"] is False
    assert index["fromVersion"] == meta["updateFrom"]
    root = lab / "incremental-case/extensions"
    destination = root / "PremiereHub"
    previous = subprocess.check_output(["git", "archive", "--format=zip", baseline(meta["updateFrom"]), "PremiereHub"], cwd=ROOT)
    root.mkdir(parents=True)
    with zipfile.ZipFile(io.BytesIO(previous)) as old:
        old.extractall(root)
    for rel in ["bin/model.bin", "presets/User/settings.json", "assets/custom/file.dat", "notes.txt"]:
        file = destination / rel
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(b"persistent")
    def preserved():
        for rel in ["bin/model.bin", "presets/User/settings.json", "assets/custom/file.dat", "notes.txt"]:
            assert (destination / rel).read_bytes() == b"persistent"

    changed = delta / "PremiereHub/engine/server.js"
    original = changed.read_bytes()
    changed.write_bytes(original + b" ")
    install(delta, root, expect=False)
    assert json.loads((destination / "version.json").read_bytes())["version"] == meta["updateFrom"]
    preserved()
    changed.write_bytes(original)
    install(delta, root)
    check_runtime(destination, index)
    preserved()
    install(delta, root, expect=False)
    preserved()
    backups = list((root.parent / "PremiereHub-installations").glob("backup-*"))
    assert len(backups) == 1
    install(delta, root, "-RestoreBackup", backups[0].name)
    assert json.loads((destination / "version.json").read_bytes())["version"] == meta["updateFrom"]
    preserved()
    install(full, root)
    check_runtime(destination, index)
    preserved()
    clean = lab / "clean-case/extensions"
    install(full, clean)
    check_runtime(clean / "PremiereHub", index)
    assert not (clean / "PremiereHub/.debug").exists()
    print("ZIPs aprovados: instalacao limpa, upgrade completo, incremental, preservacao, origem, integridade e restauracao.")
