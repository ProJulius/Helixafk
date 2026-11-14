export type Feature = {
  label: string;
  icon: string;
};

export type FeatureGroup = {
  title: string;
  items: Feature[];
};

export const featureGroups: FeatureGroup[] = [
  {
    title: "Automate",
    items: [
      { label: "Macros", icon: "macros" },
      { label: "Macro library", icon: "macro-library" },
      { label: "Macro Builder", icon: "macro-builder" },
      { label: "Push notifications", icon: "push-notifications" },
      { label: "Autoclicker", icon: "autoclicker" },
      { label: "Discord Alerting", icon: "discord-alerting" },
      { label: "Auto eat", icon: "auto-eat" },
    ],
  },
  {
    title: "Play",
    items: [
      { label: "Chat and commands", icon: "chat-and-commands" },
      { label: "Minimap", icon: "minimap" },
      { label: "Pathfinding", icon: "pathfinding" },
      { label: "Villager Trading", icon: "villager-trading" },
      { label: "Tracers", icon: "tracers" },
      { label: "Inventory", icon: "inventory" },
    ],
  },
  {
    title: "Accounts and servers",
    items: [
      { label: "Stay online 24/7", icon: "stay-online" },
      { label: "Auto reconnect", icon: "auto-reconnect" },
      { label: "Server profiles", icon: "server-profiles" },
      { label: "Ready-made macros", icon: "ready-made-macros" },
      { label: "Java, Bedrock and offline", icon: "java-bedrock-offline" },
      { label: "Proxies [Pro+ only]", icon: "proxies" },
      { label: "Bedrock Support", icon: "bedrock-support" },
      { label: "All versions", icon: "all-versions" },
    ],
  },
  {
    title: "Use cases",
    items: [
      { label: "Mob Slaying", icon: "mob-slaying" },
      { label: "Auto sell", icon: "auto-sell" },
      { label: "Mining", icon: "mining" },
      { label: "AFK Fishing", icon: "afk-fishing" },
      { label: "Spawner Protection [Advanced+ only]", icon: "spawner-protection" },
    ],
  },
];

export const featureCount = featureGroups.reduce((total, group) => total + group.items.length, 0);
