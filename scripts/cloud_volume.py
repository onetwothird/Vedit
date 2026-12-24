"""How the API container uses the Modal Volume it shares with the step containers (cloud only).

Modal's rules (modal.com/docs/guide/volumes): a reload fails while this container has a file of the Volume open, and
until a reload is done the Volume looks empty to this container; commit() ends with a reload too. One container serves
every user, so without care one user's finished step would make another's project "not found" for a moment, and a request
that read no projects just then could save that.

So file work goes through a gate (`using`), a commit or reload has the gate to itself (`settle`) and is tried again until
it worked, nothing keeps a file of the Volume open while it talks to the network (`local_file`, `released`), and media is
read piece by piece (cloud_media.py).
"""
from __future__ import annotations

import asyncio
import contextlib
import contextvars
import shutil
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable, Iterator, Optional

PATIENCE_SECONDS = 2.0  # how long a waiting reload keeps new file work out before it lets everybody go on and tries later
SETTLE_SECONDS = 180.0  # the API container: other users' uploads and zips may be in the way for a while
STEP_SETTLE_SECONDS = 60.0  # a step container has the Volume to itself


class _Permit:
    """One request's (or thread's) place in the gate."""

    def __init__(self, gate: "VolumeGate"):
        self._gate, self.held = gate, False

    def enter(self) -> None:
        if not self.held:
            self._gate._enter()
            self.held = True

    async def enter_async(self) -> None:
        while not self.held:
            if self._gate._try_enter():
                self.held = True
            else:
                await asyncio.sleep(0.01)

    def leave(self) -> None:
        if self.held:
            self.held = False
            self._gate._leave()


# the permit of the running request or thread; a sync endpoint sees its request's (its thread copies the context)
_CURRENT: contextvars.ContextVar[Optional[_Permit]] = contextvars.ContextVar("vedit_volume_permit", default=None)


class VolumeGate:
    def __init__(self) -> None:
        self._cond = threading.Condition()
        self.in_use = 0
        self._closed = False

    def _try_enter(self) -> bool:
        with self._cond:
            if self._closed:
                return False
            self.in_use += 1
            return True

    def _enter(self) -> None:
        with self._cond:
            self._cond.wait_for(lambda: not self._closed)
            self.in_use += 1

    def _leave(self) -> None:
        with self._cond:
            self.in_use -= 1
            self._cond.notify_all()

    @contextlib.contextmanager
    def using(self) -> Iterator[None]:
        """Around file work: it waits for a reload to end, and a reload waits for it. Inside itself it does nothing."""
        current = _CURRENT.get()
        if current is not None and current.held:
            yield
            return
        permit = _Permit(self)
        permit.enter()
        token = _CURRENT.set(permit)
        try:
            yield
        finally:
            _CURRENT.reset(token)
            permit.leave()

    @contextlib.contextmanager
    def request(self) -> Iterator[None]:
        """Around a web request, which takes its place only when its endpoint starts (`enter_request`): a body that
        arrives slowly holds nothing up."""
        permit = _Permit(self)
        token = _CURRENT.set(permit)
        try:
            yield
        finally:
            _CURRENT.reset(token)
            permit.leave()

    @contextlib.contextmanager
    def alone(self) -> Iterator[None]:
        """For a commit or reload: nobody else uses the Volume. TimeoutError when that takes longer than
        PATIENCE_SECONDS; everybody goes on then."""
        end = time.monotonic() + PATIENCE_SECONDS
        with self._cond:
            if not self._cond.wait_for(lambda: not self._closed, PATIENCE_SECONDS):
                raise TimeoutError("another commit or reload is running")
            self._closed = True
            if not self._cond.wait_for(lambda: self.in_use == 0, max(0.0, end - time.monotonic())):
                self._closed = False
                self._cond.notify_all()
                raise TimeoutError("its files are in use")
        try:
            yield
        finally:
            with self._cond:
                self._closed = False
                self._cond.notify_all()


async def enter_request() -> None:
    """A FastAPI dependency: runs after the request's body was read and before its endpoint."""
    permit = _CURRENT.get()
    if permit is not None:
        await permit.enter_async()


def step_aside() -> None:
    """The request gives its place up (it is about to wait for its caller); `using` takes one again."""
    permit = _CURRENT.get()
    if permit is not None:
        permit.leave()


@contextlib.contextmanager
def released() -> Iterator[None]:
    """Around a network transfer inside file work: a reload may run meanwhile."""
    permit = _CURRENT.get()
    if permit is None or not permit.held:
        yield
        return
    permit.leave()
    try:
        yield
    finally:
        permit.enter()


@contextlib.contextmanager
def local_file(name: str) -> Iterator[Path]:
    """A path on this container's own disk for a transfer; the file is gone afterwards."""
    folder = Path(tempfile.mkdtemp(prefix="vedit-"))
    try:
        yield folder / name
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def settle(fn: Optional[Callable[[], Any]], what: str, gate: Optional[VolumeGate] = None,
           budget: float = SETTLE_SECONDS) -> bool:
    """Run a Volume commit or reload until it worked; False when it never did within `budget` seconds."""
    if fn is None:
        return True
    end = time.monotonic() + budget
    delay = 0.1
    while True:
        try:
            with gate.alone() if gate is not None else contextlib.nullcontext():
                fn()
            return True
        except Exception as e:  # noqa: BLE001 - "volume busy", files in use, a network hiccup: all worth another try
            print(f"vedit: volume {what} failed: {type(e).__name__}: {e}", file=sys.stderr)
        if time.monotonic() + delay > end:
            return False
        time.sleep(delay)
        delay = min(delay * 2, 5.0)
