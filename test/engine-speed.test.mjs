// Speed tests for the engine: the faster solver must give the SAME plans as before,
// stay deterministic, keep every hard rule, and handle a 36-person site quickly.
// Run: node test/engine-speed.test.mjs
import assert from 'node:assert';
import { buildDemoDataset } from './fixtures/seed-factory.js';
import { solve, REPAIR_FROM_JOBS } from '../src/engine/solver.js';
import { makeBigSite, BIG_NOW, someoneOutRules } from './big-site.mjs';
import { NOW, makeDataset, assertHardRules, rng, test, done } from './helpers.mjs';

// Frozen results of the engine (regenerated when the move weight changed from 12 to 50, and again when multi-start was added:
// only 'out-T1' got a cheaper plan, the other 19 plans are the same as with the single start),
// frozen for the demo site at NOW. `plan` = "job>tech@finish!" (! = late), `alt` = the two
// alternatives per job as "tech:extraCost". Alternative costs are rounded numbers: allow +-1.
const FROZEN = {
  'baseline': {"rules":[],"metrics":{"before":{"late":3,"criticalLate":2,"unassigned":0,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":1,"overtimeHours":0}},"plan":"WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T07:57:18.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T09:44:06.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T10:37:30.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T4:55,T6:57|T3:9,T2:7100|T3:55,T5:89|T1:48,T4:54|T6:52,T2:1087|T3:47,T6:52|T3:47,T6:52|T1:50,T3:53|T1:45,T4:55|T4:54,T6:54|T1:45,T4:55|T1:47,T5:100|T4:50,T2:68|T5:95|T4:42|T6:57,T1:69|T1:48,T3:52|T5:161|T6:57,T1:59|T3:53,T5:144"},
  'out-T1': {"rules":[{"type":"techOut","techId":"T1"}],"metrics":{"before":{"late":6,"criticalLate":4,"unassigned":3,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":4,"overtimeHours":0.1}},"plan":"WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T6@2026-11-23T08:09:00.000Z WO-10>T6@2026-11-23T09:15:00.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T10:49:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T12:27:00.000Z WO-13>T3@2026-11-23T07:57:18.000Z WO-15>T6@2026-11-23T14:06:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T09:44:06.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T10:37:30.000Z WO-3>T3@2026-11-23T13:30:00.000Z","alt":"T4:55,T6:1165|T3:105,T2:7100|T5:89,T3:105|T4:54,T6:119|T6:115,T2:1087|T3:27|T3:9|T3:72|T4:51,T2:1062|T4:54,T6:120|T4:51,T2:69|T5:100|T4:46,T2:64|T5:95|T4:42|T6:165|T3:148|T5:161|T6:121|T5:91"},
  'out-T2': {"rules":[{"type":"techOut","techId":"T2"}],"metrics":{"before":{"late":5,"criticalLate":4,"unassigned":5,"moved":0,"overtimeHours":0},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":5,"overtimeHours":0}},"plan":"WO-4>T4@2026-11-23T08:38:24.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T3@2026-11-23T08:14:24.000Z WO-1>T1@2026-11-23T07:21:00.000Z WO-9>T4@2026-11-23T09:42:36.000Z WO-2>T1@2026-11-23T08:53:42.000Z WO-10>T1@2026-11-23T09:55:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T6@2026-11-23T08:43:48.000Z WO-6>T6@2026-11-23T10:21:00.000Z WO-13>T3@2026-11-23T09:41:42.000Z WO-15>T6@2026-11-23T12:00:00.000Z WO-14>T4@2026-11-23T11:06:00.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T11:28:30.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T12:52:48.000Z WO-11>T3@2026-11-23T12:21:54.000Z WO-3>T1@2026-11-23T12:28:30.000Z","alt":"T6:51|T3:60|T5:34|T6:32,T4:72|T6:57|T3:78,T6:78|T6:56,T3:60|T3:53,T1:71|T4:55,T1:60|T4:20|T4:73,T1:78|T1:88,T5:100|T4:70|T5:95|T4:50|T6:85,T1:123|T1:69,T3:102|T5:161|T6:57,T1:80|T3:102,T5:144"},
  'out-T3': {"rules":[{"type":"techOut","techId":"T3"}],"metrics":{"before":{"late":6,"criticalLate":2,"unassigned":3,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":4,"overtimeHours":0.2}},"plan":"WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T1@2026-11-23T10:38:06.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T6@2026-11-23T13:03:00.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T6@2026-11-23T14:09:00.000Z WO-3>T1@2026-11-23T13:41:06.000Z","alt":"T4:55,T6:185|T2:7100|T5:89|T4:54,T1:89|T6:136,T2:1087|T6:158|T6:136|T1:78|T4:49,T1:82|T4:54,T6:120|T4:49,T2:67|T5:54|T4:44,T2:62|T5:95|T4:42|T1:68|T1:117|T5:161|T1:25|T5:143"},
  'out-T4': {"rules":[{"type":"techOut","techId":"T4"}],"metrics":{"before":{"late":6,"criticalLate":3,"unassigned":3,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":6,"overtimeHours":0}},"plan":"WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T2@2026-11-23T10:15:18.000Z WO-8>T5@2026-11-23T07:15:36.000Z WO-1>T1@2026-11-23T07:21:00.000Z WO-9>T2@2026-11-23T11:08:42.000Z WO-2>T1@2026-11-23T08:53:42.000Z WO-10>T1@2026-11-23T09:55:30.000Z WO-17>T5@2026-11-23T08:16:48.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:03:18.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T07:57:18.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T5@2026-11-23T09:54:36.000Z WO-18>T5@2026-11-23T11:36:18.000Z WO-20>T3@2026-11-23T09:44:06.000Z WO-12>T3@2026-11-23T12:08:06.000Z WO-16>T5@2026-11-23T13:51:54.000Z WO-11>T3@2026-11-23T13:31:30.000Z WO-3>T1@2026-11-23T12:28:30.000Z","alt":"T6:57|T5:125,T3:152|T3:60,T2:4001|T6:7,T2:4058|T6:7|T6:52,T3:84|T6:52,T3:65|T1:71,T3:73|T1:60,T2:1060|T6:54|T2:69,T1:78|T1:88,T5:102|T2:65|||T6:57,T1:123|T1:17,T5:64||T6:56,T1:79|T3:149,T5:166"},
  'out-T5': {"rules":[{"type":"techOut","techId":"T5"}],"metrics":{"before":{"late":6,"criticalLate":2,"unassigned":3,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":5,"overtimeHours":0}},"plan":"WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T2@2026-11-23T10:15:18.000Z WO-8>T3@2026-11-23T08:14:24.000Z WO-1>T6@2026-11-23T08:07:12.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T3@2026-11-23T09:12:36.000Z WO-19>T6@2026-11-23T09:42:00.000Z WO-7>T2@2026-11-23T12:09:54.000Z WO-6>T6@2026-11-23T11:19:12.000Z WO-13>T3@2026-11-23T10:39:54.000Z WO-15>T6@2026-11-23T12:58:12.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T4@2026-11-23T10:17:42.000Z WO-20>T3@2026-11-23T12:26:42.000Z WO-12>T1@2026-11-23T10:36:54.000Z WO-16>T4@2026-11-23T12:04:30.000Z WO-11>T3@2026-11-23T13:20:06.000Z WO-3>T1@2026-11-23T13:09:54.000Z","alt":"T4:63,T6:124|T3:145|T2:3952|T4:13,T1:14|T2:44,T6:74|T6:76,T3:117|T6:54,T3:98|T1:45|T2:48,T4:55|T4:54,T6:78|T2:48,T4:55|T1:116|T2:46,T4:50|||T6:124,T1:150|T3:93||T6:79,T1:108|T3:141"},
  'out-T6': {"rules":[{"type":"techOut","techId":"T6"}],"metrics":{"before":{"late":6,"criticalLate":2,"unassigned":3,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":4,"overtimeHours":0}},"plan":"WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T4@2026-11-23T09:07:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T1@2026-11-23T10:24:36.000Z WO-13>T3@2026-11-23T07:57:18.000Z WO-15>T4@2026-11-23T10:45:00.000Z WO-14>T4@2026-11-23T11:38:24.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T09:44:06.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T13:25:12.000Z WO-11>T3@2026-11-23T10:37:30.000Z WO-3>T1@2026-11-23T13:27:36.000Z","alt":"T4:117|T3:9,T2:7100|T3:55,T5:89|T1:80,T4:121|T2:1087|T3:47|T3:47|T3:53,T1:90|T1:4,T2:1011|T4:95|T2:28,T4:50|T5:100,T1:107|T2:18|T5:95|T4:72|T1:141|T3:52,T1:108|T5:161|T1:99|T3:52,T5:143"},
  'down-M1': {"rules":[{"type":"machineDown","machineId":"M1"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M1>T1@2026-11-23T08:42:00.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T10:14:42.000Z WO-10>T1@2026-11-23T11:16:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T07:57:18.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T09:44:06.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T10:37:30.000Z WO-3>T1@2026-11-23T13:49:30.000Z","alt":"T6:31,T4:3037|T4:55,T6:57|T3:9,T2:7100|T3:55,T5:89|T4:54,T6:55|T6:52,T2:1087|T3:47,T6:52|T3:47,T6:52|T3:53,T1:125|T4:55,T1:114|T4:54,T6:54|T4:55,T2:73|T5:100,T1:142|T4:50,T2:68|T5:95|T4:42|T6:57,T1:177|T3:52,T1:123|T5:161|T6:57,T1:134|T3:53,T5:144"},
  'down-M2': {"rules":[{"type":"machineDown","machineId":"M2"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M2>T6@2026-11-23T09:14:24.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T10:19:12.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T11:56:24.000Z WO-13>T3@2026-11-23T07:57:18.000Z WO-15>T6@2026-11-23T13:35:24.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T09:44:06.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T10:37:30.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T4:5,T1:27|T4:55,T6:4178|T3:9,T2:7100|T3:55,T5:89|T1:48,T4:54|T6:119,T2:1087|T3:47,T6:142|T3:47,T6:120|T1:50,T3:53|T1:45,T4:55|T4:54,T6:103|T1:45,T4:55|T1:47,T5:100|T4:50,T2:68|T5:95|T4:42|T1:69,T6:148|T1:48,T3:52|T5:161|T1:59,T6:104|T3:53,T5:144"},
  'down-M3': {"rules":[{"type":"machineDown","machineId":"M3"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M3>T3@2026-11-23T08:47:24.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T10:44:42.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T12:31:30.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T13:24:54.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T1:12,T6:32|T4:55,T6:57|T3:3116,T2:7100|T5:89,T3:102|T1:48,T4:54|T6:52,T2:1087|T6:52,T3:79|T6:52,T3:61|T1:50,T3:69|T1:45,T4:55|T4:54,T6:54|T1:45,T4:55|T1:47,T5:100|T4:50,T2:68|T5:95|T4:42|T6:57,T1:69|T1:48,T3:144|T5:161|T6:57,T1:59|T3:144,T5:144"},
  'down-M4': {"rules":[{"type":"machineDown","machineId":"M4"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M4>T3@2026-11-23T09:10:12.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T10:37:30.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T12:24:18.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T13:17:42.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T6:34,T1:61|T4:55,T6:57|T3:3109,T2:7100|T5:89,T3:97|T1:48,T4:54|T6:52,T2:1087|T6:52,T3:115|T6:52,T3:97|T1:50,T3:64|T1:45,T4:55|T4:54,T6:54|T1:45,T4:55|T1:47,T5:100|T4:50,T2:68|T5:95|T4:42|T6:57,T1:69|T1:48,T3:139|T5:161|T6:57,T1:59|T3:140,T5:144"},
  'down-M5': {"rules":[{"type":"machineDown","machineId":"M5"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M5>T4@2026-11-23T09:42:36.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T10:46:48.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T07:57:18.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T12:10:12.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T09:44:06.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T13:57:00.000Z WO-11>T3@2026-11-23T10:37:30.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T6:29,T2:7161|T6:57,T4:3145|T3:9,T2:7100|T3:55,T5:89|T1:48,T6:55|T6:53,T2:1088|T3:47,T6:52|T3:47,T6:52|T1:50,T3:53|T1:45,T4:95|T6:54,T4:117|T1:45,T2:73|T1:47,T5:100|T2:68,T4:113|T5:95|T4:93|T6:57,T1:69|T1:48,T3:52|T5:161|T6:57,T1:59|T3:53,T5:144"},
  'down-M6': {"rules":[{"type":"machineDown","machineId":"M6"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M6>T6@2026-11-23T09:18:00.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T10:22:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T12:00:00.000Z WO-13>T3@2026-11-23T07:57:18.000Z WO-15>T6@2026-11-23T13:39:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T09:44:06.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T10:37:30.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T4:0,T2:10279|T4:55,T6:4183|T3:9,T2:7100|T3:55,T5:89|T1:48,T4:54|T6:122,T2:1087|T3:47,T6:144|T3:47,T6:122|T1:50,T3:53|T1:45,T4:55|T4:54,T6:106|T1:45,T4:55|T1:47,T5:100|T4:50,T2:68|T5:95|T4:42|T1:69,T6:151|T1:48,T3:52|T5:161|T1:59,T6:107|T3:53,T5:144"},
  'down-M7': {"rules":[{"type":"machineDown","machineId":"M7"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M7>T3@2026-11-23T08:51:00.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T10:48:18.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T12:35:06.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T13:28:30.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T1:5,T5:3165|T4:55,T6:57|T3:3119,T2:7100|T5:89,T3:104|T1:48,T4:54|T6:52,T2:1087|T6:52,T3:82|T6:52,T3:63|T1:50,T3:71|T1:45,T4:55|T4:54,T6:54|T1:45,T4:55|T1:47,T5:100|T4:50,T2:68|T5:95|T4:42|T6:57,T1:69|T1:48,T3:147|T5:161|T6:57,T1:59|T5:144,T3:147"},
  'down-M8': {"rules":[{"type":"machineDown","machineId":"M8"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M8>T3@2026-11-23T09:24:36.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T10:51:54.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T12:38:42.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T13:32:06.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T1:47,T5:112|T4:55,T6:57|T3:3123,T2:7100|T5:89,T3:106|T1:48,T4:54|T6:52,T2:1087|T6:52,T3:125|T6:52,T3:106|T1:50,T3:74|T1:45,T4:55|T4:54,T6:54|T1:45,T4:55|T1:47,T5:100|T4:50,T2:68|T5:95|T4:42|T6:57,T1:69|T1:48,T3:149|T5:161|T6:57,T1:59|T5:144,T3:149"},
  'down-M9': {"rules":[{"type":"machineDown","machineId":"M9"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M9>T3@2026-11-23T08:49:12.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T07:34:12.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T10:16:30.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T08:57:36.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T12:03:18.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T10:44:24.000Z WO-11>T3@2026-11-23T12:56:42.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T5:50,T2:4096|T4:55,T6:57|T3:3088,T2:7100|T3:83,T5:89|T1:48,T4:54|T6:52,T2:1087|T6:52,T3:101|T6:52,T3:83|T1:50,T3:53|T1:45,T4:55|T4:54,T6:54|T1:45,T4:55|T1:47,T5:100|T4:50,T2:68|T5:95|T4:42|T6:57,T1:69|T1:48,T3:125|T5:161|T6:57,T1:59|T3:126,T5:144"},
  'down-M10': {"rules":[{"type":"machineDown","machineId":"M10"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":1,"moved":0,"overtimeHours":1.6},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":2,"overtimeHours":0}},"plan":"NEW-M10>T4@2026-11-23T08:40:12.000Z WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T2@2026-11-23T09:15:54.000Z WO-1>T2@2026-11-23T11:14:06.000Z WO-9>T4@2026-11-23T10:14:24.000Z WO-2>T1@2026-11-23T07:32:42.000Z WO-10>T1@2026-11-23T08:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T2@2026-11-23T13:08:42.000Z WO-6>T6@2026-11-23T08:42:00.000Z WO-13>T3@2026-11-23T07:57:18.000Z WO-15>T6@2026-11-23T10:21:00.000Z WO-14>T4@2026-11-23T11:37:48.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T09:44:06.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T13:24:36.000Z WO-11>T3@2026-11-23T10:37:30.000Z WO-3>T1@2026-11-23T11:07:30.000Z","alt":"T5:4197|T6:57,T4:117|T3:9,T2:7100|T3:55,T5:89|T1:48,T6:55|T6:52,T2:1087|T3:47,T6:52|T3:47,T6:52|T1:50,T3:53|T1:45,T4:74|T6:54,T4:95|T1:45,T2:73|T1:47,T5:100|T2:68,T4:91|T5:95|T4:72|T6:57,T1:69|T1:48,T3:52|T5:161|T6:57,T1:59|T3:53,T5:144"},
  'out-T2-down-M3': {"rules":[{"type":"techOut","techId":"T2"},{"type":"machineDown","machineId":"M3"}],"metrics":{"before":{"late":6,"criticalLate":5,"unassigned":6,"moved":0,"overtimeHours":0},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":6,"overtimeHours":1.1}},"plan":"NEW-M3>T3@2026-11-23T08:47:24.000Z WO-4>T4@2026-11-23T08:38:24.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T5@2026-11-23T09:21:36.000Z WO-1>T1@2026-11-23T07:21:00.000Z WO-9>T4@2026-11-23T09:42:36.000Z WO-2>T1@2026-11-23T08:53:42.000Z WO-10>T1@2026-11-23T09:55:30.000Z WO-17>T5@2026-11-23T10:22:48.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T6@2026-11-23T08:43:48.000Z WO-6>T6@2026-11-23T10:21:00.000Z WO-13>T3@2026-11-23T10:44:42.000Z WO-15>T6@2026-11-23T12:00:00.000Z WO-14>T4@2026-11-23T11:06:00.000Z WO-18>T5@2026-11-23T12:34:30.000Z WO-20>T3@2026-11-23T12:31:30.000Z WO-12>T5@2026-11-23T15:04:30.000Z WO-16>T4@2026-11-23T12:52:48.000Z WO-11>T3@2026-11-23T13:24:54.000Z WO-3>T1@2026-11-23T12:28:30.000Z","alt":"T1:66,T6:98|T6:51|T3:3073|T3:12|T6:32,T4:72|T6:57|T6:78,T3:79|T6:56,T3:61|T3:28,T1:30|T4:55,T1:60|T4:20|T4:73,T1:78|T1:88,T5:108|T4:70|T5:103|T4:7|T6:85,T1:123|T1:26,T3:101|T5:169|T6:57,T1:80|T3:144,T5:151"},
  'partial-day': {"rules":[{"type":"techAvailableFrom","techId":"T1","at":"2026-11-23T09:00:00.000Z"},{"type":"techLeavesAt","techId":"T2","at":"2026-11-23T08:00:00.000Z"}],"metrics":{"before":{"late":4,"criticalLate":3,"unassigned":0,"moved":0,"overtimeHours":7.7},"after":{"late":0,"criticalLate":0,"unassigned":0,"moved":4,"overtimeHours":0.1}},"plan":"WO-4>T2@2026-11-23T07:46:48.000Z WO-5>T5@2026-11-23T08:06:00.000Z WO-8>T3@2026-11-23T08:14:24.000Z WO-1>T4@2026-11-23T08:15:18.000Z WO-9>T4@2026-11-23T09:49:30.000Z WO-2>T1@2026-11-23T10:32:42.000Z WO-10>T1@2026-11-23T11:34:30.000Z WO-17>T5@2026-11-23T09:07:12.000Z WO-19>T6@2026-11-23T07:04:48.000Z WO-7>T6@2026-11-23T08:43:48.000Z WO-6>T6@2026-11-23T10:21:00.000Z WO-13>T3@2026-11-23T09:41:42.000Z WO-15>T6@2026-11-23T12:00:00.000Z WO-14>T4@2026-11-23T11:12:54.000Z WO-18>T5@2026-11-23T11:18:54.000Z WO-20>T3@2026-11-23T11:28:30.000Z WO-12>T5@2026-11-23T13:48:54.000Z WO-16>T4@2026-11-23T12:59:42.000Z WO-11>T3@2026-11-23T12:21:54.000Z WO-3>T1@2026-11-23T14:07:30.000Z","alt":"T6:105,T4:121|T3:60,T2:9019|T5:34,T2:8951|T6:25,T1:48|T6:56,T2:8865|T3:73,T6:73|T6:51,T3:55|T3:53,T1:132|T4:57,T1:121|T4:25,T2:6938|T4:78,T1:139|T5:100,T1:149|T4:75,T2:6728|T5:95|T4:55|T6:85,T1:184|T3:102,T1:130|T5:161|T6:57,T1:141|T3:97,T5:139"},
  'cap-and-avoid': {"rules":[{"type":"techMaxJobs","techId":"T3","max":2},{"type":"techAvoidLocation","techId":"T1","location":"Building A"},{"type":"techOut","techId":"T5"}],"metrics":{"before":{"late":6,"criticalLate":2,"unassigned":3,"moved":0,"overtimeHours":1.6},"after":{"late":2,"criticalLate":0,"unassigned":2,"moved":10,"overtimeHours":0.3}},"plan":"WO-4>T4@2026-11-23T08:38:24.000Z WO-5>T2@2026-11-23T08:28:30.000Z WO-8>T2@2026-11-23T09:57:36.000Z WO-1>T6@2026-11-23T08:07:12.000Z WO-9>T4@2026-11-23T09:42:36.000Z WO-2>T6@2026-11-23T09:46:12.000Z WO-10>T6@2026-11-23T10:52:12.000Z WO-17>T1@2026-11-23T07:32:24.000Z WO-19>T6@2026-11-23T12:27:00.000Z WO-7>T2@2026-11-23T11:52:12.000Z WO-6>T1@2026-11-23T09:22:30.000Z WO-13>T1@2026-11-23T11:26:06.000Z WO-15>T6@2026-11-23T14:06:00.000Z WO-14>T4@2026-11-23T11:06:00.000Z WO-18>T4@2026-11-23T12:26:06.000Z WO-20>T3@2026-11-23T08:16:48.000Z WO-12>null@null! WO-16>T4@2026-11-23T14:12:54.000Z WO-11>T3@2026-11-23T09:10:12.000Z WO-3>null@null!","alt":"T6:1135,T2:3944|T3:100055|T3:100055|T4:107,T2:949|T2:37,T6:1149|T3:99992|T3:99992|T3:100004|T1:40,T2:44|T4:119,T6:1132|T2:3,T6:20|T3:99954|T2:42,T4:111|||T1:58,T6:165|T3:95049||T1:58,T6:121|T3:95049"},
};


const demo = buildDemoDataset([], NOW);
const compact = (r) => r.jobs.map((j) => `${j.id}>${j.toTechId}@${j.finish}${j.late ? '!' : ''}`).join(' ');

test('demo scenarios: same plans, metrics and alternatives as the slow engine', () => {
  for (const [name, f] of Object.entries(FROZEN)) {
    const r = solve(demo, f.rules, NOW);
    assert.strictEqual(compact(r), f.plan, `${name}: plan changed`);
    assert.deepStrictEqual(r.metrics, f.metrics, `${name}: metrics changed`);
    const alts = r.jobs.map((j) => j.alternatives.map((a) => `${a.techId}:${a.extraCost}`));
    const old = f.alt.split('|').map((s) => (s ? s.split(',') : []));
    assert.strictEqual(alts.length, old.length, `${name}: job count`);
    alts.forEach((list, i) => {
      assert.deepStrictEqual(list.map((x) => x.split(':')[0]), old[i].map((x) => x.split(':')[0]), `${name}: alternatives of job ${i} changed`);
      list.forEach((x, k) => assert(Math.abs(Number(x.split(':')[1]) - Number(old[i][k].split(':')[1])) <= 1, `${name}: extraCost of job ${i} changed`));
    });
  }
});

test('stats: honest, deterministic, no clock; 3-argument call still works', () => {
  const a = solve(demo, [{ type: 'techOut', techId: 'T2' }], NOW);
  const b = solve(demo, [{ type: 'techOut', techId: 'T2' }], NOW, {});
  assert.deepStrictEqual(a, b, 'solving twice must give the same result, stats included');
  assert.deepStrictEqual(Object.keys(a.stats).sort(), ['certificate', 'certificateSkipped', 'eligiblePairs', 'goal', 'jobs', 'keepAsIsCost', 'mode', 'options', 'optionsChecked', 'people', 'planCost', 'planCostBalanced', 'rounds', 'starts']);
  assert.strictEqual(a.stats.mode, 'exact');
  assert.strictEqual(a.stats.people, demo.technicians.length);
  assert.strictEqual(a.stats.jobs, a.jobs.length);
  assert(a.stats.optionsChecked > a.stats.jobs, 'at least one option per job');
  assert(a.stats.eligiblePairs > 0 && a.stats.eligiblePairs <= a.stats.people * a.stats.jobs);
  assert(a.stats.rounds >= 1);
  // more people out = fewer eligible pairs
  const c = solve(demo, [{ type: 'techOut', techId: 'T2' }, { type: 'techOut', techId: 'T3' }], NOW);
  assert(c.stats.eligiblePairs < a.stats.eligiblePairs);
  // nothing in the result looks like a time measurement
  assert(!JSON.stringify(a.stats).replace(/least-overtime/g, '').match(/ms|time|elapsed/i)); // (the goal id 'least-overtime' may appear in stats.starts)
});

test('36 people / 120 jobs: hard rules hold, deterministic, fast', () => {
  const ds = makeBigSite(6);
  assert.strictEqual(ds.technicians.length, 36);
  const ids = ds.technicians.map((t) => t.id);
  const rules = [
    { type: 'techOut', techId: ids[1] },
    { type: 'techOut', techId: ids[8] },
    { type: 'techAvailableFrom', techId: ids[3], at: new Date(BIG_NOW + 3 * 3600e3).toISOString() },
    { type: 'techLeavesAt', techId: ids[14], at: new Date(BIG_NOW + 2 * 3600e3).toISOString() },
    { type: 'techMaxJobs', techId: ids[20], max: 2 },
    { type: 'techAvoidLocation', techId: ids[25], location: ds.technicians[25].location },
    { type: 'machineDown', machineId: ds.machines[4].id },
    { type: 'machineDown', machineId: ds.machines[40].id },
  ];
  const t0 = performance.now();
  const res = solve(ds, rules, BIG_NOW);
  const ms = Math.round(performance.now() - t0);
  console.log(`      36 people / ${res.jobs.length} jobs: ${ms} ms, ${res.stats.optionsChecked} options, mode ${res.stats.mode}`);
  assertHardRules(ds, rules, res, BIG_NOW);
  assert.strictEqual(res.stats.mode, 'exact');
  assert(res.stats.optionsChecked > 0);
  assert(res.metrics.after.late <= res.metrics.before.late);
  assert(ms < 1500, `took ${ms} ms`);
  const again = solve(ds, rules, BIG_NOW);
  assert.deepStrictEqual(again, res, 'not deterministic');
  assert.strictEqual(again.stats.optionsChecked, res.stats.optionsChecked, 'optionsChecked not stable');
});

test('repair mode: hard rules hold in 120 random seeded scenarios', () => {
  for (let seed = 1; seed <= 120; seed++) {
    const r = rng(seed * 104729);
    const ds = makeDataset({ seed, techs: 2 + Math.floor(r() * 10), machines: 4 + Math.floor(r() * 10), jobs: Math.floor(r() * 40), history: Math.floor(r() * 80) });
    const rules = [];
    const pick = (xs) => xs[Math.floor(r() * xs.length)];
    for (let i = 0, n = Math.floor(r() * 6); i < n; i++) {
      const techId = pick(ds.technicians).id;
      switch (Math.floor(r() * 4)) {
        case 0: rules.push({ type: 'techOut', techId }); break;
        case 1: rules.push({ type: 'techMaxJobs', techId, max: Math.floor(r() * 4) }); break;
        case 2: rules.push({ type: 'techLeavesAt', techId, at: new Date(NOW + (1 + r() * 8) * 3600e3).toISOString() }); break;
        default: rules.push({ type: 'machineDown', machineId: pick(ds.machines).id });
      }
    }
    try {
      const res = solve(ds, rules, NOW, { mode: 'repair' });
      assert.strictEqual(res.stats.mode, 'repair');
      assertHardRules(ds, rules, res);
      assert.deepStrictEqual(solve(ds, rules, NOW, { mode: 'repair' }), res, 'not deterministic');
    } catch (e) {
      e.message = `seed ${seed}: ${e.message}\nrules: ${JSON.stringify(rules)}`;
      throw e;
    }
  }
});

test('auto mode switches to repair for big problems; forced modes are honoured', () => {
  const small = makeBigSite(2);
  assert.strictEqual(solve(small, [], BIG_NOW).stats.mode, 'exact');
  assert.strictEqual(solve(small, [], BIG_NOW, { mode: 'repair' }).stats.mode, 'repair');
  assert.strictEqual(solve(small, [], BIG_NOW, { mode: 'auto' }).stats.mode, 'exact');
  assert.strictEqual(solve(small, [], BIG_NOW, { mode: 'nonsense' }).stats.mode, 'exact');
  const k = Math.ceil(REPAIR_FROM_JOBS / 20);
  const big = makeBigSite(k);
  const rules = someoneOutRules(big);
  const res = solve(big, rules, BIG_NOW);
  assert.strictEqual(res.stats.mode, 'repair');
  assertHardRules(big, rules, res, BIG_NOW);
  assert.strictEqual(res.metrics.after.late, 0);
  assert.strictEqual(res.metrics.after.unassigned, 0);
});

test('repair mode keeps quality close to the exact search on a mid-size site', () => {
  const ds = makeDataset({ seed: 7, techs: 100, machines: 100, jobs: 340, history: 800 });
  ds.workOrders.forEach((w) => { w.status = 'open'; });
  const rules = ds.technicians.filter((_, i) => i % 10 === 1).map((t) => ({ type: 'techOut', techId: t.id }));
  const exact = solve(ds, rules, NOW, { mode: 'exact' });
  const repair = solve(ds, rules, NOW, { mode: 'repair' });
  console.log(`      plan cost exact ${exact.stats.planCost} / repair ${repair.stats.planCost}; late ${exact.metrics.after.late} / ${repair.metrics.after.late}; options ${exact.stats.optionsChecked} / ${repair.stats.optionsChecked}`);
  assertHardRules(ds, rules, repair);
  assert(repair.stats.optionsChecked < exact.stats.optionsChecked, 'repair should check fewer options');
  assert(repair.metrics.after.unassigned <= exact.metrics.after.unassigned);
  assert(repair.metrics.after.criticalLate <= exact.metrics.after.criticalLate + 1);
  assert(repair.metrics.after.late <= exact.metrics.after.late + 3);
  assert(repair.stats.planCost <= exact.stats.planCost + 0.15 * Math.abs(exact.stats.planCost), 'repair plan is much worse than exact');
});

done('engine speed tests');
