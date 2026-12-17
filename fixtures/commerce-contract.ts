// Controller-only public benchmark definitions. Never included in a worker snapshot.
export type Challenge = {
  name:string; level:'easy'|'medium'|'difficult'|'cross'; rule:string;
  before:string; after:string; input:Record<string,number>;
  status?:number; expect:Record<string,number>;
};
