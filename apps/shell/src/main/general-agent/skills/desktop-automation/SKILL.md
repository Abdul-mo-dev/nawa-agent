---
name: desktop-automation
description: Control an authorized Windows app through Cua Driver with window-scoped input.
---
Match the allowed app and window with list_windows, then read get_window_state. Use fresh element tokens and check the target again after dialogs. For run_steps use explicit tool and args pairs. If background delivery fails, pause and report the blocked action. Never bring a window forward to work around the limit. Verify the intended change in that same window.
