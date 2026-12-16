import { DatabaseSync } from 'node:sqlite';
import { Checkpoint, Experiment, IndependentArbiter, ShiftEvent, stages, type Stage } from './contracts.js';

/** One immutable experiment per shift. Omega owns scheduling; this is the evidence ledger. */
export class Ledger {
  private readonly db: DatabaseSync;
  constructor(path: string, readonly experiment: Experiment) {
    Experiment.parse(experiment);
    this.db = new DatabaseSync(path);
    try {
      this.db.exec(`
        PRAGMA busy_timeout=5000;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS experiments (
          id TEXT PRIMARY KEY, shift TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL,
          strategy TEXT NOT NULL, checkpoint TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS events (
          experiment TEXT REFERENCES experiments(id), stage TEXT, kind TEXT, at TEXT, output TEXT,
          PRIMARY KEY(experiment,stage,kind)
        );
        CREATE VIEW IF NOT EXISTS strategy_stats AS
          SELECT strategy, count(*) trials,
            sum(json_type(checkpoint,'$.decision.verification.defect')='object') defects,
            sum(json_extract(checkpoint,'$.decision.disposition')='accepted') accepted
          FROM experiments WHERE json_type(checkpoint,'$.decision')='object' GROUP BY strategy;
      `);
      const initial: Checkpoint = { experiment, completed: [], pending: [...stages], decision: null };
      const { experimentId, shiftId, fingerprint, strategy } = experiment;
      this.db.prepare('INSERT OR IGNORE INTO experiments VALUES(?,?,?,?,?)')
        .run(experimentId, shiftId, fingerprint, strategy, JSON.stringify(initial));
      const match = this.db.prepare('SELECT 1 FROM experiments WHERE id=? AND shift=? AND fingerprint=? AND strategy=?')
        .get(experimentId, shiftId, fingerprint, strategy);
      if (!match) throw new Error('Shift already bound to another target or strategy');
    } catch (error) {
      this.close();
      throw error;
    }
  }

  checkpoint(): Checkpoint {
    const row = this.db.prepare('SELECT checkpoint FROM experiments WHERE id=?').get(this.experiment.experimentId);
    return Checkpoint.parse(JSON.parse(String(row?.checkpoint)));
  }

  output(stage: Stage): unknown {
    const row = this.db.prepare("SELECT output FROM events WHERE experiment=? AND stage=? AND kind='completed'")
      .get(this.experiment.experimentId, stage);
    return row ? JSON.parse(String(row.output)) : undefined;
  }

  private event(stage: Stage, kind: ShiftEvent['kind'], output: unknown) {
    const event = ShiftEvent.parse({ experimentId: this.experiment.experimentId, stage, kind, at: new Date().toISOString() });
    return this.db.prepare('INSERT OR IGNORE INTO events VALUES(?,?,?,?,?)')
      .run(event.experimentId, stage, kind, event.at, JSON.stringify(output)).changes === 1;
  }

  // Autocommit before spawning. A conflict means we cannot prove it is safe to submit again.
  claim(stage: 'discover' | 'repair') {
    return this.event(stage, 'dispatch', null);
  }

  complete(stage: Stage, output: unknown) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const checkpoint = this.checkpoint();
      if (checkpoint.pending.shift() !== stage || !this.event(stage, 'completed', output)) {
        throw new Error('Out-of-order or duplicate completion');
      }
      checkpoint.completed.push(stage);
      if (stage === 'decide') checkpoint.decision = IndependentArbiter.parse(output);
      this.db.prepare('UPDATE experiments SET checkpoint=? WHERE id=?')
        .run(JSON.stringify(Checkpoint.parse(checkpoint)), this.experiment.experimentId);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  stats() {
    return this.db.prepare('SELECT * FROM strategy_stats WHERE strategy=?').get(this.experiment.strategy);
  }

  close() { this.db.close(); }
}
