# LinkedIn post: Tom AI, a cockpit for Claude in VS Code

The post for LinkedIn, to go out after the Medium article. `<MEDIUM-URL>` is replaced by the article's address once it is published. The Medium link is the first link in the text, so LinkedIn's preview card shows the article. About 1,900 characters, under LinkedIn's 3,000.

---

Tom AI: a cockpit for Claude in VS Code 🧭

Most AI coding assistants are built around one conversation: you type, the agent works, you read, you type again. Fine for a bug fix. Not for a product that takes months, spans a dozen repositories and should keep moving while you're in a meeting, asleep or working on something else.

Tom AI is the VS Code extension we built for that kind of work. It doesn't replace the agent: it runs Claude through the Claude Agent SDK and your Claude subscription. It adds everything around the agent.

🔹 Quests. Every larger piece of work has a folder with its overview, todos, memory, conversation trails and a journal of every question asked and answered. Each prompt starts with the domain already in its context.

🔹 Todos an agent can pick up alone. A todo says when it is done. Open decisions come before the work, and a walk stops and asks instead of guessing.

🔹 A prompt queue. Single prompts, todos, groups, or a walk through every open todo of a group, in several lanes side by side, for hours, unattended.

🔹 Processes with quality gates. Phases, steps and roles, with reviews in the document itself: questions with options, Grill me, Explain in detail.

🔹 One window per topic. Each quest runs in its own VS Code window, and a todo in one window can wait for a todo in another. When the blocker completes, the waiting walk goes on by itself. No messages, no polling: one field in one YAML record.

🔹 Asked at the right moment. Questions wait as long as needed, across all windows, and reach your phone through Telegram if you like.

The article walks through version 0.2.1 with screenshots, and gives an outlook on the next version: releases that coordinate themselves across projects.

<MEDIUM-URL>

Free on the Visual Studio Marketplace for macOS, Linux and Windows. Search for @Tom in the Extensions view. Feedback and testers are very welcome.

#AI #ClaudeCode #VSCode #AIAgents #SpecDrivenDevelopment #DeveloperTools #OpenSource

---
