import { getSupportedThinkingLevels, type Models } from '@earendil-works/pi-ai/models';
import type { Model, ThinkingLevel } from '@earendil-works/pi-ai';
import type { Part } from './analysis.ts';

export type Engine = { provider: string; modelId: string; effort?: ThinkingLevel };
export type PanelModel = Engine & { economy: boolean };
export type RoutePanel = (id: string, parts: Part[], economy: boolean) => Promise<PanelModel>;

export function engine(bot: Engine): Engine {
  return { provider: bot.provider, modelId: bot.modelId, ...(bot.effort ? { effort: bot.effort } : {}) };
}
const knownRate = (m: Model<string>) => !m.cost.tiers?.length && [m.cost.input,m.cost.output].every(rate=>Number.isFinite(rate)&&rate>0);
// Only switch when both unit rates are known, neither increases, and the destination is unchanged.
export function cheaperModel(base: Model<string>, candidates: readonly Model<string>[]) {
  if (!knownRate(base)) return;
  return candidates.filter(m => m.provider === base.provider && m.baseUrl === base.baseUrl && m.api === base.api &&
    m.id !== base.id && m.input.includes('text') && m.contextWindow >= 32768 && m.maxTokens >= 4096 && knownRate(m) &&
    m.cost.input <= base.cost.input && m.cost.output <= base.cost.output &&
    (m.cost.input < base.cost.input || m.cost.output < base.cost.output))
    .sort((a,b)=>a.cost.input + a.cost.output - b.cost.input - b.cost.output || a.id.localeCompare(b.id))[0];
}
export async function routePanel(models: Models, owner: Engine, parts: Part[], economy: boolean): Promise<PanelModel> {
  const base = models.getModel(owner.provider, owner.modelId);
  if (!base) throw Error('Bot のモデルが見つかりません。');
  const lower = economy ? cheaperModel(base, await models.getAvailable(owner.provider)) : undefined;
  for (const part of parts) {
    part.engine = lower ? { provider: lower.provider, modelId: lower.id,
      ...(owner.effort && getSupportedThinkingLevels(lower).includes(owner.effort) ? { effort: owner.effort } : {}) } : engine(owner);
  }
  return { ...engine(owner), economy };
}
