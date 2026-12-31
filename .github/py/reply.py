import os
import re
import json
import urllib.request
import urllib.error

ISSUE_NUMBER = os.environ["ISSUE_NUMBER"]
ISSUE_TITLE = os.environ.get("ISSUE_TITLE", "")
ISSUE_BODY = os.environ.get("ISSUE_BODY", "")
GH_TOKEN = os.environ["GH_TOKEN"]
REPO = os.environ["GITHUB_REPOSITORY"]

MARKER = "<!-- auto-reply-sent -->"
CONTACT_EMAIL = "zcyu2025@dingtalk.com"


def api(method, url, payload=None):
    data = json.dumps(payload).encode() if payload else None
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "Authorization": f"Bearer {GH_TOKEN}",
            "Accept": "application/vnd.github+json",
            "Content-Type": "application/json",
        },
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")
        print(f"HTTP {e.code} on {method} {url}: {body}")
        raise


comments_url = f"https://api.github.com/repos/{REPO}/issues/{ISSUE_NUMBER}/comments"
comments = api("GET", comments_url)
if any(MARKER in (c.get("body") or "") for c in comments):
    print("Already replied, skip.")
    raise SystemExit(0)

text = ISSUE_TITLE + " " + ISSUE_BODY
cjk = len(re.findall(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", text))
total = len(re.findall(r"\S", text)) or 1

if cjk / total > 0.1:
    reply = (
        f"你好👋，感谢您的意见，"
        f"电子邮件联系 {CONTACT_EMAIL} 更快解决\n\n"
        + MARKER
    )
else:
    reply = (
        f"Hello 👋, thank you for your feedback. "
        f"Email {CONTACT_EMAIL} for a faster response.\n\n"
        + MARKER
    )

api("POST", comments_url, {"body": reply})
print(f"Replied to issue #{ISSUE_NUMBER}")
