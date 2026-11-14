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
 * Every topic opens a docs article; "Welcome to Helix AFK" is the /docs index.
 */
export const docsTopics: DocsTopic[] = [
  {
    group: "Start here",
    title: "Welcome to Helix AFK",
    description: "What Helix AFK is and how cloud AFK keeps accounts online.",
    articles: 1,
    icon: "spark",
    href: "/docs/welcome",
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
    href: "/docs/accounts",
  },
  {
    group: "Your setup",
    title: "Running bots",
    description: "Start, stop, and keep accounts online without your PC.",
    articles: 3,
    icon: "refresh",
    href: "/docs/running-bots",
  },
  {
    group: "Your setup",
    title: "Proxies",
    description: "Default IPs, additional proxies, and custom setups.",
    articles: 5,
    icon: "shield",
    href: "/docs/proxies",
  },
  {
    group: "Automation",
    title: "Macros",
    description: "Triggers, actions, slots, and building your own routines.",
    articles: 8,
    icon: "sun",
    href: "/docs/macros",
  },
  {
    group: "Automation",
    title: "Remote management",
    description: "Chat, console, and inventory controls from the dashboard.",
    articles: 4,
    icon: "terminal",
    href: "/docs/remote-management",
  },
  {
    group: "Account & plans",
    title: "Plans and billing",
    description: "Prices, included limits, and what each plan adds.",
    articles: 6,
    icon: "layers",
    href: "/docs/plans-and-billing",
  },
  {
    group: "Account & plans",
    title: "Plans and limits",
    description: "Account, macro, and proxy limits at a glance.",
    articles: 4,
    icon: "grid",
    href: "/docs/plans-and-limits",
  },
  {
    group: "Account & plans",
    title: "Security and privacy",
    description: "Microsoft authentication and what we store.",
    articles: 3,
    icon: "check",
    href: "/docs/security-and-privacy",
  },
  {
    group: "Help",
    title: "Troubleshooting",
    description: "Re-authentication, disconnects, and connection issues.",
    articles: 5,
    icon: "console",
    href: "/docs/troubleshooting",
  },
  {
    group: "Help",
    title: "FAQ",
    description: "Short answers to the questions we hear most.",
    articles: 8,
    icon: "chat",
    href: "/docs/faq",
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
