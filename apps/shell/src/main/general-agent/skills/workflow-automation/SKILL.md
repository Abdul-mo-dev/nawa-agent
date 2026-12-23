---
name: workflow-automation
description: Plan and verify repeated Windows UI operations with Terminator.
---
Inspect get_window_tree and validate selectors on one representative item. Group only reviewable steps with a single purpose. For execute_sequence pass only steps containing tool_name and arguments. Separate irreversible actions. Verify the expected outcome per item. After a partial failure, identify the last completed step before proposing any retry.
