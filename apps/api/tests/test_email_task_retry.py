"""A failed email send asks Celery to retry, and says why.

`EmailService._send_via_smtp` swallows the transport error and answers False
(the prod email_worker logged three of those on 2026-12-10, "No route to host"
and "No address associated with hostname"). Each task in email_tasks.py turns
that False into `self.retry(exc=...)`, so a transient outage costs a delay,
not the email. The retry schedule itself (max_retries, delays) is Celery's;
what is ours, and pinned here, is that every task calls it on a False, with
the mailer's own error in the exception, and that a True is a plain return.
"""
from unittest.mock import patch

import pytest
from celery.exceptions import Retry

from apps.api.services.email_service import EmailService, email_service
from apps.api.tasks import email_tasks

# Every email task, with the positional arguments its signature needs.
TASKS = [
    (email_tasks.send_magic_code_email, ("dana@example.test", "123456")),
    (email_tasks.send_invite_email, ("dana@example.test", "Sam", "Post", "https://example.test/i")),
    (email_tasks.send_mention_email, ("dana@example.test", "Sam", "scene-01.mp4", "Looks good", "https://example.test/a")),
    (email_tasks.send_comment_email, ("dana@example.test", "Sam", "scene-01.mp4", "Looks good", "https://example.test/a")),
    (email_tasks.send_share_email, ("dana@example.test", "Sam", "scene-01.mp4", "https://example.test/s")),
]


@pytest.mark.parametrize("task,args", TASKS, ids=[t.name.rsplit(".", 1)[-1] for t, _ in TASKS])
def test_a_false_from_the_mailer_becomes_a_retry_with_the_reason(task, args):
    email_service.last_error = OSError(113, "No route to host")
    with patch.object(email_service, "send_email", return_value=False) as send, \
            patch.object(task, "retry", side_effect=Retry("retrying")) as retry:
        with pytest.raises(Retry):
            task.run(*args)
    assert send.call_count == 1
    exc = retry.call_args.kwargs["exc"]
    assert isinstance(exc, email_tasks.EmailSendError)
    assert "No route to host" in str(exc)
    assert "dana@example.test" in str(exc)


def test_a_true_from_the_mailer_is_a_plain_send():
    with patch.object(email_service, "send_email", return_value=True), \
            patch.object(email_tasks.send_magic_code_email, "retry") as retry:
        result = email_tasks.send_magic_code_email.run("dana@example.test", "123456", org_name="Post")
    assert result == {"status": "sent", "to": "dana@example.test"}
    retry.assert_not_called()


def test_smtp_failure_reason_is_kept_on_the_service():
    """The service logs the transport error and returns False; the error
    itself has to survive for the task's retry exception to name it."""
    svc = EmailService()
    svc.provider = "smtp"
    with patch("apps.api.services.email_service.settings") as s:
        s.smtp_host = "mail.invalid"
        s.smtp_port = 587
        s.smtp_use_tls = True
        s.smtp_user = None
        s.smtp_password = None
        s.mail_from_name = "Post"
        with patch("apps.api.services.email_service.smtplib.SMTP", side_effect=OSError(113, "No route to host")):
            assert svc.send_email("dana@example.test", "Subject", "<p>Hi</p>") is False
    assert "No route to host" in str(svc.last_error)


def test_a_successful_send_clears_the_previous_error():
    svc = EmailService()
    svc.provider = "smtp"
    svc.last_error = OSError(113, "No route to host")
    with patch.object(svc, "_send_via_smtp", return_value=True):
        assert svc.send_email("dana@example.test", "Subject", "<p>Hi</p>") is True
    assert svc.last_error is None
