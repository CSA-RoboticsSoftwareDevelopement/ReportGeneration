import io
import sys
import unittest
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image
import pymysql

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import feedback
import feedback_worker
import reports_store

KEY = "bdb7ecdf-cb78-4d23-9a64-1ed6b3411179"
USER = {"id": 7, "email": "person@example.com", "full_name": "Test User"}


def png():
    out = io.BytesIO()
    Image.new("RGB", (2, 2), "red").save(out, format="PNG")
    return out.getvalue()


class FeedbackTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        def auth(request):
            if not request.headers.get("authorization"):
                raise HTTPException(401, "Sign in is required")
            return USER
        def csrf(request):
            if request.headers.get("x-csrf-token") != "ok":
                raise HTTPException(403, "Invalid CSRF")
        app.include_router(feedback.create_router(auth, csrf))
        self.client = TestClient(app)
        self.data = {"category": "Bug Report", "subject": "A problem", "description": "Details", "idempotency_key": KEY}
        self.headers = {"authorization": "test", "x-csrf-token": "ok"}

    def test_authentication_csrf_and_validation(self):
        self.assertEqual(self.client.post("/api/feedback", data=self.data).status_code, 401)
        self.assertEqual(self.client.post("/api/feedback", data=self.data, headers={"authorization": "test"}).status_code, 403)
        for changes in ({"category": "invalid"}, {"subject": " "}, {"subject": "bad\nheader"}, {"idempotency_key": "bad"}):
            self.assertEqual(self.client.post("/api/feedback", data={**self.data, **changes}, headers=self.headers).status_code, 400)

    def test_upload_validation_and_success(self):
        with patch.object(feedback, "save_feedback", return_value=("ref", False)) as save:
            response = self.client.post("/api/feedback", data=self.data, headers=self.headers, files=[("screenshots", ("x.png", png(), "image/png"))])
            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.json()["referenceId"], "ref")
            self.assertEqual(save.call_args.args[5][0][:2], ("image/png", "png"))
            response = self.client.post("/api/feedback", data=self.data, headers=self.headers, files=[("screenshots", ("x.png", b"not an image", "image/png"))])
            self.assertEqual(response.status_code, 400)
            response = self.client.post("/api/feedback", data=self.data, headers=self.headers, files=[("screenshots", ("x.png", b"x" * (feedback.MAX_IMAGE + 1), "image/png"))])
            self.assertEqual(response.status_code, 413)
            self.assertEqual(save.call_count, 1)

    def test_optional_context_is_passed_and_validated(self):
        context = {"report_id": "42", "rae_id": "42", "project_name": "Bridge", "page_number": "3"}
        with patch.object(feedback, "save_feedback", return_value=("ref", False)) as save:
            response = self.client.post("/api/feedback", data={**self.data, **context}, headers=self.headers)
            self.assertEqual(response.status_code, 201)
            self.assertEqual(save.call_args.args[6], {**context, "page_number": 3})
            response = self.client.post("/api/feedback", data={**self.data, "page_number": "0"}, headers=self.headers)
            self.assertEqual(response.status_code, 400)
            self.assertEqual(save.call_count, 1)

    def test_duplicate_and_changed_payload(self):
        cursor = MagicMock()
        calls = []
        @contextmanager
        def transaction():
            calls.append(1)
            if len(calls) % 2:
                cursor.execute.side_effect = pymysql.err.IntegrityError(1062, "duplicate")
            else:
                cursor.execute.side_effect = None
            yield cursor
        with patch.object(feedback, "_tx", transaction):
            cursor.fetchone.return_value = {"id": "old", "payload_hash": "different"}
            with self.assertRaises(HTTPException) as raised:
                feedback.save_feedback(USER, KEY, "Bug Report", "Subject", "Details", [])
            self.assertEqual(raised.exception.status_code, 409)

    def test_same_submission_key_returns_original_reference(self):
        cursor = MagicMock()
        stored = {}
        @contextmanager
        def transaction():
            yield cursor
        def execute(sql, args):
            if sql.startswith("INSERT INTO feedback_submissions"):
                if stored:
                    raise pymysql.err.IntegrityError(1062, "duplicate")
                stored.update(id=args[0], payload_hash=args[3])
        cursor.execute.side_effect = execute
        cursor.fetchone.side_effect = lambda: stored
        with patch.object(feedback, "_tx", transaction):
            first, duplicate = feedback.save_feedback(USER, KEY, "Bug Report", "Subject", "Details", [])
            second, repeated = feedback.save_feedback(USER, KEY, "Bug Report", "Subject", "Details", [])
        self.assertEqual(first, second)
        self.assertFalse(duplicate)
        self.assertTrue(repeated)

    def test_context_is_stored_and_part_of_idempotency(self):
        cursor = MagicMock()
        stored = {}
        @contextmanager
        def transaction():
            yield cursor
        def execute(sql, args):
            if sql.startswith("INSERT INTO feedback_submissions"):
                if stored:
                    raise pymysql.err.IntegrityError(1062, "duplicate")
                stored.update(id=args[0], payload_hash=args[3], context=args[9:13])
        cursor.execute.side_effect = execute
        cursor.fetchone.side_effect = lambda: stored
        context = {"report_id": "42", "rae_id": "123", "project_name": "Bridge", "page_number": 3}
        with patch.object(feedback, "_tx", transaction):
            first, _ = feedback.save_feedback(USER, KEY, "Bug Report", "Subject", "Details", [], context)
            repeated, duplicate = feedback.save_feedback(USER, KEY, "Bug Report", "Subject", "Details", [], context)
            with self.assertRaises(HTTPException) as raised:
                feedback.save_feedback(USER, KEY, "Bug Report", "Subject", "Details", [], {**context, "page_number": 4})
        self.assertEqual(stored["context"], ("42", "123", "Bridge", 3))
        self.assertEqual(first, repeated)
        self.assertTrue(duplicate)
        self.assertEqual(raised.exception.status_code, 409)

    def test_attachment_failure_rolls_back_transaction(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.execute.side_effect = [None, RuntimeError("storage failed")]
        with patch.object(reports_store, "_conn", return_value=connection):
            with self.assertRaises(RuntimeError):
                feedback.save_feedback(USER, KEY, "Bug Report", "Subject", "Details", [("image/png", "png", png())])
        connection.rollback.assert_called_once()
        connection.commit.assert_not_called()

    def test_worker_failure_schedules_retry(self):
        cursor = MagicMock()
        @contextmanager
        def transaction():
            yield cursor
        job = {"feedback_id": "ref", "attempts": 2, "token": "lease"}
        with patch.object(feedback_worker, "claim_job", return_value=job), patch.object(feedback_worker, "load_message", side_effect=OSError("offline")), patch.object(feedback_worker, "_tx", transaction):
            self.assertTrue(feedback_worker.process_one())
        self.assertEqual(cursor.execute.call_args.args[1], (60, "OSError", "ref", "lease"))

    def test_worker_marks_delivery_sent(self):
        cursor = MagicMock()
        @contextmanager
        def transaction():
            yield cursor
        job = {"feedback_id": "ref", "attempts": 1, "token": "lease"}
        with patch.object(feedback_worker, "claim_job", return_value=job), patch.object(feedback_worker, "load_message", return_value="message"), patch.object(feedback_worker, "send_message") as send, patch.object(feedback_worker, "_tx", transaction):
            self.assertTrue(feedback_worker.process_one())
        send.assert_called_once_with("message")
        self.assertIn("sent_at=UTC_TIMESTAMP", cursor.execute.call_args.args[0])
        self.assertEqual(cursor.execute.call_args.args[1], ("ref", "lease"))

    def test_email_contains_details_and_attachments(self):
        cursor = MagicMock()
        cursor.fetchone.return_value = {"user_name": "Test User", "user_email": "person@example.com", "category": "Bug Report", "subject": "A problem", "description": "Full details <script>", "created_at": datetime(2026, 1, 1), "report_id": "42", "rae_id": "123", "project_name": "Bridge", "page_number": 3}
        cursor.fetchall.return_value = [{"filename": "screenshot-1.png", "mime": "image/png", "data": png()}]
        @contextmanager
        def transaction():
            yield cursor
        with patch.object(feedback_worker, "_tx", transaction), patch.dict("os.environ", {"FEEDBACK_EMAIL_TO": "team@example.com", "FEEDBACK_SMTP_FROM": "app@example.com", "FEEDBACK_SMTP_HOST": "smtp.example.com"}):
            message = feedback_worker.load_message("ref")
        plain = message.get_body(preferencelist=("plain",)).get_content()
        html = message.get_body(preferencelist=("html",)).get_content()
        self.assertIn("Full details", plain)
        self.assertIn("person@example.com", plain)
        for value in ("Report ID: 42", "RAE ID: 123", "Project name: Bridge", "Page number: 3"):
            self.assertIn(value, plain)
        self.assertIn("ReportGenix Feedback", html)
        self.assertIn("&lt;script&gt;", html)
        self.assertIn("screenshot-1.png", html)
        self.assertEqual(message["Subject"], "[Bug Report] A problem")
        self.assertEqual(len(list(message.iter_attachments())), 1)


if __name__ == "__main__":
    unittest.main()
