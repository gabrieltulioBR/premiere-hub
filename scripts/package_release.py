"""Build and verify both local release archives from an explicit runtime inventory."""
import argparse
import hashlib
import io
import json
import re
import subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
PANEL = ROOT / "PremiereHub"
RUNTIME = """version.json index.html CSXS/manifest.xml js/app.js js/CSInterface.js js/cloud-socket.js js/autocut-intervals.js
jsx/premiere.jsx engine/server.js engine/local-access.js engine/release-metadata.js engine/waveform.js engine/caption-segments.js engine/task-scheduler.js
engine/audio-analysis-cache.js
engine/resource-profiles.js
engine/chapter-edit.js
engine/autozoom-planner.js
engine/whisper-offset.js engine/update-download.js engine/update-installer.ps1
assets/logo.png assets/splash.mp4 assets/icon-23.png assets/icon-46.png""".split()
ICONS = "autocut autozoom captions chapters curves engine leveler packs paste webmp4".split()
RUNTIME += ["assets/icons/icon-" + name + ".png" for name in ICONS]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encoded(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()


def canonical(name, data):
    if Path(name).suffix == ".bat":
        return data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    return data.replace(b"\r\n", b"\n") if Path(name).suffix in {".json", ".js", ".jsx", ".xml", ".html", ".md", ".ps1"} else data


def archive(files):
    stream = io.BytesIO()
    with ZipFile(stream, "w") as output:
        for name, data in sorted(files.items()):
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            output.writestr(info, data, compress_type=ZIP_DEFLATED)
    return stream.getvalue()


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def baseline(version):
    tag = "refs/tags/v" + version
    if version != "1.1.6":
        return tag
    # This tag is local only. A fresh clone has the exact same commit in its history.
    pinned = "8dbd64716bf22e83ca964f87a4beaca82e03bd45"
    status = subprocess.run(["git", "show-ref", "--verify", "--quiet", tag], cwd=ROOT)
    if status.returncode == 0:
        if git("rev-parse", "--verify", tag + "^{commit}").decode().strip() != pinned:
            raise ValueError("A tag local v1.1.6 diverge do checkpoint original")
    elif status.returncode != 1:
        status.check_returncode()
    subprocess.run(["git", "merge-base", "--is-ancestor", pinned, "HEAD"], cwd=ROOT, check=True)
    return pinned


def build(verify=False):
    meta = json.loads((PANEL / "version.json").read_bytes())
    old, new = meta["updateFrom"], meta["version"]
    for v in (old, new):
        if not re.fullmatch(r"(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}", v):
            raise ValueError("Versao invalida")
    if tuple(map(int, new.split("."))) <= tuple(map(int, old.split("."))):
        raise ValueError("Versao de destino precisa ser superior")
    tag = baseline(old)
    # Historical bundle files are managed only in the runtime namespaces.
    names = git("ls-tree", "-r", "--name-only", tag, "PremiereHub").decode().splitlines()
    old_files = {}
    for name in names:
        rel = name.removeprefix("PremiereHub/")
        if rel in RUNTIME or re.fullmatch(r"(engine/[\w-]+\.js|js/[\w-]+\.js|jsx/[\w-]+\.jsx|assets/(icons/)?[\w-]+\.(png|mp4))", rel):
            old_files[rel] = canonical(rel, git("show", tag + ":" + name))
    if json.loads(old_files["version.json"])["version"] != old:
        raise ValueError("Tag e versao de origem divergem")
    files = {n: canonical(n, (PANEL / n).read_bytes()) for n in RUNTIME}
    added = sorted(files.keys() - old_files.keys())
    modified = sorted(n for n in files.keys() & old_files.keys() if files[n] != old_files[n])
    removed = sorted(old_files.keys() - files.keys())
    changes = dict(added=added, modified=modified, removed=removed)
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8-sig").strip().split("\n## ", 1)[0]
    if not re.match(r"^## v" + re.escape(new) + r"(?:\s|$)", changelog):
        raise ValueError("Changelog sem entrada da candidata")
    shared = {n: canonical(n, (ROOT / n).read_bytes()) for n in ["INSTALL.ps1", "instalar-tudo.ps1", "instalar-tudo.bat"]}
    shared.update({"LEIA-ME.md": canonical("LEIA-ME.md", (ROOT / "scripts/package-readme.md").read_bytes()), "CHANGELOG.md": (changelog + "\n").encode()})
    outputs = {"changes.json": encoded(changes), "CHANGELOG.md": shared["CHANGELOG.md"]}
    # Only the external signed latest.json can authorize a remote installation.
    channel = "manual" if meta.get("updatePublicKey", "").strip() else "local-candidate"
    update = dict(version=new, fromVersion=old, engine=meta["engine"], channel=channel, remoteInstall=False)
    for kind, filename, payload in [
        ("full", f"premiere-hub-v{new}.zip", sorted(files)),
        ("incremental", f"premiere-hub-update-v{old}-to-v{new}.zip", sorted(added + modified)),
    ]:
        index = dict(kind=kind, version=new, fromVersion=old, channel=channel,
                     remoteInstall=False, payload=payload, removed=removed,
                     files=[dict(path=n, sha256=digest(files[n])) for n in sorted(files)])
        members = dict(shared)
        members["package.json"] = encoded(index)
        members.update({"PremiereHub/" + n: files[n] for n in payload})
        outputs[filename] = archive(members)
        update[kind] = dict(file=filename, sha256=digest(outputs[filename]), bytes=len(outputs[filename]))
    outputs["update.json"] = encoded(update)
    outputs["SHA256SUMS.txt"] = "".join(f"{digest(data)}  {name}\n" for name, data in sorted(outputs.items())).encode()
    directory = ROOT / "dist" / new
    if not verify:
        directory.mkdir(parents=True, exist_ok=True)
    for name, data in outputs.items():
        dest = directory / name
        if verify:
            if dest.read_bytes() != data:
                raise ValueError("Artefato divergente: " + name)
        else:
            tmp = dest.with_suffix(dest.suffix + ".tmp")
            tmp.write_bytes(data)
            tmp.replace(dest)
    local_metadata = ROOT / "docs/latest.json"
    expected = encoded({**update, "notes": meta["notes"]})
    if verify:
        if local_metadata.read_bytes().replace(b"\r\n", b"\n") != expected:
            raise ValueError("Metadados locais divergentes")
    else:
        local_metadata.write_bytes(expected)
    print(("Verificado" if verify else "Gerado"), directory)
    return directory


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true")
    build(parser.parse_args().verify)
