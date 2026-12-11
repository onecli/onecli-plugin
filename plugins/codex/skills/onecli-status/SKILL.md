---
name: onecli-status
description: >-
  Show the OneCLI agent session and the services it can use. Use when the user
  asks for OneCLI status, gateway status, connected services, or invokes
  /onecli-status.
metadata:
  priority: 7
---

# OneCLI Status

## Check the Gateway

Run the plugin's check. The plugin root is two directories above this
skill's `SKILL.md`:

```bash
node "<plugin root>/scripts/gateway-check.mjs"
```

If you cannot find the script: the gateway is active when `ONECLI_GATEWAY` is
`true`, or when `HTTPS_PROXY` (either casing) carries `oc_agent_`, or its user
is `onecli` (or `service-<id>`) on a loopback host.

If it is not active, use the onecli-setup skill.

## Show the Session and Its Services

```bash
onecli status
onecli services
```

Show a short summary: the vault, when the session ends, and the services. For
a service that is not listed, the user adds it on the session's page in the
OneCLI dashboard.
