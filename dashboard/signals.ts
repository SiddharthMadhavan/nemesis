import type { WorkerRecord } from '../src/team-telemetry.js';
import type { View } from './instruments.js';
import type { Row } from './schema.js';

export type Signal = {
  key:string; target:string;
  kind:'spawn'|'dispatch'|'result'|'discovery'|'evaluation'|'retention'|'checkpoint'|'recovery'|'retire';
  reverse:boolean; label:string;
};

type Emit = (at:number, target:string, kind:Signal['kind'], reverse:boolean, label:string) => void;

function continuous(before:View, after:View) {
  if (before.offline || after.offline || before.stale || after.stale || before.seekRevision !== after.seekRevision) return false;
  if (before.run.id !== after.run.id || before.run.started !== after.run.started || before.demo !== after.demo) return false;
  // The live clock can run past the first terminal snapshot while the poll is in flight.
  if (before.run.status === 'running') {
    return after.run.status !== 'running' || after.frame.elapsed >= before.frame.elapsed;
  }
  return after.run.status !== 'running' && before.playing && after.playing && after.frame.elapsed > before.frame.elapsed;
}

function resultSignals(w:WorkerRecord, emit:Emit) {
  if (w.dispatched === undefined || w.finished === undefined || !w.outcome) return;
  const label = `Result · ${w.outcome}`;
  emit(w.finished,w.id,'result',true,label);
  if (w.role === 'blue' && (w.outcome === 'verified' || w.outcome === 'rejected')) {
    emit(w.finished,w.role,'evaluation',true,`Candidate ${w.outcome}`);
  } else {
    emit(w.finished,w.role,'result',true,label);
  }
}

function workerSignals(w:WorkerRecord, prior:WorkerRecord | undefined, emit:Emit) {
  if (!prior) emit(w.spawned,w.id,'spawn',false,'Worker spawned');
  if (w.dispatched !== undefined && prior?.dispatched === undefined) {
    emit(w.dispatched,w.role,'dispatch',false,'Worker dispatched');
    emit(w.dispatched,w.id,'dispatch',false,'Worker dispatched');
  }
  if (prior?.finished === undefined) resultSignals(w,emit);
  if (w.retired !== undefined && prior?.retired === undefined) {
    // A reproduced probe may still be deduplicated before Red awards credit.
    if (w.decision === 'credit') emit(w.retired,'red','discovery',true,'Finding credited');
    if (w.decision === 'retain') emit(w.retired,'blue','retention',true,'Patch retained locally');
    emit(w.retired,w.id,'retire',false,'Worker retired');
  }
}

function trialSignals(row:Row, team:boolean, emit:Emit) {
  // Legacy trials have manager-level evidence only, all reported at trial close.
  if (!team) {
    if (row.reproduced) emit(row.finished,'red','discovery',true,'Defect reproduced');
    if (row.candidate && (row.snapshot || row.suiteFailure)) {
      emit(row.finished,'blue','evaluation',true,row.suiteFailure ? 'Protected suite failed' : 'Candidate scored');
    }
    if (row.improved) emit(row.finished,'blue','retention',true,'Patch retained locally');
  }
  const counts = row.omega;
  if (counts?.journaled) emit(row.finished,'omega','checkpoint',false,`${counts.journaled} journaled`);
  if (counts?.replayed) emit(row.finished,'omega','recovery',false,`${counts.replayed} replayed`);
}

export function signals(before:View, after:View):Signal[] {
  if (!continuous(before,after)) return [];
  const events:{ at:number; signal:Signal }[] = [];
  const record = (id:string):Emit => (at,target,kind,reverse,label) => {
    events.push({ at, signal:{ key:`${id}:${target}:${kind}`, target, kind, reverse, label } });
  };
  const workers = new Map(before.frame.team?.workers.map(w => [w.id,w]));
  for (const w of after.frame.team?.workers ?? []) workerSignals(w,workers.get(w.id),record(w.id));
  const completed = new Set(before.frame.history.map(row => row.trialId));
  for (const row of after.frame.history) {
    if (!completed.has(row.trialId)) trialSignals(row,!!after.frame.team,record(row.trialId));
  }
  return events.sort((a,b) => a.at-b.at).map(event => event.signal);
}
