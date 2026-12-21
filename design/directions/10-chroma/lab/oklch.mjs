// oklch -> hex, and contrast ratio. Usage: node oklch.mjs "L C H" ["L C H" ...]
export function oklchToRgb(L,C,H){const h=H*Math.PI/180,a=C*Math.cos(h),b=C*Math.sin(h);
const l_=L+0.3963377774*a+0.2158037573*b,m_=L-0.1055613458*a-0.0638541728*b,s_=L-0.0894841775*a-1.2914855480*b;
const l=l_**3,m=m_**3,s=s_**3;let r=4.0767416621*l-3.3077115913*m+0.2309699292*s,g=-1.2684380046*l+2.6097574011*m-0.3413193965*s,bb=-0.0041960863*l-0.7034186147*m+1.7076147010*s;
const inG=[r,g,bb].every(v=>v>=-0.001&&v<=1.001);const f=v=>{v=Math.min(1,Math.max(0,v));return v<=0.0031308?12.92*v:1.055*v**(1/2.4)-0.055};return {rgb:[f(r),f(g),f(bb)],lin:[r,g,bb].map(v=>Math.min(1,Math.max(0,v))),inG}}
export const hex=c=>'#'+c.rgb.map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('');
export const Y=c=>0.2126*c.lin[0]+0.7152*c.lin[1]+0.0722*c.lin[2];
export const cr=(a,b)=>{const x=Y(a),y=Y(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
if(process.argv[1].endsWith('oklch.mjs')){const cs=process.argv.slice(2).map(s=>{const [L,C,H]=s.split(/\s+/).map(Number);return oklchToRgb(L,C,H)});
cs.forEach((c,i)=>console.log(process.argv[2+i],hex(c),c.inG?'':'OUT', i? 'cr vs first '+cr(cs[0],c).toFixed(2):''));}
