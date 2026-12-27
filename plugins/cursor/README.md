# OneCLI plugin for Grok Bot and Cursor

Lets the agent call the services in your OneCLI vault (GitHub, Gmail, Notion and others) under the rules you set. OneCLI adds the credential to each call and records it. The agent holds no key.

## Install

**Grok Bot.** Say to your Bot:

> Add a custom MCP server called onecli at https://mcp.onecli.sh/mcp

Then choose Authenticate on the card it shows. Adding the server this way brings the tools without the skills.

**A team marketplace.** An admin imports this repository under Dashboard, Plugins & MCPs, New marketplace, Import from a repository. Members then add OneCLI from Connect apps, with the skills.

**Cursor.** Add the server to `mcp.json`:

```json
{
  "mcpServers": {
    "onecli": { "type": "http", "url": "https://mcp.onecli.sh/mcp" }
  }
}
```

## Before you connect

- You need a OneCLI account with at least one service connected: https://app.onecli.sh
- Sign-in opens OneCLI in the browser. There you choose the vault, the services this app may use and when the access ends. No API key or client secret is typed anywhere.
- If sign-in from a mobile app does not finish, sign in once from desktop or web. The connection is then saved on your account.
- OneCLI shows this app as "Grok Bot and Cursor": both present the same identity.

## What is in the plugin

| Part | What it does |
|---|---|
| MCP server `https://mcp.onecli.sh/mcp` | Six tools: `list_services`, `read`, `write`, `delete`, `request_service`, `get_vault` |
| Skill `onecli-calls` | How to send a call and read its answer |
| Skill `onecli-services` | What is available, and how the person adds a service |
| Skill `onecli-approvals` | What to do when a call waits for approval, is denied or is blocked |

`read` sends GET and HEAD only. `write` and `delete` change data and are marked so, which lets you set them to Needs approval in the app as well as in OneCLI.

## Permissions and approvals

Each service has a permission per kind of action in OneCLI: always allow, needs approval, or block. A call that needs approval waits up to 3 minutes for you to approve it in OneCLI. Every call is listed in the vault's request log.

## Docs

https://onecli.sh/docs

The logo is OneCLI's own mark.
