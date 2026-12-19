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

Loading the demo data creates 119 real tickets in that space. **Setup > Reset Dispatch data** removes the Dispatch data. It leaves the Jira tickets as they are.

## The problem

Maintenance work orders pile up in a queue, but who can take each one depends on certifications, shifts, sites and deadlines.
When someone calls in sick or a machine breaks, a manager re-plans by hand and has little time to check the SLA clock.
Context that matters is also spread out: repair history in old tickets, and a technician's other work in other Jira spaces.

## What it does

1. **Load or link your data.** Demo data creates the technicians, machines and work orders. Setup links each technician to a real Jira user.
2. **Plan.** The engine assigns every open work order and shows late jobs before and after, every move, and the reason for it.
3. **Ask "what if".** Mark someone out, late or leaving early. Fail a machine. Block a site. Cap a person's jobs. Do it in the UI or in chat with the Rovo agent.
4. **Compare.** Branch scenarios in a tree and compare them side by side.
5. **Approve and execute.** Dispatch reassigns the tickets in Jira, comments the reason on each one, and creates tickets for simulated breakdowns. A technician who is not linked to a Jira user gets a comment only: the Jira assignee stays as it was and Dispatch keeps the plan.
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

The engine is plain code with no AI. It never breaks four hard rules: the technician is available, is certified for the machine type, is not blocked from the site, and stays under any job cap. Within those rules it prefers, in order: no critical job late, no job late, fewer unassigned jobs, less overtime, people with proven experience on the machine, fewer moved jobs, then balanced workload. The same input always gives the same plan. The engine searches for a good plan under these rules. It does not prove that no better plan exists.

## How the sponsor tech is used

| Technology | How Dispatch uses it |
|---|---|
| **Forge** | Hosts everything: Custom UI resource, backend functions, `nodejs24.x` runtime. |
| **Jira Service Management** | `jiraServiceManagement:queuePage` module adds the Dispatch page to each service space. Live JSM SLA breach times can replace the demo due times (Setup > SLA due times). |
| **Jira REST** | Creates work orders, assigns them, adds comments, searches status with JQL, lists assignable users and reads the user's timezone. All calls use `asUser()`. |
| **Rovo agent + actions** | Agent `Dispatch` with six actions: overview, simulate, explain, execute, undo, stress test. Execute and undo run only after you confirm. |
| **`rovo:mcp`** | The same six actions are published as MCP tools (`dispatch-overview`, `dispatch-simulate`, `dispatch-explain`, `dispatch-execute`, `dispatch-undo`, `dispatch-stress-test`), so any MCP-compatible assistant can plan, stress test and apply. |
| **Teamwork Graph** | Queries each linked technician's open work items across all spaces and their teams. Each open outside item adds 0.5 hours to that person's day, up to 3 hours. |
| **Forge KVS** | Stores the dataset, the scenario tree, the last execution (for undo) and the active space. |

## Features

- Re-plans all open work orders in one pass, with a reason for every assignment and the next-best alternatives.
- What-if rules: technician out, arrives late, leaves early, cannot go to a site, job cap, machine fails.
- Scenario tree: up to 2 levels deep and 3 branches per scenario, with a compare table.
- Repair history scores per technician and machine. Tickets resolved in Jira are added to the history.
- Apply with a confirmation step. Undo the last applied plan.
- Setup tab: link technicians to Jira users, edit certifications, home site and shift length, set machine criticality and site, choose the SLA source, reset.
- Rovo agent conversation starters, plus times in plain words such as "11:00", "2pm" or "+2h" in the user's timezone.
- Shows whether Teamwork Graph context is feeding the plan.
- Stable re-plans: after a plan is executed, solving again right away moves 0 jobs (checked in 	est/stable-replan.test.mjs).

## Stress test and speed

The **stress test** is in the Dispatch UI (What-if tab). It asks "what if this person is out all day?" for every technician and "what if this machine fails now?" for every machine. The planning engine answers each question in the browser, and each answer is rated safe, watch or danger. The test lists the danger cases and the single points of failure (a certification that too few people hold).

The same test is a Rovo action and MCP tool, **`dispatch-stress-test`** (agent action name: "Stress test the site"). Ask the agent "What would break if any single technician or machine failed?". It runs every one of those failures through the engine on the server and returns a short answer, not one row per failure:

| Part | What it holds |
|---|---|
| Input `space` | Optional service space key. |
| Input `addToTree` | Optional true or false. When true, the worst danger cases (then watch cases) are added as what-if branches under Today, never over the 3-branch limit and never twice. Nothing is deleted. If Today is full, the answer says so. |
| `scenarios`, `optionsChecked` | How many failures were simulated and the real number of options the engine checked. |
| `safe`, `watch`, `danger` | Counts by verdict. |
| `worst` | The 3 worst failures: label, kind, verdict, critical and total late jobs after the best plan, unassigned jobs, jobs moved, up to 2 flags. |
| `singlePointsOfFailure` | Skills that only one or two available people hold, with their names and the number of machines of that type. |
| `tree` | `added` (labels of the branches added) and an optional `note`. |

On the demo company it simulates 78 failures in about a second. The agent only reports what the engine returned. It never changes the rules.

On the demo company, 34 of the 36 "one technician out" days still end with no late job. The two exceptions are the two controls engineers: only they are certified for controls, so when one is out, critical controls jobs stay late. A test checks this (`test/seed-demo.test.mjs`).

How fast is the engine? These are real numbers from `node test/perf.mjs --big` (Node 26, one Windows laptop; times vary by machine). Each run includes the explanation for every job.

| People | Open jobs | Time | Search | Late jobs before -> after |
|---:|---:|---:|---|---|
| 36 | 120 | 20 ms | exact (the demo company, hero scenario) | 20 -> 0 |
| 36 | 120 | 20 ms | exact | 23 -> 0 |
| 102 | 340 | 140 ms | exact | 67 -> 0 |
| 300 | 1,000 | 1.8 s | exact | 190 -> 0 |
| 1,002 | 3,340 | 3.8 s | repair | 637 -> 0 |

The first row is the demo company. The other rows are **generated copies of the small test site** (6 people and 20 jobs per copy, about 5% of the people out), made to measure speed. They are not customer data. The benchmark button in the UI is different: it makes renamed copies of the demo company that is loaded. The engine counts the options it checks (23,990 for the demo company hero scenario) and the app shows that number.

## Project structure

| Path | What |
|---|---|
| `manifest.yml` | Forge modules: queue page, Rovo agent, `rovo:mcp`, actions, scopes |
| `src/engine/solver.js` | Deterministic planner (greedy start, then local search) |
| `src/engine/rules.js` | What-if rules and validation |
| `src/engine/stress.js` | Stress test: every technician out and every machine failing |
| `src/engine/history.js` | Repair-history scores |
| `src/data/jira.js` | Jira and JSM REST wrappers |
| `src/data/twg.js` | Teamwork Graph queries |
| `src/data/store.js` | Forge KVS access |
| `src/data/seed.js` | Demo dataset generator (cooling service company) |
| `src/service.js` | Shared operations: state, scenarios, execute, undo, setup |
| `src/index.js` | Resolver for the UI, and exports of the Rovo/MCP functions |
| `src/actions.js` | Rovo actions and MCP tools |
| `prompts/agent.txt` | Rovo agent instructions |
| `static/app/` | Custom UI (React) |
| `test/*.test.mjs` | Engine, time, scenarios, demo data, stable re-plans, stress test, speed, service and Rovo action checks |
| `test/perf.mjs` | Speed table (`--big` adds 1,000 people) |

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

`src/data/seed.js` builds the demo set. It is a cooling service company with 36 technicians, 42 machines at 12 sites, 119 open work orders and 670 past repairs from about 4 months. It uses a fixed random seed, so every site gets the same story. Technicians take the names of real site users when available (up to 36). The hero scenario is: three technicians are out and a hospital chiller fails.

**Tests (no Forge or network needed)**

```bash
node --test test/            # every *.test.mjs file
node test/engine.test.mjs   # one file: determinism, hard rules, partial-day rules
node test/perf.mjs --big    # speed table (adds 1,000 people)
```

**Preview the UI locally with fake data**

```bash
cd static/app && npm start
```

On `localhost` the UI uses a built-in mock of the backend with the demo dataset.

## Limitations

- Teamwork Graph access is a **Forge Preview** API. If it is unavailable or a scope is missing, Dispatch plans without that context and the UI says so.
- The MCP tools need a **site admin** to enable them in the Atlassian Rovo MCP server settings.
- Loading the demo data creates 119 tickets and runs in several steps. If it stops, load again: it continues and creates each ticket once.
- Demo technicians take the names of the first users of your site. Link them to the right people in Setup before you execute a plan on real tickets. Technicians without a linked Jira user are only commented on: Execute does not change the Jira assignee for them.
- Outside work from Teamwork Graph is an estimate (0.5 hours per open item, capped at 3 hours), not a measured duration.
- Scenarios go two levels deep, with at most three branches each.
- For very large sites (from 1,200 open jobs) the engine switches to a faster repair search. In our tests, repair mode found a plan about 7% costlier than the exact search on a mid-size generated site; exact search is used whenever it is fast enough. The demo company always uses the exact search.
- The larger sizes in the speed table are generated copies of the small test site (6 people, 20 jobs), not customer data. The benchmark button in the UI is different: it makes renamed copies of the demo company that is loaded.

## Next

- Read real durations from time tracking instead of estimates.
- Support shifts that differ per day, and more machine types.
- Notify affected technicians when a plan is applied.
