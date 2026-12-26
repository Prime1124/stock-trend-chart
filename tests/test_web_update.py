"""Website updates should be all-or-nothing and independent of model data."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'kronos-local'))
import web_update as update
from server import load_site


def git_id(data):
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


class Website(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.www = self.root / 'www'
        self.www.mkdir()
        self.files = {
            'index.html': b'<!doctype html><div id="knPanel"></div><script src="./app.js?v=1"></script><a href="./demo.zip">',
            'app.js': b'new',
            'theme.css': b'body{}',
            'quotes.json': b'[]',
        }
        self.calls = []
        for name, data in self.files.items():
            (self.www / name).write_bytes(b'old' if name == 'app.js' else data)

    def fetch(self, url, limit):
        self.calls.append(url)
        if url == update.TREE:
            tree = [{'type': 'blob', 'mode': '100644', 'path': n, 'sha': git_id(d)}
                    for n, d in self.files.items()]
            return json.dumps(dict(tree=tree, truncated=False)).encode()
        if url.startswith(update.PAGES + update.MANIFEST):
            return update.release(self.files)
        return self.files[url.split('?')[0].split('/')[-1]]

    def test_incremental_and_noop(self):
        old = self.www / 'old.js'
        old.write_text('obsolete')
        self.assertTrue(update.sync(self.root, self.fetch))
        self.assertEqual(len(self.calls), 2)
        self.assertTrue(self.calls[1].startswith(update.RAW + 'app.js?v='))
        self.assertFalse(old.exists())
        self.assertEqual((self.root / '.kronos-web-previous/app.js').read_bytes(), b'old')
        self.assertEqual((self.www / 'app.js').read_bytes(), b'new')
        self.assertFalse(update.sync(self.root, self.fetch))
        self.assertEqual(len(self.calls), 3)
        self.assertIn(update.PAGES.encode() + b'demo.zip', load_site(self.www)['index.html'])
        self.assertEqual((self.www / 'index.html').read_bytes(), self.files['index.html'])
        self.files['app.js'] = b'newer'
        self.assertTrue(update.sync(self.root, self.fetch))
        self.assertEqual((self.root / '.kronos-web-previous/app.js').read_bytes(), b'new')

    def test_pages_release_and_raw_download_fallback(self):
        def pages(url, limit):
            if url == update.TREE:
                raise TimeoutError()
            return self.fetch(url, limit)
        self.assertTrue(update.sync(self.root, pages))
        self.assertTrue(all(url.startswith(update.PAGES) for url in self.calls))
        self.files['app.js'] = b'newer'
        def raw_failed(url, limit):
            if url.startswith(update.RAW):
                return b'partial'
            return self.fetch(url, limit)
        self.assertTrue(update.sync(self.root, raw_failed))
        self.assertIn(update.PAGES + 'app.js', self.calls[-1])

    def test_unavailable_or_corrupt_update_preserves_site(self):
        for bad in (TimeoutError(), b'broken'):
            def broken(url, limit):
                if isinstance(bad, Exception):
                    raise bad
                if url != update.TREE:
                    return bad
                return self.fetch(url, limit)
            with self.assertRaises((ValueError, OSError)):
                update.sync(self.root, broken)
            self.assertEqual((self.www / 'app.js').read_bytes(), b'old')
        del self.files['app.js']
        with self.assertRaises(ValueError):
            update.sync(self.root, self.fetch)
        self.assertEqual((self.www / 'app.js').read_bytes(), b'old')

    def test_only_site_assets(self):
        for name in ['../bad.js', 'NUL.css', 'sub/test.js', 'www\\x.css', 'server.py',
                     'weights.safetensors', 'evil.cmd', 'stuff.exe', 'x:app.js']:
            self.files[name] = b'bad'
        self.assertTrue(update.sync(self.root, self.fetch))
        self.assertEqual(set(p.name for p in self.www.iterdir()),
                         {'index.html', 'app.js', 'theme.css', 'quotes.json'})
        self.assertFalse((self.root/'bad.js').exists())

    def test_interrupted_swap_and_locked_directory(self):
        rename = Path.rename
        def fail_commit(path, dest):
            if dest == self.www and path.parent.name.startswith('.kronos-stage-'):
                raise PermissionError('locked')
            return rename(path, dest)
        with patch.object(Path, 'rename', fail_commit), self.assertRaises(PermissionError):
            update.sync(self.root, self.fetch)
        self.assertEqual((self.www / 'app.js').read_bytes(), b'old')
        self.www.rename(self.root / '.kronos-web-previous')
        update.recover(self.root)
        self.assertEqual((self.www / 'app.js').read_bytes(), b'old')
