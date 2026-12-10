# GraphQL field access shelf registration — shipping spec

## What and for whom
Register the public `graphql-field-access-LAB` on the local demo shelf so colleagues can find, start and open its offline Mock at port 7853 and through `/graphql-field-access/`.

## Acceptance criteria
- New catalog row D158 and one registry entry with `addedAt`, direct URL 7853, health and Compose paths, repository, Ping product and Mock/Real disclosure.
- `PROXY_PATHS` contains exactly `/graphql-field-access/`; generated ports documentation and affected registry/port tests are updated.
- Registry, server and web tests, generated-doc check, build and doctor pass. A real Chromium shelf check shows the card and computed proxy link without requiring the unmerged lab PR.

## Unhappy paths
- Starting the lab requires the separate meta submodule; registration alone does not claim it is installed or merged.
- Opening through the proxy requires the lab's named-Host/Origin compatibility PR and the meta route. Keep Mock the default; never try live Real.
- No merge, deployment, shared-container change or `main` push.

## Out of scope
No changes to other cards, tags, shared kits, tenant resources, credentials or product behavior.
