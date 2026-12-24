"""Media of the Volume for the website's player (cloud only): see cloud_volume.py for why FileResponse cannot serve it."""
from __future__ import annotations

import asyncio
import os
from email.utils import formatdate
from pathlib import Path

from starlette.responses import Response

from cloud_volume import VolumeGate, step_aside

PIECE = 1024 * 1024


def _range(header: str | None, size: int) -> tuple[int, int] | None:
    """(first, last) of one `bytes=` range; None: send all of it (no range, several, or not one). ValueError: outside."""
    unit, _, spec = (header or "").partition("=")
    if unit.strip().lower() != "bytes" or "," in spec:
        return None
    first, dash, last = (part.strip() for part in spec.partition("-"))
    if not dash or not (first or last) or not all(not p or (p.isascii() and p.isdigit()) for p in (first, last)):
        return None
    if not first:
        if int(last) == 0 or size == 0:
            raise ValueError("outside the file")
        return max(0, size - int(last)), size - 1
    if last and int(last) < int(first):
        return None
    if int(first) >= size:
        raise ValueError("outside the file")
    return int(first), min(int(last) if last else size - 1, size - 1)


class MediaResponse(Response):
    """A file with Range support that is open only while a piece of it is read, never while the player takes it."""

    def __init__(self, path: Path, media_type: str, gate: VolumeGate, headers: dict[str, str]):
        st = os.stat(path)
        self._path, self._size, self._gate = path, st.st_size, gate
        self._etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
        self.status_code = 200
        self.media_type = media_type
        self.background = None
        self.body = b""
        self.init_headers({**headers, "accept-ranges": "bytes", "etag": self._etag,
                           "last-modified": formatdate(st.st_mtime, usegmt=True)})

    def _read(self, start: int, count: int) -> bytes:
        with self._gate.using(), open(self._path, "rb") as f:
            f.seek(start)
            return f.read(count)

    async def __call__(self, scope, receive, send) -> None:
        step_aside()  # the request is over; each piece takes the gate for itself
        asked = {k.lower(): v.decode("latin-1") for k, v in scope.get("headers") or []}
        status, first, last = 200, 0, self._size - 1
        self.headers["content-length"] = str(self._size)
        if asked.get(b"if-range") in (None, self._etag, self.headers["last-modified"]):
            try:
                got = _range(asked.get(b"range"), self._size)
            except ValueError:
                status, first, last = 416, 0, -1
                self.headers["content-range"] = f"bytes */{self._size}"
                self.headers["content-length"] = "0"
            else:
                if got is not None:
                    status, (first, last) = 206, got
                    self.headers["content-range"] = f"bytes {first}-{last}/{self._size}"
                    self.headers["content-length"] = str(last - first + 1)
        await send({"type": "http.response.start", "status": status, "headers": self.raw_headers})
        if scope["method"] == "HEAD":
            last = first - 1
        while first <= last:
            piece = await asyncio.to_thread(self._read, first, min(PIECE, last - first + 1))
            if not piece:
                raise RuntimeError(f"{self._path.name} got shorter while it was sent")
            first += len(piece)
            await send({"type": "http.response.body", "body": piece, "more_body": True})
        await send({"type": "http.response.body", "body": b"", "more_body": False})
