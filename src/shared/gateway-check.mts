#!/usr/bin/env node
import { gatewayActive } from "./runtime.mjs";

// The check /onecli-setup and /onecli-status run, so the docs ask the same
// rule as the hooks instead of copying it into shell.
process.stdout.write(gatewayActive() ? "GATEWAY: active\n" : "GATEWAY: not active\n");
