# FreeFrame panel for DaVinci Resolve Studio

A Workflow Integration plugin: a FreeFrame panel inside DaVinci Resolve, under
**Workspace > Workflow Integrations > FreeFrame**.

It brings review comments to the timeline: each timed comment of a version
becomes a marker on its frame, and you can read, answer and resolve comments
without leaving Resolve.

## Requirements

- **DaVinci Resolve Studio** on **macOS**. The free DaVinci Resolve cannot load
  Workflow Integrations, and Blackmagic does not support them on Linux.
- A FreeFrame account on a server your Mac can reach. Placing a reel by its
  file's timecode needs a server with `GET /assets/{id}/versions/{vid}/source-timecode`;
  on an older one everything is placed from the start of the timeline.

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
3. Pick a project, then a video or audio asset. The panel shows the comments of
   its current version; the menu beside the name switches version.
4. With the matching timeline open in Resolve, click **Sync markers**.

### Markers

- Each comment with a timecode becomes a marker on its frame: **blue** while
  open, **green** once resolved. The marker's name is the author; its note is
  the comment followed by its replies. A comment on a range gets a marker of
  that length.
- **Several videos cut in one timeline.** When you export one of them (an
  in/out range, or a render job per clip), Resolve writes the timeline's
  timecode at that point into the file. FreeFrame reads it back, and the panel
  places that video's comments on its own stretch of the timeline: a comment 2
  seconds into a reel that starts at `01:02:30:00` lands on `01:02:32:00`. The
  panel says *Placed from 01:02:30:00* after a sync. Nothing to set, but the
  render must keep the timeline's timecode (Deliver > Advanced Settings >
  *Start timecode* left at the timeline's, the default).
- A file without a timecode, or with one that is not inside the open timeline
  (an export set to start at `00:00:00:00`, or the wrong timeline open), is
  placed from the start of the timeline, and the panel says why.
- Resolve holds one marker per frame. A second comment on the same frame, or a
  comment on a frame you marked yourself, goes on the next free frame.
- **Sync markers** again at any time: it adds new comments, updates changed
  ones, removes deleted ones, and leaves the rest alone. Your own markers are
  never touched. Once a timeline is synced, replying, resolving or commenting
  from the panel updates its markers by itself.
- **Remove markers** deletes FreeFrame's markers from the open timeline, and
  only those.
- A comment after the end of the timeline is skipped, and the panel says how
  many were.

### Comments

- Click a comment's timecode to move the playhead there. Resolve moves it only
  on a page with a timeline (Edit, Cut, Color, Fairlight, Deliver).
- **Reply**, **Resolve** and **Reopen** act on FreeFrame at once.
- The box at the bottom adds a comment, at the playhead unless you untick
  **At the playhead**. The playhead has to be on that video's stretch of the
  timeline.

The panel remembers which version each timeline was synced with and reopens on
it. If that asset has since been stacked onto another or deleted, it says so:
go back and choose the asset again.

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
│       ├── markers.js   # comments -> the markers a timeline should carry
│       ├── timecode.js  # frame rates and timecode, drop-frame included
│       ├── resolve.js   # applies it all through Resolve's scripting API
│       └── store.js     # remembered server, session and timeline links
└── test/                # node:test, no Resolve needed
```

The plugin has no npm dependencies: Resolve supplies Electron.

## Develop

```bash
node --test integrations/resolve/test/
```

Use the Node version in [`.nvmrc`](../../.nvmrc). The tests cover the API client
against a local fake server, the marker plan, timecode, and the Resolve bridge
against a fake timeline. `main.js` and the page need Resolve and are checked by
hand: install, restart Resolve, open the panel.

If the panel does not appear in the menu, check that the folder is directly
inside `Workflow Integration Plugins` and named `com.freeframe.resolve`, and
that `install-macos.sh` printed no manifest warning.
