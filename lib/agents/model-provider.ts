import { anthropic } from "@ai-sdk/anthropic";
import type { LanguageModel } from "ai";
import { fakeModel } from "./fake-model";

/** True only for local tests: a scripted model that costs nothing. Never in production. */
export function fakeModelEnabled() {
  return process.env.HQ_FAKE_MODEL === "1" && process.env.VERCEL_ENV !== "production";
}

export function modelAvailable() {
  return fakeModelEnabled() || Boolean(process.env.ANTHROPIC_API_KEY);
}

export function languageModel(modelId: string): LanguageModel {
  return fakeModelEnabled() ? fakeModel(modelId) : anthropic(modelId);
}
