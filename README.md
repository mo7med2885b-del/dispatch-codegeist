<p align="center"><img src="assets/logo.png" alt="Dispatch" width="360"></p>

# Dispatch

> **When a technician is out or a machine fails, Dispatch re-plans every maintenance work order in Jira Service Management, explains each move, and applies the plan after you approve.**

![Codegeist 2026](https://img.shields.io/badge/Codegeist-2026-0052CC)
![Forge](https://img.shields.io/badge/Atlassian-Forge-0052CC)
![Jira Service Management](https://img.shields.io/badge/Jira%20Service%20Management-queue%20page-2684FF)
![Rovo](https://img.shields.io/badge/Rovo-agent%20%2B%20actions-6554C0)
![MCP](https://img.shields.io/badge/MCP-rovo%3Amcp-36B37E)
![Teamwork Graph](https://img.shields.io/badge/Teamwork%20Graph-Forge%20Preview-FF991F)

Dispatch is a Forge app for maintenance managers who run work orders in Jira Service Management (JSM). It adds a **Dispatch** page to every service space's queues. It is a decision layer for JSM: Teamwork Graph context goes in, a deterministic engine (same input, same plan) assigns open work orders to certified technicians under hard rules, Rovo and any MCP-compatible assistant can ask for plans and explain them, a person approves, and Jira moves. Built for Codegeist 2026, track **Apps for Specialized Industries**, with the bonus **Best app with Atlassian MCP**.
## Try it

Install Dispatch on any Jira site with Jira Service Management: [install link](https://developer.atlassian.com/console/install/50d856b8-dbc8-43b6-a488-bb3c6e969477?signature=AYABeDtQwLBl%2BIydmJ7pLy6tqkcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBnMRRt1L5QTd7VR04DTM9XgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDE79tCcJSc3zVdrlagIBEIA7MITNc%2BO97RkfAUaKgD6e%2BPNaop0phXm6Py2tJGA7FUels4b046%2BRJHBsWkfFI9VXndZPzIKlNkvXIyMAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHTr%2FoYaDve%2F2ZO7xjVs18WAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM3g25alJT45U2B8uuAgEQgDvc%2FeqzQn2d1pFnqMiscR%2BqiFKHG9mdw4mmjwVDy1A5FEXZVTNNWjDclbqGOwjux3IdWVynbPdOr9vbYQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZjEiuEpvN3KnHMAkj7ciXAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwSx3SFKaKVflLKQV4CARCAO3DXu11ynTOXg%2FUft2%2BYRxSa5%2BObshSsMC7%2BRBJWCy9GLH4bTs%2F9vgWDmRvMqTs01kW0pxDQV%2Bu%2Buqe9AgAAAAAMAAAQAAAAAAAAAAAAAAAAAODo50nqXBCrBoKmqzM7LxL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADItMpj0Xt8X3rEPu0bqCjwGf6aTBofyRXqifFkGu%2B2M6JgodrsIQMOktcrMWgj6hBveXywcaZnTRMrz5eEOS61Ca%2Bw%3D&product=jira). No other account or service is needed.

1. Open a service space, then **Queues**, then **Dispatch**.
2. Click **Load demo maintenance data**. It creates 119 real tickets in that space. **Setup > Reset Dispatch data** removes the Dispatch data and leaves the tickets.
## Demo video

[![Watch the Dispatch demo](https://img.youtube.com/vi/cH9hJ58gUd0/maxresdefault.jpg)](https://www.youtube.com/watch?v=cH9hJ58gUd0)

## Screenshots

Real app screens with demo data.

| Four plans side by side | A reason for every move |
|---|---|
| ![Four plans](assets/screenshots/plans.png) | ![Changes with reasons](assets/screenshots/reasons.png) |
| **Stress test** | **Rovo agent** |
| ![Stress test](assets/screenshots/stress-test.png) | ![Rovo agent answer](assets/screenshots/rovo.png) |

## The problem

Who can take a work order depends on certifications, shifts, sites and deadlines. When someone is out or a machine breaks, a manager re-plans by hand with little time to watch the SLA clock. Useful context is also scattered: repair history in old tickets, and a technician's other work in other spaces.

## What it does

1. **Load or link your data.** Demo data creates technicians, machines and work orders. Setup links each technician to a Jira user.
2. **Plan.** The engine assigns every open work order and shows late jobs before and after, each move and its reason. Four plans (balanced, fewest changes, least overtime, best match) are shown side by side with the options checked, and one is recommended.
3. **Ask "what if".** Mark someone out, late or leaving early, fail a machine, block a site, cap a person's jobs, in the UI or in chat with the Rovo agent.
4. **Compare.** Branch scenarios in a tree and compare them.
5. **Approve and execute.** Dispatch reassigns tickets, comments the reason on each (see "Evidence on every ticket") and creates tickets for simulated breakdowns. A technician without a linked Jira user gets a comment only.
6. **Undo.** One click (or one Rovo request) returns the last plan to the previous owners.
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

### How Dispatch decides

The engine is plain code with no AI.

- **Hard rules, never broken:** the technician is available, certified for the machine type, not blocked from the site, and under any job cap. A job nobody may take stays unassigned and is flagged.
- **Goals:** balanced (default) puts late critical jobs first, then late jobs, unassigned jobs, overtime, experience on the machine, fewer moves and an even workload. **Fewest changes**, **Least overtime** and **Best match** weigh the last items more. Lateness counts the same under every goal, so on-time always comes first.
- **Several starts:** the engine plans from scratch and from today's owners, then improves each plan with moves and swaps. Plans found for one goal are also tried under the other goals' weights, so each goal gets the cheapest plan found.
- **Options checked:** one option is one candidate change the engine priced: a job on a technician, a move, a swap, or a "what if this other technician did it" for the "why not them" lines. The engine counts them. It does not estimate.
- **Verification:** on sites up to 20,000 (people times open jobs), which includes the demo company, the engine re-checks the final plan: no single move and no swap of two jobs makes it better. Bigger sites skip this and say so.
- **Not claimed:** it does not prove that no better plan exists. It reports the best plan it found. The AI never changes the rules or the result, and a person approves before anything is written to Jira.

### Evidence on every ticket

Every comment Dispatch writes ends with one line holding the real numbers of that plan:

`	ext
Plan chosen from 61,105 options checked (goal: Balanced). Verified: no single move or swap makes it better.
`

The "Verified" sentence is left out when the check was not run. The numbers are also stored with the last execution (goal, optionsChecked, certificate) and shown in the UI and in Rovo.
## How the sponsor tech is used

| Technology | How Dispatch uses it |
|---|---|
| **Forge** | Hosts everything: Custom UI resource, backend functions, `nodejs24.x` runtime. |
| **Jira Service Management** | `jiraServiceManagement:queuePage` module adds the Dispatch page to each service space. Live JSM SLA breach times can replace the demo due times (Setup > SLA due times). |
| **Jira REST** | Creates work orders, assigns them, adds comments, searches status with JQL, lists assignable users and reads the user's timezone. All calls use `asUser()`. |
| **Rovo agent + actions** | Agent `Dispatch` with six actions: overview, simulate, explain, execute, undo, stress test. The agent offers the goal choices, recommends one, reports the options checked and the verification, and asks for approval before Execute or Undo. |
| **`rovo:mcp` and `app.rovo`** | The same six actions are published as MCP tools (`dispatch-overview`, `dispatch-simulate`, `dispatch-explain`, `dispatch-execute`, `dispatch-undo`, `dispatch-stress-test`), so any MCP-compatible assistant can plan, stress test and apply. `app.rovo` (tag, description, keywords) in `manifest.yml` helps people and agents find them. |
| **Teamwork Graph** | Queries each linked technician's open work items across all spaces and their teams. Each open outside item adds 0.5 hours to that person's day, up to 3 hours. |
| **Forge KVS** | Stores the dataset, the scenario tree, the last execution (for undo) and the active space. |

### What Rovo and MCP get back

| Tool | Extra output |
|---|---|
| dispatch-overview | goals and defaultGoal |
| dispatch-simulate (optional goal) | evidence (optionsChecked, erified, goal) and choices, one per goal: label, short, late, criticalLate, moved, overtimeHours, sameAsOther, ecommended |
| dispatch-explain (optional goal) | unnerUp (second-best technician and the cost difference) and evidence |
| dispatch-execute (optional goal) | goal, goalLabel, optionsChecked, certificate. An unknown goal is refused before anything is written. |

Outputs stay short: one summary line plus compact fields. The agent presents two to four choices in simple words, recommends the one marked ecommended, states the options checked and the verification, asks for approval before Execute, and never calls a plan optimal.
## Features

- Re-plans all open work orders in one pass, with a reason for every assignment and the next-best alternatives.
- Four goals compared side by side. The goal you choose is the plan that is applied.
- Evidence (options checked, verification) in the UI, in Rovo and MCP answers, and on every ticket comment.
- What-if rules: technician out, late, leaves early, cannot go to a site, job cap, machine fails. Scenario tree up to 2 levels and 3 branches each, with a compare table.
- Repair-history scores per technician and machine. Tickets resolved in Jira are added to the history.
- Confirmation before apply, and Undo.
- Setup tab: link technicians to Jira users, edit certifications, home site and shift, set machine criticality, choose the SLA source, reset.
- Times in plain words ("11:00", "2pm", "+2h") in the user's timezone.
- Stable re-plans: solving again right after a plan is executed moves 0 jobs (	est/stable-replan.test.mjs).

## Stress test and speed

The **stress test** (What-if tab) asks "what if this person is out all day?" for every technician and "what if this machine fails now?" for every machine. The engine answers each in the browser and rates it safe, watch or danger. It lists the danger cases and the single points of failure (a certification too few people hold).

The same test is the Rovo action and MCP tool **dispatch-stress-test**. Input: optional space, and optional ddToTree, which adds the worst cases as what-if branches under Today (never over the 3-branch limit, never twice, nothing deleted). Output: scenarios, optionsChecked, safe, watch, danger, the 3 worst failures, singlePointsOfFailure (skills held by one or two people, with names) and 	ree.

On the demo company it simulates 78 failures in about 3 seconds on the server (4,594,255 options checked in one run). 34 of the 36 "one technician out" days end with no late job. The two exceptions are the two controls engineers, the only people certified for controls (	est/seed-demo.test.mjs).

Real numbers from 
ode test/perf.mjs --big (Node 26, one Windows laptop, fastest of four runs; times vary by machine, option counts do not). Each run includes the explanation for every job.

| People | Open jobs | Time | Options checked | Search | Verified | Late jobs before -> after |
|---:|---:|---:|---:|---|---|---|
| 36 | 120 | 57 ms | 61,105 | exact (demo company, hero scenario) | yes | 20 -> 0 |
| 36 | 120 | 51 ms | 85,009 | exact | yes | 23 -> 0 |
| 102 | 340 | 119 ms | 176,280 | exact | no (too big) | 67 -> 0 |
| 300 | 1,000 | 1.4 s | 1,525,690 | exact | no (too big) | 190 -> 0 |
| 1,002 | 3,340 | 4.2 s | 2,053,121 | repair | no (repair mode) | 637 -> 0 |

The first row is the demo company. The others are **generated copies of the small test site** (6 people, 20 jobs per copy, about 5% of people out), not customer data. The UI benchmark button makes renamed copies of the loaded demo company instead.
## Project structure

| Path | What |
|---|---|
| `manifest.yml` | Forge modules: queue page, Rovo agent, `rovo:mcp`, actions, scopes |
| `src/engine/solver.js` | Deterministic planner (several starts, then local search), the goals and the verification |
| `src/engine/decide.js` | Compares the goals side by side and picks the recommended one |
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
| `test/*.test.mjs` | Engine, goals, verification, options count, time, scenarios, demo data, stable re-plans, stress test, speed, service, execute evidence and Rovo action checks |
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

- Teamwork Graph is a **Forge Preview** API. If it is unavailable, Dispatch plans without that context and the UI says so. Its outside work is an estimate (0.5 hours per open item, capped at 3 hours).
- A site admin must enable the MCP tools in the Atlassian Rovo MCP server settings.
- Loading the demo creates 119 tickets in several steps. If it stops, load again: it continues and creates each ticket once.
- Demo technicians take the names of your site's first users. Link them to the right people in Setup before executing on real tickets. Unlinked technicians only get a comment.
- Scenarios go two levels deep, with at most three branches each.
- The engine does not prove that no better plan exists. The "no single move or swap makes it better" check runs only up to 20,000 (people times jobs). Above that, the UI, Rovo and ticket comments say it was skipped.
- From 1,200 open jobs the engine uses a faster repair search. In our tests it found a plan about 7% costlier than exact search on a mid-size generated site. The demo company always uses exact search.
## Next

- Read real durations from time tracking instead of estimates.
- Support shifts that differ per day, and more machine types.
- Notify affected technicians when a plan is applied.
