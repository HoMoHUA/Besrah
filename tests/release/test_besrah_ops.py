from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from scripts import besrah_ops as ops


class OpsTest(unittest.TestCase):
    def test_scoped_totals_and_private_report(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'test.db'
            db = sqlite3.connect(path)
            db.executescript("""
              CREATE TABLE account(id,created_at);
              INSERT INTO account VALUES('private',1000);
              CREATE TABLE trials(account_id,started_at);
              INSERT INTO trials VALUES('private',1000);
              CREATE TABLE session(account_id,issued_at,expires_at);
              INSERT INTO session VALUES('private',1000,3000),('private',1000,2000);
              CREATE TABLE person(phone_verified);
              INSERT INTO person VALUES(1);
              CREATE TABLE sandbox_orders(id,owner,status,created,plan,channel,amount,delta);
              CREATE TABLE sandbox_refunds(original);
              INSERT INTO sandbox_orders VALUES
                (1,'private','paid',1000,'deposit','test',200,200),
                (2,'private','paid',1100,'monthly','wallet',90,-90),
                (3,'private','paid',1200,'monthly','test',100,0),
                (4,'private','pending',1300,'monthly','test',100,0);
              INSERT INTO sandbox_refunds VALUES(2);
            """)
            db.close()
            before = path.read_bytes()
            data = ops.snapshot(path, 2000)
            self.assertEqual(data['trend'][-1], [1,1,2])
            self.assertEqual(data['sandbox']['خرید خالص'], 100)
            self.assertEqual(data['sandbox']['ماندهٔ کیف پول‌ها'], 200)
            self.assertEqual(data['sandbox']['حساب‌های دارای مغایرت'], 0)
            self.assertEqual(data['sandbox']['تعداد سفارش باز'], 0)
            self.assertEqual(before, path.read_bytes())
            output = Path(tmp)/'private.html'
            with patch('sys.argv', ['ops', '--db', str(path), '--html', str(output)]), patch.object(ops,'service_states',return_value={}):
                ops.main()
                with self.assertRaises(FileExistsError):
                    ops.main()
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            self.assertNotIn('private', output.read_text())

    def test_restart_requires_matching_unit(self):
        with patch.object(ops.subprocess, 'run') as run, patch('sys.stderr'), patch('sys.argv',['ops','--restart',ops.SERVICES[0]]):
            with self.assertRaises(SystemExit):
                ops.main()
            run.assert_not_called()

    def test_finance_excludes_missing_days_and_rejects_bad_rows(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp)/'finance.csv'
            base = "date,sales_toman,refunds_toman,costs_toman\n2026-01-01,100,10,20\n2026-01-03,55,0,5\n"
            src.write_text(base)
            values = ops.financial_summary(src, 1800000000)['values']
            self.assertEqual(values['مانده پس از هزینه'], 120)
            self.assertEqual(values['روزهای فاقد داده'], 1)
            for bad in ['2026-01-01,100,10,20', '2026-01-04,=100,0,0', '2030-01-01,1,1,1']:
                src.write_text(base + bad)
                with self.assertRaises(ValueError):
                    ops.financial_summary(src, 1800000000)

    def test_intelligence_reads_only_local_aggregates(self):
        import json
        counts = dict.fromkeys("clarify handoffs feedback noData overFiveSeconds modelFailures blockedCalls".split(), 0)
        counts.update(turns=3, totalMs=300, ignored="secret")
        payload = dict(mode="members", counters=counts, model=dict(calls=2, maxCalls=3, reservedToman=200),
                       providers=[dict(source="snappfood", vendors=1, items=5, priced=3, recent=2,
                                       missingDates=0, futureDates=0, emptyMenus=0, id="secret")])
        with patch.object(ops.http.client, 'HTTPConnection') as conn:
            res = conn.return_value.getresponse.return_value
            res.status = 200
            res.read.return_value = json.dumps(payload).encode()
            report = ops.intelligence()
            conn.assert_called_once_with('127.0.0.1', 3080, timeout=3)
            conn.return_value.request.assert_called_once_with('GET', '/health/intelligence')
            self.assertNotIn("secret", str(report))
            self.assertEqual(report["values"]["میانگین زمان · میلی‌ثانیه"], 100)
            self.assertEqual(report["providers"]["اسنپ‌فود"]["درصد اقلام با قیمت تازه"], 40)
            counts["turns"] = "secret"
            res.read.return_value = json.dumps(payload).encode()
            self.assertIsNone(ops.intelligence())
            res.status = 302
            self.assertIsNone(ops.intelligence())
            self.assertEqual(conn.return_value.close.call_count, 3)

    def test_assistant_edge_is_scoped_and_excludes_health(self):
        conf = (Path(__file__).resolve().parents[2] / "deploy/nginx-besrah-intelligence.conf").read_text()
        self.assertIn('location ^~ /api/v2/', conf)
        self.assertIn('if ($args != "") { return 400; }', conf)
        self.assertIn('proxy_pass http://127.0.0.1:3080/app/api/v2/;', conf)
        self.assertIn('access_log off;', conf)
        self.assertIn('proxy_cache off;', conf)
        self.assertNotIn('/health', ''.join(line for line in conf.splitlines() if not line.startswith('#')))
        import re
        rule = re.search(r'if \(\$uri !~ "([^"]+)"', conf)[1]
        for path in ('assistant/status','assistant/refine','assistant/turn','assistant/feedback','assistant/forget',
                     'food/recommend','food/compare','food/basket/estimate','memory'):
            self.assertRegex("/api/v2/" + path, rule)
        for path in ('health/intelligence','memory/other','assistant/admin','account','food/basket/checkout'):
            self.assertNotRegex("/api/v2/" + path, rule)
