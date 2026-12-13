"""Local-only staging and recovery regression tests with synthetic payloads."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from local_release_stage import entry_parts, extract_verified


class LocalPackageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.payload = io.BytesIO()
        with zipfile.ZipFile(self.payload, "w") as archive:
            archive.writestr("PremiereHub/version.json", '{"version":"1.1.5"}')
        self.meta = {"version": "1.1.5", "sha256": hashlib.sha256(self.payload.getvalue()).hexdigest()}

    def test_signed_stage(self):
        script = """
          const crypto=require('node:crypto');
          const fs=require('node:fs');
          const m=require('./PremiereHub/engine/release-metadata');
          const data=JSON.parse(fs.readFileSync(0,'utf8'));
          data.zipUrl=m.packageUrl(data.version);
          const keys=crypto.generateKeyPairSync('ed25519');
          const release=m.signRelease({version:data.version,zipUrl:data.zipUrl,sha256:data.sha256,notes:'test',features:[],publishedAt:new Date().toISOString()},keys.privateKey);
          if (!m.verifyRelease(release,keys.publicKey.export({type:'spki',format:'pem'}))) process.exit(1);
          process.stdout.write(JSON.stringify(release));
        """
        verified = subprocess.run(["node", "-e", script], cwd=ROOT, input=json.dumps(self.meta),
                                  capture_output=True, text=True, check=True)
        self.payload.seek(0)
        stage = extract_verified(self.payload, json.loads(verified.stdout), self.root)
        self.assertTrue((stage / "PremiereHub/version.json").is_file())

    def test_failed_stage_keeps_previous_version(self):
        previous = self.root / "previous"
        previous.write_bytes(b"baseline")
        for metadata, limit in [(dict(self.meta, version="1.1.6"), 100), (self.meta, 1),
                                (dict(self.meta, sha256="0"*64), 100)]:
            self.payload.seek(0)
            with self.assertRaises(ValueError):
                extract_verified(self.payload, metadata, self.root, limit)
            self.assertEqual(list(self.root.iterdir()), [previous])
            self.assertEqual(previous.read_bytes(), b"baseline")

    def test_windows_components(self):
        for name in ["..", "NUL.txt", "C:", "a/b.", "/root", "x\\y"]:
            with self.assertRaises(ValueError):
                entry_parts(name)


if __name__ == "__main__":
    unittest.main()
