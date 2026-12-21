<!-- review:unreviewed -->
# Data retention

This page lists how long each entity type and data category is retained before permanent deletion.

### TL;DR

Every retention period is configured in `appConfig.retention` and enforced directly by the cleanup jobs that delete expired data. Running `pnpm sdk` exports the schedule into the OpenAPI document as `x-retention`, which the docs site renders as tables and the privacy page displays to users.
