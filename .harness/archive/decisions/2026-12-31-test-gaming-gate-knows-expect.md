# The test-gaming gate recognises `expect(…)`

**Date:** 2026-12-31
**Context:** The interface gained its first Vitest and Playwright suites. The gate only knew Node's
`assert`, so it reported 29 tests as checking nothing although each one asserts.

## Options considered

- Switch the gate off for `ui/` — leaves the newest tests unguarded.
- Rewrite the tests with `node:assert` — loses DOM matchers and readable failures.
- Bypass the hook — not allowed, and it would hide a real defect in the gate.

## Decision

Count an `expect(…)` that ends in a matcher call as an assertion. In the same change, reject a bare
`expect(x)` and always-true forms such as `expect(true).toBe(true)`.

## Rationale

The gate now covers both assertion styles used here and is stricter than before, not looser. Its
behaviour is pinned by its own tests.

Separately, 162 npm `sha512` integrity hashes were added to the secret-scan baseline. Each was
accepted only when its whole line matched the lockfile integrity format, following the entries
already recorded there for the root lockfile.

## Related

`.harness/scripts/audits/verify-test-gaming.mjs:85`, `.harness/test/verify-test-gaming.test.mjs:1`,
`.harness/security/.secrets.baseline:1`
