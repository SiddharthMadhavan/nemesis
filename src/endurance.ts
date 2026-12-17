import { maximumAttempts } from './portfolio-limits.js';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Policy } from './strategy.js';
import type { WorkerRecord } from './team-telemetry.js';
import type { Observation } from './telemetry.js';
import type { Attempt } from './contracts.js';

// Split the hard limit evenly; unused control allowance never subsidises adaptive work.
export const attemptLimit = z.int().min(2).max(maximumAttempts).multipleOf(2);
export type Meter = { reserve:(ordinal:number) => void; report:(ordinal:number,attempt:Attempt) => void };
export type MeterFactory = (role:'red'|'blue') => Meter;

/** The Omega file and the attempt journal travel together. Only controller-selected
 * scalar fields are recorded, never provider output, probes, source or credentials. */
export class Endurance {
  private readonly db:DatabaseSync;
  constructor(file:string, private readonly id:string, readonly maximum:number,
    private readonly now:() => number, private readonly deadline:number) {
    attemptLimit.parse(maximum);
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS portfolio_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT NOT NULL, at INTEGER NOT NULL,
        kind TEXT NOT NULL, policy TEXT, subject TEXT NOT NULL, detail TEXT NOT NULL,
        UNIQUE(run,kind,subject));
      CREATE INDEX IF NOT EXISTS portfolio_usage ON portfolio_events(run,kind,policy);`);
  }
  close() { this.db.close(); }
  private append(kind:string,subject:string,at:number,detail:object,policy?:Policy) {
    this.db.prepare(`INSERT INTO portfolio_events(run,at,kind,policy,subject,detail) VALUES(?,?,?,?,?,?)
      ON CONFLICT(run,kind,subject) DO NOTHING`).run(this.id,at,kind,policy ?? null,subject,JSON.stringify(detail));
  }
  spent(policy:Policy) {
    const result = this.db.prepare("SELECT count(*) AS n FROM portfolio_events WHERE run=? AND policy=? AND kind='attempt'")
      .get(this.id,policy)!;
    return Number(result.n);
  }
  claimed(policy:Policy,id:string,role:'red'|'blue') {
    const prefix = `${id}:${role}:`;
    return Number(this.db.prepare("SELECT count(*) AS n FROM portfolio_events WHERE run=? AND policy=? AND kind='attempt' AND subject IN (?,?)")
      .get(this.id,policy,prefix+'0',prefix+'1')!.n);
  }
  // Admit a wave only if all slots, including the sole permitted exit-75 retry, fit.
  fits(policy:Policy,slots:number) { return this.spent(policy)+2*slots <= this.maximum/2; }
  worker(policy:Policy,worker:string):MeterFactory {
    return role => {
      const key = (ordinal:number) => `${worker}:${role}:${ordinal}`;
      return {
        reserve:ordinal => {
          const at = this.now();
          if (at >= this.deadline) throw Error('Dispatch deadline expired');
          // One atomic conditional insert before launching the CLI. Even a lost reply consumes its slot.
          const result = this.db.prepare(`INSERT INTO portfolio_events(run,at,kind,policy,subject,detail)
            SELECT ?,?,'attempt',?,?,'{}' WHERE
            (SELECT count(*) FROM portfolio_events WHERE run=? AND kind='attempt' AND policy=?) < ?
            ON CONFLICT(run,kind,subject) DO NOTHING`)
            .run(this.id,at,policy,key(ordinal),this.id,policy,this.maximum/2);
          if (!result.changes) throw Error('Attempt unavailable or already claimed');
        },
        report:(ordinal,{durationMs,modelSteps,error,exit}) => this.append('response',key(ordinal),this.now(),
          {durationMs,modelSteps,error,exit},policy),
      };
    };
  }
  start(at:number,binding:string) { this.append('start',this.id,at,{binding,deadline:this.deadline,maximum:this.maximum}); }
  baseline(name:string,hash:string,passed:number) { this.append('baseline',name,this.now(),{hash,passed}); }
  plan(id:string,policy:Policy,scenario:string,at:number) { this.append('plan',id,at,{scenario},policy); }
  wave(policy:Policy,workers:WorkerRecord[]) {
    for (const w of workers) {
      this.append('spawn',w.id,w.spawned,{module:w.module,strategy:w.strategy,index:w.index},policy);
      if (w.dispatched !== undefined) this.append('dispatch',w.id,w.dispatched,{},policy);
      if (w.finished !== undefined) this.append('finish',w.id,w.finished,{outcome:w.outcome,gain:w.gain},policy);
      if (w.retired !== undefined) this.append('retire',w.id,w.retired,{decision:w.decision,outcome:w.outcome},policy);
    }
  }
  workerStart(policy:Policy,id:string,revision:string,at:number) {
    this.append('worker-start',id,at,{revision},policy);
  }
  transfer(policy:Policy,producer:string,revision:string,queued:number) {
    this.append('queued',producer,queued,{revision},policy);
  }
  consume(policy:Policy,producer:string,consumer:string,revision:string,at:number) {
    this.append('consume',consumer,at,{producer,revision},policy);
  }
  outcome(row:Observation) {
    const { scenario,before,after,improved,reproduced,regressions,review,candidate,snapshot,omega } = row;
    this.append('outcome',row.trialId,row.finished,{scenario,before,after,improved,reproduced,regressions,review,candidate,snapshot,omega},row.policy);
  }
  stop(reason:string,at:number) { this.append('stop',this.id,at,{reason}); }
}
