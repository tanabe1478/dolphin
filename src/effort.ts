import type { ThinkingLevel } from '@earendil-works/pi-ai';

// Default means no override, not a promise that the provider disables reasoning.
export type Effort = ThinkingLevel | 'default';
export type EffortInfo = {model:string; value:Effort; options:Effort[]};
export const effortNames:Record<Effort,string>={
  default:'既定',minimal:'Minimal（最小）',low:'Low（低）',medium:'Medium（中）',high:'High（高）',xhigh:'XHigh（非常に高い）',max:'Max（最大）',
};
