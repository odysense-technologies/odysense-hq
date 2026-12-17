import type { z } from "zod";
import type { Db } from "../db";

export interface ToolContext {
  db: Db;
  agentId: string;
  runId: string;
}

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  input: S;
  /** Side effects stay inside HQ: nothing leaves Odysense without the owner (emails become approvals). */
  execute: (ctx: ToolContext, input: z.infer<S>) => Promise<unknown>;
}

export function def<S extends z.ZodType>(d: ToolDef<S>): ToolDef<S> {
  return d as ToolDef<S>;
}
