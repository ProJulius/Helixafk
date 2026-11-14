export type DocsTopic = {
  group: string;
  title: string;
  description: string;
  articles: number;
  icon: string;
  href: string;
};

/**
 * The documentation index and sidebar share one source of truth.
 * Only the "Getting started" article exists today; the remaining topics
 * fall back to the documentation index until their articles are written.
 */
export const docsTopics: DocsTopic[] = [
  {
    group: "Start here",
    title: "Welcome to Helix AFK",
    description: "What Helix AFK is and how cloud AFK keeps accounts online.",
    articles: 1,
    icon: "spark",
    href: "/docs",
  },
  {
    group: "Start here",
    title: "Getting started",
    description: "Create an account, connect Minecraft, and start your first bot.",
    articles: 4,
    icon: "play",
    href: "/docs/getting-started",
  },
  {
    group: "Your setup",
    title: "Accounts",
    description: "Link, re-authenticate, and remove Minecraft accounts.",
    articles: 6,
    icon: "user",
    href: "/docs",
  },
  {
    group: "Your setup",
    title: "Running bots",
    description: "Start, stop, and keep accounts online without your PC.",
    articles: 3,
    icon: "refresh",
    href: "/docs",
  },
  {
    group: "Your setup",
    title: "Proxies",
    description: "Default IPs, additional proxies, and custom setups.",
    articles: 5,
    icon: "shield",
    href: "/docs",
  },
  {
    group: "Automation",
    title: "Macros",
    description: "Triggers, actions, slots, and building your own routines.",
    articles: 8,
    icon: "sun",
    href: "/docs",
  },
  {
    group: "Automation",
    title: "Remote management",
    description: "Chat, console, and inventory controls from the dashboard.",
    articles: 4,
    icon: "terminal",
    href: "/docs",
  },
  {
    group: "Account & plans",
    title: "Plans and billing",
    description: "Prices, included limits, and what each plan adds.",
    articles: 6,
    icon: "layers",
    href: "/docs",
  },
  {
    group: "Account & plans",
    title: "Plans and limits",
    description: "Account, macro, and proxy limits at a glance.",
    articles: 4,
    icon: "grid",
    href: "/docs",
  },
  {
    group: "Account & plans",
    title: "Security and privacy",
    description: "Microsoft authentication and what we store.",
    articles: 3,
    icon: "check",
    href: "/docs",
  },
  {
    group: "Help",
    title: "Troubleshooting",
    description: "Re-authentication, disconnects, and connection issues.",
    articles: 5,
    icon: "console",
    href: "/docs",
  },
  {
    group: "Help",
    title: "FAQ",
    description: "Short answers to the questions we hear most.",
    articles: 8,
    icon: "chat",
    href: "/docs",
  },
];

export type DocsGroup = {
  title: string;
  links: DocsTopic[];
};

export const docsGroups: DocsGroup[] = docsTopics.reduce<DocsGroup[]>((groups, topic) => {
  const existing = groups.find((group) => group.title === topic.group);
  if (existing) existing.links.push(topic);
  else groups.push({ title: topic.group, links: [topic] });
  return groups;
}, []);
