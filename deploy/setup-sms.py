"""Initialize private systemd settings on the Core host, without enabling or sending SMS."""
from getpass import getpass
import os
from pathlib import Path
import secrets
import sys
import tempfile


def quoted(value):
    if not value.strip() or any(not c.isprintable() for c in value):
        raise ValueError("Empty or invalid credentials")
    return '"' + value.replace('\\', '\\\\').replace('"', '\\"') + '"'


def initialize(folder, username, password):
    content = (
        "BESRAH_SMS_ENABLED=0\n"
        f"BESRAH_MELIPAYAMAK_USERNAME={quoted(username.strip())}\n"
        f"BESRAH_MELIPAYAMAK_PASSWORD={quoted(password)}\n"
        "BESRAH_MELIPAYAMAK_BODY_ID=\n"
        f"BESRAH_OTP_SECRET={secrets.token_hex(32)}\n"
        "BESRAH_TRIAL_PREVIEW=0\n"
    )
    folder.mkdir(mode=0o700, exist_ok=True)
    if folder.is_symlink() or folder.stat().st_uid != os.geteuid() or folder.stat().st_mode & 0o022:
        raise SystemExit("Unsafe settings directory")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=folder) as temp:
        temp.write(content)
        temp.flush()
        os.fsync(temp.fileno())
        os.link(temp.name, folder / "sms.env")  # atomic, refuses existing files


if __name__ == "__main__":
    if os.geteuid() or not sys.stdin.isatty():
        sys.exit("Run with sudo in an interactive terminal")
    folder = Path("/etc/besrah")
    if (folder / "sms.env").exists():
        sys.exit("Settings already exist. Use sudoedit /etc/besrah/sms.env")
    initialize(folder, getpass("MeliPayamak username: "), getpass("Web service password: "))
    print("Created /etc/besrah/sms.env. SMS and trial preview remain disabled.")
