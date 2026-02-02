#!/usr/bin/env bun
/**
 * Test script to verify simple-llm works with existing auth.
 */

import { loadConfig } from "../src/config/config.js";
import { createSimpleLlm, createSimpleLlmTextOnly } from "../src/agents/simple-llm.js";
import { resolveDefaultAgentId } from "../src/agents/agent-scope.js";
import { resolveOpenClawAgentDir } from "../src/agents/agent-paths.js";
import { ensureAuthProfileStore, resolveAuthProfileOrder } from "../src/agents/auth-profiles.js";

async function main() {
  console.log("=== Testing simple-llm ===\n");

  // 1. Load config
  const config = loadConfig();
  const agentId = resolveDefaultAgentId(config);
  const agentDir = resolveOpenClawAgentDir();

  console.log(`Agent ID: ${agentId}`);
  console.log(`Agent Dir: ${agentDir}`);
  console.log("");

  // 2. Check auth profiles
  const authStore = ensureAuthProfileStore(agentDir, { allowKeychainPrompt: false });
  const profiles = Object.keys(authStore.profiles);
  console.log(`Auth profiles found: ${profiles.length}`);
  if (profiles.length > 0) {
    console.log(`  Profiles: ${profiles.join(", ")}`);
  }
  console.log("");

  // 3. Check profile order for anthropic
  const anthropicOrder = resolveAuthProfileOrder({
    cfg: config,
    store: authStore,
    provider: "anthropic",
  });
  console.log(`Anthropic auth order: ${anthropicOrder.length > 0 ? anthropicOrder.join(" → ") : "(none, will try env)"}`);

  // 4. Check env vars
  const envKeys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"];
  console.log("\nEnvironment variables:");
  for (const key of envKeys) {
    const value = process.env[key];
    console.log(`  ${key}: ${value ? "✓ set" : "✗ not set"}`);
  }
  console.log("");

  // 5. Try to create LLM
  console.log("Creating SimpleLLM...");
  const llm = await createSimpleLlm({ config });

  if (!llm) {
    console.log("❌ Failed to create LLM - no auth available");
    console.log("\nTo fix, either:");
    console.log("  1. Set ANTHROPIC_API_KEY environment variable");
    console.log("  2. Run: openclaw auth add --provider anthropic");
    console.log("  3. Add apiKey to config: models.providers.anthropic.apiKey");
    return;
  }

  console.log("✓ LLM created successfully!\n");

  // 6. Test a simple call
  console.log("Testing LLM call...");
  try {
    const result = await llm("Say 'Hello from simple-llm!' and nothing else.");
    console.log(`✓ Response: ${result.text}`);
    console.log(`  Model: ${result.model}`);
    console.log(`  Profile: ${result.profileId ?? "env/config"}`);
    if (result.usage) {
      console.log(`  Usage: ${result.usage.inputTokens} in, ${result.usage.outputTokens} out`);
    }
  } catch (err) {
    console.log(`❌ LLM call failed: ${err}`);
  }
}

main().catch(console.error);
