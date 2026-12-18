import type { Scenario } from '../fixtures/portfolio.js';
import { allocate, executeAssignment, family, type Allocation } from './teams.js';
import { policies, trialsPerPolicy, type Policy } from './strategy.js';
import { revalidate, revisionOf, type Verification } from './revalidate.js';
import { count, decide, dispatch, finish, stale, type Completion, type Decision, type Dispatch,
  type Job, type Lane, type PipelineView, type State, type Ticket } from './pipeline-state.js';
import type { portfolioCheckpoints } from './portfolio.js';

type Baseline = {kind:'baseline'; s:number; checks:boolean[]; at:number};
type Stop = {kind:'stop'; status:string; at:number};
type Event = Baseline | Stop | Dispatch | Completion | Decision;
type Offer = { lane:Lane; assignment:Allocation; trialId:string };
export type Context = State & {
  id:string; image:string; directory:string; api:Verification; deadline:number; capacity:number; rehearsal:boolean;
  catalogue:string[]; scenarios:Scenario[]; checkpoint:ReturnType<typeof portfolioCheckpoints>;
};

function open(c:Context,{s,checks}:Baseline) {
  const scenario = c.scenarios[s];
  const initial = count(checks);
  c.ledger.baseline(scenario.name,c.catalogue[s],initial);
  const order = [...policies];
  if (s%2) order.reverse();
  for (const policy of order) {
    c.lanes.push({s,scenario,policy,files:scenario.sources,revision:revisionOf(scenario.sources),checks,local:[],
      issued:0,blue:0,seen:new Set(),result:{ scenario:scenario.name,id:c.catalogue[s],policy,initial,passed:initial,trials:0 }});
  }
}

function redOffer(c:Context,lane:Lane,tickets:Ticket[]):Offer | undefined {
  const pending = tickets.filter(t => t.lane === lane);
  const reserved = pending.reduce((n,t) => n+2-t.blue.length,0);
  if (lane.issued >= trialsPerPolicy || lane.blue+reserved+2 > trialsPerPolicy) return;
  const busy = new Set(pending.map(t => family(t.red.plan)));
  const checks = lane.checks.map((ok,index) => {
    const key = family({index,blue:'comparisons',red:index >= 8 && index < 12 ? 'money' : 'boundaries'});
    return ok || busy.has(key) || lane.seen.has(`${lane.revision}:${key}`) ||
      (c.rehearsal && lane.local.some(row => family(row) === key));
  });
  if (checks.every(Boolean)) return;
  const allocation = allocate(c.team,{...lane,checks},c.history,c.live,false).red[0];
  if (allocation) return { lane,assignment:allocation,trialId:`${c.id}-${lane.s}-${lane.policy}-${lane.issued}` };
}

function blueOffer(t:Ticket):Offer {
  const {plan,receipt} = t.red;
  const finding = receipt!.proof.finding!;
  const assignment:Allocation = t.blue.length ? {reason:'compete',finding,
    plan:{...plan,blue:plan.blue === 'rounding' ? 'comparisons' : 'rounding'}} : {plan,reason:'confirmed',finding};
  return {lane:t.lane,trialId:t.pending.trialId,assignment};
}

const incomplete = (job:Job) => job.record.finished === undefined;
const solved = (t:Ticket) => t.lane.checks[t.red.plan.index];
const done = (t:Ticket) => !incomplete(t.red) && !t.blue.some(incomplete) && (!t.transfer || solved(t) || t.blue.length === 2);

// Count only unspent reservations. The durable meter owns actual attempts,
// including exit-75 retries and launches whose response was lost.
function available(c:Context,policy:Policy,running:Job[]) {
  if (!c.live) return Infinity;
  const reserved = running.filter(j => j.input.policy === policy).reduce((n,j) =>
    n+2-c.ledger.claimed(policy,j.record.id,j.record.role),0);
  return c.ledger.maximum/2-c.ledger.spent(policy)-reserved;
}

async function prepare(c:Context,offer:Offer):Promise<Dispatch | undefined> {
  const {lane,trialId,assignment} = offer;
  const {root,revision} = await c.checkpoint(`workspace-${trialId}-${assignment.reason}`,() => {
    const project = c.api.createStore(lane.files,lane.scenario.suite);
    return {root:project.root,revision:project.revision};
  });
  const at = c.api.now();
  if (at >= c.deadline) return;
  return {kind:'dispatch',lane:c.lanes.indexOf(lane),trialId,assignment,workspace:{root,revision},revision:lane.revision,at};
}

function work(c:Context,t:Ticket,job:Job) {
  return c.checkpoint(`worker-${job.record.id}`,async ():Promise<Completion> => {
    let receipt;
    const started = c.api.now();
    if (started < c.deadline) {
      c.ledger.workerStart(job.input.policy,job.record.id,job.revision,started);
      try {
        receipt = await executeAssignment({...c,arm:job.input,scenario:t.lane.scenario},job.assignment,job.record,job.workspace);
      } catch { /* No retry for missing, ambiguous or drifted worker evidence. */ }
      finally { c.ledger.executing.delete(job.record.id); }
    }
    const finished = c.api.now();
    return {kind:'finish',trialId:t.pending.trialId,id:job.record.id,receipt,finished,at:finished};
  });
}

async function refresh(c:Context,t:Ticket):Promise<Decision> {
  const {revision,files,checks,scenario} = t.lane;
  const trialId = t.pending.trialId;
  const refreshed:Decision['refreshed'] = {};
  try {
    for (const job of stale(t)) {
      const id = job.record.id;
      refreshed[id] = await c.checkpoint(`recheck-${id}-${revision}`,() => c.api.now() >= c.deadline ? null :
        revalidate(c.api,c.image,scenario,{files,checks},t.red.receipt!.proof.finding!,job.plan.index,
          {id,base:job.input.files,receipt:job.receipt!}));
    }
    return {kind:'decision',trialId,revision,refreshed,at:c.api.now()};
  } catch { return {kind:'decision',trialId,revision,refreshed:{},failed:true,at:c.api.now()}; }
}

type Flight = Promise<Event>;
async function baseline(c:Context,s:number):Promise<Baseline> {
  return c.checkpoint(`baseline-${s}`,async () => {
    const scenario = c.scenarios[s];
    const score = await c.api.publicChecks(c.image,scenario.sources,undefined,scenario.cases);
    if (score.digest !== revisionOf(scenario.sources) || score.checks.length !== scenario.cases.length) throw Error('Invalid baseline');
    return {kind:'baseline' as const,s,checks:score.checks,at:c.api.now()};
  });
}

function chooseWork(c:Context,tickets:Ticket[],running:Job[],validating:number) {
  const free = { adaptive:available(c,'adaptive',running),fixed:available(c,'fixed',running) };
  const blue = running.filter(j => j.record.role === 'blue').length;
  const queue = tickets.filter(t => t.transfer && !solved(t) && t.blue.length < 2)
    .sort((a,b) => a.blue.length-b.blue.length || a.transfer!.queued-b.transfer!.queued);
  if (blue+validating < c.team.limits.blue) {
    const next = queue.find(t => free[t.lane.policy] >= 2);
    if (next) return { offer:blueOffer(next) };
  }
  const red = running.length-blue;
  const space = tickets.length < c.capacity && red < c.team.limits.red;
  let blocked = queue.some(t => free[t.lane.policy] < 2);
  if (space) {
    // Both controls get the same search space. Reserve at least one repair
    // opportunity for each outstanding discovery before admitting another.
    const lanes = [...c.lanes].sort((a,b) => a.s-b.s || a.issued-b.issued);
    for (const lane of lanes) {
      const offer = redOffer(c,lane,tickets);
      if (!offer) continue;
      const waiting = tickets.filter(t => t.lane.policy === lane.policy && !t.blue.length).length;
      if (free[lane.policy] >= 4+2*waiting) return {offer};
      blocked = true;
    }
  }
  const more = c.lanes.length/2 < c.scenarios.length;
  const canOpen = space && more && Math.min(free.adaptive,free.fixed) >= 4;
  return {canOpen,blocked:blocked || (more && !canOpen)};
}

function flightKey(event:Event) {
  if (event.kind === 'finish') return event.id;
  if (event.kind === 'decision') return event.trialId;
  return 'baseline';
}

class Pump {
  private readonly flights = new Map<string,Flight>();
  constructor(private readonly c:Context) {}
  private start(key:string,task:() => Flight) {
    if (this.flights.has(key)) return;
    const flight = task();
    // A journal error must surface at the coordinator, not as an unhandled
    // rejection while it is preparing another independent workspace.
    void flight.catch(() => {});
    this.flights.set(key,flight);
  }
  async next():Promise<Event> {
    const c = this.c;
    const tickets = [...c.tickets.values()];
    const running:Job[] = [];
    for (const ticket of tickets) {
      for (const job of [ticket.red,...ticket.blue].filter(incomplete)) {
        running.push(job);
        this.start(job.record.id,() => work(c,ticket,job));
      }
    }
    const at = c.api.now();
    const stopping = c.review || at >= c.deadline;
    const busy = running.filter(j => j.record.role === 'blue').length;
    let validating = tickets.filter(t => this.flights.has(t.pending.trialId)).length;
    for (const ticket of tickets.filter(done)) {
      const {trialId} = ticket.pending;
      if (this.flights.has(trialId)) continue;
      if (stopping || !stale(ticket).length || solved(ticket)) {
        return {kind:'decision',trialId,revision:ticket.lane.revision,refreshed:{},at};
      }
      if (busy+validating < c.team.limits.blue) {
        this.start(trialId,() => refresh(c,ticket));
        validating++;
      }
    }
    let blocked = false;
    if (!stopping) {
      const action = chooseWork(c,tickets,running,validating);
      if (action.offer) {
        const launch = await prepare(c,action.offer);
        if (launch) return launch;
      }
      if (action.canOpen) this.start('baseline',() => baseline(c,c.lanes.length/2));
      blocked = !!action.blocked;
    }
    if (this.flights.size) {
      const event = await Promise.race(this.flights.values());
      this.flights.delete(flightKey(event));
      return {...event,at:c.api.now()};
    }
    const end = c.api.now();
    const status = c.review ? 'human-review' : end >= c.deadline ? 'budget' : blocked ? 'attempt-budget' :
      c.rehearsal ? 'rehearsed' : 'exhausted';
    return {kind:'stop',status,at:end};
  }
  async drain() { await Promise.allSettled(this.flights.values()); }
}

export function projection(c:Context):PipelineView {
  return {capacity:c.capacity,pending:[...c.tickets.values()].map(t => t.pending),transfers:c.transfers};
}

// The sequence of durable events *is* the queue. Rebuild its prefix without
// starting any workers. Only the first missing step enters the pump, which
// rejoins any dispatched but unapplied jobs by their own stable Omega keys.
export async function runPipeline(c:Context,publish:(at:number) => void) {
  const pump = new Pump(c);
  try {
    for (let i=0;;i++) {
      let fresh = false;
      const event = await c.checkpoint(`queue-${i}`,() => {
        fresh = true;
        return pump.next();
      });
      switch (event.kind) {
        case 'baseline': open(c,event); break;
        case 'dispatch': dispatch(c,event); break;
        case 'finish': finish(c,event); break;
        case 'decision': decide(c,event); break;
        case 'stop': return event;
      }
      if (fresh) publish(event.at);
    }
  } finally { await pump.drain(); }
}
