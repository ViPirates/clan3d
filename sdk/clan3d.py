"""Clan3D Python SDK — push live agent events from any Python agent system.

    from clan3d import Clan3D
    clan = Clan3D("http://localhost:8787")
    clan.activity("nova", "research", "Comparing provider APIs")
"""
import json
import urllib.request
from datetime import datetime, timezone


class Clan3D:
    def __init__(self, base_url: str, token: str = ""):
        self.base = base_url.rstrip("/")
        self.token = token

    def send(self, event: dict) -> dict:
        event.setdefault("timestamp", datetime.now(timezone.utc).isoformat())
        req = urllib.request.Request(
            f"{self.base}/events",
            data=json.dumps(event).encode(),
            headers={"content-type": "application/json",
                     **({"authorization": f"Bearer {self.token}"} if self.token else {})},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as res:
            return json.loads(res.read() or b"{}")

    def started(self, agent_id, task="", **extra):
        return self.send({"type": "agent.started", "agentId": agent_id, "task": task, **extra})

    def task(self, agent_id, task):
        return self.send({"type": "task.updated", "agentId": agent_id, "task": task})

    def activity(self, agent_id, activity, task=""):
        return self.send({"type": "activity.changed", "agentId": agent_id,
                          "activity": activity, "task": task})

    def credits(self, agent_id, credits):
        return self.send({"type": "credits.used", "agentId": agent_id, "credits": credits})

    def done(self, agent_id, task=""):
        return self.send({"type": "agent.done", "agentId": agent_id, "task": task})

    def quiet(self, agent_id):
        return self.send({"type": "agent.quiet", "agentId": agent_id})

    # Multi-project workflow helpers: project = room, parent_id = subagent.
    def agent_started(self, agent_id, project=None, task="", **extra):
        return self.send({"type": "agent.started", "agentId": agent_id,
                          "project": project, "task": task, **extra})

    def permission(self, agent_id, request, **extra):
        return self.send({"type": "permission.requested", "agentId": agent_id,
                          "task": request, "permissionRequest": request, **extra})

    def offline(self, agent_id):
        return self.send({"type": "agent.offline", "agentId": agent_id})
