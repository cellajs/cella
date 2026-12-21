<!-- review:unreviewed -->
# Tests

All backend tests. See [Testing](../../cella/docs/TESTING.md) for test suites, placement rules, and the test database.

## Structure

```bash
tests/
├── fixtures.ts      # Test constants (static data, headers, base configs)
├── helpers.ts       # Test logic helpers (inserting/fetching domain models)
├── setup.ts         # Test runtime control (DB, config, app mock, lifecycle)
├── global-setup.ts  # Creates and migrates test databases (shared + one per worker) once per run
├── test-client.ts   # HTTP client against the app under test
├── integration/     # Tests needing more than the test database (excluded in core mode)
└── <area>/          # Route-level tests grouped by area (sign-in, security, invitations, ...)
```
