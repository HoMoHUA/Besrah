"""Private operator console. No HTTP listener, application credentials or raw identities."""
import argparse
from datetime import datetime
import html
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import time
from zoneinfo import ZoneInfo

SERVICES = ("besrah-core.service", "besrah-food-refresh.service", "besrah-food-refresh.timer")
DAY = 86400


def snapshot(path, now):
    db = sqlite3.connect(Path(path).resolve(strict=True).as_uri() + "?mode=ro", uri=True, timeout=2)
    try:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        def scalar(sql, *args):
            return db.execute(sql, args).fetchone()[0]

        metrics = {
            "حساب‌های موجود": scalar("SELECT count(*) FROM account"),
            "شماره‌های تأییدشده": scalar("SELECT count(*) FROM person WHERE phone_verified=1"),
            "حساب‌های دارای نشست معتبر": scalar("SELECT count(DISTINCT account_id) FROM session WHERE expires_at>?", now),
            "دوره‌های آزمایشی فعال": scalar("SELECT count(*) FROM trials WHERE started_at>? AND started_at<=?", now-7*DAY, now),
        }
        trend = []
        for i in reversed(range(7)):
            start = now - (i+1)*DAY
            trend.append([scalar(f"SELECT count(*) FROM {table} WHERE {column}>? AND {column}<=?", start, start+DAY)
                          for table, column in (("account", "created_at"), ("trials", "started_at"), ("session", "issued_at"))])
        test = {}
        if scalar("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='sandbox_orders'"):
            data = db.execute("""
                SELECT coalesce(sum(CASE WHEN plan='deposit' THEN amount ELSE 0 END),0),
                       coalesce(sum(CASE WHEN plan!='deposit' THEN amount ELSE 0 END),0),
                       coalesce(sum(CASE WHEN original IS NOT NULL THEN amount ELSE 0 END),0),
                       coalesce(sum(CASE WHEN original IS NULL THEN delta ELSE 0 END),0),
                       count(DISTINCT CASE WHEN plan!='deposit' AND original IS NULL THEN owner END)
                FROM sandbox_orders LEFT JOIN sandbox_refunds ON original=sandbox_orders.id
                WHERE status='paid'""").fetchone()
            deposits, gross, refunds, balance, buyers = data
            test = {"واریز": deposits, "خرید اشتراک": gross, "برگشت": refunds, "خرید خالص": gross-refunds,
                    "ماندهٔ کیف پول‌ها": balance, "تعداد خریداران با خرید برگشت‌نخورده": buyers,
                    "تعداد سفارش باز": scalar("SELECT count(*) FROM sandbox_orders WHERE status='pending' AND created>?", now-600),
                    "حساب‌های دارای مغایرت": scalar("""
                        SELECT count(*) FROM (
                          SELECT owner FROM sandbox_orders LEFT JOIN sandbox_refunds ON original=sandbox_orders.id
                          WHERE status='paid' AND original IS NULL GROUP BY owner
                          HAVING sum(delta)<0 OR sum(delta)!=sum(CASE WHEN plan='deposit' THEN amount
                            WHEN channel='wallet' THEN -amount ELSE 0 END))""")}
        return {"at": now, "accounts": metrics, "trend": trend, "sandbox": test}
    finally:
        db.close()


def service_states():
    states = {}
    for unit in SERVICES:
        try:
            result = subprocess.run(["/usr/bin/systemctl", "is-active", unit], capture_output=True, timeout=3, text=True)
            states[unit] = result.stdout.strip() or "unknown"
        except (OSError, subprocess.TimeoutExpired):
            states[unit] = "unknown"
    return states


def render(data):
    def fa(n):
        return f"{n:,}".translate(str.maketrans("0123456789,", "۰۱۲۳۴۵۶۷۸۹٬"))
    def cards(group):
        return "<section>" + "".join(f"<article>{html.escape(k)}<b>{fa(v)}</b></article>" for k,v in group.items()) + "</section>"
    def stamp(t):
        return datetime.fromtimestamp(t, ZoneInfo("Asia/Tehran")).strftime("%Y-%m-%d %H:%M")
    peak = max(1, *(r[0] for r in data["trend"]))
    rows = ""
    for i, (new, trials, sessions) in enumerate(data["trend"]):
        end = stamp(data["at"]-(6-i)*DAY)
        rows += f'<tr><td dir="ltr">{end}</td><td>{fa(new)} <meter min="0" max="{peak}" value="{new}"></meter></td><td>{fa(trials)}</td><td>{fa(sessions)}</td></tr>'
    services = "".join(f"<li>{html.escape(unit)} · {html.escape(state)}</li>" for unit,state in data.get("services",{}).items())
    return f"""<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>گزارش داخلی بسراه</title>
<style>body{{margin:3vw auto;padding:1rem;max-width:920px;background:#f3f6f7;color:#12333d;font:16px/1.9 Tahoma,sans-serif}}
section{{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}}
article,table{{background:white;border-radius:15px;padding:1rem}}b{{display:block;font-size:1.55rem;color:#086650}}
table{{width:100%;text-align:right}}td{{border-top:1px solid #e3eaec}}meter{{max-width:12vw}}li{{overflow-wrap:anywhere}}</style>
<h1>بسراه · گزارش داخلی</h1><p>زمان گزارش به وقت تهران <bdi>{stamp(data['at'])}</bdi></p>
{cards(data['accounts'])}<h2>روند هفت روز اخیر</h2>
<p>هر سطر یک بازهٔ ۲۴ ساعته است. نشست‌ها فقط شامل موارد حذف‌نشده‌اند. نشست معتبر نشان‌دهندهٔ استفادهٔ روزانه نیست.</p>
<table><tr><th>پایان بازه</th><th>حساب جدید</th><th>شروع تریال</th><th>نشست صادرشده</th></tr>{rows}</table>
<h2>تراکنش‌های آزمایشی · تومان</h2>{cards(data['sandbox']) if data['sandbox'] else 'داده در دسترس نیست'}
<p>مبالغ آزمایشی مربوط به کل سوابق موجودند. درآمد واقعی و هزینه‌های عملیاتی در این پایگاه ثبت نمی‌شوند.</p>
<h2>وضعیت سرویس‌ها</h2><ul dir="ltr">{services}</ul></html>"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--db")
    parser.add_argument("--html", type=Path)
    parser.add_argument("--restart", choices=(SERVICES[0], SERVICES[2]))
    parser.add_argument("--confirm-unit")
    args = parser.parse_args()
    if args.restart:
        if args.confirm_unit != args.restart or args.html or args.db:
            parser.error("Use --restart UNIT --confirm-unit UNIT separately from reporting")
        subprocess.run(["/usr/bin/systemctl", "restart", args.restart], check=True, timeout=90)
        subprocess.run(["/usr/bin/systemctl", "is-active", "--quiet", args.restart], check=True, timeout=5)
        return
    args.db = args.db or os.environ.get("BESRAH_ACCOUNT_DB")
    if not args.db or args.confirm_unit:
        parser.error("Provide --db or BESRAH_ACCOUNT_DB for reporting")
    data = snapshot(args.db, int(time.time()))
    data["services"] = service_states()
    if args.html:
        with os.fdopen(os.open(args.html, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'w', encoding='utf-8') as out:
            out.write(render(data))
    else:
        print(json.dumps(data, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
