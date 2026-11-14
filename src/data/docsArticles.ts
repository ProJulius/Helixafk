export type DocBlock =
  | { type: "p"; text: string }
  | { type: "steps"; items: string[] }
  | { type: "bullets"; items: Array<{ lead?: string; text: string }> }
  | { type: "callout"; label: string; text: string };

export type DocSection = {
  id: string;
  title: string;
  blocks: DocBlock[];
};

export type DocArticle = {
  slug: string;
  title: string;
  group: string;
  description: string;
  readTime: string;
  updated: string;
  sections: DocSection[];
};

/**
 * Documentation articles, in sidebar order.
 * "Welcome to Helix AFK" is the /docs index and "Getting started" is a
 * standalone page; both are part of the previous/next chain defined in
 * src/pages/docs/[slug].astro.
 */
export const docsArticles: DocArticle[] = [
  {
    slug: "accounts",
    title: "Accounts",
    group: "Your setup",
    description: "Link, re-authenticate, and remove Minecraft accounts.",
    readTime: "6 min read",
    updated: "14.11",
    sections: [
      {
        id: "linking-a-minecraft-account",
        title: "Linking a Minecraft account",
        blocks: [
          {
            type: "p",
            text: "Every session on Helix AFK belongs to a linked Minecraft account. You link it once, and the account stays in your dashboard until you remove it.",
          },
          {
            type: "steps",
            items: [
              "Open the Accounts section in your dashboard.",
              "Select the option to add an account.",
              "Open the authentication link Helix AFK provides.",
              "Sign in with the Microsoft account that owns Minecraft.",
              "Return to the dashboard and wait for the account to appear.",
            ],
          },
          {
            type: "p",
            text: "When the link finishes, the account is listed with its Minecraft username and starts using one account slot on your plan.",
          },
        ],
      },
      {
        id: "re-authenticating-an-account",
        title: "Re-authenticating an account",
        blocks: [
          {
            type: "p",
            text: "Microsoft sessions expire from time to time, and a long-running bot can be signed out. Helix AFK shows a re-authentication warning on the account when this happens.",
          },
          {
            type: "steps",
            items: [
              "Open the account that needs attention.",
              "Choose the re-authenticate option.",
              "Complete the Microsoft sign-in again.",
              "Restart the session from the dashboard.",
            ],
          },
          {
            type: "p",
            text: "The account keeps its server settings and macros, so you only repeat the sign-in step.",
          },
        ],
      },
      {
        id: "managing-multiple-accounts",
        title: "Managing multiple accounts",
        blocks: [
          {
            type: "p",
            text: "How many accounts you can link depends on your plan. Each linked account runs its own session and can point at a different server.",
          },
          {
            type: "bullets",
            items: [
              {
                lead: "Account slots",
                text: "Standard includes one account, Advanced five, Pro fifteen, and Business fifty.",
              },
              {
                lead: "Separate sessions",
                text: "Each account connects on its own, so one disconnect does not stop the others.",
              },
              {
                lead: "Shared macros",
                text: "Macros belong to the account they were created for. Copy the routine when you set up a second account.",
              },
            ],
          },
          {
            type: "p",
            text: "If you reach your slot limit, existing sessions keep running, but you cannot add another account until you free a slot or move to a larger plan.",
          },
        ],
      },
      {
        id: "removing-an-account",
        title: "Removing an account",
        blocks: [
          {
            type: "p",
            text: "Removing an account is permanent for that link. Helix AFK stops its session and frees the slot straight away.",
          },
          {
            type: "steps",
            items: [
              "Stop the session if it is still running.",
              "Open the account menu and choose remove.",
              "Confirm the removal.",
            ],
          },
          {
            type: "p",
            text: "You can link the same Minecraft account again later; you will repeat the Microsoft sign-in when you do.",
          },
          {
            type: "callout",
            label: "Note",
            text: "Removing an account from Helix AFK does not delete your Microsoft account or change anything on the Minecraft server.",
          },
        ],
      },
    ],
  },
  {
    slug: "running-bots",
    title: "Running bots",
    group: "Your setup",
    description: "Start, stop, and keep accounts online without your PC.",
    readTime: "5 min read",
    updated: "14.11",
    sections: [
      {
        id: "starting-and-stopping-a-session",
        title: "Starting and stopping a session",
        blocks: [
          {
            type: "p",
            text: "A session is one connected Minecraft account. You start it from the dashboard, and it keeps running on Helix AFK’s infrastructure.",
          },
          {
            type: "steps",
            items: [
              "Open the account you want to run.",
              "Check that the server address is correct.",
              "Press start.",
              "Allow the bot a moment to establish its connection.",
            ],
          },
          {
            type: "p",
            text: "Press stop at any time to end the session. The account leaves the server immediately and keeps the slot on your plan.",
          },
        ],
      },
      {
        id: "choosing-the-server",
        title: "Choosing the server",
        blocks: [
          {
            type: "p",
            text: "Each account stores the server it should join. You only need the address, because the standard Minecraft port is used automatically.",
          },
          {
            type: "bullets",
            items: [
              {
                lead: "Server IP",
                text: "The address or hostname of the Minecraft server.",
              },
              {
                lead: "Automatic port",
                text: "The default Minecraft port is used, so you do not need to enter one.",
              },
              {
                lead: "One server per session",
                text: "To run the same account on another server, change the address and restart the session.",
              },
            ],
          },
          {
            type: "p",
            text: "Double-check the address before you start; a typo looks the same as a failed connection.",
          },
        ],
      },
      {
        id: "what-happens-when-the-connection-drops",
        title: "What happens when the connection drops",
        blocks: [
          {
            type: "p",
            text: "Server restarts, short network drops, and maintenance windows all end a session. Helix AFK reconnects on its own when the server comes back.",
          },
          {
            type: "p",
            text: "If the account was signed out of Microsoft, reconnecting stops until you re-authenticate it from the Accounts page.",
          },
          {
            type: "callout",
            label: "Note",
            text: "A session that keeps dropping usually points at the server, not at Helix AFK. Check the activity log before you change your settings.",
          },
        ],
      },
      {
        id: "watching-a-session",
        title: "Watching a session",
        blocks: [
          {
            type: "p",
            text: "The dashboard shows the current state of every account: connecting, online, reconnecting, or stopped. The activity log records what happened and when.",
          },
          {
            type: "p",
            text: "Use it when you want to confirm that a bot joined, see why it left, or check that a macro ran while you were away.",
          },
        ],
      },
    ],
  },
  {
    slug: "proxies",
    title: "Proxies",
    group: "Your setup",
    description: "Default IPs, additional proxies, and custom setups.",
    readTime: "5 min read",
    updated: "14.11",
    sections: [
      {
        id: "what-a-proxy-does",
        title: "What a proxy does",
        blocks: [
          {
            type: "p",
            text: "A proxy gives a session a different outgoing IP address from the one Helix AFK uses by default. Servers that limit connections per address see each session separately.",
          },
          {
            type: "p",
            text: "Proxies change the network path only. Your account, macros, and server settings stay the same.",
          },
        ],
      },
      {
        id: "included-proxies",
        title: "Included proxies",
        blocks: [
          { type: "p", text: "Proxy amounts follow your plan." },
          {
            type: "bullets",
            items: [
              { lead: "Standard", text: "No additional proxies." },
              { lead: "Advanced", text: "One proxy." },
              { lead: "Pro", text: "Unlimited proxies." },
              { lead: "Business", text: "Unlimited proxies, including custom setups." },
            ],
          },
          {
            type: "p",
            text: "Every session still works without a proxy; it just uses the default address.",
          },
        ],
      },
      {
        id: "adding-a-proxy",
        title: "Adding a proxy",
        blocks: [
          {
            type: "p",
            text: "Proxies are attached to an account, so you choose one when you set the session up.",
          },
          {
            type: "steps",
            items: [
              "Open the account.",
              "Open the proxy settings.",
              "Choose an included proxy or add your own.",
              "Save and restart the session.",
            ],
          },
          {
            type: "p",
            text: "The new address is used the next time the session connects.",
          },
        ],
      },
      {
        id: "custom-proxies",
        title: "Custom proxies",
        blocks: [
          {
            type: "p",
            text: "Pro and Business plans can point a session at a proxy you provide. Enter the address, port, and credentials exactly as your provider gives them.",
          },
          {
            type: "callout",
            label: "Important",
            text: "A custom proxy that is offline will stop that session from connecting. Remove it or switch back to the default address if the proxy stops responding.",
          },
        ],
      },
    ],
  },
  {
    slug: "macros",
    title: "Macros",
    group: "Automation",
    description: "Triggers, actions, slots, and building your own routines.",
    readTime: "6 min read",
    updated: "14.11",
    sections: [
      {
        id: "creating-a-macro",
        title: "Creating a macro",
        blocks: [
          {
            type: "p",
            text: "A macro is a small routine that runs inside a session: it listens for something to happen, then performs one or more actions.",
          },
          {
            type: "steps",
            items: [
              "Open the account the macro belongs to.",
              "Choose the macros section and add a new macro.",
              "Set the trigger that should start it.",
              "Add the actions it should perform.",
              "Save the macro and enable it.",
            ],
          },
          {
            type: "p",
            text: "Macros run while the session is online. When the session stops, they stop with it.",
          },
        ],
      },
      {
        id: "triggers",
        title: "Triggers",
        blocks: [
          {
            type: "p",
            text: "The trigger decides when a macro runs. Pick the one that matches what you are waiting for.",
          },
          {
            type: "bullets",
            items: [
              { lead: "Chat message", text: "Runs when a message contains the text you enter." },
              { lead: "Command", text: "Runs when a specific command is used in chat." },
              { lead: "Interval", text: "Runs on a repeating timer while the session is online." },
              { lead: "Join", text: "Runs once, when the account connects to the server." },
            ],
          },
          {
            type: "p",
            text: "Keep triggers specific. A trigger that matches too much text will fire more often than you expect.",
          },
        ],
      },
      {
        id: "actions",
        title: "Actions",
        blocks: [
          { type: "p", text: "Actions run in the order you list them." },
          {
            type: "bullets",
            items: [
              { lead: "Send chat", text: "Posts a message in the server chat." },
              { lead: "Run command", text: "Sends a command as the account." },
              { lead: "Wait", text: "Pauses the macro before the next action." },
              { lead: "Stop", text: "Ends the macro without touching the session." },
            ],
          },
          {
            type: "p",
            text: "Add a short wait between actions when the server needs time to respond.",
          },
        ],
      },
      {
        id: "macro-slots-and-testing",
        title: "Macro slots and testing",
        blocks: [
          {
            type: "p",
            text: "Macro slots follow your plan: one on Standard, five on Advanced, fifteen on Pro, and unlimited on Business.",
          },
          {
            type: "steps",
            items: [
              "Enable the macro.",
              "Start the session.",
              "Trigger the macro once and watch the activity log.",
              "Adjust the trigger or actions if nothing happens.",
            ],
          },
          {
            type: "callout",
            label: "Note",
            text: "If a macro does not fire, check that it is enabled and that the trigger still matches the message or command you expect.",
          },
        ],
      },
    ],
  },
  {
    slug: "remote-management",
    title: "Remote management",
    group: "Automation",
    description: "Chat, console, and inventory controls from the dashboard.",
    readTime: "4 min read",
    updated: "14.11",
    sections: [
      {
        id: "opening-the-console",
        title: "Opening the console",
        blocks: [
          {
            type: "p",
            text: "The console shows what the session sees: chat, join messages, and server output. You can open it from the account while the session is online.",
          },
          {
            type: "steps",
            items: [
              "Open the account in the dashboard.",
              "Choose the console tab.",
              "Read or type in the console panel.",
            ],
          },
          {
            type: "p",
            text: "Output keeps streaming while the panel is open, so you can leave it running in a tab.",
          },
        ],
      },
      {
        id: "sending-chat-messages",
        title: "Sending chat messages",
        blocks: [
          {
            type: "p",
            text: "Messages you send from the console are posted by the account, exactly as if it had typed them in game.",
          },
          {
            type: "p",
            text: "Use the chat field for normal messages and the command field for anything that starts with a slash.",
          },
        ],
      },
      {
        id: "inventory-controls",
        title: "Inventory controls",
        blocks: [
          {
            type: "p",
            text: "Inventory controls let you look inside the account without opening Minecraft.",
          },
          {
            type: "bullets",
            items: [
              { lead: "Slots", text: "See what the account is carrying and where it sits." },
              {
                lead: "Move items",
                text: "Shift items between the hotbar, inventory, and containers.",
              },
              { lead: "Drop", text: "Drop a single item or a stack." },
            ],
          },
          {
            type: "p",
            text: "Changes apply to the live session and are visible in game right away.",
          },
        ],
      },
      {
        id: "managing-from-another-device",
        title: "Managing from another device",
        blocks: [
          {
            type: "p",
            text: "The dashboard runs in the browser, so you can manage sessions from a phone, a laptop, or a computer that is not running Minecraft.",
          },
          {
            type: "p",
            text: "The session itself never depends on the device you open the dashboard from.",
          },
          {
            type: "callout",
            label: "Note",
            text: "Closing the browser tab does not stop a session. Use stop in the dashboard when you want the account to leave the server.",
          },
        ],
      },
    ],
  },
  {
    slug: "plans-and-billing",
    title: "Plans and billing",
    group: "Account & plans",
    description: "Prices, included limits, and what each plan adds.",
    readTime: "5 min read",
    updated: "14.11",
    sections: [
      {
        id: "plans-and-prices",
        title: "Plans and prices",
        blocks: [
          {
            type: "p",
            text: "Helix AFK is billed monthly, and every plan works on every server.",
          },
          {
            type: "bullets",
            items: [
              { lead: "Standard — 2.49€", text: "One account slot, one macro slot, no proxy." },
              {
                lead: "Advanced — 5.49€",
                text: "Five account slots, five macro slots, one proxy.",
              },
              {
                lead: "Pro — 8.49€",
                text: "Fifteen account slots, fifteen macro slots, unlimited proxies.",
              },
              {
                lead: "Business — 25.99€",
                text: "Fifty account slots, unlimited macros, unlimited proxies.",
              },
            ],
          },
          {
            type: "p",
            text: "Prices are shown excluding VAT. The total is confirmed at checkout before you pay.",
          },
        ],
      },
      {
        id: "how-payment-works",
        title: "How payment works",
        blocks: [
          {
            type: "p",
            text: "Checkout is handled by SellAuth. Card and wallet payments run through PayPal; crypto payments are sent to the owner’s TrustWallet address.",
          },
          {
            type: "steps",
            items: [
              "Choose your plan on the pricing page.",
              "Continue to the SellAuth checkout.",
              "Pick PayPal or crypto.",
              "Return to the dashboard once the payment is confirmed.",
            ],
          },
          {
            type: "p",
            text: "Your plan activates after the payment clears. If the dashboard still shows the old plan, refresh it before you contact support.",
          },
        ],
      },
      {
        id: "changing-plans",
        title: "Changing plans",
        blocks: [
          { type: "p", text: "You can move to another plan from the dashboard at any time." },
          {
            type: "steps",
            items: [
              "Open the billing section in the dashboard.",
              "Choose the plan you want.",
              "Complete the checkout.",
            ],
          },
          {
            type: "p",
            text: "The limits of the new plan apply from the next billing period. Moving to a smaller plan does not remove accounts you already linked; you just cannot add more than the new limit allows.",
          },
        ],
      },
      {
        id: "refunds-and-invoices",
        title: "Refunds and invoices",
        blocks: [
          {
            type: "p",
            text: "Refunds are reviewed case by case. Contact support with the email you used at checkout and we will check the purchase against our terms.",
          },
          {
            type: "p",
            text: "Payment receipts come from SellAuth, and PayPal or the crypto network provides its own confirmation.",
          },
          {
            type: "callout",
            label: "Note",
            text: "Keep your checkout email handy. Support needs it to find a payment, and it is the fastest way to resolve a billing question.",
          },
        ],
      },
    ],
  },
  {
    slug: "plans-and-limits",
    title: "Plans and limits",
    group: "Account & plans",
    description: "Account, macro, and proxy limits at a glance.",
    readTime: "4 min read",
    updated: "14.11",
    sections: [
      {
        id: "limits-at-a-glance",
        title: "Limits at a glance",
        blocks: [
          {
            type: "p",
            text: "Every plan sets three limits: accounts, macros, and proxies.",
          },
          {
            type: "bullets",
            items: [
              { lead: "Standard", text: "1 account, 1 macro, 0 proxies." },
              { lead: "Advanced", text: "5 accounts, 5 macros, 1 proxy." },
              { lead: "Pro", text: "15 accounts, 15 macros, unlimited proxies." },
              { lead: "Business", text: "50 accounts, unlimited macros, unlimited proxies." },
            ],
          },
          {
            type: "p",
            text: "Supported servers are the same on every plan, and features are limited on Standard and fully available from Advanced upwards.",
          },
        ],
      },
      {
        id: "reaching-a-limit",
        title: "Reaching a limit",
        blocks: [
          {
            type: "p",
            text: "A limit only blocks new additions. Sessions that are already running are not stopped.",
          },
          {
            type: "steps",
            items: [
              "Check which limit you reached in the dashboard.",
              "Free a slot, or move to a larger plan.",
              "Retry the action that was blocked.",
            ],
          },
          {
            type: "p",
            text: "The dashboard shows the counts for each limit, so you can see what is left before you start.",
          },
        ],
      },
      {
        id: "freeing-a-slot",
        title: "Freeing a slot",
        blocks: [
          { type: "p", text: "Removing an account or macro frees its slot immediately." },
          {
            type: "steps",
            items: [
              "Stop the session you no longer need.",
              "Remove the account or delete the macro.",
              "Confirm the change in the dashboard.",
            ],
          },
          {
            type: "p",
            text: "Deleting a macro does not touch the account; the session keeps running with the remaining macros.",
          },
        ],
      },
      {
        id: "choosing-a-plan",
        title: "Choosing a plan",
        blocks: [
          {
            type: "p",
            text: "Start from the number of accounts you want online at the same time, then check the macro slots and proxies you need.",
          },
          {
            type: "p",
            text: "Advanced covers most setups: five accounts, five macros, and one proxy. Pro is the first plan with unlimited proxies, and Business is for large groups.",
          },
          {
            type: "callout",
            label: "Note",
            text: "Each session belongs to one server address, so plan account slots for each account you want online, not for each server.",
          },
        ],
      },
    ],
  },
  {
    slug: "security-and-privacy",
    title: "Security and privacy",
    group: "Account & plans",
    description: "Microsoft authentication and what we store.",
    readTime: "4 min read",
    updated: "14.11",
    sections: [
      {
        id: "microsoft-authentication",
        title: "Microsoft authentication",
        blocks: [
          {
            type: "p",
            text: "Helix AFK signs in through Microsoft, the same way Minecraft does. You approve the sign-in in your browser, and Helix AFK never receives your Microsoft password.",
          },
          {
            type: "steps",
            items: [
              "Start the link or re-authentication flow in the dashboard.",
              "Open the link Microsoft provides.",
              "Approve the sign-in for the Minecraft account.",
              "Return to the dashboard to finish.",
            ],
          },
          {
            type: "p",
            text: "You can review and revoke app access from your Microsoft account page at any time.",
          },
        ],
      },
      {
        id: "what-we-store",
        title: "What we store",
        blocks: [
          { type: "p", text: "Helix AFK keeps the information it needs to run your sessions." },
          {
            type: "bullets",
            items: [
              {
                lead: "Account link",
                text: "The Minecraft username and the token Microsoft issues for the session.",
              },
              { lead: "Server settings", text: "The server address you enter for each account." },
              {
                lead: "Session data",
                text: "Activity log entries, macro settings, and proxy settings.",
              },
            ],
          },
          {
            type: "p",
            text: "We do not store your Microsoft password, and we do not read your Minecraft chat for advertising.",
          },
        ],
      },
      {
        id: "payment-data",
        title: "Payment data",
        blocks: [
          {
            type: "p",
            text: "Payments are processed by SellAuth. Card and wallet details are handled by PayPal, and crypto payments go to the owner’s TrustWallet address.",
          },
          {
            type: "p",
            text: "Helix AFK never sees or stores full card numbers. Billing questions are answered by support using the email you used at checkout.",
          },
        ],
      },
      {
        id: "keeping-your-account-safe",
        title: "Keeping your account safe",
        blocks: [
          { type: "p", text: "A few habits keep linked accounts secure." },
          {
            type: "steps",
            items: [
              "Use a unique password and two-factor authentication on your Microsoft account.",
              "Only approve sign-ins you started from the dashboard.",
              "Re-authenticate as soon as the dashboard warns you.",
              "Contact support if you see a session you did not start.",
            ],
          },
          {
            type: "callout",
            label: "Important",
            text: "Helix AFK staff will never ask for your Microsoft password or for a code sent to your phone.",
          },
        ],
      },
    ],
  },
  {
    slug: "troubleshooting",
    title: "Troubleshooting",
    group: "Help",
    description: "Re-authentication, disconnects, and connection issues.",
    readTime: "5 min read",
    updated: "14.11",
    sections: [
      {
        id: "the-session-disconnected",
        title: "The session disconnected",
        blocks: [
          {
            type: "p",
            text: "Most disconnects come from a server restart or a short network drop. Helix AFK reconnects on its own and records what happened in the activity log.",
          },
          {
            type: "steps",
            items: [
              "Open the activity log for the account.",
              "Check the last entry for the reason.",
              "Wait for the automatic reconnect, or start the session again.",
              "Re-authenticate the account if the log mentions a sign-in problem.",
            ],
          },
          {
            type: "p",
            text: "If the same account drops every few minutes, compare the timing with the server’s restart schedule.",
          },
        ],
      },
      {
        id: "the-bot-is-not-reconnecting",
        title: "The bot is not reconnecting",
        blocks: [
          {
            type: "p",
            text: "When a reconnect does not happen, the account usually needs attention from you.",
          },
          {
            type: "bullets",
            items: [
              {
                lead: "Signed out",
                text: "Microsoft sessions expire. Re-authenticate the account and start it again.",
              },
              {
                lead: "Wrong address",
                text: "A changed server IP will keep the session failing until you update it.",
              },
              {
                lead: "Server offline",
                text: "Nothing reconnects while the server is down. The session resumes when it comes back.",
              },
              {
                lead: "Stopped",
                text: "A session you stopped stays stopped until you start it again.",
              },
            ],
          },
        ],
      },
      {
        id: "the-macro-is-not-triggering",
        title: "The macro is not triggering",
        blocks: [
          {
            type: "steps",
            items: [
              "Check that the macro is enabled.",
              "Check that the trigger still matches the message or command you expect.",
              "Confirm the session is online.",
              "Run the trigger once and watch the activity log.",
            ],
          },
          {
            type: "p",
            text: "Triggers are exact by design, so a renamed channel or a changed command will stop a macro from firing.",
          },
        ],
      },
      {
        id: "getting-help",
        title: "Getting help",
        blocks: [
          {
            type: "p",
            text: "Email support@helixafk.com or ask in the Discord community. Include the account name, the server address, and roughly when the problem happened.",
          },
          {
            type: "p",
            text: "The activity log answers most questions on its own, so attach the relevant entries if you can.",
          },
          {
            type: "callout",
            label: "Note",
            text: "Never send your Microsoft password or a sign-in code. Support never needs either one.",
          },
        ],
      },
    ],
  },
  {
    slug: "faq",
    title: "FAQ",
    group: "Help",
    description: "Short answers to the questions we hear most.",
    readTime: "3 min read",
    updated: "14.11",
    sections: [
      {
        id: "what-is-helix-afk",
        title: "What is Helix AFK?",
        blocks: [
          {
            type: "p",
            text: "Helix AFK keeps your Minecraft account online on the server you choose. You manage accounts, sessions, and macros from the dashboard, and the bot runs on our infrastructure instead of your computer.",
          },
        ],
      },
      {
        id: "do-i-need-to-keep-my-computer-on",
        title: "Do I need to keep my computer on?",
        blocks: [
          {
            type: "p",
            text: "No. Sessions run on Helix AFK’s infrastructure, so you can close the browser or shut your computer down and the account stays online.",
          },
        ],
      },
      {
        id: "how-many-accounts-can-i-run",
        title: "How many accounts can I run?",
        blocks: [
          {
            type: "p",
            text: "One on Standard, five on Advanced, fifteen on Pro, and fifty on Business. Each account runs its own session and can point at a different server.",
          },
        ],
      },
      {
        id: "which-servers-are-supported",
        title: "Which servers are supported?",
        blocks: [
          {
            type: "p",
            text: "Every server. Helix AFK connects the same way the Minecraft client does, and your plan does not restrict which server you join.",
          },
        ],
      },
      {
        id: "how-do-i-pay",
        title: "How do I pay?",
        blocks: [
          {
            type: "p",
            text: "Checkout is handled by SellAuth. PayPal is used for every plan, and crypto payments are sent to the owner’s TrustWallet address. Prices are shown excluding VAT.",
          },
        ],
      },
      {
        id: "can-i-change-plans-later",
        title: "Can I change plans later?",
        blocks: [
          {
            type: "p",
            text: "Yes. Move to another plan from the dashboard; the limits of the new plan apply from the next billing period.",
          },
        ],
      },
      {
        id: "why-did-my-session-stop",
        title: "Why did my session stop?",
        blocks: [
          {
            type: "p",
            text: "Usually a server restart or a short network drop. Helix AFK reconnects on its own, and the activity log shows what happened. A Microsoft sign-out needs re-authentication before the session can start again.",
          },
        ],
      },
      {
        id: "where-can-i-get-help",
        title: "Where can I get help?",
        blocks: [
          {
            type: "p",
            text: "Email support@helixafk.com or join the Discord community. The troubleshooting article covers the most common causes first.",
          },
        ],
      },
    ],
  },
];
