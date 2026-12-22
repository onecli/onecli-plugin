---
name: onecli-gateway
description: >-
  Call external APIs (GitHub, Gmail, Jira, AWS and more) through the OneCLI
  gateway with no key. Use when Claude Code was started with `onecli run`
  (ONECLI_GATEWAY is "true") and a task needs an external API, or when the user
  asks about OneCLI.
metadata:
  priority: 8
---

# OneCLI Gateway

## Check first

Run `printenv ONECLI_GATEWAY`. If it prints `true`, the gateway is on and the
rest of this skill applies. If not, tell the user to quit and start Claude Code
with `onecli run -- claude`, or to run `/onecli:setup`. Do not ask for a key.

Your outbound HTTPS traffic is transparently proxied through the OneCLI
gateway, which injects stored credentials at the proxy boundary. You never
see or handle credential values directly.

## How to Access External Services

You have direct HTTP access to external APIs. OAuth apps (Gmail, GitHub,
Google Calendar, Google Drive, etc.) and API key services are all available
through the gateway. Just make the request directly; the gateway injects
credentials if the app is connected. If not, it returns an error with a
connect URL you can present to the user.

## Making Requests

Call the real API URL. The gateway intercepts the request and injects
credentials automatically.

```bash
curl -s "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=5"
curl -s "https://api.github.com/user/repos?per_page=10"
curl -s "https://api.stripe.com/v1/charges?limit=5"
curl -s "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=10"
```

Standard HTTP clients (curl, fetch, requests, axios, Go net/http, git) all
honor the `HTTPS_PROXY` environment variable automatically. You do not need
to set any auth headers.

## Credential Stubs for MCP Servers

Some MCP servers need local credential files to start. Stubs for connected
apps are pre-written automatically. Files containing `"onecli-managed"`
values are managed by OneCLI. Do NOT modify or delete them.

If an MCP server won't start due to missing credentials, create stubs
**before** starting it. Use `"onecli-managed"` as the placeholder for all
secret values, with file permissions `0600`.

## When a Request Fails

If you get a 401 or 403 with a `connect_url`, or a `no_service` error:

**Step 1: Show the user a connect link.** Use the `connect_url` from the
error response:

> To connect [service], open this link:
> [connect_url from the error response]

If there is no `connect_url` in the error, tell the user to open the
OneCLI dashboard and connect the service there.

**Step 2: Retry after the user connects.** Let the user know you will
retry once they have connected. When they confirm, retry the original
request. If the retry still fails, ask if they need help with the setup.

## Multiple Services

If the gateway returns a `multiple_services` error (409), more than one
service of this agent session serves the request (for example two GitHub
accounts). The response includes a `services` array. Ask the user which one
to use when you cannot tell, then retry the request with the
`x-onecli-service-id` header set to the chosen service ID.

## Policy Errors

If the gateway returns a `blocked_by_policy` or `blocked_by_default_policy`
error (403 with JSON body), a policy is blocking the request. Show the user
the rule name when given, else the message. Do not retry or circumvent the
block.

If the gateway returns a `rate_limited` or `throttled` error (429), wait the
seconds in the `Retry-After` header before retrying.

If the gateway returns `session_paused` (401), the session works again once
its starter can use the vault. Tell the user, do not restart.

If the gateway returns `session_over` (401), the agent session ended. Tell the
user to start Claude Code again with `onecli run -- claude`.

If the gateway returns a `manual_approval_denied` error (403), the request
was denied by a human reviewer. Inform the user and do not retry.

## Rules

- **Never** say "I don't have access to X" without first making the HTTP
  request through the proxy.
- **Never** use browser extensions, gcloud, or manual auth flows. The
  gateway handles credentials for you.
- **Never** ask the user for API keys or tokens directly. Direct them to
  connect the service in the OneCLI dashboard.
- **Never** suggest the user open Gmail/Calendar/GitHub in their browser
  when they ask you to read or interact with those services. You have API
  access. Use it.
- If the gateway returns a policy error (403 with a JSON body), respect
  the block. Do not retry or circumvent it.
