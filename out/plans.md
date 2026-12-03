# Example execution plans

Generated from `out/graph.judged.json` by `bun run src/plan.ts`. Each plan answers the readme's question: what to get from the user, and which actions to run first.

### SEND_EMAIL

Ask the user: `what to search for (for SEARCH_PEOPLE)`

1. Run SEARCH_PEOPLE (or GET_PEOPLE) → `recipient_email` (optional) for SEND_EMAIL from `(untyped output; inferred from tool name)`
2. **Run SEND_EMAIL**

### REPLY_TO_THREAD

1. Run LIST_THREADS → `thread_id` for REPLY_TO_THREAD from `data.threads[].id`
2. **Run REPLY_TO_THREAD**

### MERGE_A_PULL_REQUEST

Ask once (session context): `repo`, `owner`

1. Run LIST_PULL_REQUESTS (or GET_PULL_REQUESTS, FIND_PULL_REQUESTS) → `pull_number` for MERGE_A_PULL_REQUEST from `data.pull_requests[].number`
2. **Run MERGE_A_PULL_REQUEST**

### CREATE_AN_ISSUE_COMMENT

Ask once (session context): `repo`, `owner`

Ask the user: `body`

1. Run LIST_REPOSITORY_ISSUES (or LIST_ORG_ISSUES_FOR_THE_AUTHENTICATED_USER, LIST_ISSUES_ASSIGNED_TO_THE_AUTHENTICATED_USER) → `issue_number` for CREATE_AN_ISSUE_COMMENT from `data.issues[].number`
2. **Run CREATE_AN_ISSUE_COMMENT**

### ADD_SHEET

1. Run SEARCH_SPREADSHEETS (or FIND_FILE) → `spreadsheet_id` for ADD_SHEET from `data.spreadsheets[].id`
2. **Run ADD_SHEET**

### DELETE_TASK

1. Run LIST_ALL_TASKS (or LIST_TASKS, INSERT_TASK) → `task_id` for DELETE_TASK from `data.tasks[].id`
2. Run LIST_TASK_LISTS (or LIST_ALL_TASKS, CREATE_TASK_LIST) → `tasklist_id` for DELETE_TASK from `data.items[].id`
3. **Run DELETE_TASK**
