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
