---
name: onecli-gateway
description: >-
  OneCLI Gateway for Codex: transparent HTTPS proxy instructions for outbound
  calls with OneCLI-managed credentials. Use when prompted by the OneCLI
  session hook or when the user explicitly asks to use OneCLI Gateway.
metadata:
  priority: 8
---

# OneCLI Gateway

The OneCLI gateway injects stored credentials at the HTTPS proxy boundary. You
do not see or handle credential values directly.

## Gateway Activation

The gateway is active when Codex was started with `onecli run -- codex`. That
sets `ONECLI_GATEWAY=true` and points `HTTPS_PROXY` at a local forwarder for
Codex and every command it runs. The forwarder adds the session's token, so
no command here ever holds it.

A proxy set by `onecli attach` counts too. The session start message says
which it is. When unsure, run the check in the onecli-status skill. When the
gateway is not active, use the onecli-setup skill to tell the user how to
start it.

## Making Requests

Call the real API URL. The gateway intercepts the request and injects
credentials automatically.

```bash
curl -s "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=5"
curl -s "https://api.github.com/user/repos?per_page=10"
curl -s "https://api.stripe.com/v1/charges?limit=5"
curl -s "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=10"
```

Do not set `Authorization` headers manually.

## Credential Stubs

Some tools and MCP servers need local credential files before they start. Under
OneCLI, real credentials are injected by the proxy, so local files only need to
satisfy format checks.

If a tool fails because a credential file is missing:

1. Do not follow the tool's OAuth or API-key setup flow.
2. Use the exact path named in the error.
3. Create a stub file using `onecli-managed` for secret values.
4. Set file permissions to `0600`.
5. Retry the operation through the gateway.

OAuth token stub:

```json
{
  "type": "authorized_user",
  "access_token": "onecli-managed",
  "refresh_token": "onecli-managed",
  "client_id": "onecli-managed",
  "client_secret": "onecli-managed",
  "token_uri": "https://oauth2.googleapis.com/token",
  "expiry": "2099-01-01T00:00:00+00:00"
}
```

API key stub:

```text
onecli-managed
```

JSON credential stub:

```json
{"api_key": "onecli-managed"}
```

Do not modify or delete files containing `onecli-managed` values unless the user
explicitly asks; they are placeholders for gateway-managed auth.

## Error Handling

If a request returns 401, 403, or a gateway error:

- If the JSON body contains `connect_url`, show that URL to the user and retry
  after they connect.
- `no_service` or `permission_not_set`: run `onecli services` to see what this
  session can use, and ask the user to add or allow the service in the OneCLI
  dashboard.
- `multiple_services` (409): pick the service from the `services` list and
  retry with the `x-onecli-service-id` header. Ask the user when you cannot
  tell.
- `blocked_by_policy` or `blocked_by_default_policy` (403):
  show the rule name when given, else the message. Do not retry or circumvent
  it.
- `manual_approval_denied` (403): a person said no. Tell the user, do not
  retry.
- `rate_limited` or `throttled` (429): wait the seconds in the `Retry-After`
  header, then retry.
- `session_paused` (401): the session works again once its starter can use
  the vault. Tell the user, do not restart.
- `session_over` (401): the agent session ended. Tell the user to start Codex
  again with `onecli run -- codex`.

## Rules

- Never say you do not have access before making the HTTP request through the
  gateway.
- Never ask the user for service API keys or OAuth tokens.
- Never follow built-in OAuth setup flows while running through the gateway.
- Prefer direct HTTP requests with curl/fetch over service-specific manual auth.
- Respect gateway policy errors.
