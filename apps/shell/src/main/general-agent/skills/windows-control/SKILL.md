---
name: windows-control
description: Work safely with visible Windows dialogs and foreground input through Windows-MCP.
---
Use Snapshot to identify the active window, focused control and any modal dialog. Check DisplayInventory before relying on coordinates across displays. Use Screenshot for controls absent from the snapshot. Recheck focus before Type or Shortcut. If the user changes focus, pause. Use WaitFor or a new Snapshot to verify the outcome instead of repeating a click.
