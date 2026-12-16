import type { Info } from "../contracts";

/**
 * `wanted` when `offered` has it, else the first offered; undefined when
 * nothing is offered.
 */
export function offeredOrFirst(offered: readonly string[], wanted: string | undefined): string | undefined {
  return wanted !== undefined && offered.includes(wanted) ? wanted : offered[0];
}

/** What a person picked for a turn, before checking it against the agent. */
export interface Picked {
  readonly model?: string;
  readonly effort?: string;
  readonly speed?: string;
  readonly mode?: string;
}

/** The model the agent offers, and each of level, speed and mode only when offered. */
export interface Offered {
  readonly model: Info["models"][number] | undefined;
  readonly effort?: string;
  readonly speed?: string;
  readonly mode?: string;
}

/** The level a model starts on: the one its program names as its default, else the first. */
export function defaultEffort(model: Info["models"][number] | undefined): string | undefined {
  return offeredOrFirst(model?.efforts ?? [], model?.defaultEffort);
}

/** Exact IDs win over a provider's old per-effort IDs, even if a model name ends in a level. */
export function resolveModel(info: Info, id: string | undefined) {
  if (id !== undefined) {
    const exact = info.models.find((entry) => entry.id === id);
    if (exact) return { model: exact };
    for (const model of info.models) {
      const variant = model.efforts.find((level) => model.effortIds?.[level] === id);
      if (variant !== undefined) return { model, variant };
    }
  }
  return { model: info.models[0] };
}

/**
 * `picked` as the agent offers it now: an unknown model, speed or mode falls back to the
 * first offered, an unknown level to the model's default, and one the agent offers none of
 * is left out. The window shows this and `run:turn` runs it, so both always agree.
 */
export function offered(info: Info, picked: Picked): Offered {
  const { model, variant } = resolveModel(info, picked.model);
  const effort = variant ??
    (picked.effort !== undefined && model?.efforts.includes(picked.effort) ? picked.effort : defaultEffort(model));
  const speed = offeredOrFirst(info.speeds, picked.speed);
  const mode = offeredOrFirst(info.modes, picked.mode);
  return {
    model,
    ...(effort !== undefined && { effort }),
    ...(speed !== undefined && { speed }),
    ...(mode !== undefined && { mode }),
  };
}
