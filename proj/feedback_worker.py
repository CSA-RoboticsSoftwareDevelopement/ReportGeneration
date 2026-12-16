"""Run separately: python feedback_worker.py (SMTP delivery is at least once)."""
import logging
import os
import smtplib
import ssl
import time
import uuid
from datetime import timedelta, timezone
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
    context_html = "".join(f'<p style="margin:0 0 14px"><strong>{text(label.replace("name", "Name").replace("number", "Number"))}:</strong> {text(submission[key])}</p>' for label, key in context_fields if submission.get(key) is not None)
    attachment_html = "".join(f'<div style="border:1px solid #404040;border-radius:8px;padding:10px 12px;margin-top:10px">&#128444;&nbsp;&nbsp; {text(item["filename"])}</div>' for item in attachments)
    attachments_section = f'<div style="border-top:1px solid #404040;padding:20px 0"><strong>Attachments ({len(attachments)})</strong>{attachment_html}</div>' if attachments else ""
    created_at = submission["created_at"]
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    submitted = created_at.astimezone(timezone(timedelta(hours=5, minutes=30))).strftime("%d %B %Y, %I:%M %p IST").replace(", 0", ", ")
    html = f'''<!doctype html><html><body style="margin:0;padding:24px;background:#101010;font-family:Arial,sans-serif;color:#eeeeee">
<div style="max-width:760px;margin:auto;padding:24px;border:1px solid #444;border-radius:18px;background:#191919;color:#eeeeee;font-size:15px;line-height:1.6">
<div style="border-bottom:1px solid #404040;padding-bottom:18px;margin-bottom:20px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#143b58;border-radius:50%;width:42px;height:42px;text-align:center;font-size:20px;color:#fff">&#9993;</td><td style="padding-left:10px;line-height:1.4"><strong style="font-size:16px">ReportGenix Feedback</strong><br><span style="color:#cccccc;font-size:14px">To: All configured team members</span></td></tr></table></div>
<h2 style="background:#14364f;border-radius:8px;padding:12px;margin:0 0 14px;font-size:18px;color:#fff">{text(submission['category'])}</h2>
<p style="margin:0 0 14px"><strong>Subject:</strong> {text(submission['subject'])}</p>
<p style="margin:0 0 14px"><strong>Submitted by:</strong> {text(submission['user_name'])} ({text(submission['user_email'])})</p>
<p style="margin:0 0 14px"><strong>Date:</strong> {text(submitted)}</p>{context_html}
<div style="border-top:1px solid #404040;padding:20px 0"><strong>Description</strong>
<p style="margin:14px 0 0;line-height:1.6">{text(submission['description']).replace(chr(10), '<br>')}</p></div>
{attachments_section}<div style="border-top:1px solid #404040;padding-top:18px;text-align:center;color:#cccccc;font-size:14px">This is an automated notification from ReportGenix.</div></div></body></html>'''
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
