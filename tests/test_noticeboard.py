from base64 import b64decode
import json
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zipfile import ZipFile

app = Path(__file__).resolve().parents[1] / "noticeboard"
if app.is_dir():
    sys.path.insert(0, str(app))
else:
    sys.path.insert(0, "/app")

from server import Board, NoticeboardServer, WEEK_SECONDS, monthly_window


def pdf_document(lines):
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"",
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for line in lines:
        index = len(objects) + 1
        kids.append(f"{index} 0 R")
        content = f"BT /F1 24 Tf 55 720 Td ({line}) Tj ET".encode()
        objects.extend([
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {index + 1} 0 R >>".encode(),
            b"<< /Length %d >>\nstream\n%s\nendstream" % (len(content), content),
        ])
    objects[1] = f"<< /Type /Pages /Count {len(kids)} /Kids [{' '.join(kids)}] >>".encode()
    output = bytearray(b"%PDF-1.4\n")
    offsets = []
    for index, obj in enumerate(objects, 1):
        offsets.append(len(output))
        output.extend(f"{index} 0 obj\n".encode() + obj + b"\nendobj\n")
    start = len(output)
    output.extend(f"xref\n0 {len(objects)+1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        output.extend(f"{offset:010d} 00000 n \n".encode())
    output.extend(f"trailer\n<< /Size {len(objects)+1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF".encode())
    return bytes(output)


def office_document(work, kind):
    office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
    rel = "http://schemas.openxmlformats.org/package/2006/relationships"
    content = "http://schemas.openxmlformats.org/package/2006/content-types"
    if kind == "docx":
        main = "word/document.xml"
        mime = "wordprocessingml.document.main+xml"
        entries = {main: '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Team briefing</w:t></w:r></w:p></w:body></w:document>'}
    else:
        main = "xl/workbook.xml"
        mime = "spreadsheetml.sheet.main+xml"
        sheets = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
        entries = {main: f'<workbook xmlns="{sheets}" xmlns:r="{office[:-1]}"><sheets><sheet name="Schedule" sheetId="1" r:id="rId1"/></sheets></workbook>',
                   "xl/_rels/workbook.xml.rels": f'<Relationships xmlns="{rel}"><Relationship Id="rId1" Type="{office}worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
                   "xl/worksheets/sheet1.xml": f'<worksheet xmlns="{sheets}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Tuesday shift</t></is></c></row></sheetData></worksheet>'}
    extra = '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' if kind == "xlsx" else ""
    entries["[Content_Types].xml"] = (f'<Types xmlns="{content}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                                      f'<Default Extension="xml" ContentType="application/xml"/><Override PartName="/{main}" ContentType="application/vnd.openxmlformats-officedocument.{mime}"/>{extra}</Types>')
    entries["_rels/.rels"] = f'<Relationships xmlns="{rel}"><Relationship Id="rId1" Type="{office}officeDocument" Target="{main}"/></Relationships>'
    path = Path(work) / ("sample." + kind)
    with ZipFile(path, "w") as archive:
        for name, body in entries.items():
            archive.writestr(name, body)
    return path.read_bytes()


class BoardTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.board = Board(self.temp.name)
        self.server = NoticeboardServer(("127.0.0.1", 0), self.board, "127.0.0.1")
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self.worker = threading.Thread(target=self.server.serve_forever)
        self.worker.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.worker.join()
        self.temp.cleanup()

    def call(self, path, method="GET", data=None, body=None, raw=False):
        headers = {"X-Noticeboard-Request": "1"}
        if data is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(data).encode()
        with urlopen(Request(self.base + path, data=body, method=method, headers=headers), timeout=55) as response:
            return response.read() if raw else json.load(response)

    def slot(self, kind="note", column=1, row=1, note=""):
        return self.call("/api/slots", "POST", {"title": "Weekly schedule", "column": column,
                                                "row": row, "kind": kind, "note": note})["slots"][-1]

    def patch(self, slot, action, **data):
        return self.call("/api/slots/" + slot["id"], "PATCH",
                         dict(action=action, revision=slot["revision"], **data))["slots"][0]

    def upload(self, slot, name, body, replace=False):
        query = urlencode({"name": name, "revision": slot["revision"], "replace": int(replace)})
        return self.call(f'/api/slots/{slot["id"]}/files?{query}', "POST", body=body)["slots"][0]

    @unittest.skipUnless(shutil.which("pdftotext"), "requires Poppler")
    def test_pdf_highlights_follow_slot_terms_and_document_pages(self):
        slot = self.upload(self.slot("pdf"), "A.pdf", pdf_document(["Team Briefing", "Teamwork", "team briefing", "Team"]))
        edit = dict(title=slot["title"], column=1, row=1)
        slot = self.patch(slot, "edit", **edit, highlightTerms=["  TEAM briefing  ", "team", " "])
        url = f'/api/files/{slot["currentFile"]}/highlights?page='
        first = self.call(url + "1")["matches"]
        self.assertEqual(len(first), 1)
        self.assertTrue(all(0 <= value <= 1 for rectangle in first for value in rectangle))
        self.assertAlmostEqual(first[0][0], 55 / 595, places=4)
        self.assertEqual(self.call(url + "2"), {"matches": []})
        self.assertEqual(len(self.call(url + "3")["matches"]), 1)
        standalone = self.call(url + "4")["matches"]
        self.assertEqual(len(standalone), 1)
        self.assertGreater(first[0][2], standalone[0][2])
        self.assertEqual(Board(self.temp.name).snapshot()["slots"][0]["highlightTerms"], ["TEAM briefing", "team"])
        slot = self.patch(slot, "edit", **edit)
        self.assertEqual(len(self.call(url + "1")["matches"]), 1)
        self.patch(slot, "edit", **edit, highlightTerms=[])
        self.assertEqual(self.call(url + "1"), {"matches": []})
        self.call("/api/settings/highlights", "PATCH", {"highlightTerms": ["teamwork", "team briefing"]})
        self.assertEqual(len(self.call(url + "2")["matches"]), 1)
        self.assertEqual(len(self.call(url + "1")["matches"]), 1)
        self.assertEqual(Board(self.temp.name).snapshot()["highlightTerms"], ["teamwork", "team briefing"])
        slot = self.board.snapshot()["slots"][0]
        self.patch(slot, "edit", **edit, highlightTerms=["team"])
        self.assertEqual(self.call(url + "1")["matches"], first)
        self.assertEqual(self.call(url + "4")["matches"], standalone)

    @unittest.skipUnless(shutil.which("pdfinfo"), "requires Poppler")
    def test_weekly_pdf_advance_follows_page_and_file_order(self):
        start = 1_800_000_000
        with patch("server.time", return_value=start):
            slot = self.upload(self.slot("pdf"), "A.pdf", pdf_document(["One", "Two"]))
            slot = self.upload(slot, "B.pdf", pdf_document(["Three", "Four"]))
            slot = self.patch(slot, "edit", title=slot["title"], column=1, row=1, weeklyAdvance=True)
        a, b = [file["id"] for file in slot["files"]]
        for weeks, expected in [(0, (a, 1)), (1, (a, 2)), (2, (b, 1)), (7, (b, 2))]:
            with patch("server.time", return_value=start + weeks * WEEK_SECONDS):
                current = self.board.snapshot()["slots"][0]
                self.assertEqual((current["currentFile"], current["currentPage"]), expected)
                self.assertEqual(Board(self.temp.name).snapshot()["slots"][0]["revision"], current["revision"])
        with patch("server.time", return_value=start + 7 * WEEK_SECONDS):
            self.patch(current, "currentFile", file=a, page=2)
        with patch("server.time", return_value=start + 8 * WEEK_SECONDS - 1):
            self.assertEqual(self.board.snapshot()["slots"][0]["currentPage"], 2)
        with patch("server.time", return_value=start + 8 * WEEK_SECONDS):
            self.assertEqual(self.board.snapshot()["slots"][0]["currentFile"], b)

    @unittest.skipUnless(shutil.which("soffice") and shutil.which("pdfinfo"), "requires LibreOffice and Poppler")
    def test_note_and_replacement_keep_position_and_survive_restart(self):
        slot = self.slot(note="Monday meeting")
        previous = slot
        slot = self.patch(slot, "outdated", value=True)
        self.assertTrue(slot["outdated"])
        with self.assertRaises(HTTPError) as error:
            self.patch(previous, "clear")
        self.assertEqual(error.exception.code, 409)
        slot = self.patch(slot, "clear")
        self.assertEqual((slot["column"], slot["row"], slot["kind"], slot["note"]), (1, 1, "note", ""))
        slot = self.upload(slot, "plan.txt", "Tuesday team meeting".encode())
        file = slot["files"][0]
        self.assertEqual(self.call(f'/api/files/{file["id"]}/text')["text"], "Tuesday team meeting")
        self.assertEqual(file["pages"], 1)
        self.assertTrue(self.call(f'/api/files/{file["id"]}/page', raw=True).startswith(b"\x89PNG"))
        saved = Board(self.temp.name).snapshot()["slots"][0]
        self.assertEqual(saved, slot)

    @unittest.skipUnless(shutil.which("pdfinfo") and shutil.which("pdftoppm"), "requires Poppler")
    def test_pdf_opening_page_current_file_and_annotations(self):
        slot = self.slot("pdf")
        original = pdf_document(["Monday", "Tuesday"])
        slot = self.upload(slot, "This week.pdf", original)
        slot = self.patch(slot, "currentPage", page=2)
        first = slot["currentFile"]
        self.assertEqual(slot["currentPage"], 2)
        self.assertTrue(self.call(f"/api/files/{first}/page?page=2", raw=True).startswith(b"\x89PNG"))
        strokes = [{"color": "yellow", "width": .02, "points": [[.2, .4], [.8, .4]]}]
        slot = self.patch(slot, "marks", file=first, page=2, strokes=strokes)
        self.assertEqual(slot["files"][0]["strokes"], strokes)
        self.assertEqual(self.call(f"/api/files/{first}/original", raw=True), original)
        slot = self.upload(slot, "Next week.pdf", pdf_document(["Next week"]))
        self.assertEqual(slot["currentFile"], first)
        second = slot["files"][1]["id"]
        slot = self.patch(slot, "currentFile", file=second)
        self.assertEqual(slot["currentFile"], second)
        slot = self.patch(slot, "edit", title=slot["title"], column=slot["column"], row=slot["row"], display="scroll")
        slot = self.patch(slot, "scroll", file=first, page=2, offset=.375)
        restored = Board(self.temp.name).snapshot()["slots"][0]
        self.assertEqual(restored["scrollPosition"], {"file": first, "page": 2, "offset": .375})
        self.assertEqual([file["id"] for file in restored["files"]], [first, second])
        slot = self.patch(slot, "reorderFiles", files=[second, first])
        restored = Board(self.temp.name).snapshot()["slots"][0]
        self.assertEqual([file["id"] for file in restored["files"]], [second, first])
        self.assertEqual(restored["currentFile"], second)
        self.assertEqual(restored["scrollPosition"], {"file": first, "page": 2, "offset": .375})
        with self.assertRaises(HTTPError) as error:
            self.patch(slot, "reorderFiles", files=[first, first])
        self.assertEqual(error.exception.code, 400)
        slot = self.patch(slot, "clear")
        self.assertEqual((slot["kind"], slot["files"]), ("pdf", []))
        self.assertIsNone(slot["scrollPosition"])
        self.assertFalse((self.board.files / first).exists())

    @unittest.skipUnless(shutil.which("soffice") and shutil.which("pdfinfo"), "requires LibreOffice and Poppler")
    def test_word_and_excel_convert_to_page_images(self):
        slot = self.slot("word")
        for kind, file_type in [("docx", "word"), ("xlsx", "excel")]:
            body = office_document(self.temp.name, kind)
            slot = self.upload(slot, "schedule." + kind, body, replace=True)
            self.assertEqual(slot["kind"], file_type)
            file = slot["files"][0]
            self.assertGreaterEqual(file["pages"], 1)
            self.assertTrue(self.call(f'/api/files/{file["id"]}/page', raw=True).startswith(b"\x89PNG"))

    def test_image_overlay_leaves_the_original_intact(self):
        image = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=")
        slot = self.upload(self.slot("image"), "schedule.png", image)
        identity = slot["currentFile"]
        strokes = [{"color": "green", "width": .02, "points": [[.1, .2], [.9, .2]]}]
        slot = self.patch(slot, "marks", file=identity, page=1, strokes=strokes)
        self.assertEqual(self.call(f"/api/files/{identity}/image", raw=True), image)
        self.assertEqual(slot["files"][0]["strokes"], strokes)

    def test_cutoff_persists_on_current_image_and_can_be_removed(self):
        image = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=")
        slot = self.upload(self.slot("image"), "schedule.png", image)
        identity = slot["currentFile"]
        slot = self.patch(slot, "pageCutoff", file=identity, page=1, position=42)
        self.assertEqual(Board(self.temp.name).snapshot()["slots"][0]["files"][0]["pageCutoffs"], {"1": 42})
        with self.assertRaises(HTTPError):
            self.patch(slot, "pageCutoff", file=identity, page=1, position=101)
        slot = self.patch(slot, "pageCutoff", file=identity, page=1, position=None)
        self.assertEqual(slot["files"][0]["pageCutoffs"], {})

    def test_curtains_persist_independently_and_reject_overlaps(self):
        image = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=")
        slot = self.upload(self.slot("image"), "schedule.png", image)
        identity = slot["currentFile"]
        slot = self.patch(slot, "pageCurtains", file=identity, page=1, top=42, bottom=47)
        stored = Board(self.temp.name).snapshot()["slots"][0]["files"][0]["pageCutoffs"]
        self.assertEqual(stored, {"1": {"top": 42, "bottom": 47}})
        with self.assertRaises(HTTPError):
            self.patch(slot, "pageCurtains", file=identity, page=1, top=42, bottom=46)
        slot = self.patch(slot, "pageCurtains", file=identity, page=1, top=None, bottom=47)
        self.assertEqual(slot["files"][0]["pageCutoffs"], {"1": {"top": None, "bottom": 47}})
        slot = self.patch(slot, "pageCurtains", file=identity, page=1, top=None, bottom=None)
        self.assertEqual(slot["files"][0]["pageCutoffs"], {})

    def test_monthly_completion_is_per_occurrence(self):
        task = self.call("/api/tasks", "POST", {"title": "Print the report", "description": "Copy for filing",
                         "kind": "monthly", "startDay": 30, "dueDay": 6, "today": "2026-02-02",
                         "dueTime": "17:00", "durationMinutes": 45})["tasks"][0]
        self.assertEqual(tuple(map(str, monthly_window(task, 2026, 2))), ("2026-02-28", "2026-03-06"))
        latest = self.call("/api/tasks/" + task["id"], "PATCH", {"action": "complete", "revision": 1,
                           "occurrence": "2026-01-30", "today": "2026-02-07"})["tasks"][0]
        self.assertEqual(latest["completed"], {"2026-01-30": "2026-02-07"})
        self.assertEqual(latest["kind"], "monthly")
        self.assertEqual((latest["dueTime"], latest["durationMinutes"]), ("17:00", 45))
        with self.assertRaises(HTTPError):
            self.call("/api/tasks/" + task["id"], "PATCH", {"action": "complete", "revision": 2,
                      "occurrence": "2026-02-28", "today": "2026-02-07"})

    def test_now_schedule_is_saved_and_validated(self):
        slot = self.slot(note="Thursday rota")
        schedule = {"frequency": "weekly", "days": [4], "fromTime": "22:00", "toTime": "06:00"}
        fields = {"title": slot["title"], "column": 1, "row": 1, "display": "pages"}
        slot = self.patch(slot, "edit", schedule=schedule, **fields)
        self.assertEqual(Board(self.temp.name).snapshot()["slots"][0]["schedule"], schedule)
        with self.assertRaises(HTTPError):
            self.patch(slot, "edit", schedule={**schedule, "fromTime": "25:00"}, **fields)

    def test_rejects_duplicate_positions_and_non_file_content(self):
        slot = self.slot()
        with self.assertRaises(HTTPError) as error:
            self.slot()
        self.assertEqual(error.exception.code, 409)
        with self.assertRaises(HTTPError) as error:
            self.upload(slot, "photo.png", b"<svg></svg>")
        self.assertEqual(error.exception.code, 400)


if __name__ == "__main__":
    unittest.main()
