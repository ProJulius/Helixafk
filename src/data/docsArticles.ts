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
 * One page per topic, and each page carries as many sections as the article
 * count printed on its documentation card.
 */
export const docsArticles: DocArticle[] = [
  {
    slug: "welcome",
    title: "Welcome to Helix AFK",
    group: "Start here",
    description: "What Helix AFK is and how cloud AFK keeps accounts online.",
    readTime: "2 min read",
    updated: "14.11",
    sections: [
      {
        id: "what-helix-afk-is",
        title: "What Helix AFK is",
        blocks: [
          {
            type: "p",
            text: "Helix AFK is a hosted Minecraft AFK service. It keeps your connected account online on the server you choose, while you manage accounts, sessions, and macros from the dashboard.",
          },
          {
            type: "p",
            text: "The bot runs on Helix AFK’s infrastructure, so your computer can stay off. Closing the browser does not stop a session; only the stop button does.",
          },
          {
            type: "p",
            text: "The rest of the documentation is grouped by what you want to do: set up an account, run a bot, add proxies, build macros, or fix a problem. If you are new, read Getting started next.",
          },
        ],
      },
    ],
  },
  {
    slug: "accounts",
    title: "Accounts",
    group: "Your setup",
    description: "Link, re-authenticate, and remove Minecraft accounts.",
    readTime: "7 min read",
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
            text: "Each linked account runs its own session and can point at a different server.",
          },
          {
            type: "bullets",
            items: [
              {
                lead: "Separate sessions",
                text: "Each account connects on its own, so one disconnect does not stop the others.",
              },
              {
                lead: "Shared macros",
                text: "Macros belong to the account they were created for. Copy the routine when you set up a second account.",
              },
              {
                lead: "One dashboard",
                text: "Open any account from the Accounts section to change its server, proxies, or macros without touching the others.",
              },
            ],
          },
          {
            type: "p",
            text: "The account list shows every linked account with its current session state, so you can spot the one that needs attention.",
          },
        ],
      },
      {
        id: "account-slots-and-plan-limits",
        title: "Account slots and plan limits",
        blocks: [
          { type: "p", text: "How many accounts you can link depends on your plan." },
          {
            type: "bullets",
            items: [
              { lead: "Standard", text: "1 account slot." },
              { lead: "Advanced", text: "5 account slots." },
              { lead: "Pro", text: "15 account slots." },
              { lead: "Business", text: "50 account slots." },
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
      {
        id: "a-link-that-keeps-failing",
        title: "A link that keeps failing",
        blocks: [
          {
            type: "p",
            text: "If the authentication window closes or the account never appears, the sign-in did not finish.",
          },
          {
            type: "steps",
            items: [
              "Start a fresh link from the dashboard.",
              "Use the Microsoft account that owns Minecraft, not a work or family alias.",
              "Approve the sign-in and leave the window open until it confirms.",
              "Return to the dashboard and refresh the page.",
            ],
          },
          {
            type: "p",
            text: "An account that still does not appear after a second attempt is usually held back by a Microsoft security setting, such as a pending password change or a parental control.",
          },
          {
            type: "callout",
            label: "Note",
            text: "Support can check the attempt from our side, but only after the Microsoft step is finished. Send the account name and roughly when you tried.",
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
    readTime: "4 min read",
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
          {
            type: "p",
            text: "The dashboard shows the state of every account: connecting, online, reconnecting, or stopped, and the activity log records what happened and when.",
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
    ],
  },
  {
    slug: "proxies",
    title: "Proxies",
    group: "Your setup",
    description: "Default IPs, additional proxies, and custom setups.",
    readTime: "6 min read",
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
        id: "checking-your-proxy",
        title: "Checking your proxy",
        blocks: [
          {
            type: "p",
            text: "The account shows which proxy it is using next to the session state, so you can confirm the change without joining the server.",
          },
          {
            type: "steps",
            items: [
              "Open the account in the dashboard.",
              "Read the proxy line under the session state.",
              "Restart the session if it still shows the default address.",
              "Check the activity log for the connection entry.",
            ],
          },
          {
            type: "p",
            text: "Some servers print the connecting address in their own logs, which is the quickest way to confirm that the proxy was applied.",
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
    readTime: "8 min read",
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
        ],
      },
      {
        id: "waiting-between-actions",
        title: "Waiting between actions",
        blocks: [
          {
            type: "p",
            text: "A wait action pauses the macro before the next step. It is what keeps two commands from arriving in the same tick.",
          },
          {
            type: "p",
            text: "Use a short wait after anything the server has to answer, such as a command that opens a menu or a message that triggers another reply.",
          },
          {
            type: "bullets",
            items: [
              {
                lead: "Too short",
                text: "Commands stack up and the server ignores the second one.",
              },
              {
                lead: "Too long",
                text: "The routine misses the moment it was meant to react to.",
              },
            ],
          },
        ],
      },
      {
        id: "macro-slots",
        title: "Macro slots",
        blocks: [
          {
            type: "p",
            text: "Macro slots follow your plan: one on Standard, five on Advanced, fifteen on Pro, and unlimited on Business.",
          },
          {
            type: "p",
            text: "A macro uses one slot per account, so the same routine on three accounts uses three slots. Deleting a macro frees its slot immediately.",
          },
        ],
      },
      {
        id: "testing-a-macro",
        title: "Testing a macro",
        blocks: [
          {
            type: "p",
            text: "Test with the session online and the console open, so you can see both the trigger and the result.",
          },
          {
            type: "steps",
            items: [
              "Enable the macro and start the session.",
              "Trigger the macro once by hand.",
              "Watch the console for the action it performed.",
              "Read the activity log if nothing happened.",
              "Adjust the trigger or the waits, then test again.",
            ],
          },
          {
            type: "callout",
            label: "Note",
            text: "If a macro does not fire, check that it is enabled and that the trigger still matches the message or command you expect.",
          },
        ],
      },
      {
        id: "common-routines",
        title: "Common routines",
        blocks: [
          {
            type: "p",
            text: "Most macros people build fall into a handful of shapes.",
          },
          {
            type: "bullets",
            items: [
              {
                lead: "Welcome message",
                text: "Join trigger, one chat action. Greets the server after every reconnect.",
              },
              {
                lead: "Auto-reply",
                text: "Chat trigger with a keyword, then a chat action back.",
              },
              {
                lead: "Timed command",
                text: "Interval trigger with a single command, useful for votes and dailies.",
              },
              {
                lead: "Queue check",
                text: "Interval trigger, command action, then a wait before the next poll.",
              },
            ],
          },
        ],
      },
      {
        id: "disabling-a-macro",
        title: "Disabling a macro",
        blocks: [
          {
            type: "p",
            text: "Disabling stops the macro from firing but keeps its settings, which is what you want when you are editing a trigger.",
          },
          {
            type: "steps",
            items: [
              "Open the account that owns the macro.",
              "Switch the macro off.",
              "Save the change.",
            ],
          },
          {
            type: "p",
            text: "The session keeps running, and any other enabled macros continue to work.",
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
    readTime: "7 min read",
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
            text: "The total is confirmed at checkout before you pay.",
          },
        ],
      },
      {
        id: "how-payment-works",
        title: "How payment works",
        blocks: [
          {
            type: "p",
            text: "Checkout is handled by SellAuth, which confirms the payment and activates the plan.",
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
        id: "payment-methods",
        title: "Payment methods",
        blocks: [
          {
            type: "p",
            text: "SellAuth offers two ways to pay, and both activate the same plan.",
          },
          {
            type: "bullets",
            items: [
              {
                lead: "PayPal",
                text: "Available for every plan, and used for card and wallet payments.",
              },
              {
                lead: "Crypto",
                text: "Sent to the owner’s TrustWallet address using the amount shown at checkout.",
              },
              {
                lead: "Confirmation",
                text: "The plan activates once PayPal or the network confirms the transfer.",
              },
            ],
          },
          {
            type: "p",
            text: "Crypto payments are final once the network confirms them, so send the exact amount shown at checkout.",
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
        id: "vat-and-receipts",
        title: "VAT and receipts",
        blocks: [
          {
            type: "p",
            text: "Prices are shown excluding VAT. The total is confirmed at checkout before you pay.",
          },
          {
            type: "p",
            text: "Receipts come from SellAuth, and PayPal or the crypto network provides its own confirmation.",
          },
          {
            type: "callout",
            label: "Note",
            text: "Keep your checkout email handy. Support needs it to find a payment, and it is the fastest way to resolve a billing question.",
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
            text: "Send the account email and the date of payment; together they are usually enough to trace an order.",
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
              {
                lead: "Billing",
                text: "The plan on the account and the SellAuth order that activated it.",
              },
            ],
          },
          {
            type: "p",
            text: "We do not store your Microsoft password, and we do not read your Minecraft chat for advertising.",
          },
          {
            type: "p",
            text: "Payments are processed by SellAuth. Card and wallet details are handled by PayPal, and crypto payments go to the owner’s TrustWallet address, so full card numbers never reach our servers.",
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
        id: "the-account-is-stuck-on-connecting",
        title: "The account is stuck on connecting",
        blocks: [
          {
            type: "p",
            text: "Connecting that never finishes is different from a disconnect: the session is trying, but the server never completes the handshake.",
          },
          {
            type: "steps",
            items: [
              "Confirm the server address, including any custom port.",
              "Check whether the server is online and accepting players.",
              "Restart the session.",
              "Try a second account if your plan has one, to see whether the problem follows the server.",
            ],
          },
          {
            type: "p",
            text: "A server that is online but full will also keep the session waiting, and some servers queue connections until a slot frees up.",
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
