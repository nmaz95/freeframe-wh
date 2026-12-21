#!/usr/bin/env bash
# Install the FreeFrame panel into DaVinci Resolve Studio on this Mac.
#
#   ./install-macos.sh            install or update
#   ./install-macos.sh --remove   uninstall
#
# Copies plugin/ to Resolve's Workflow Integration Plugins folder (the system
# /Library, so it asks for an administrator password) together with
# WorkflowIntegration.node, Blackmagic's native module, taken from the sample
# plugin that Resolve installs. Restart Resolve afterwards.
set -euo pipefail

PLUGIN_ID="com.freeframe.resolve"
RESOLVE_SUPPORT="/Library/Application Support/Blackmagic Design/DaVinci Resolve"
PLUGINS_DIR="$RESOLVE_SUPPORT/Workflow Integration Plugins"
DEVELOPER_DIR="$RESOLVE_SUPPORT/Developer/Workflow Integrations"
DEST="$PLUGINS_DIR/$PLUGIN_ID"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/plugin"

die() {
  echo "error: $*" >&2
  exit 1
}

[ "$(uname -s)" = "Darwin" ] || die "this installer is for macOS"

if [ "${1:-}" = "--remove" ]; then
  if [ -d "$DEST" ]; then
    sudo rm -rf "$DEST"
    echo "Removed $DEST. Restart DaVinci Resolve."
  else
    echo "Not installed."
  fi
  exit 0
fi

[ -f "$SRC/manifest.xml" ] || die "plugin/manifest.xml not found next to this script"
[ -d "$RESOLVE_SUPPORT" ] || die "DaVinci Resolve is not installed ($RESOLVE_SUPPORT is missing)"

# Resolve's installer puts the sample plugin, and the native module in it,
# under Developer/. Its place inside has moved between versions, so look for it.
NATIVE_MODULE="$(find "$DEVELOPER_DIR" -name WorkflowIntegration.node -type f 2>/dev/null | head -n 1 || true)"
[ -n "$NATIVE_MODULE" ] || die "WorkflowIntegration.node not found under $DEVELOPER_DIR.
Workflow Integrations need DaVinci Resolve Studio; reinstall it if the Developer folder is missing."

# The manifest format is Blackmagic's and is documented only by their sample.
# Say so if ours has drifted from the one this Resolve ships.
SAMPLE_MANIFEST="$(dirname "$NATIVE_MODULE")/manifest.xml"
if [ -f "$SAMPLE_MANIFEST" ]; then
  tags() { grep -o '<[A-Za-z][A-Za-z0-9]*' "$1" | sort -u; }
  if ! diff <(tags "$SAMPLE_MANIFEST") <(tags "$SRC/manifest.xml") >/dev/null; then
    echo "warning: manifest.xml uses different tags from Resolve's sample plugin:" >&2
    diff <(tags "$SAMPLE_MANIFEST") <(tags "$SRC/manifest.xml") >&2 || true
    echo "         (< sample, > ours) If the panel does not appear, report these lines." >&2
  fi
fi

echo "Installing to $DEST (administrator password needed)"
sudo mkdir -p "$PLUGINS_DIR"
sudo rm -rf "$DEST"
sudo cp -R "$SRC" "$DEST"
sudo cp "$NATIVE_MODULE" "$DEST/WorkflowIntegration.node"
sudo chmod -R a+rX "$DEST"

echo "Done. Restart DaVinci Resolve Studio, then open Workspace > Workflow Integrations > FreeFrame."
