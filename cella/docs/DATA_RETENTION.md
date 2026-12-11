<!-- review status:unreviewed -->
# Data retention

This document lists how long each entity type and record of an app lives, and when its last copy is gone.

### TL;DR

Every period is a key of `appConfig.retention`. The schedule states no period the code does not apply: it is read from the code that removes the data. `pnpm sdk` writes it into the OpenAPI document as `x-retention`, the docs site renders it as tables and the privacy page states the same numbers to users.
