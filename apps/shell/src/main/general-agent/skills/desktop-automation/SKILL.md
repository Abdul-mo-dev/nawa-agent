---
name: desktop-automation
description: Control an authorized Windows app through Cua Driver with window-scoped input.
---
Match the allowed app and window with list_windows, then read get_window_state with pid and window_id before each input or batch. Use that same window or a fresh element_token from its snapshot. Keep every batch step in the observed window. Read the window again after an edit, a dialog or a reconnect. Session and cursor metadata cannot verify a change. For run_steps use explicit tool and args pairs. If background delivery fails, pause and report the blocked action. Never bring a window forward to work around the limit. Verify the intended change in that same window.
