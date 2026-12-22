"""Staying signed in to F1 TV on this PC, for people who ask for it.

F1 ends a sign-in after about four days and gives no way to extend it. With "Keep me signed in", the email and password are
kept in one file that Windows encrypts for this Windows user (DPAPI): no other user or computer can read it. They are used
only to repeat FastF1's sign-in with Formula 1. Signing out deletes the file. Without Windows there is nothing safe to encrypt
with, so nothing can be kept."""
from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path
from typing import Any, Callable

logger = logging.getLogger(__name__)
EARLY = 12 * 3600      # renewed this long before it runs out
RETRY = 30 * 60        # after a sign-in that did not get through
UI_FORBIDDEN = 0x1     # CRYPTPROTECT_UI_FORBIDDEN: never ask anything on screen


def _dpapi(name: str, data: bytes) -> bytes:
    import ctypes
    from ctypes import wintypes

    class Blob(ctypes.Structure):
        _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_char))]

    crypt32, kernel32 = ctypes.WinDLL('crypt32', use_last_error=True), ctypes.WinDLL('kernel32', use_last_error=True)
    call = getattr(crypt32, name)
    call.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    call.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes, kernel32.LocalFree.restype = [ctypes.c_void_p], ctypes.c_void_p
    held = ctypes.create_string_buffer(data, len(data))
    given, made = Blob(len(data), ctypes.cast(held, ctypes.POINTER(ctypes.c_char))), Blob()
    if not call(ctypes.byref(given), None, None, None, None, UI_FORBIDDEN, ctypes.byref(made)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(made.data, made.size)
    finally:
        kernel32.LocalFree(ctypes.cast(made.data, ctypes.c_void_p))


class SavedLogin:
    def __init__(self, file: Path, supported: bool = os.name == 'nt', clock: Callable[[], float] = time.time,
                 seal: Callable[[bytes], bytes] = lambda data: _dpapi('CryptProtectData', data),
                 unseal: Callable[[bytes], bytes] = lambda data: _dpapi('CryptUnprotectData', data)) -> None:
        self.file, self.supported, self.clock, self.seal, self.unseal = file, supported, clock, seal, unseal
        self.error: str | None = None
        self.tried = 0.0

    def describe(self) -> dict[str, Any]:
        return {'supported': self.supported, 'on': self.supported and self.file.is_file(), 'error': self.error}

    def save(self, email: str, password: str) -> bool:
        if not self.supported:
            return False
        self.file.parent.mkdir(parents=True, exist_ok=True)
        draft = self.file.with_suffix('.new')
        draft.write_bytes(self.seal(json.dumps([email, password]).encode()))
        draft.replace(self.file)
        self.error, self.tried = None, 0.0
        return True

    def forget(self) -> None:
        self.file.unlink(missing_ok=True)
        self.error = None

    def renew(self, auth: dict[str, Any], sign_in: Callable[[str, str], None]) -> bool:
        """Signs in again when the sign-in has ended or is about to. A sign-in F1 turned down is not repeated, so a changed
        password never locks the account; one that did not get through is tried again later."""
        now, expires = self.clock(), auth.get('expires_at')
        fresh = auth.get('available') and not (isinstance(expires, (int, float)) and expires - now < EARLY)
        if fresh or not self.describe()['on'] or self.error or now - self.tried < RETRY:
            return False
        self.tried = now
        try:
            email, password = json.loads(self.unseal(self.file.read_bytes()))
        except Exception as exc:
            self.error = 'The saved sign-in could not be read. Sign in again.'
            logger.warning('Could not read the saved F1 TV sign-in: %s', type(exc).__name__)
            return False
        try:
            sign_in(email, password)
            return True
        except Exception as exc:
            if type(exc).__name__ == 'F1AuthError' and not str(exc).startswith('Sign-in failed'):
                self.error = 'F1 TV did not accept the saved sign-in. Sign in again.'
            logger.warning('Could not renew the F1 TV sign-in: %s', type(exc).__name__)
            return False
