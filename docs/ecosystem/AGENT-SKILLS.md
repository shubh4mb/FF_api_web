# Agent skills and plugins

**Last Updated:** 2026-12-08

What AI-agent skills FlashFits uses, what was rejected and why, and how another developer or tool gets them.

## Installed

Real files live in each repo's `.agents/skills/<name>/` (Antigravity and other agents read this).
`.claude/skills/<name>` is a relative link to the same folder (Claude Code reads this). The workspace folder that
holds all the repos has links too, so skills load when that folder is opened.
Each copy has `SOURCE.txt` with the upstream repo and commit.

| Skill | Source (commit) | Installed in | Use it for |
|---|---|---|---|
| `react-native-skills` | `vercel-labs/agent-skills` (`5a37a63`) | FlashFitsv2, Delivery app | lists, animation, RN rendering rules |
| `react-native-best-practices` | `callstackincubator/agent-skills` (`59e9d17`) | FlashFitsv2, Delivery app | performance work (screenshots left out) |
| `react-best-practices` | `vercel-labs/agent-skills` (`5a37a63`) | MerchantModule, FF_api_web | web React re-render and data-fetch bugs |
| `composition-patterns` | `vercel-labs/agent-skills` (`5a37a63`) | MerchantModule, FF_api_web | component API design |
| `social` | `coreyhaines31/marketingskills` (`b985a4d`) | FF_api_web | social posts, when that work starts |
| `copywriting` | `coreyhaines31/marketingskills` (`b985a4d`) | FF_api_web | campaign and store copy |

`social` and `copywriting` mention that repo's API tools; **those tools were not copied** and should not be fetched
without a fresh check. All six folders are Markdown/JSON/YAML: no scripts, no hooks. All MIT.

**Repo rules win over skills.** Where a skill disagrees with `PRINCIPLES.md` or a repo's `AGENTS.md`, follow the repo.
`react-best-practices` includes Next.js and server-component advice that does not apply to our Vite apps.

### Updating

Do not run `npx skills add` or an `install.sh` over these. Clone the upstream, read the diff from the commit above,
then copy the folder and update `SOURCE.txt`.

### How an agent knows which one to use

Each repo's `AGENTS.md` has a "when you are doing this → read this skill" table, and the workspace folder has its own
`AGENTS.md` with all of them. **The workspace-root files are not in any git repo**, so they exist on this machine only;
a teammate gets the per-repo ones once those are committed and pushed.

## Machine-only skills (not in the repos)

These are on one developer's machine and **do not travel** to another machine or another tool:

| Skill / plugin | Where it lives | In Antigravity? |
|---|---|---|
| `impeccable` | `~/.claude/skills/` | no |
| `frontend-design`, `ponytail` | Claude Code plugins | no |
| `canvas-design`, `theme-factory` | Claude account skills | no |

## Using Antigravity or another agent midway

- Antigravity reads `AGENTS.md` and `.agents/skills/` while walking from the current folder up to the repo root, and
  global skills from `~/.gemini/config/` (from its own built-in `agy-customizations` guide, checked on version 1.1.12).
- So it gets the installed skills and the repo rules. It does **not** get the machine-only ones above, or Claude's
  memory notes. Anything the next agent must know goes in the repo (for design work: `docs/design/README.md`).

## Rejected or deferred

Method: pattern scan of a fresh clone plus a read of the risky files, on 2026-12-08. **Not a line-by-line audit.**
GitHub star counts were checked against the API and are real; popularity is not a safety signal.

| Candidate | Decision | Reason |
|---|---|---|
| `vxcontrol/pentagi` | not now | not a skill: a self-hosted autonomous penetration-testing platform. Its compose file runs as root with the host Docker socket mounted, and it needs a paid model key. If ever used: a separate disposable VM, against a staging copy with fake data, with written owner permission. Never production, never this laptop. Checked at `bfe9bf1`, not audited |
| `expo/skills` | not yet | official, but adds a remote MCP server (`mcp.expo.dev`); examples mostly SDK 55–58 (we are on 54); its `eas-update` skill assumes Expo-hosted updates, and the customer app now self-hosts OTA. Revisit at the SDK upgrade |
| `ui-ux-pro-max` | skip | generators load `~/.claude/.env`; a bundled settings template enables all project MCP servers and allows reading all of `/home`; logo script calls three third-party APIs; our design lives in our own tokens |
| `claude-mem` | no | hooks on nine session events and vendor endpoints (`cmem.ai`); sessions here include customer and money data on a shared account |
| `caveman` | no | hooks, compiled/model binaries and ~750 Go files to shorten replies |
| `taste-skill` | skip | aimed at web landing pages |
| `software-mansion-labs/skills` | skip | clean scan; mostly niche (audio, video, on-device AI). Revisit if animation work grows |
| `ECC`, `mattpocock/skills`, Karpathy skills, `BMAD` | skip, **not audited** | process frameworks; we already have repo rules |
| `unslop`, `agent reach` | unknown | several unrelated projects share these names; need links before any check |
| Graphify | not needed, not audited | CodeGraph is already available if a repo is indexed |
