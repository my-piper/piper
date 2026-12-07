# Deploys belong to their Project; short addresses for everyone

Amends ADR 0012, ADR 0017 and ADR 0021: who may change a Deploy follows its Project, not its prefix (#775).

A Deploy address is `prefix/slug`, or `slug` alone (a short address, `/api/<slug>/launch`). Until now, a prefix decided who owned a Deploy: a non-admin could deploy, draft, publish, discard and remove only under their own prefix, and only admins could use a short address. That broke Team work. A member opening a shared Project whose Deploy sat under a teammate's prefix got "You can't deploy this project in this prefix", and the read-only Prefix field left them no way out. Short addresses, which many existing Deploys use, were out of reach for everyone but admins.

Since #708, an address already belongs to the Project that first deployed or drafted there: another Project gets 409. So the Project is the owner, and the prefix only matters when an address is new.

- **An address the Project holds** (its stored Deploy or Draft is there) is its own. Whoever may deploy the Project (owner, Team members, admins; ADR 0012) may redeploy it, prepare and publish Drafts there, discard them and remove the Deploy, whatever the prefix.
- **A new address** may be claimed by anyone without a prefix (first come, first served) or under their own prefix (ADR 0017). Only admins claim one under another user's prefix. The refusal reads "Only `<prefix>` or an admin can deploy at `<prefix>/<slug>`" (`checkAddress`, `backend/packages/deploy/claim.ts`).
- **A short slug with `_`** is refused to non-admins at a new address: a stored `_id` joins prefix and slug with `_`, so `alice_report` would take the `_id` of `alice/report` and keep its owner out.
- **The lock** (ADR 0019) is unchanged: on a locked Project only admins deploy and publish; it still does not protect removal.
- **A Deploy whose Project is gone** (or that has none) can be removed by the owner of its prefix or an admin, as before.
- **The Deploys a user can pick** (Deploy Nodes, MCP) are those of the Projects they may open and those under their own prefix; admins get every one.

The web app's deploy form keeps the Project's address. A non-admin can switch to a short address and back; only admins type a prefix.

We considered keeping short addresses admin-only, and a list of reserved slugs. We left both out: an admin removes a squatted Deploy, and a list can come later if squatting becomes a problem.

## Consequences

- A Team member can no longer be locked out of a shared Project's Deploy by whose prefix it sits under.
- Short slugs are one shared namespace. The first Project to take a slug keeps it until its Deploy is removed.
- Prefixes remain for addresses that should name a person, and they keep old Deploy URLs working (ADR 0017).
