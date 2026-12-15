"""Folder API safety checks without a running MySQL server."""
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import reports_store


class FolderTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(reports_store.create_router(lambda request: {"id": 7}, lambda request: None))
        self.client = TestClient(app)
        self.con = MagicMock()
        self.cur = self.con.cursor.return_value.__enter__.return_value
        self.cur.fetchone.return_value = {"name": "Project"}
        self.conn_patch = patch.object(reports_store, "_conn", return_value=self.con)
        self.conn_patch.start()
        self.addCleanup(self.conn_patch.stop)

    def test_rename_updates_only_owner_folder_and_report_assignments(self):
        response = self.client.patch("/api/report-store/folders", json={"oldName": "Project", "name": "Renamed"})
        self.assertEqual(response.status_code, 200)
        calls = self.cur.execute.call_args_list
        self.assertIn("FOR UPDATE", calls[0].args[0])
        self.assertEqual(calls[1].args, ("UPDATE report_folders SET name=%s WHERE owner_id=%s AND name=%s", ("Renamed", 7, "Project")))
        self.assertEqual(calls[2].args, ("UPDATE reports SET folder=%s WHERE owner_id=%s AND folder=%s", ("Renamed", 7, "Project")))
        self.con.commit.assert_called_once()

    def test_delete_keeps_reports_and_clears_only_folder_assignment(self):
        response = self.client.delete("/api/report-store/folders", params={"name": "Project"})
        self.assertEqual(response.status_code, 200)
        calls = self.cur.execute.call_args_list
        self.assertEqual(calls[1].args, ("DELETE FROM report_folders WHERE owner_id=%s AND name=%s", (7, "Project")))
        self.assertEqual(calls[2].args, ("UPDATE reports SET folder='' WHERE owner_id=%s AND folder=%s", (7, "Project")))
        self.con.commit.assert_called_once()

    def test_duplicate_rolls_back(self):
        self.cur.execute.side_effect = [None, pymysql.err.IntegrityError(1062, "duplicate")]
        response = self.client.patch("/api/report-store/folders", json={"oldName": "Project", "name": "Existing"})
        self.assertEqual(response.status_code, 409)
        self.con.rollback.assert_called_once()
        self.con.commit.assert_not_called()

    def test_missing_folder_cannot_change_reports(self):
        self.cur.fetchone.return_value = None
        response = self.client.delete("/api/report-store/folders", params={"name": "Missing"})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.cur.execute.call_count, 1)
        self.con.commit.assert_not_called()

    def test_report_update_failure_rolls_back_folder_deletion(self):
        self.cur.execute.side_effect = [None, None, RuntimeError("database failure")]
        with self.assertRaises(RuntimeError):
            self.client.delete("/api/report-store/folders", params={"name": "Project"})
        self.con.rollback.assert_called_once()
        self.con.commit.assert_not_called()

    def test_create_report_persists_owned_folder(self):
        self.cur.fetchone.side_effect = [None, {"name": "Project"}]
        with patch.object(reports_store, "_run", return_value=None), patch.object(reports_store, "_verify_rae"):
            response = self.client.put("/api/report-store/reports/123", json={"create": True, "folder": "Project", "snapshot": {"data": {"rae_no": "123"}}})
        self.assertEqual(response.status_code, 200)
        calls = self.cur.execute.call_args_list
        self.assertEqual(calls[1].args[1], (7, "Project"))
        self.assertIn("folder", calls[2].args[0])
        self.assertEqual(calls[2].args[1][-1], "Project")

    def test_create_rejects_missing_or_other_users_folder(self):
        self.cur.fetchone.side_effect = [None, None]
        with patch.object(reports_store, "_run", return_value=None), patch.object(reports_store, "_verify_rae"):
            response = self.client.put("/api/report-store/reports/123", json={"create": True, "folder": "Other", "snapshot": {"data": {"rae_no": "123"}}})
        self.assertEqual(response.status_code, 400)
        self.con.rollback.assert_called_once()

    def test_move_rejects_missing_folder(self):
        self.cur.fetchone.side_effect = [{"status": "draft"}, None]
        with patch.object(reports_store, "_role", return_value="engineer"):
            response = self.client.patch("/api/report-store/reports/123", json={"folder": "Other"})
        self.assertEqual(response.status_code, 400)
        self.con.rollback.assert_called_once()

    def test_invalid_names_are_rejected(self):
        for name in ("   ", "a" * 61):
            response = self.client.patch("/api/report-store/folders", json={"oldName": "Project", "name": name})
            self.assertEqual(response.status_code, 400)
        self.con.cursor.assert_not_called()


if __name__ == "__main__":
    unittest.main()
