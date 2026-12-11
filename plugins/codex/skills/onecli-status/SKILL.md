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

```bash
case "$ONECLI_GATEWAY|${HTTPS_PROXY:-$https_proxy}" in
  true\|*|*oc_agent_*) echo "GATEWAY: active" ;;
  *) echo "GATEWAY: not active" ;;
esac
```

If it is not active, use the onecli-setup skill.

## Show the Session and Its Services

```bash
onecli status
onecli services
```

Show a short summary: the vault, when the session ends, and the services. For
a service that is not listed, the user adds it on the session's page in the
OneCLI dashboard.
