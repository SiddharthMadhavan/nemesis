import type { Scenario } from '../fixtures/portfolio.js';
import type { Endurance } from './endurance.js';
import { gain } from './demo.js';
import { revisionOf, type Current } from './revalidate.js';
import { classify, family, moduleFor, type Arm, type Allocation, type Receipt } from './teams.js';
import type { TeamRecord, WorkerRecord } from './team-telemetry.js';
import type { Plan, Policy } from './strategy.js';
import { metrics, type Observation } from './telemetry.js';

export type Transfer = { producer:string; revision:string; queued:number; consumers:string[]; closed?:number };
export type Pending = { scenario:string; policy:Policy; trialId:string; plan:Plan; started:number };
export type PipelineView = { capacity:number; pending:Pending[]; transfers:Transfer[] };
export type Result = { scenario:string; id:string; policy:Policy; initial:number; passed:number; trials:number };
export type Lane = Arm & { s:number; scenario:Scenario; revision:string; result:Result; issued:number; blue:number; seen:Set<string> };
export type Job = { record:WorkerRecord; plan:Plan; assignment:Allocation; input:Arm; revision:string;
  workspace:{root:string; revision:string}; receipt?:Receipt };
export type Ticket = { lane:Lane; pending:Pending; red:Job; blue:Job[]; transfer?:Transfer };
export type State = { team:TeamRecord; history:Observation[]; lanes:Lane[]; tickets:Map<string,Ticket>;
  transfers:Transfer[]; review:boolean; ledger:Endurance; live:boolean };
export type Dispatch = { kind:'dispatch'; lane:number; trialId:string; assignment:Allocation; workspace:Job['workspace'];
  revision:string; at:number };
export type Completion = { kind:'finish'; id:string; trialId:string; receipt?:Receipt; finished:number; at:number };
export type Decision = { kind:'decision'; trialId:string; revision:string; refreshed:Record<string,Receipt | null>; at:number; failed?:boolean };
export const count = (checks:boolean[]) => checks.filter(Boolean).length;

export function dispatch(state:State, event:Dispatch) {
  const { lane:index,trialId,workspace,assignment,at,revision } = event;
  const lane = state.lanes[index];
  const { plan,reason,finding } = assignment;
  const ticket = state.tickets.get(trialId);
  if (lane.revision !== revision || !!ticket !== !!finding || (ticket && ticket.lane !== lane)) throw Error('Dispatch revision drift');
  const task = ticket ? {role:'blue',strategy:plan.blue} as const : {role:'red',strategy:plan.red} as const;
  const id = `${trialId}-${ticket ? `b${ticket.blue.length}` : 'r0'}`;
  const record:WorkerRecord = { id,trialId,...task,index:plan.index,module:moduleFor(plan.index),reason,spawned:at,dispatched:at };
  const input:Arm = { policy:lane.policy,files:lane.files,checks:lane.checks,local:[...lane.local] };
  const job = { record,assignment,plan,workspace,input,revision };
  if (ticket) {
    lane.blue++;
    ticket.blue.push(job);
    ticket.transfer!.consumers.push(id);
    state.ledger.consume(lane.policy,ticket.red.record.id,id,revision,at);
  } else {
    lane.issued++;
    const pending = { scenario:lane.scenario.name,policy:lane.policy,plan,trialId,started:at };
    state.tickets.set(trialId,{lane,pending,red:job,blue:[]});
    state.ledger.plan(trialId,lane.policy,pending.scenario,at);
  }
  state.team.workers.push(record);
  state.ledger.wave(lane.policy,[record]);
}

function enqueue(state:State,ticket:Ticket,at:number) {
  const { lane,red } = ticket;
  const { record,revision } = red;
  const keys = [family(red.plan),red.receipt!.proof.finding!.fingerprint].map(key => `${revision}:${key}`);
  const duplicate = keys.some(key => lane.seen.has(key));
  for (const key of keys) lane.seen.add(key);
  if (duplicate) {
    record.outcome = 'duplicate';
    return;
  }
  ticket.transfer = { producer:record.id,revision,queued:at,consumers:[] };
  state.transfers.push(ticket.transfer);
  state.ledger.transfer(lane.policy,record.id,revision,at);
}

export function finish(state:State,event:Completion) {
  const { trialId,id,receipt,finished,at } = event;
  const ticket = state.tickets.get(trialId)!;
  const job = [ticket.red,...ticket.blue].find(j => j.record.id === id)!;
  const {record,input} = job;
  job.receipt = receipt;
  record.finished = finished;
  record.outcome = classify({arm:input,live:state.live},job);
  if (record.outcome === 'review' || record.outcome === 'failed') state.review = true;
  if (record.role === 'red') {
    if (record.outcome === 'reproduced') enqueue(state,ticket,at);
    record.retired = at;
    record.decision = ticket.transfer ? 'credit' : 'no-credit';
  } else if (record.outcome === 'verified') {
    record.gain = count(receipt!.proof.score!.checks)-count(input.checks);
  }
  state.ledger.wave(input.policy,[record]);
}

export function stale(ticket:Ticket) {
  return ticket.blue.filter(job => job.record.outcome === 'verified' && job.revision !== ticket.lane.revision);
}

function choose(ticket:Ticket,decision:Decision,current:Current) {
  return ticket.blue.flatMap(job => {
    if (job.record.outcome !== 'verified') return [];
    const receipt = job.revision === decision.revision ? job.receipt : decision.refreshed[job.record.id];
    const score = receipt?.proof.score;
    if (!receipt || !score || !gain(current.checks,score.checks,job.plan.index)) return [];
    if (revisionOf(receipt.files) !== score.digest) throw Error('Candidate revision drift');
    return [{job,receipt,gain:count(score.checks)-count(current.checks)}];
  }).sort((a,b) => b.gain-a.gain || a.job.record.id.localeCompare(b.job.record.id))[0];
}

// Only this reducer advances a policy's source head. Concurrent decisions are
// compare-and-swap: a changed parent requires another validation, never a merge.
export function decide(state:State,event:Decision) {
  const ticket = state.tickets.get(event.trialId)!;
  const { lane,pending,red,blue,transfer } = ticket;
  if (event.failed) state.review = true;
  if (lane.revision !== event.revision) return;
  const winner = state.review ? undefined : choose(ticket,event,lane);
  const selected = winner?.job ?? blue[0] ?? red;
  const evidence = winner?.receipt ?? selected.receipt;
  const jobs = [red,...blue];
  const proofs = jobs.flatMap(job => job.receipt ? [job.receipt.proof] : []);
  const signals = metrics({ observed:red.receipt?.proof.observed ?? null,verified:evidence?.proof.verified ?? null,
    reproduced:!!transfer,uncertain:state.review,patch:null,score:evidence?.proof.score ?? null,
    redAttempts:proofs.flatMap(p => p.redAttempts),blueAttempts:proofs.flatMap(p => p.blueAttempts) },
    winner ? lane.checks : selected.input.checks,state.live);
  const omega = jobs.reduce((sum,j) => {
    const counts = j.receipt?.omega;
    if (counts) { sum.total += counts.total; sum.replayed += counts.replayed; sum.journaled += counts.journaled; }
    return sum;
  },{total:0,replayed:0,journaled:0});
  const before = count(lane.checks);
  if (winner) {
    lane.files = winner.receipt.files;
    lane.checks = winner.receipt.proof.score!.checks;
    lane.revision = revisionOf(lane.files);
    winner.job.record.gain = winner.gain;
  }
  for (const {record} of blue) {
    record.retired = event.at;
    record.decision = winner?.job.record === record ? 'retain' : 'discard';
  }
  if (transfer) transfer.closed = event.at;
  const row:Observation = { ...selected.plan,...signals,scenario:pending.scenario,trialId:pending.trialId,policy:lane.policy,
    before,after:count(lane.checks),reproduced:!!red.receipt?.proof.reproduced,improved:!!winner,
    elapsedMs:event.at-pending.started,finished:event.at,omega,candidate:evidence?.candidate ?? null,
    snapshot:evidence?.proof.score?.digest ?? null };
  lane.local.push(row);
  lane.result.trials++;
  lane.result.passed = row.after;
  state.history.push(row);
  state.tickets.delete(event.trialId);
  state.ledger.wave(lane.policy,blue.map(j => j.record));
  state.ledger.outcome(row);
}
