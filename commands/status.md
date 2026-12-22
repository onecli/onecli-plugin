---
description: Show the OneCLI agent session and the services it can use.
---

# OneCLI status

1. Run `echo "$ONECLI_GATEWAY"`. If it does not print `true`, tell the user to
   run `/onecli:setup`, and stop.
2. Run `onecli status`, then `onecli services`.
3. Give a short summary: the vault, when the session ends, and the services.
