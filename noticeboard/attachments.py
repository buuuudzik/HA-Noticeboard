"""Produce bounded local previews without putting uploaded files into the app's web root."""

from bisect import bisect_right
from functools import lru_cache
from pathlib import Path
import re
import subprocess
from threading import BoundedSemaphore
from unicodedata import normalize
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

MAX_FILE = 40 * 1024 * 1024
MAX_TEXT = 1024 * 1024
MAX_PDF_PAGES = 1000
OFFICE = {".doc": "word", ".docx": "word", ".xls": "excel", ".xlsx": "excel"}
IMAGES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
          ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
          ".heic": "image/heic", ".heif": "image/heif"}
PROCESSES = BoundedSemaphore(2)


class NoticeError(Exception):
    def __init__(self, code, status=400):
        super().__init__(code)
        self.code = code
        self.status = status


def process(command, seconds=15):
    if not PROCESSES.acquire(timeout=3):
        raise NoticeError("busy", 503)
    try:
        try:
            return subprocess.run(command, check=True, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, timeout=seconds).stdout
        except FileNotFoundError as error:
            raise NoticeError("previewUnavailable", 503) from error
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            raise NoticeError("unreadableDocument") from error
    finally:
        PROCESSES.release()


def page_count(pdf):
    output = process(["pdfinfo", str(pdf)])
    count = re.search(rb"(?m)^Pages:\s+(\d+)\s*$", output)
    if not count or not 1 <= int(count[1]) <= MAX_PDF_PAGES:
        raise NoticeError("unreadableDocument")
    return int(count[1])


def office_pdf(source, work):
    profile = work / "profile"
    user = profile / "user"
    user.mkdir(parents=True)
    (user / "registrymodifications.xcu").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
        '<item oor:path="/org.openoffice.Office.Security/Scripting">'
        '<prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>'
        '<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>'
        '</item><item oor:path="/org.openoffice.Office.Calc/Content/Update">'
        '<prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>'
        '<item oor:path="/org.openoffice.Office.Writer/Content/Update">'
        '<prop oor:name="Link" oor:op="fuse"><value>0</value></prop></item></oor:items>',
        encoding="utf-8",
    )
    process(["soffice", "-env:UserInstallation=" + profile.as_uri(), "--headless", "--norestore",
             "--convert-to", "pdf", "--outdir", str(work), str(source)], 45)
    pdf = work / (source.stem + ".pdf")
    if not pdf.is_file() or pdf.stat().st_size > MAX_FILE:
        raise NoticeError("unreadableDocument")
    return pdf


def office_signature(source, suffix, header):
    if suffix in (".doc", ".xls"):
        return header.startswith(bytes.fromhex("D0CF11E0A1B11AE1"))
    member = "word/document.xml" if suffix == ".docx" else "xl/workbook.xml"
    try:
        with ZipFile(source) as archive:
            items = archive.infolist()
            return (len(items) <= 5000 and sum(item.file_size for item in items) <= 160 * 1024 * 1024
                    and member in archive.namelist())
    except BadZipFile:
        return False


def image_signature(header, suffix):
    if suffix in (".jpg", ".jpeg"):
        return header.startswith(b"\xff\xd8\xff")
    if suffix == ".png":
        return header.startswith(b"\x89PNG\r\n\x1a\n")
    if suffix == ".gif":
        return header.startswith((b"GIF87a", b"GIF89a"))
    if suffix == ".webp":
        return header.startswith(b"RIFF") and header[8:12] == b"WEBP"
    if suffix == ".avif":
        return header[4:8] == b"ftyp" and header[8:12] in (b"avif", b"avis")
    return header[4:8] == b"ftyp" and header[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"hevc")


def inspect_file(source, name, work):
    suffix = Path(name).suffix.lower()
    with source.open("rb") as stream:
        header = stream.read(1024)
    if suffix == ".pdf" and b"%PDF-" in header:
        return {"kind": "pdf", "pages": page_count(source)}, None
    if suffix in OFFICE and office_signature(source, suffix, header):
        preview = office_pdf(source, work)
        return {"kind": OFFICE[suffix], "pages": page_count(preview)}, preview
    if suffix in IMAGES and image_signature(header, suffix):
        if suffix in (".heic", ".heif"):
            preview = work / "converted.jpg"
            process(["heif-convert", str(source), str(preview)], 20)
            if not preview.is_file():
                raise NoticeError("unreadableDocument")
            return {"kind": "image", "mime": "image/jpeg"}, preview
        return {"kind": "image", "mime": IMAGES[suffix]}, None
    if suffix == ".txt" and source.stat().st_size <= MAX_TEXT:
        try:
            text = source.read_text(encoding="utf-8-sig")
        except UnicodeError as error:
            raise NoticeError("invalidText") from error
        if "\x00" in text:
            raise NoticeError("invalidText")
        text_source = work / "text-preview.txt"
        text_source.write_text(text, encoding="utf-8-sig")
        preview = office_pdf(text_source, work)
        return {"kind": "text", "pages": page_count(preview)}, preview
    raise NoticeError("unsupportedFile")


def render_pdf_page(path, page):
    return process(["pdftoppm", "-f", str(page), "-l", str(page), "-scale-to", "1400",
                    "-singlefile", "-png", str(path)], 20)


def search_text(text):
    return " ".join(normalize("NFKC", text).casefold().split())


@lru_cache(maxsize=32)
def pdf_text_layout(path, page):
    output = process(["pdftotext", "-f", str(page), "-l", str(page), "-bbox-layout", str(path), "-"])
    try:
        root = ElementTree.fromstring(output)
    except ElementTree.ParseError:
        return ()
    layout = root.find(".//{*}page")
    if layout is None:
        return ()
    width, height = (float(layout.attrib[key]) for key in ("width", "height"))
    if width <= 0 or height <= 0:
        return ()
    blocks = []
    for block in layout.findall(".//{*}block"):
        words = []
        offset = 0
        for line_index, line in enumerate(block.findall("{*}line")):
            for element in line.findall("{*}word"):
                word = search_text(element.text or "")
                if not word:
                    continue
                x1, y1, x2, y2 = (float(element.attrib[key]) for key in ("xMin", "yMin", "xMax", "yMax"))
                bounds = (max(0, x1 / width), max(0, y1 / height), min(1, x2 / width), min(1, y2 / height))
                words.append((word, offset, offset + len(word), line_index, bounds))
                offset += len(word) + 1
        if words:
            blocks.append((" ".join(word[0] for word in words), words, [word[2] for word in words]))
    return blocks


def pdf_highlights(path, page, terms):
    needles = {search_text(term) for term in terms} - {""}
    rectangles = {}
    if not needles:
        return []
    # A lookahead keeps overlapping occurrences eligible until longer phrases are placed.
    patterns = [re.compile(r"(?<!\w)(?=(" + re.escape(needle) + r")(?!\w))")
                for needle in sorted(needles, key=lambda value: (-len(value), value))]
    for content, words, ends in pdf_text_layout(path, page):
        covered = bytearray(len(content))
        for pattern in patterns:
            for match in pattern.finditer(content):
                start, end = match.span(1)
                if covered.find(b"\x01", start, end) != -1:
                    continue
                covered[start:end] = b"\x01" * (end - start)
                lines = {}
                for index in range(bisect_right(ends, start), len(words)):
                    _, word_start, _, line, bounds = words[index]
                    if word_start >= end:
                        break
                    x1, y1, x2, y2 = lines.get(line, bounds)
                    lines[line] = (min(x1, bounds[0]), min(y1, bounds[1]), max(x2, bounds[2]), max(y2, bounds[3]))
                for x1, y1, x2, y2 in lines.values():
                    if x2 > x1 and y2 > y1:
                        rectangles[(x1, y1, x2 - x1, y2 - y1)] = None
                if len(rectangles) >= 500:
                    return list(rectangles)[:500]
    return list(rectangles)
