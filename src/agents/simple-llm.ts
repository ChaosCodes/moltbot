/**
 * Simple LLM - Unified LLM calling with full auth profile support
 *
 * Reuses the same authentication logic as agent chat:
 * - Auth profile rotation
 * - Failover on error
 * - Cooldown tracking
 * - Works with all providers
 *
 * Use this for:
 * - Memory summarization
 * - Reflection generation
 * - Any LLM call that doesn't need tools/session
 */

import { completeSimple, type Api, type Model } from "@mariozechner/pi-ai";
import type { OpenClawConfig } from "../config/config.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { resolveOpenClawAgentDir } from "./agent-paths.js";
import { resolveDefaultAgentId } from "./agent-scope.js";
import {
  ensureAuthProfileStore,
  isProfileInCooldown,
  markAuthProfileFailure,
  markAuthProfileGood,
  resolveAuthProfileOrder,
  type AuthProfileStore,
} from "./auth-profiles.js";
import { DEFAULT_MODEL, DEFAULT_PROVIDER } from "./defaults.js";
import { getApiKeyForModel } from "./model-auth.js";
import { parseModelRef, resolveDefaultModelForAgent } from "./model-selection.js";
import { resolveModel } from "./pi-embedded-runner/model.js";
import { normalizeUsage, type UsageLike } from "./usage.js";

const log = createSubsystemLogger("agents/simple-llm");

// ============================================================================
// Types
// ============================================================================

export interface SimpleLlmOptions {
  /** OpenClaw config object */
  config?: OpenClawConfig;
  /** Agent ID for model/auth resolution */
  agentId?: string;
  /** Agent directory for auth profiles (defaults to main agent dir) */
  agentDir?: string;
  /** Explicit model override (provider/model format) */
  model?: string;
  /** Max tokens for response (default: 1024) */
  maxTokens?: number;
  /** Temperature (default: 0.3) */
  temperature?: number;
  /** Timeout in ms (default: 60000) */
  timeoutMs?: number;
}

export interface SimpleLlmResult {
  /** Generated text */
  text: string;
  /** Token usage if available */
  usage?: { inputTokens: number; outputTokens: number };
  /** Model used (provider/model format) */
  model: string;
  /** Auth profile ID used */
  profileId?: string;
}

export type SimpleLlmCaller = (prompt: string) => Promise<SimpleLlmResult>;

// ============================================================================
// Implementation
// ============================================================================

/**
 * Create a simple LLM caller that reuses agent auth logic.
 *
 * Returns null if no working auth is available.
 *
 * @example
 * const llm = await createSimpleLlm({ config });
 * if (llm) {
 *   const result = await llm("Summarize this conversation...");
 *   console.log(result.text);
 * }
 */
export async function createSimpleLlm(
  options: SimpleLlmOptions = {},
): Promise<SimpleLlmCaller | null> {
  const { config, maxTokens = 1024, temperature = 0.3, timeoutMs = 60_000 } = options;

  // 1. Resolve agent context
  const agentId = options.agentId ?? resolveDefaultAgentId(config ?? {});
  const agentDir = options.agentDir ?? resolveOpenClawAgentDir();

  // 2. Resolve model
  let provider: string;
  let modelId: string;

  if (options.model?.trim()) {
    const modelRef = parseModelRef(options.model.trim(), DEFAULT_PROVIDER);
    if (!modelRef) {
      log.warn(`Invalid model reference: ${options.model}`);
      return null;
    }
    provider = modelRef.provider;
    modelId = modelRef.model;
  } else {
    const defaultRef = resolveDefaultModelForAgent({
      cfg: config ?? {},
      agentId,
    });
    provider = defaultRef.provider;
    modelId = defaultRef.model;
  }

  // 3. Resolve model from registry
  const { model, authStorage, error } = resolveModel(provider, modelId, agentDir, config);
  if (!model) {
    log.warn(`Model not found: ${provider}/${modelId} - ${error}`);
    return null;
  }

  // 4. Load auth profiles
  const authStore = ensureAuthProfileStore(agentDir, { allowKeychainPrompt: false });
  const profileOrder = resolveAuthProfileOrder({
    cfg: config,
    store: authStore,
    provider,
  });

  // Check if we have any profiles to try
  const candidates = profileOrder.length > 0 ? profileOrder : [undefined];
  const hasAnyProfile = candidates.some((profileId) => {
    if (profileId === undefined) return true; // Will try env/config
    return !isProfileInCooldown(authStore, profileId);
  });

  if (!hasAnyProfile) {
    log.warn(`No available auth profiles for ${provider}`);
    return null;
  }

  log.info(`SimpleLLM initialized: ${provider}/${modelId} (${candidates.length} auth candidates)`);

  // 5. Return the caller function
  return async (prompt: string): Promise<SimpleLlmResult> => {
    let lastError: Error | undefined;

    // Try each profile in order
    for (const profileId of candidates) {
      if (profileId && isProfileInCooldown(authStore, profileId)) {
        log.debug(`Skipping profile ${profileId} (in cooldown)`);
        continue;
      }

      try {
        const result = await tryWithProfile({
          prompt,
          model,
          provider,
          modelId,
          profileId,
          authStore,
          authStorage,
          config,
          agentDir,
          maxTokens,
          temperature,
          timeoutMs,
        });

        // Success - mark profile as good
        if (profileId) {
          void markAuthProfileGood({
            store: authStore,
            provider,
            profileId,
            agentDir,
          });
        }

        return result;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        log.warn(`Profile ${profileId ?? "default"} failed: ${lastError.message}`);

        // Mark profile failure for rotation
        if (profileId) {
          void markAuthProfileFailure({
            store: authStore,
            profileId,
            reason: "auth",
            cfg: config,
            agentDir,
          });
        }

        // Continue to next profile
      }
    }

    throw lastError ?? new Error(`No working auth profile for ${provider}`);
  };
}

async function tryWithProfile(params: {
  prompt: string;
  model: Model<Api>;
  provider: string;
  modelId: string;
  profileId: string | undefined;
  authStore: AuthProfileStore;
  authStorage: ReturnType<typeof resolveModel>["authStorage"];
  config?: OpenClawConfig;
  agentDir: string;
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
}): Promise<SimpleLlmResult> {
  const {
    prompt,
    model,
    provider,
    modelId,
    profileId,
    authStore,
    authStorage,
    config,
    agentDir,
    maxTokens,
    temperature,
    timeoutMs,
  } = params;

  // Get API key for this profile
  const auth = await getApiKeyForModel({
    model,
    cfg: config,
    profileId,
    store: authStore,
    agentDir,
  });

  if (!auth.apiKey) {
    throw new Error(`No API key for profile ${profileId ?? "default"}`);
  }

  // Inject API key into auth storage (required by Pi-AI)
  authStorage.setRuntimeApiKey(model.provider, auth.apiKey);

  // Make the call with timeout
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await completeSimple(
      model,
      {
        messages: [
          {
            role: "user",
            content: prompt,
            timestamp: Date.now(),
          },
        ],
      },
      {
        apiKey: auth.apiKey,
        maxTokens,
        temperature,
        signal: controller.signal,
      },
    );

    // Check for API errors
    if (res.errorMessage) {
      throw new Error(`API error: ${res.errorMessage}`);
    }

    // Extract text from response
    const textBlocks = res.content.filter(
      (block): block is { type: "text"; text: string } =>
        block.type === "text" && typeof (block as { text?: string }).text === "string",
    );

    const text = textBlocks
      .map((block) => block.text.trim())
      .join("\n")
      .trim();

    if (!text) {
      throw new Error("No text in response");
    }

    // Normalize usage across different provider formats
    const normalized = normalizeUsage(res.usage as UsageLike | undefined);

    return {
      text,
      usage: normalized
        ? {
            inputTokens: normalized.input ?? 0,
            outputTokens: normalized.output ?? 0,
          }
        : undefined,
      model: `${provider}/${modelId}`,
      profileId: auth.profileId,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Convenience wrapper that returns just the text.
 * Compatible with the old LlmGenerator type.
 */
export async function createSimpleLlmTextOnly(
  options: SimpleLlmOptions = {},
): Promise<((prompt: string) => Promise<string>) | null> {
  const llm = await createSimpleLlm(options);
  if (!llm) return null;

  return async (prompt: string): Promise<string> => {
    const result = await llm(prompt);
    return result.text;
  };
}
