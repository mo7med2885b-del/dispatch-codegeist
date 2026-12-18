# Dispatch

> **When a technician is out or a machine fails, Dispatch re-plans every maintenance work order in Jira Service Management, explains each move, and applies the plan after you approve.**

![Codegeist 2026](https://img.shields.io/badge/Codegeist-2026-0052CC)
![Forge](https://img.shields.io/badge/Atlassian-Forge-0052CC)
![Jira Service Management](https://img.shields.io/badge/Jira%20Service%20Management-queue%20page-2684FF)
![Rovo](https://img.shields.io/badge/Rovo-agent%20%2B%20actions-6554C0)
![MCP](https://img.shields.io/badge/MCP-rovo%3Amcp-36B37E)
![Teamwork Graph](https://img.shields.io/badge/Teamwork%20Graph-Forge%20Preview-FF991F)

Dispatch is a Forge app for maintenance managers who run their work orders in Jira Service Management (JSM) on Jira Cloud. It adds a **Dispatch** page to every service space's queues. A deterministic planning engine assigns open work orders to certified technicians. A Rovo agent lets you ask "what if" questions in plain language. The same actions are also exposed as tools to any MCP-compatible AI assistant. Built for Codegeist 2026, track **Apps for Specialized Industries**, with the bonus **Best app with Atlassian MCP**.

## Try it

Judges install Dispatch from the Forge install link. No account or service beyond a Jira site is needed.

<!-- TODO: add the Forge install link here before submission. Placeholder: <INSTALL LINK: to be added> -->

1. Install the app on any Jira site that has Jira Service Management.
2. Open a service space, then **Queues**, then **Dispatch**.
3. Click **Load demo maintenance data**.

Loading the demo data creates 20 real tickets in that space. **Setup > Reset Dispatch data** removes the Dispatch data. It leaves the Jira tickets as they are.

## The problem

Maintenance work orders pile up in a queue, but who can take each one depends on certifications, shifts, buildings and deadlines.
When someone calls in sick or a machine breaks, a manager re-plans by hand and has little time to check the SLA clock.
Context that matters is also spread out: repair history in old tickets, and a technician's other work in other Jira spaces.

## What it does

1. **Load or link your data.** Demo data creates the technicians, machines and work orders. Setup links each technician to a real Jira user.
2. **Plan.** The engine assigns every open work order and shows late jobs before and after, every move, and the reason for it.
3. **Ask "what if".** Mark someone out, late or leaving early. Fail a machine. Block a building. Cap a person's jobs. Do it in the UI or in chat with the Rovo agent.
4. **Compare.** Branch scenarios in a tree and compare them side by side.
5. **Approve and execute.** Dispatch reassigns the tickets in Jira, comments the reason on each one, and creates tickets for simulated breakdowns.
6. **Undo.** One click (or one Rovo request) returns the last applied plan to the previous owners.

## How it works

```mermaid
flowchart LR
  M[Manager] --> UI[Dispatch page<br/>Custom UI]
  M --> R[Rovo agent]
  X[MCP client] --> MCP[rovo:mcp tools]
  R --> A[Rovo actions]
  MCP --> A
  UI --> E[Deterministic engine]
  A --> E
  E --> S[Service layer<br/>Forge functions]
  S --> J[Jira and JSM REST<br/>as the user]
  S --> K[(Forge KVS)]
  S --> T[Teamwork Graph]
```

| Task | Where it runs | Why |
|---|---|---|
| Show the plan and re-plan on every click | Browser, in the Custom UI (engine files are copied in at build) | Instant results, no round trip |
| Plan for Rovo, MCP and Execute | Forge functions, same engine files | The UI and the agent always agree |
| Turn plain language into engine inputs, explain results | Rovo agent | The AI translates and explains. It never decides assignments. |
| Read and write tickets, comments, assignees | Forge functions, Jira REST called as the user | Jira's own permissions apply |
| Keep the dataset and scenario tree | Forge KVS | Per service space, no outside database |
| Add work in other spaces and team membership to each person's day | Forge function, Teamwork Graph | The plan reflects the whole organisation |

The engine is plain code with no AI. It never breaks four hard rules: the technician is available, is certified for the machine type, is not blocked from the building, and stays under any job cap. Within those rules it prefers, in order: no critical job late, no job late, fewer unassigned jobs, less overtime, people with proven experience on the machine, fewer moved jobs, then balanced workload. The same input always gives the same plan.

## How the sponsor tech is used

| Technology | How Dispatch uses it |
|---|---|
| **Forge** | Hosts everything: Custom UI resource, backend functions, `nodejs24.x` runtime. |
| **Jira Service Management** | `jiraServiceManagement:queuePage` module adds the Dispatch page to each service space. Live JSM SLA breach times can replace the demo due times (Setup > SLA due times). |
| **Jira REST** | Creates work orders, assigns them, adds comments, searches status with JQL, lists assignable users and reads the user's timezone. All calls use `asUser()`. |
| **Rovo agent + actions** | Agent `Dispatch` with five actions: overview, simulate, explain, execute, undo. Execute and undo run only after you confirm. |
| **`rovo:mcp`** | The same five actions are published as MCP tools, so any MCP-compatible assistant can plan and apply. |
| **Teamwork Graph** | Queries each linked technician's open work items across all spaces and their teams. Each open outside item adds 0.5 hours to that person's day, up to 3 hours. |
| **Forge KVS** | Stores the dataset, the scenario tree, the last execution (for undo) and the active space. |

## Features

- Re-plans all open work orders in one pass, with a reason for every assignment and the next-best alternatives.
- What-if rules: technician out, arrives late, leaves early, cannot go to a building, job cap, machine fails.
- Scenario tree: up to 2 levels deep and 3 branches per scenario, with a compare table.
- Repair history scores per technician and machine. Tickets resolved in Jira are added to the history.
- Apply with a confirmation step. Undo the last applied plan.
- Setup tab: link technicians to Jira users, edit certifications, home building and shift length, set machine criticality and building, choose the SLA source, reset.
- Rovo agent conversation starters, plus times in plain words such as "11:00", "2pm" or "+2h" in the user's timezone.
- Shows whether Teamwork Graph context is feeding the plan.

## Project structure

| Path | What |
|---|---|
| `manifest.yml` | Forge modules: queue page, Rovo agent, `rovo:mcp`, actions, scopes |
| `src/engine/solver.js` | Deterministic planner (greedy start, then local search) |
| `src/engine/rules.js` | What-if rules and validation |
| `src/engine/history.js` | Repair-history scores |
| `src/data/jira.js` | Jira and JSM REST wrappers |
| `src/data/twg.js` | Teamwork Graph queries |
| `src/data/store.js` | Forge KVS access |
| `src/data/seed.js` | Demo dataset generator |
| `src/service.js` | Shared operations: state, scenarios, execute, undo, setup |
| `src/index.js` | Resolver for the UI, and exports of the Rovo/MCP functions |
| `src/actions.js` | Rovo actions and MCP tools |
| `prompts/agent.txt` | Rovo agent instructions |
| `static/app/` | Custom UI (React) |
| `test/engine.test.mjs` | Engine checks |
| `test/time.test.mjs` | Time-parsing checks |

## Run it yourself

**Requirements**

- Node.js (24.x matches the Forge runtime) and npm
- Forge CLI: `npm install -g @forge/cli`, then `forge login`
- An Atlassian Cloud site with Jira Service Management and at least one service space

**Install and deploy**

```bash
npm install --legacy-peer-deps
cd static/app && npm install --legacy-peer-deps && npm run build && cd ../..
forge register          # gives the app your own app id in manifest.yml
forge deploy -e development
forge install -e development -p Jira --site <your-site>.atlassian.net
forge install --upgrade   # after any scope change
```

Then open a service space, then **Queues**, then **Dispatch**, and click **Load demo maintenance data**.

**Config**

- `manifest.yml` holds the scopes and modules. Jira scopes: `read:jira-work`, `write:jira-work`, `read:jira-user`, `read:servicedesk-request`, `storage:app`. Teamwork Graph scopes: `read:graph:issue:jira`, `read:graph:user:atlassian`, `read:graph:team:atlassian`.
- No environment variables or API keys are needed.
- To use Dispatch with MCP, see Limitations.

**Test data**

`src/data/seed.js` builds the demo set. It has 6 technicians, 10 machines in 3 buildings, 20 open work orders and about 4 months of past repairs. It uses a fixed random seed, so every site gets the same story. Technicians map to real site users when available.

**Tests (no Forge or network needed)**

```bash
node test/engine.test.mjs   # determinism, hard rules, partial-day rules
node test/time.test.mjs     # plain-language time parsing in several timezones
```

**Preview the UI locally with fake data**

```bash
cd static/app && npm start
```

On `localhost` the UI uses a built-in mock of the backend with the demo dataset.

## Limitations

- Teamwork Graph access is a **Forge Preview** API. If it is unavailable or a scope is missing, Dispatch plans without that context and the UI says so.
- The MCP tools need a **site admin** to enable them in the Atlassian Rovo MCP server settings.
- The first load takes about 15 seconds.
- Demo technicians are mapped to the first users of your site. Link them to the right people in Setup before you execute a plan on real tickets.
- Outside work from Teamwork Graph is an estimate (0.5 hours per open item, capped at 3 hours), not a measured duration.
- Scenarios go two levels deep, with at most three branches each.

## Next

- Read real durations from time tracking instead of estimates.
- Support shifts that differ per day, and more machine types.
- Notify affected technicians when a plan is applied.
