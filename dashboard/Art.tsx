import { clock } from './playback.js';

export function Mark() {
  return <svg viewBox="0 0 68 46" width="56" fill="currentColor" aria-hidden="true">
    <path d="M0 43 13 3h12L12 43zm17 0 11-34 12 18L48 3h12L47 43H36l-6-10-3 10zM53 43l8-24h6L59 43z"/>
  </svg>;
}

const segments = ['abcdef','bc','abdeg','abcdg','bcfg','acdfg','acdefg','abc','abcdefg','abcdfg'];
const bars = ['4,0 29,0 25,4 8,4','30,1 30,23 27,26 26,23 26,6','27,28 30,31 30,53 26,48 26,31',
  '4,54 8,50 25,50 29,54','3,28 4,31 4,48 0,53 0,31','0,1 4,6 4,23 3,26 0,23','3,27 7,25 24,25 27,27 24,29 7,29'];
export function Timer({ ms }:{ ms:number }) {
  const text = clock(ms);
  let x = 8;
  return <svg className="digits" viewBox={`0 0 ${text.length * 38 - 32} 58`} role="img" aria-label={text}>
    {[...text].map((d,i) => {
      const offset = x;
      x += d === ':' ? 17 : 38;
      return <g key={i} fill="currentColor" transform={`translate(${offset} 2) skewX(-6)`}>
        {d === ':' ? <path d="M2 13h6v6H2zM2 35h6v6H2z"/> : bars.map((points,j) =>
          <polygon key={points} points={points} className={segments[Number(d)].includes('abcdefg'[j]) ? 'lit' : 'unlit'}/>)}</g>;
    })}
  </svg>;
}
