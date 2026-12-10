import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";

interface SubscriptionModel {
  key: string;
  label: string;
  instanceId: ProviderInstanceId;
  model: string;
}

export function subscriptionModels(providers: readonly ServerProvider[]): SubscriptionModel[] {
  const options = new Map<string, SubscriptionModel>();
  for (const provider of providers) {
    if (
      !provider.enabled ||
      !provider.installed ||
      provider.availability === "unavailable" ||
      provider.auth.status !== "authenticated" ||
      provider.auth.endpoint
    )
      continue;
    const type = provider.auth.type?.toLowerCase().replace(/[\s_-]+/g, "") ?? "";
    const codex = provider.driver === "codex" && type === "chatgpt";
    const claude =
      provider.driver === "claudeAgent" &&
      /^(?:claude)?(?:pro|ultra|max(?:5x?|20x?)?|team|enterprise|free)(?:plan|subscription)?$/.test(
        type,
      );
    if (!codex && !claude) continue;
    for (const model of provider.models) {
      const driver = codex ? "codex" : "claude";
      const key = `${driver}/${model.slug}`;
      if (!options.has(key))
        options.set(key, {
          key,
          label: `${codex ? "Codex" : "Claude"} · ${model.name}`,
          instanceId: provider.instanceId,
          model: model.slug,
        });
    }
  }
  return [...options.values()];
}
