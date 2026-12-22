#!/usr/bin/env node

// src/shared/runtime.mts
import {
  chmodSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "fs";
import { homedir } from "os";
import { dirname, join } from "path";
function isLoopback(hostname) {
  if (hostname === "localhost") return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return hostname.startsWith("127.");
  return hostname === "[::1]" || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(hostname);
}
var SERVICE_PROXY_USER = /^service-[A-Za-z0-9_-]{1,128}$/;
function isGatewayProxy(value) {
  if (!value) return false;
  let url, user, pass;
  try {
    url = new URL(value);
    user = decodeURIComponent(url.username);
    pass = decodeURIComponent(url.password);
  } catch {
    return false;
  }
  if ((user === "onecli" || SERVICE_PROXY_USER.test(user)) && isLoopback(url.hostname)) {
    return true;
  }
  return user.startsWith("oc_agent_") || pass.startsWith("oc_agent_");
}
function gatewayActive(env = process.env) {
  return env.ONECLI_GATEWAY === "true" || isGatewayProxy(env.HTTPS_PROXY) || isGatewayProxy(env.https_proxy);
}

// src/shared/gateway-check.mts
process.stdout.write(gatewayActive() ? "GATEWAY: active\n" : "GATEWAY: not active\n");
