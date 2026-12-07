"""A local Noticeboard server for Home Assistant Ingress."""

from calendar import monthrange
from copy import deepcopy
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import re
import signal
from shutil import copyfileobj, rmtree
from tempfile import TemporaryDirectory
from threading import RLock
from time import time
from urllib.parse import parse_qs, quote, unquote, urlsplit
from uuid import uuid4

from attachments import MAX_FILE, NoticeError, inspect_file, pdf_highlights, render_pdf_page

def app_version():
    try:
        config = Path(__file__).with_name("config.yaml").read_text(encoding="utf-8")
    except OSError:
        return None
    match = re.search(r"""^version:[ \t]*["']?([\w.+-]+)""", config, re.MULTILINE)
    return match[1] if match else None


VERSION = app_version()
WEB = Path(__file__).with_name("web")
ID = r"[0-9a-f]{32}"
TYPES = {"note", "pdf", "image", "word", "excel", "text"}
CURTAIN_GAP = 5
WEEK_SECONDS = 7 * 24 * 60 * 60
COLORS = {"yellow", "pink", "green", "blue"}
ASSETS = {"": ("index.html", "text/html"), "style.css": ("style.css", "text/css"),
          "app.js": ("app.js", "text/javascript"), "locale.js": ("locale.js", "text/javascript"),
          "board.js": ("board.js", "text/javascript")}
CSP = ("default-src 'self'; img-src 'self' blob: data:; object-src 'none'; "
       "base-uri 'none'; form-action 'none'")


def require(condition, code="invalidData", status=400):
    if not condition:
        raise NoticeError(code, status)


def string(value, limit, required=False):
    require(isinstance(value, str) and len(value) <= limit and (not required or value.strip()))
    return value


def integer(value, low, high):
    require(type(value) is int and low <= value <= high)
    return value


def iso_date(value):
    require(isinstance(value, str) and bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", value)))
    try:
        result = date.fromisoformat(value)
        require(1900 <= result.year <= 2200)
        return result
    except ValueError as error:
        raise NoticeError("invalidDate") from error


def monthly_window(task, year, month):
    start = date(year, month, min(task["startDay"], monthrange(year, month)[1]))
    if task["dueDay"] < task["startDay"]:
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    due = date(year, month, min(task["dueDay"], monthrange(year, month)[1]))
    return start, due


def checked_schedule(value):
    if value is None:
        return None
    require(isinstance(value, dict))
    frequency = value.get("frequency")
    require(frequency in ("daily", "weekly", "monthly", "yearly"))
    result = {"frequency": frequency}
    for key in ("fromTime", "toTime"):
        item = value.get(key, "")
        require(isinstance(item, str) and (not item or bool(re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", item))))
        result[key] = item
    if frequency == "weekly":
        days = value.get("days")
        require(isinstance(days, list) and 1 <= len(days) <= 7)
        result["days"] = sorted(set(integer(day, 0, 6) for day in days))
    elif frequency == "monthly":
        result.update(fromDay=integer(value.get("fromDay"), 1, 31), toDay=integer(value.get("toDay"), 1, 31))
    elif frequency == "yearly":
        for side in ("from", "to"):
            month = integer(value.get(side + "Month"), 1, 12)
            result[side + "Month"] = month
            result[side + "Day"] = integer(value.get(side + "Day"), 1, monthrange(2000, month)[1])
    return result


def checked_highlight_terms(terms):
    require(isinstance(terms, list) and len(terms) <= 20)
    return list(dict.fromkeys(filter(None, (string(term, 100).strip() for term in terms))))


def checked_strokes(value):
    require(isinstance(value, list) and len(value) <= 70)
    total = 0
    for stroke in value:
        require(isinstance(stroke, dict) and isinstance(stroke.get("color"), str) and stroke["color"] in COLORS and
                type(stroke.get("width")) in (int, float) and .006 <= stroke["width"] <= .06)
        points = stroke.get("points")
        require(isinstance(points, list) and 1 <= len(points) <= 1000)
        total += len(points)
        require(total <= 7000)
        for point in points:
            require(isinstance(point, list) and len(point) == 2 and
                    all(type(part) in (int, float) and math.isfinite(part) and 0 <= part <= 1 for part in point))
    return value


class Board:
    def __init__(self, directory):
        self.home = Path(directory).resolve()
        self.files = self.home / "files"
        self.files.mkdir(parents=True, exist_ok=True)
        self.lock = RLock()
        self.path = self.home / "board.json"
        self.state = json.loads(self.path.read_text()) if self.path.exists() else {"slots": [], "tasks": []}
        known = {file["id"] for slot in self.state["slots"] for file in slot["files"]}
        for directory in self.files.iterdir():
            if directory.is_dir() and re.fullmatch(ID, directory.name) and directory.name not in known:
                rmtree(directory)

    def commit(self, state):
        temp = self.home / ".board-next"
        with temp.open("w", encoding="utf-8") as writer:
            json.dump(state, writer, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            writer.flush()
            os.fsync(writer.fileno())
        temp.replace(self.path)
        self.state = state

    def advance_weekly_pages(self):
        now = int(time())
        updated = None
        for index, slot in enumerate(self.state["slots"]):
            if not slot.get("weeklyAdvance") or slot["kind"] != "pdf" or not slot["files"]:
                continue
            since = slot.get("weeklyPageSince", now)
            weeks = (now - since) // WEEK_SECONDS
            if weeks <= 0:
                continue
            files = slot["files"]
            start = next((i for i, file in enumerate(files) if file["id"] == slot["currentFile"]), None)
            if start is None:
                continue
            page_index = slot["currentPage"] - 1 + weeks
            target = files[-1]
            target_page = target["pages"]
            for candidate in files[start:]:
                if page_index < candidate["pages"]:
                    target, target_page = candidate, page_index + 1
                    break
                page_index -= candidate["pages"]
            if updated is None:
                updated = deepcopy(self.state)
            changed = updated["slots"][index]
            changed["weeklyPageSince"] = since + weeks * WEEK_SECONDS
            if (target["id"], target_page) != (slot["currentFile"], slot["currentPage"]):
                changed.update(currentFile=target["id"], currentPage=target_page, scrollPosition=None)
                changed["revision"] += 1
        if updated is not None:
            self.commit(updated)

    def snapshot(self):
        with self.lock:
            self.advance_weekly_pages()
            state = deepcopy(self.state)
        for slot in state["slots"]:
            for file in slot["files"]:
                marks = file.pop("marks", {})
                file["markedPages"] = [int(page) for page in marks]
                if file["id"] == slot["currentFile"]:
                    file["strokes"] = marks.get(str(slot["currentPage"]), [])
        return state

    @staticmethod
    def find(items, identity):
        item = next((item for item in items if item["id"] == identity), None)
        require(item is not None, "missing", 404)
        return item

    @staticmethod
    def revision(item, data):
        require(type(data.get("revision")) is int and data["revision"] == item["revision"],
                "changed", 409)

    def destination(self, state, data, identity=None):
        title = string(data.get("title"), 100, True).strip()
        column = integer(data.get("column"), 1, 3)
        row = integer(data.get("row"), 1, 99)
        require(not any(slot["column"] == column and slot["row"] == row and slot["id"] != identity
                        for slot in state["slots"]), "placeTaken", 409)
        display = data.get("display", "pages")
        require(display in ("pages", "scroll"))
        result = {"title": title, "column": column, "row": row, "display": display,
                  "schedule": checked_schedule(data.get("schedule"))}
        if "highlightTerms" in data:
            result["highlightTerms"] = checked_highlight_terms(data["highlightTerms"])
        return result

    @staticmethod
    def empty(slot):
        slot.update(note="", files=[], currentFile=None, currentPage=1, scrollPosition=None)

    @staticmethod
    def select_first(slot):
        slot.update(currentFile=slot["files"][0]["id"] if slot["files"] else None, currentPage=1, scrollPosition=None)

    def delete_uploads(self, obsolete):
        for file in obsolete:
            rmtree(self.files / file["id"], ignore_errors=True)

    def create_slot(self, data):
        with self.lock:
            state = deepcopy(self.state)
            require(len(state["slots"]) < 99, "tooManySlots")
            kind = data.get("kind")
            require(isinstance(kind, str) and kind in TYPES)
            slot = dict(id=uuid4().hex, revision=1, kind=kind, outdated=False,
                        **self.destination(state, data))
            self.empty(slot)
            weekly = data.get("weeklyAdvance", False)
            require(type(weekly) is bool)
            if weekly:
                slot.update(weeklyAdvance=True, weeklyPageSince=int(time()))
            if kind == "note":
                slot["note"] = string(data.get("note", ""), 12000)
            state["slots"].append(slot)
            self.commit(state)

    def update_slot(self, identity, data):
        action = data.get("action")
        obsolete = []
        with self.lock:
            self.advance_weekly_pages()
            state = deepcopy(self.state)
            slot = self.find(state["slots"], identity)
            self.revision(slot, data)
            if action == "edit":
                slot.update(self.destination(state, data, identity))
                weekly = data.get("weeklyAdvance", slot.get("weeklyAdvance", False))
                require(type(weekly) is bool)
                if weekly and not slot.get("weeklyAdvance"):
                    slot["weeklyPageSince"] = int(time())
                slot["weeklyAdvance"] = weekly
            elif action == "note":
                require(not slot["files"] or data.get("replace") is True, "replaceRequired", 409)
                obsolete = slot["files"]
                self.empty(slot)
                slot.update(kind="note", note=string(data.get("note"), 12000), outdated=False)
            elif action == "outdated":
                require(type(data.get("value")) is bool)
                slot["outdated"] = data["value"]
            elif action in ("clear", "delete"):
                obsolete = slot["files"]
                self.empty(slot)
                slot["outdated"] = False
                if action == "delete":
                    state["slots"].remove(slot)
            elif action == "removeFile":
                file = self.find(slot["files"], data.get("file"))
                slot["files"].remove(file)
                obsolete = [file]
                if slot["currentFile"] == file["id"]:
                    self.select_first(slot)
                elif (slot.get("scrollPosition") or {}).get("file") == file["id"]:
                    slot["scrollPosition"] = None
            elif action == "reorderFiles":
                order = data.get("files")
                files = {file["id"]: file for file in slot["files"]}
                require(isinstance(order, list) and len(order) == len(files)
                        and all(isinstance(item, str) for item in order)
                        and set(order) == set(files))
                slot["files"] = [files[item] for item in order]
            elif action == "currentFile":
                require(slot["kind"] == "pdf")
                file = self.find(slot["files"], data.get("file"))
                slot.update(currentFile=file["id"], currentPage=integer(data.get("page", 1), 1, file["pages"]),
                            scrollPosition=None)
            elif action == "currentPage":
                require(slot["kind"] == "pdf")
                file = self.find(slot["files"], slot["currentFile"])
                slot["currentPage"] = integer(data.get("page"), 1, file["pages"])
                slot["scrollPosition"] = None
            elif action in ("pageCutoff", "pageCurtains"):
                file = self.find(slot["files"], data.get("file"))
                require(file.get("pages") or file["kind"] == "image")
                page = str(integer(data.get("page"), 1, file.get("pages", 1)))
                cutoffs = file.setdefault("pageCutoffs", {})
                if action == "pageCutoff":
                    require(file["id"] == slot["currentFile"] and int(page) == slot["currentPage"])
                    value = data.get("position")
                    if value is None:
                        cutoffs.pop(page, None)
                    else:
                        cutoffs[page] = integer(value, 1, 99)
                else:
                    top, bottom = (integer(data[edge], 1, 99) if data.get(edge) is not None else None
                                   for edge in ("top", "bottom"))
                    require(top is None or bottom is None or bottom - top >= CURTAIN_GAP)
                    if top is None and bottom is None:
                        cutoffs.pop(page, None)
                    else:
                        cutoffs[page] = {"top": top, "bottom": bottom}
            elif action == "scroll":
                require(slot.get("display") == "scroll")
                file = self.find(slot["files"], data.get("file"))
                require(file.get("pages") or file["kind"] == "image")
                page = integer(data.get("page"), 1, file.get("pages", 1))
                offset = data.get("offset")
                require(type(offset) in (float, int) and 0 <= offset <= 1)
                slot["scrollPosition"] = {"file": file["id"], "page": page, "offset": offset}
            elif action == "marks":
                file = self.find(slot["files"], data.get("file"))
                require(file["kind"] == "image" or file.get("pages"))
                page = str(integer(data.get("page"), 1, file.get("pages", 1)))
                strokes = checked_strokes(data.get("strokes"))
                marks = file.setdefault("marks", {})
                if strokes:
                    updated = dict(marks, **{page: strokes})
                    require(sum(len(stroke["points"]) for strokes in updated.values()
                                for stroke in strokes) <= 28000, "tooManyMarks")
                    file["marks"] = updated
                else:
                    marks.pop(page, None)
            else:
                raise NoticeError("invalidData")
            if action in ("currentFile", "currentPage", "clear", "note") and slot.get("weeklyAdvance"):
                slot["weeklyPageSince"] = int(time())
            slot["revision"] += 1
            self.commit(state)
            self.delete_uploads(obsolete)

    def attach(self, identity, revision, name, replace, metadata, source, preview):
        item = dict(metadata, id=uuid4().hex, name=name, size=source.stat().st_size)
        with self.lock:
            self.advance_weekly_pages()
            state = deepcopy(self.state)
            slot = self.find(state["slots"], identity)
            self.revision(slot, {"revision": revision})
            occupied = bool(slot["files"] or slot["note"])
            can_append = slot["kind"] == "pdf" and item["kind"] == "pdf"
            require(not occupied or replace or can_append, "replaceRequired", 409)
            require(replace or len(slot["files"]) < 12, "tooManyFiles")
            obsolete = slot["files"] if replace else []
            if replace or not occupied:
                self.empty(slot)
            slot["kind"] = item["kind"]
            slot["files"].append(item)
            if slot["currentFile"] is None:
                self.select_first(slot)
                if slot.get("weeklyAdvance"):
                    slot["weeklyPageSince"] = int(time())
            slot["outdated"] = False
            slot["revision"] += 1
            directory = self.files / item["id"]
            directory.mkdir()
            try:
                source.replace(directory / "original")
                if preview:
                    preview.replace(directory / "preview")
                self.commit(state)
            except Exception:
                rmtree(directory, ignore_errors=True)
                raise
            self.delete_uploads(obsolete)

    def file(self, identity):
        with self.lock:
            global_terms = self.state.get("highlightTerms", [])
            for slot in self.state["slots"]:
                for item in slot["files"]:
                    if item["id"] == identity:
                        return deepcopy(item), self.files / identity, global_terms + slot.get("highlightTerms", [])
        raise NoticeError("missing", 404)

    def update_highlight_terms(self, data):
        terms = checked_highlight_terms(data.get("highlightTerms"))
        with self.lock:
            self.commit(dict(self.state, highlightTerms=terms))

    def edit_task(self, identity, data):
        with self.lock:
            state = deepcopy(self.state)
            if identity:
                task = self.find(state["tasks"], identity)
                self.revision(task, data)
            else:
                require(len(state["tasks"]) < 150, "tooManyTasks")
                task = {"id": uuid4().hex, "revision": 0, "completed": {}}
                state["tasks"].append(task)
            action = data.get("action", "edit")
            if action == "edit":
                kind = data.get("kind")
                require(isinstance(kind, str) and kind in {"once", "monthly"})
                fields = {"title": string(data.get("title"), 120, True).strip(),
                          "description": string(data.get("description", ""), 3000), "kind": kind}
                due_time = data.get("dueTime", task.get("dueTime", ""))
                require(isinstance(due_time, str) and
                        (not due_time or bool(re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", due_time))))
                fields.update(dueTime=due_time, durationMinutes=integer(
                    data.get("durationMinutes", task.get("durationMinutes", 0)), 0, 10080))
                if kind == "once":
                    start = iso_date(data.get("start"))
                    due = iso_date(data.get("due"))
                    require(start <= due, "invalidDate")
                    fields.update(start=str(start), due=str(due))
                else:
                    fields.update(startDay=integer(data.get("startDay"), 1, 31),
                                  dueDay=integer(data.get("dueDay"), 1, 31))
                schedule_keys = ("kind", "start", "due", "startDay", "dueDay")
                if any(fields.get(key) != task.get(key) for key in schedule_keys):
                    task["completed"] = {}
                    task["createdOn"] = str(iso_date(data.get("today")))
                task.update(fields)
                for key in schedule_keys:
                    if key not in fields:
                        task.pop(key, None)
            elif action == "complete" and identity:
                start = iso_date(data.get("occurrence"))
                today = iso_date(data.get("today"))
                if task["kind"] == "monthly":
                    expected, due = monthly_window(task, start.year, start.month)
                    require(start == expected and due >= iso_date(task["createdOn"]), "invalidDate")
                else:
                    require(str(start) == task["start"], "invalidDate")
                require(start <= today, "invalidDate")
                task["completed"][str(start)] = str(today)
            elif action == "delete" and identity:
                state["tasks"].remove(task)
            else:
                raise NoticeError("invalidData")
            task["revision"] += 1
            self.commit(state)


class NoticeboardServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, board, allowed_ip):
        self.board = board
        self.allowed_ip = allowed_ip
        super().__init__(address, Handler)


class Handler(BaseHTTPRequestHandler):
    def send(self, status, content_type, length, *, download=None, cached=False):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "private, max-age=86400" if cached else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", CSP)
        if download:
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(download, safe=""))
        self.end_headers()

    def payload(self, body, content_type, status=200, **options):
        self.send(status, content_type, len(body), **options)
        self.wfile.write(body)

    def json(self, data, status=200):
        self.payload(json.dumps(data, ensure_ascii=False).encode(), "application/json; charset=utf-8", status)

    def read_length(self, limit):
        raw = self.headers.get("Content-Length", "")
        require(raw.isdecimal() and len(raw) <= 10, "invalidData")
        length = int(raw)
        require(0 < length <= limit, "fileTooLarge", 413)
        return length

    def data(self):
        require(self.headers.get_content_type() == "application/json")
        try:
            value = json.loads(self.rfile.read(self.read_length(512 * 1024)))
        except (ValueError, UnicodeError) as error:
            raise NoticeError("invalidData") from error
        require(isinstance(value, dict))
        return value

    def send_file(self, path, mime, *, download=None, cached=False):
        with path.open("rb") as file:
            self.send(200, mime, os.fstat(file.fileno()).st_size, download=download, cached=cached)
            copyfileobj(file, self.wfile)

    def uploads(self, board, identity, query):
        raw_name = query.get("name", [""])[0]
        name = string(raw_name, 180, True).strip()
        require(not re.search(r"[\\/\x00-\x1f\x7f]", name))
        raw_revision = query.get("revision", [""])[0]
        require(raw_revision.isdecimal() and len(raw_revision) <= 10)
        replace = query.get("replace", ["0"])[0] == "1"
        length = self.read_length(MAX_FILE)
        with TemporaryDirectory(prefix="upload-", dir=board.home) as directory:
            work = Path(directory)
            source = work / ("source" + Path(name).suffix.lower())
            with source.open("wb") as file:
                while length:
                    chunk = self.rfile.read(min(length, 128 * 1024))
                    require(bool(chunk), "invalidData")
                    file.write(chunk)
                    length -= len(chunk)
            metadata, preview = inspect_file(source, name, work)
            board.attach(identity, int(raw_revision), name, replace, metadata, source, preview)

    def route(self):
        require(self.client_address[0] == self.server.allowed_ip, "accessDenied", 403)
        target = urlsplit(self.path)
        path = target.path
        prefix = self.headers.get("X-Ingress-Path", "").rstrip("/")
        if prefix.startswith("/api/hassio_ingress/") and path.startswith(prefix + "/"):
            path = path[len(prefix):]
        query = parse_qs(target.query)
        method = self.command
        board = self.server.board
        if method == "GET":
            asset = ASSETS.get(path.lstrip("/"))
            if asset:
                return self.send_file(WEB / asset[0], asset[1] + "; charset=utf-8")
            if path == "/api/version":
                return self.json({"version": VERSION})
            if path == "/api/board":
                return self.json(board.snapshot())
            match = re.fullmatch(rf"/api/files/({ID})/(original|image|page|text|marks|highlights)", path)
            require(match is not None, "missing", 404)
            identity, action = match.groups()
            item, directory, terms = board.file(identity)
            if action == "original":
                return self.send_file(directory / "original", "application/octet-stream", download=item["name"])
            if action == "image" and item["kind"] == "image":
                source = directory / "preview"
                return self.send_file(source if source.exists() else directory / "original", item["mime"], cached=True)
            if action == "text" and item["kind"] == "text":
                return self.json({"text": (directory / "original").read_text(encoding="utf-8-sig")})
            raw_page = query.get("page", ["1"])[0]
            require(raw_page.isdecimal() and len(raw_page) <= 4)
            page = integer(int(raw_page), 1, item.get("pages", 1))
            if action == "marks" and (item["kind"] == "image" or item.get("pages")):
                return self.json({"strokes": item.get("marks", {}).get(str(page), [])})
            if action == "highlights" and item["kind"] == "pdf":
                return self.json({"matches": pdf_highlights(directory / "original", page, terms)})
            if action == "page" and item.get("pages"):
                source = directory / ("original" if item["kind"] == "pdf" else "preview")
                return self.payload(render_pdf_page(source, page), "image/png", cached=True)
            raise NoticeError("missing", 404)

        require(self.headers.get("X-Noticeboard-Request") == "1", "accessDenied", 403)
        if path == "/api/slots" and method == "POST":
            board.create_slot(self.data())
        elif path == "/api/tasks" and method == "POST":
            board.edit_task(None, self.data())
        elif path == "/api/settings/highlights" and method == "PATCH":
            board.update_highlight_terms(self.data())
        elif method == "POST" and (match := re.fullmatch(rf"/api/slots/({ID})/files", path)):
            self.uploads(board, match[1], query)
        elif method == "PATCH" and (match := re.fullmatch(rf"/api/(slots|tasks)/({ID})", path)):
            if match[1] == "slots":
                board.update_slot(match[2], self.data())
            else:
                board.edit_task(match[2], self.data())
        else:
            raise NoticeError("missing", 404)
        self.json(board.snapshot())

    def handle_api(self):
        self.connection.settimeout(45)
        try:
            self.route()
        except NoticeError as error:
            self.json({"error": error.code}, error.status)
        except FileNotFoundError:
            self.json({"error": "missing"}, 404)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return

    do_GET = do_POST = do_PATCH = handle_api


def terminate(_signal, _frame):
    raise SystemExit(0)


def main():
    signal.signal(signal.SIGTERM, terminate)
    allowed_ip = os.environ.get("NOTICEBOARD_ALLOWED_IP", "172.30.32.2")
    host = os.environ.get("NOTICEBOARD_HOST", "0.0.0.0")
    port = int(os.environ.get("NOTICEBOARD_PORT", "8099"))
    board = Board(os.environ.get("NOTICEBOARD_DATA", "/data"))
    with NoticeboardServer((host, port), board, allowed_ip) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()
