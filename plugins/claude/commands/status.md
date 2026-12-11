---
description: Show the OneCLI agent session and the services it can use.
---

# OneCLI Status

## Steps

### 1. Check the gateway

```bash
case "$ONECLI_GATEWAY|${HTTPS_PROXY:-$https_proxy}" in
  true\|*|*oc_agent_*) echo "GATEWAY: active" ;;
  *) echo "GATEWAY: not active (run /onecli-setup)" ;;
esac
```

If it is not active, stop and tell the user to run `/onecli-setup`.

### 2. Show the session and its services

```bash
onecli status
onecli services
```

### 3. Present results

Show a short summary: the vault, when the session ends, and the services.
For a service that is not listed, the user adds it on the session's page in
the OneCLI dashboard.
