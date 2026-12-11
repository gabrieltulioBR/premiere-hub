"""Extract an already authenticated local release into a new staging directory."""
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import stat
import tempfile
import zipfile

MAX_DOWNLOAD = 128 * 1024 * 1024
MAX_EXPANDED = 384 * 1024 * 1024
MAX_FILES = 4096


def entry_parts(name):
    parts = name.removesuffix("/").split("/")
    for part in parts:
        if (not part or part in (".", "..") or part.endswith((" ", ".")) or
                re.search(r'[\\:*?"<>|\x00-\x1f]', part) or
                re.fullmatch(r"(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\..*)?", part, re.I)):
            raise ValueError("Nome de entrada incompatível com o Windows")
    return parts


def extract_verified(stream, metadata, parent, limit=MAX_EXPANDED):
    # Snapshot once so the digest and the extracted bytes always match.
    payload = stream.read(MAX_DOWNLOAD + 1)
    if len(payload) > MAX_DOWNLOAD or hashlib.sha256(payload).hexdigest() != metadata["sha256"]:
        raise ValueError("Tamanho ou SHA-256 inválido")
    stage = Path(tempfile.mkdtemp(prefix="ph-stage-", dir=parent))
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            entries = archive.infolist()
            if len(entries) > MAX_FILES or sum(e.file_size for e in entries) > limit:
                raise ValueError("Limite de extração excedido")
            names = set()
            for entry in entries:
                parts = entry_parts(entry.orig_filename)
                key = "/".join(parts).casefold()
                mode = stat.S_IFMT(entry.external_attr >> 16)
                if key in names or mode not in (0, stat.S_IFREG, stat.S_IFDIR) or entry.flag_bits & 1:
                    raise ValueError("Entrada duplicada, especial ou criptografada")
                names.add(key)
                target = stage.joinpath(*parts)
                if entry.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(entry) as source, target.open("xb") as dest:
                    shutil.copyfileobj(source, dest, length=65536)
        manifest = json.loads((stage / "PremiereHub/version.json").read_text(encoding="utf-8-sig"))
        if manifest["version"] != metadata["version"]:
            raise ValueError("Versão do pacote divergente")
        return stage
    except BaseException:
        shutil.rmtree(stage)
        raise
