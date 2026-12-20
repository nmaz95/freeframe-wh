# FreeFrame panel for DaVinci Resolve Studio

A Workflow Integration plugin: a FreeFrame panel inside DaVinci Resolve, under
**Workspace > Workflow Integrations > FreeFrame**.

**Status: phase 0.** The panel signs in to a FreeFrame server and lists your
projects, and shows the open Resolve project and timeline to prove the link to
Resolve works. Comments as timeline markers come next.

## Requirements

- **DaVinci Resolve Studio** on **macOS**. The free DaVinci Resolve cannot load
  Workflow Integrations, and Blackmagic does not support them on Linux.
- A FreeFrame account on a server your Mac can reach.

## Install

On the Mac that runs Resolve, from a checkout of this repository:

```bash
./integrations/resolve/install-macos.sh
```

It copies `plugin/` to
`/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/com.freeframe.resolve`
and adds `WorkflowIntegration.node`, Blackmagic's native module, from the sample
plugin Resolve installs (it is theirs, so it is not in this repository). It asks
for an administrator password because that folder is in the system `/Library`.
Restart Resolve afterwards. Run it again to update; `--remove` uninstalls.

## Use

1. Open **Workspace > Workflow Integrations > FreeFrame**.
2. Enter the server address (as in the browser, for example
   `freeframe.example.com`), your email and password. An account without a
   password signs in with **Sign in with an emailed code**.
3. Your projects are listed. The bar at the bottom shows the Resolve version and
   the open project and timeline.

The panel stays signed in: it keeps a refresh token in
`~/Library/Application Support/FreeFrame Resolve/settings.json`, encrypted with
the macOS keychain. A session not used for 7 days ends, as does every session
when you change your password. **Sign out** forgets it on this Mac.

## Layout

```
integrations/resolve/
├── install-macos.sh
├── plugin/              # what Resolve loads
│   ├── manifest.xml     # plugin id, name, entry point
│   ├── main.js          # Electron main process: API calls, Resolve bridge, IPC
│   ├── preload.js       # the named calls the page may make
│   ├── index.html, js/, css/
│   └── lib/
│       ├── api.js       # FreeFrame API client (plain Node, no dependencies)
│       └── store.js     # remembered server, email and session
└── test/                # node:test, no Resolve needed
```

The plugin has no npm dependencies: Resolve supplies Electron.

## Develop

```bash
node --test integrations/resolve/test/
```

Use the Node version in [`.nvmrc`](../../.nvmrc). The tests cover the API client
and the settings store against a local fake server. `main.js` and the page need
Resolve and are checked by hand: install, restart Resolve, open the panel.

If the panel does not appear in the menu, check that the folder is directly
inside `Workflow Integration Plugins` and named `com.freeframe.resolve`, and
that `install-macos.sh` printed no manifest warning.
