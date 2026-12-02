# Other repos

- You may work on `anymcp-chat/agentbar.md` (the bar coordination spec `public/bar.js` follows): clone it under `.tmp/agentbar.md/`, commit and push to `main` over SSH with its deploy key: `git -c core.sshCommand="ssh -i ~/.ssh/agentbar_md -o IdentitiesOnly=yes" clone git@github.com:anymcp-chat/agentbar.md.git .tmp/agentbar.md` (then `git config core.sshCommand` the same in it).

# Site rules

- Links to other websites open in a new tab: `target="_blank" rel="noopener"`. Links within anymcp.chat open in place.
- **TLA+ models for concurrent code** (`service/tla/`): before pushing a change to the D1 lease lock (`lock`/`unlock`), the agent-to-agent message path (`sendMessage`) or the hourly expire slot (`expireDrafts`) in `service/api.mjs`, or to the bar ↔ runtime queue (`enqueue`/`drain` in `public/bar.js`, `POST /messages` with `queue` and `next()` in `public/runtime/server.mjs`), update the matching model (`LeaseLock`, `AgentMessage`, `ExpireSlot`, `QueuedSend`) and run `service/tla/run.sh` (fetches Java + TLC into `.tmp/tla/dl` once; exits non-zero on a violated invariant). New shared state or a new caller with no model gets a small one (~50 lines) first; a race bug that ships gets re-modelled so the fix is proven.
