---
name: onecli-approvals
description: >-
  Use when a OneCLI call is waiting for approval, was denied, timed out
  waiting, or was refused by a permission, or when the user asks how OneCLI
  approvals and permissions work. Also use when OneCLI answers that the
  connection has ended.
---

# Approvals and permissions in OneCLI

The person sets a permission for each kind of action on each service: always
allow, needs approval, or block. The permissions live in OneCLI and only the
person changes them.

## A call that needs approval

A call marked needs approval waits, for up to 3 minutes, until the person
approves or denies it in OneCLI.

1. Before you send a `write` or `delete`, or any call to a service whose
   `needsApproval` is true, give the user the `approveUrl` from
   `list_services` and say that the call will wait for them there.
2. Send the call once.
3. Report what came back:
   - approved: the service's answer, as usual
   - denied: say it was denied and stop. Do not send it again unless the user
     asks you to
   - no answer in time: say the call was not sent, and offer to send it again
     when they are ready to approve

## A call that is blocked

A blocked call is refused at once and nothing is sent. Tell the user which
action was blocked. They can change the permission in OneCLI, under the
service's Permissions. Do not look for another way to reach the same result.

## The connection ended

Access for this app has an end date, and the person can end it earlier. When
a call answers that the connection has ended or needs sign-in, tell the user
to reconnect OneCLI in the app's connectors. Calls made before it ended are not affected.
