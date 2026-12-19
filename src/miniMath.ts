import type { Mini } from './mini.ts';
export type Frame = { inputs: [string,number][]; steps: Mini['steps']; time: number };
// Closed numeric instruction set. No generated JS or calls into the desktop bridge.
export function compute({ inputs, steps, time }: Frame) {
  const env = new Map(inputs);
  env.set('t', time);
  const get = (x: string | number) => typeof x === 'number' ? x : env.get(x) ?? NaN;
  for (const [id,op,left,right] of steps) {
    const a = get(left), b = get(right);
    let value: number;
    switch (op) {
      case 'add': value = a+b; break;
      case 'sub': value = a-b; break;
      case 'mul': value = a*b; break;
      case 'div': value = a/b; break;
      case 'min': value = Math.min(a,b); break;
      case 'max': value = Math.max(a,b); break;
      case 'pow': value = a**b; break;
      case 'sin': value = Math.sin(a); break;
      case 'cos': value = Math.cos(a); break;
    }
    if (!Number.isFinite(value) || Math.abs(value)>1e15) return null;
    env.set(id,value);
  }
  return env;
}
