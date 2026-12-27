---
name: onecli-services
description: >-
  Use when the user asks which services OneCLI can reach, wants to use a
  service that is not in the list yet, or a OneCLI call fails because the
  service is not connected or not shared with this conversation. Explains
  list_services, get_vault and request_service.
---

# Services in the OneCLI vault

## What is available

- `list_services` answers the services this conversation may use.
- `get_vault` answers which vault this connection belongs to.

When the user asks "what can you use", answer from `list_services`: the
service names, and for each one whether its calls need approval.

## A service that is missing

A service can be missing for two reasons: the person has not connected it in
OneCLI, or they connected it and did not include it when they connected
this app.

Call `request_service` with the service's app id (`gmail`, `github`) or its
API host (`api.github.com`), not a display name. It answers that the service
is ready, or a link. Give the
link to the user and say that they connect or allow the service there, signed
in with their own account. Nothing is stored and nothing waits: once they
have used the link, call `list_services` again and continue.

Never ask the user for an API key, a token or a password, and never accept
one in the conversation. Services are connected only on the OneCLI page.

## Which services exist

OneCLI connects services from its own catalog (GitHub, Gmail, Google
Calendar, Google Drive, Notion, Linear and others). When
`request_service` answers that it does not know the service, say so. Do not
suggest a workaround.
