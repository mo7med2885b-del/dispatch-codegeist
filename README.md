# Dispatch

A Forge app for Jira Service Management. When a technician is out or a machine fails, Dispatch re-plans every open maintenance work order with a deterministic decision engine, explains every move, and applies the plan in Jira after the manager approves.

**Team context in → a decision out → work moves forward.**

## What it does
- **Plan:** mark who's out, and the engine instantly re-plans all work orders. It shows late jobs before → after, every move with its reason, and the next-best alternatives.
- **Hard rules, every time:** only available, certified technicians; location limits and job caps respected.
- **Repair history:** learns from past repairs who has experience on each machine, and keeps learning as work orders are resolved in Jira.
- **What-if tree:** branch scenarios (someone out, a machine failing, a location limit), compare them, and execute only the one you choose.
- **Rovo agent "Dispatch":** plain-language what-ifs ("Omar is out and Compressor #2 fails"), "why" questions, and execute-on-approval.
- **MCP tools:** the same actions, exposed to any MCP-compatible AI assistant through the Atlassian Rovo MCP server (`rovo:mcp`).

## Structure
| Path | What |
|---|---|
| `src/engine/` | Deterministic solver, repair-history scores, what-if rules (no AI) |
| `src/data/` | Jira/JSM REST calls, Forge storage, demo dataset |
| `src/service.js` | Shared operations: state, scenarios, execute |
| `src/index.js` | Resolver for the UI + action exports |
| `src/actions.js` | Rovo actions / MCP tools |
| `prompts/agent.txt` | Rovo agent instructions |
| `static/app/` | Custom UI (React) |
| `test/engine.test.mjs` | Engine check: `node test/engine.test.mjs` |

## Develop
```bash
npm install --legacy-peer-deps
cd static/app && npm install --legacy-peer-deps && npm run build && cd ../..
forge deploy -e development
forge install --upgrade   # after scope changes
```
Open any Jira Service Management space → **Queues** → **Dispatch**, then click **Load demo maintenance data**.
