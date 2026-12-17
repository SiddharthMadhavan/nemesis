import { memo } from 'react';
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
          <polygon key={points} points={points} opacity={segments[Number(d)].includes('abcdefg'[j]) ? 1 : 0.1}/>)}</g>;
    })}
  </svg>;
}

// Dotted land silhouettes on a graticule; the paths are decorative, not geographic telemetry.
const land = `M-95 -63 -80 -71 -73 -67 -65 -72 -57 -65 -47 -73 -43 -62 -54 -50 -63 -48 -58 -43 -48 -42 -41 -51 -39 -67 -32 -78 -24 -79 -18 -68 -4 -68 -3 -74 12 -79 18 -87 31 -84 37 -76 49 -82 76 -70 89 -56 105 -53 111 -31 93 -29 84 -36 75 -30 84 -25 80 -12 71 -8 66 -15 59 1 47 10 51 20 42 27 30 14 19 11 11 26 6 35 -2 13 -12 2 -20 16 -33 15 -45 -5 -57 -13 -65 -18 -70 -13 -77 -22 -88 -19 -84 -28 -98 -30 -96 -44 -86 -48 -92 -53Z
M-91 -16 -65 -15 -52 -8 -35 15 -27 16 -43 35 -41 48 -48 54 -51 69 -65 78 -75 69 -83 47 -82 31 -98 28 -112 19 -117 4Z
M-36 55 -31 45 -27 49 -31 64 -37 66Z M59 53 76 46 83 36 88 47 102 57 87 80 74 76 64 65 46 68 45 58Z
M42 32 54 36 69 42 54 43Z M57 22 73 9 79 22 67 33Z M96 25 109 36 109 43 89 35Z M102 -27 100 -12 89 -4 96 -15Z`;
export const Globe = memo(function Globe() {
  return <svg className="globe" viewBox="-190 -162 380 324" aria-hidden="true">
    <defs>
      <pattern id="dots" width="3.4" height="3.4" patternUnits="userSpaceOnUse"><circle cx="1.7" cy="1.7" r="1.2" fill="#ffad4d"/></pattern>
      <clipPath id="sphere"><circle r="115"/></clipPath>
      <radialGradient id="rim"><stop stopColor="#150f08"/><stop offset=".79" stopColor="#271608"/><stop offset="1" stopColor="#a1460b" stopOpacity=".6"/></radialGradient>
    </defs>
    <g fill="none" stroke="currentColor">
      <circle r="147" strokeDasharray="1 5.41" strokeWidth="5" opacity=".55" className="spin"/>
      <circle r="139" strokeDasharray="70 5 12 8 1 15" opacity=".6"/>
      <circle r="131" strokeDasharray="32 177 4 61" strokeWidth="3" className="spin"/>
      <path d="M-180 0H180M0 -161V161" strokeDasharray="4 6" opacity=".4"/>
      <circle r="117" fill="url(#rim)" strokeWidth="1.6"/>
      <g transform="rotate(-15)" clipPath="url(#sphere)">
        <g strokeWidth=".65" opacity=".55">
          {[0,20,40,60,80].map(a => <ellipse key={a} rx={115 * Math.cos(a*Math.PI/180)} ry="115"/>)}
          {[-105,-87,-61,-31,0,31,61,87,105].map(y => <ellipse key={y} cy={y} rx={Math.sqrt(13225-y*y)} ry={(116-Math.abs(y))*.12}/>)}
          <path d="M0 -115V115"/>
        </g>
        <path d={land} fill="url(#dots)" strokeWidth=".4"/>
      </g>
      <ellipse rx="178" ry="38" transform="rotate(-23)" strokeWidth="1.2"/>
      <ellipse rx="167" ry="56" transform="rotate(27)" strokeDasharray="3 5" opacity=".85"/>
      <path d="M-96 45Q-50 -94 73 -51Q121 -35 89 44L-5 72Z" stroke="#ffbf6b" opacity=".76" strokeWidth=".8"/>
      {[[73,-51],[-96,45],[89,44],[-5,72],[-46,-46]].map(([x,y]) => <g key={x} transform={`translate(${x} ${y})`}>
        <circle r="7"/><circle r="3" fill="#fff5ac" className="eyes"/><path d="M-12 0H12M0 -12V12"/>
      </g>)}
      <g className="spin"><path d="M-126 0A126 126 0 0 1 0 -126" strokeWidth="2"/><circle cy="-126" r="3" fill="currentColor"/></g>
    </g>
  </svg>;
});

// Each unit is mirrored from a faceted half-mask. The discovery horns and repair visor use distinct silhouettes.
export function Unit({ red }:{ red:boolean }) {
  return <svg viewBox="-102 -88 204 180" aria-hidden="true" className="unit">
    <g fill="none" stroke="currentColor" strokeWidth=".8" opacity=".42">
      <path d="M-78 -39v-22h23M78 -39v-22H55M-78 39v22h23M78 39v22H55"/>
      <circle r="70" strokeDasharray="1 5"/><path d="M-92 0h184M0 -84V88" strokeDasharray="5 6"/>
    </g>
    {[1,-1].map(side => <g key={side} transform={`scale(${side} 1)`} stroke="currentColor" fill="#090c0e" strokeLinejoin="bevel" strokeWidth="1.5">
      <path d="M0 70 18 62 32 49 52 56 70 72 35 68 22 82 0 86Z" fill="currentColor" fillOpacity=".2"/>
      <path d="M20 72 38 60 49 63 34 63M46 70 58 77H35M13 64 20 65 33 52" fill="none"/>
      <path d="M0 -57 22 -51 43 -24 54 1 43 39 12 65 0 69Z"/>
      <path d="M0 -57 21 -50 33 -31 23 -34 10 -21 0 -26Z" fill="currentColor" fillOpacity=".32"/>
      <path d="M0 -49 13 -44 16 -37 6 -31 0 -35M35 -18 51 -32 57 -15 51 19 36 36Z"/>
      <path d="M0 21 11 17 26 24 15 47 0 61Z" fill="currentColor" fillOpacity=".2"/>
      <path d="M0 34 10 27 19 27 7 46 0 51M2 38 12 32M2 44 8 40"/>
      <path d="M35 4 26 23 10 52 13 60 39 38 45 14Z" fill="currentColor" fillOpacity=".45"/>
      <path d="M18 52 36 36 39 17M29 32 25 41 33 34"/>
      {red ? <>
        <path d="M2 -14 47 -34 88 -77 74 -39 46 -10 6 4Z" fill="currentColor" fillOpacity=".35"/>
        <path d="M6 -10 54 -32 86 -74 67 -39 47 -19Z" fill="currentColor"/>
        <path d="M0 -27 9 -17 5 0 0 7M43 -1 67 -18 59 4 42 24Z"/>
        <path d="M5 6 37 -5 28 9 11 11Z" fill="currentColor" className="eyes"/>
        <path d="M9 6 30 0 23 5Z" fill="#fff4d9" stroke="none"/>
      </> : <>
        <path d="M29 -29 37 -52 59 -73 51 -31 75 -46 55 2 40 6Z" fill="currentColor" fillOpacity=".28"/>
        <path d="M34 -28 56 -66 47 -25 65 -36 53 -15Z" fill="currentColor"/>
        <path d="M0 -20 25 -24 40 -17 45 -1 37 10 5 20 0 18Z"/>
        <path d="M0 -9 34 -13 38 -5 31 5 0 12Z" fill="currentColor" className="eyes"/>
        <path d="M0 -5 32 -9 0 1Z" fill="white" stroke="none"/>
        <path d="M41 -2 63 -13 59 16 47 29 42 19ZM20 15 33 10 29 17"/>
      </>}
    </g>)}
  </svg>;
}
