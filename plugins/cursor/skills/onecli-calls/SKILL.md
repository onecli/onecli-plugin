---
name: onecli-calls
description: >-
  Use when the user asks to read or change something in a service through
  OneCLI (GitHub, Gmail, Google Calendar, Notion and others), or asks what
  their OneCLI vault holds. Explains list_services, read, write and delete,
  and what to do with each kind of answer.
---

# Calling a service through OneCLI

OneCLI holds the user's connected services. You send a call to the service's
own API and OneCLI adds the credential. You never see or handle a key, a
token or a password, and you never ask the user for one.

## 1. Start with list_services

Call `list_services` before the first call in a conversation. For each
service it answers:

- its name and the hosts you can call for it
- `apiDocs`: the link to that API's reference, when OneCLI has one
- `needsApproval`: whether calls to it wait for the person
- `approveUrl`: the page where the person approves a waiting call

Call only hosts that `list_services` listed. A service that is not listed is
not available to this conversation: see the onecli-services skill.

## 2. Pick the tool by what the call does

| The call | Tool |
|---|---|
| GET or HEAD, changes nothing | `read` |
| POST, PUT or PATCH | `write` |
| DELETE | `delete` |

Pass the full https address of the service's API, as its reference documents
it, for example `https://api.github.com/user/repos`. Do not add an
`Authorization` header.

## 3. Before a change

Tell the user in one sentence what the call will change, and where, before
you send a `write` or a `delete`. When the request was ambiguous (which
repository, which recipient, which record), ask first. Send one change at a
time and report the result before the next.

## 4. Read the answer

- A normal status and body: the service's own answer. Report what matters,
  not the raw JSON.
- The call waited and was approved or denied: see the onecli-approvals skill.
- The service is not connected, or the call was refused by a rule: say so
  plainly. Do not retry with another host, another method or another tool.
- 401 or 403 from the service itself: the connected account lacks that
  permission in the service. Say which permission is missing if the answer
  names it.

## What not to do

- Do not use `read` for a call that changes data, even when the service
  offers a GET for it.
- Do not repeat a call that was denied or refused.
- Do not put secrets from the conversation into a call.
