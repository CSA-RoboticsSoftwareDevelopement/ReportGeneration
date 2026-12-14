"""Run separately: python feedback_worker.py (SMTP delivery is at least once)."""
import logging
import os
import smtplib
import ssl
import time
import uuid
from html import escape
from email.message import EmailMessage
from email.utils import getaddresses

import config  # Load the same local environment as the API.
from reports_store import _tx

LOG = logging.getLogger("feedback-worker")


def claim_job():
    token = str(uuid.uuid4())
    with _tx() as cur:
        cur.execute("SELECT feedback_id,attempts FROM feedback_notifications WHERE sent_at IS NULL AND next_attempt_at<=UTC_TIMESTAMP(6) AND (lease_until IS NULL OR lease_until<UTC_TIMESTAMP(6)) ORDER BY next_attempt_at LIMIT 1 FOR UPDATE")
        job = cur.fetchone()
        if not job:
            return None
        cur.execute("UPDATE feedback_notifications SET lease_token=%s,lease_until=DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 5 MINUTE),attempts=attempts+1 WHERE feedback_id=%s", (token, job["feedback_id"]))
        job["token"] = token
        job["attempts"] += 1
        return job


def load_message(ref):
    with _tx() as cur:
        cur.execute("SELECT * FROM feedback_submissions WHERE id=%s", (ref,))
        submission = cur.fetchone()
        cur.execute("SELECT filename,mime,data FROM feedback_attachments WHERE feedback_id=%s ORDER BY id", (ref,))
        attachments = cur.fetchall()
    if not submission:
        raise ValueError("Feedback record is missing")
    sender = os.environ.get("FEEDBACK_SMTP_FROM", "").strip()
    recipients = [address for _, address in getaddresses([os.environ.get("FEEDBACK_EMAIL_TO", "")]) if address and "@" in address]
    if not sender or not recipients or not os.environ.get("FEEDBACK_SMTP_HOST", "").strip():
        raise ValueError("Feedback SMTP sender, host and recipient must be configured")
    message = EmailMessage()
    message["From"] = sender
    message["To"] = ", ".join(recipients)
    message["Subject"] = f"[{submission['category']}] {submission['subject']}"
    message["Message-ID"] = f"<feedback-{ref}@reportgenix.local>"
    context_fields = (("Report ID", "report_id"), ("RAE ID", "rae_id"), ("Project name", "project_name"), ("Page number", "page_number"))
    context = "".join(f"{label}: {submission[key]}\n" for label, key in context_fields if submission.get(key) is not None)
    message.set_content(f"Reference ID: {ref}\nUser: {submission['user_name']}\nEmail: {submission['user_email']}\nCategory: {submission['category']}\nSubject: {submission['subject']}\nSubmitted (UTC): {submission['created_at']}\n{context}\nDescription:\n{submission['description']}\n")
    def text(value):
        return escape(str(value or ""))
    context_html = "".join(f'<p style="margin:0 0 12px"><strong>{text(label)}:</strong> {text(submission[key])}</p>' for label, key in context_fields if submission.get(key) is not None)
    attachment_html = "".join(f'<p style="margin:0 0 8px">&#128206; {text(item["filename"])}</p>' for item in attachments)
    attachments_section = f'<div style="border-top:1px solid #484848;padding-top:20px"><strong>Attachments</strong><div style="padding-top:12px">{attachment_html}</div></div>' if attachments else ""
    submitted = submission["created_at"].strftime("%d %B %Y, %H:%M UTC")
    html = f'''<!doctype html><html><body style="margin:0;padding:24px;background:#101010;font-family:Arial,sans-serif;color:#eeeeee">
<div style="max-width:760px;margin:auto;padding:24px;border:1px solid #444;border-radius:18px;background:#191919;color:#eeeeee;font-size:15px;line-height:1.6">
<div style="border-bottom:1px solid #484848;padding-bottom:18px;margin-bottom:24px"><strong style="font-size:20px">ReportGenix Feedback</strong><br><span style="color:#cccccc">To: {text(', '.join(recipients))}</span></div>
<h2 style="font-size:18px;margin:0 0 18px">[{text(submission['category'])}] {text(submission['subject'])}</h2>
<p style="margin:0 0 12px"><strong>Reference:</strong> {text(ref)}</p>
<p style="margin:0 0 12px"><strong>Submitted by:</strong> {text(submission['user_name'])} ({text(submission['user_email'])})</p>
<p style="margin:0 0 12px"><strong>Category:</strong> {text(submission['category'])}</p>
<p style="margin:0 0 12px"><strong>Date:</strong> {text(submitted)}</p>{context_html}
<h3 style="font-size:17px;margin:22px 0 10px">Description</h3>
<p style="white-space:pre-wrap;margin:0 0 24px">{text(submission['description']).replace(chr(10), '<br>')}</p>
{attachments_section}</div></body></html>'''
    message.add_alternative(html, subtype="html")
    for attachment in attachments:
        main, sub = attachment["mime"].split("/", 1)
        message.add_attachment(attachment["data"], maintype=main, subtype=sub, filename=attachment["filename"])
    return message


def send_message(message):
    host = os.environ["FEEDBACK_SMTP_HOST"].strip()
    mode = os.getenv("FEEDBACK_SMTP_TLS", "starttls").lower()
    if mode not in {"starttls", "ssl"}:
        raise ValueError("FEEDBACK_SMTP_TLS must be starttls or ssl")
    port = int(os.getenv("FEEDBACK_SMTP_PORT", "465" if mode == "ssl" else "587"))
    context = ssl.create_default_context()
    client = smtplib.SMTP_SSL(host, port, timeout=30, context=context) if mode == "ssl" else smtplib.SMTP(host, port, timeout=30)
    with client:
        if mode == "starttls":
            client.starttls(context=context)
        username = os.getenv("FEEDBACK_SMTP_USER", "")
        if username:
            client.login(username, os.getenv("FEEDBACK_SMTP_PASSWORD", ""))
        refused = client.send_message(message)
        if refused:
            raise smtplib.SMTPRecipientsRefused(refused)


def process_one():
    job = claim_job()
    if not job:
        return False
    try:
        send_message(load_message(job["feedback_id"]))
    except Exception as exc:
        delay = min(3600, 30 * (2 ** min(job["attempts"] - 1, 7)))
        LOG.warning("Feedback notification %s attempt %s failed (%s); retry in %ss", job["feedback_id"], job["attempts"], type(exc).__name__, delay)
        with _tx() as cur:
            cur.execute("UPDATE feedback_notifications SET lease_token=NULL,lease_until=NULL,next_attempt_at=DATE_ADD(UTC_TIMESTAMP(6), INTERVAL %s SECOND),last_error=%s WHERE feedback_id=%s AND lease_token=%s AND sent_at IS NULL", (delay, type(exc).__name__[:500], job["feedback_id"], job["token"]))
    else:
        with _tx() as cur:
            cur.execute("UPDATE feedback_notifications SET sent_at=UTC_TIMESTAMP(6),lease_token=NULL,lease_until=NULL,last_error=NULL WHERE feedback_id=%s AND lease_token=%s AND sent_at IS NULL", (job["feedback_id"], job["token"]))
        LOG.info("Feedback notification %s sent", job["feedback_id"])
    return True


def main():
    logging.basicConfig(level=logging.INFO)
    while True:
        try:
            if not process_one():
                time.sleep(10)
        except Exception:
            LOG.exception("Feedback worker could not process jobs")
            time.sleep(10)


if __name__ == "__main__":
    main()
