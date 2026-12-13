import unittest
from unittest.mock import patch
import importer
import build


class Pipeline(unittest.TestCase):
    def test_skip_toc(self):
        text = 'Item 1. Business 5 Item 1A. Risk Factors 8 Item 1 — Business '
        body = 'Production details ' * 90
        self.assertEqual(importer.business_section(text + body + 'Item 1A. Risk Factors'), body.strip())
        with self.assertRaises(importer.ImportError):
            importer.business_section('Item 1. Business 5 Item 1A. Risk Factors')

    def test_windows(self):
        text = 'Lorem ipsum ' * 2000
        chunks = list(importer.passages(text))
        self.assertGreater(len(chunks), 2)
        self.assertEqual(chunks[0] + ''.join(chunk[400:] for chunk in chunks[1:]), text)
        self.assertTrue(all(len(chunk) <= 6000 for chunk in chunks))

    @patch('importer.extract_with_ollama')
    def test_chunk_grounding(self, mock):
        claim = dict(label='pumps', role='makes', quote='makes pumps')
        mock.return_value = [claim, dict(claim, quote='fabricates chips')]
        with patch('sys.stderr'):
            self.assertEqual(importer.extract_passages('makes pumps ' * 600, '', ''), [claim])
        self.assertGreater(mock.call_count, 1)

    def test_bad_snapshot(self):
        from json import loads
        row = loads(build.read('data.json'))[0]
        with self.assertRaises(ValueError):
            build.validate([row, row])
        row['activities'][0]['url'] = 'javascript:bad'
        with self.assertRaises(ValueError):
            build.validate([row])

    def test_import_edgar_sidecar(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        import json
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root/'test.htm').write_text('<p>We make pumps.</p>')
            meta = root/'test.htm.metadata.json'
            meta.write_text(json.dumps({'importerMetadata': {
                'name': 'Company', 'ticker': 'TEST', 'industry': None,
                'date': '2025-03-19', 'url': 'https://www.sec.gov/Archives/edgar/data/1/100/test.htm'}}))
            source = root/'claims.json'
            source.write_text('[{"label":"pumps","role":"makes","quote":"We make pumps."}]')
            out = root/'candidate.json'
            self.assertEqual(importer.main(['--metadata', str(meta), '--industry', 'Equipment',
                                           '--claims', str(source), '--output', str(out)]), 0)
            self.assertEqual(json.loads(out.read_text())[0]['ticker'], 'TEST')
