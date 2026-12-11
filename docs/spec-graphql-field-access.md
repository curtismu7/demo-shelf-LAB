# GraphQL field access shelf registration — shipping spec

## What and for whom
Register GraphQL field access as D158 so colleagues can discover and open the standalone lab on its assigned port 7853 through the shared proxy.

## Acceptance criteria
- D158 has the catalog registration, added-at timestamp, port 7853 and proxy prefix `/graphql-field-access/`.
- Registry, scoped proxy/card regression tests, aggregate tests, generated port documentation and zero-conflict port validation pass.
- Browser navigation from the shelf card reaches the lab's own Mock UI.

## Unhappy paths
- A registry typo or missing proxy-prefix mapping fails a focused test.
- A port collision with another lab's registered or development port blocks registration.
- Missing tools, unavailable browsers or external CI configuration are reported rather than silently skipped.

## Out of scope
No merge, catalog/hop redesign, deployment, shared-container rebuild, live tenant or credential work. Lab runtime/redaction and meta release changes are separate PRs.
