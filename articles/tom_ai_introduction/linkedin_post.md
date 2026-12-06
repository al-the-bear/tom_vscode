# LinkedIn post: Tom AI, a cockpit for Claude in VS Code

The post for LinkedIn, with the published Medium article at <https://alexiskyaw.medium.com/tom-ai-a-cockpit-for-claude-in-vs-code-15581c2161a2>. The image `images/tom_vscode_extension_logo.png` goes with it. Posted on LinkedIn (shortened version) at <https://www.linkedin.com/feed/update/urn:li:share:7535270511728197632/>.

The full text below is 3,707 characters; LinkedIn takes at most 3,000. The shortened version after it (2,727 characters) is the one posted.

## Full text

---

Finally I'm releasing a first version of my VS Code Extension. Sorry for taking longer than I thought, but publishing is just not the same as just using it yourself: you need management tools, especially setup of a workspace and then of course there are a lot of details I don't care too much about and then... what would others think? So I ran this through another round of todos before moving to publishing it.

And that's actually not the promised super-duper version. That is what I'm using right now and the super-duper version will be 0.3.0. But then: it's in VS Code Marketplace now, look for @Tom.

@Tom AI: a cockpit for Claude in VS Code 🧭

Most AI coding assistants are built around one conversation: you type, the agent works, you read, you type again. Fine for a bug fix. Not for a product that takes months, spans a dozen repositories and should keep moving while you're in a meeting, asleep or working on something else.

Tom AI is the VS Code extension we built for that kind of work. It doesn't replace the agent: it runs Claude through the Claude Agent SDK and your Claude subscription. It adds everything around the agent.

🔹 Quests. Every larger piece of work has a folder with its overview, todos, memory, conversation trails and a journal of every question asked and answered. Each prompt starts with the domain already in its context. Consider a quest a "center of competence", where know-how about related topics and projects aggregate.

🔹 Todos an agent can pick up alone. A todo says when it is done. Open decisions come before the work, and a walk stops and asks instead of guessing. Todos wait for each other if one depends on the other or if one has a decision open that must be decided by the user. A todo panel to organize, create and modify todos.

🔹 A prompt queue. Single prompts, todos, groups, or a walk through every open todo of a group, in several lanes ('runs') side by side, for hours, unattended. Pause the queues or interrupt without ending a running prompt when you put your laptop to sleep for travel. Move the queued item up and down, see progress and see every answer for each todo comfortably. Answer questions a prompt is waiting for right there. Send follow-up prompts to the running item.

🔹 Processes with quality gates. Phases, steps and roles, with reviews in the document itself: questions with options, Grill me, Explain in detail. This version does include the tom_specs process from tomspecs.dev and can create SOM-based specifications, including the review tooling in the "MD Browser" tool.

🔹 One window per topic. Each quest runs in its own VS Code window, and a todo in one window can wait for a todo in another. When the blocker completes, the waiting walk goes on by itself. No messages, no polling: one field in one YAML record.

🔹 Asked at the right moment. Questions wait as long as needed, across all windows, and reach your phone through Telegram if you like. All questions, answers to your questions and waiting decisions for todos from all windows show in the Q&A page.

The article walks through version 0.2.1 with screenshots, and gives an outlook on the next version: releases that coordinate themselves across projects.

<https://alexiskyaw.medium.com/tom-ai-a-cockpit-for-claude-in-vs-code-15581c2161a2>

Free on the Visual Studio Marketplace for macOS, Linux and Windows. Search for @Tom in the Extensions view. Feedback and testers are very welcome.

Coming next: a tomspecs/SOM upgrade for full multi-version workflows and dependency tracking across internal and external providers of interfaces a project needs, plus tons of other additions...

#AI #ClaudeCode #VSCode #AIAgents #SpecDrivenDevelopment #DeveloperTools #OpenSource

---

## Shortened version (posted)

---

Finally I'm releasing a first version of my VS Code Extension. Sorry for taking longer than I thought, but publishing is not the same as just using it yourself: you need management tools, especially for setting up a workspace, there are a lot of details I didn't care much about, and then... what would others think? So I ran it through another round of todos first.

It's not yet the promised super-duper version (that will be 0.3.0), it's what I'm using right now. But it's in the VS Code Marketplace now: look for @Tom.

@Tom AI: a cockpit for Claude in VS Code 🧭

Most AI coding assistants are built around one conversation: you type, the agent works, you read, you type again. Fine for a bug fix. Not for a product that takes months, spans a dozen repositories and should keep moving while you're in a meeting, asleep or working on something else.

Tom AI doesn't replace the agent: it runs Claude through the Claude Agent SDK and your Claude subscription. It adds everything around the agent.

🔹 Quests. Every larger piece of work has a folder with its overview, todos, memory, trails and a journal of every question asked and answered: a "center of competence" each prompt starts from.

🔹 Todos an agent can pick up alone. A todo says when it is done, open decisions come before the work, and todos wait for each other and for your decisions. A todo panel to organize them.

🔹 A prompt queue. Prompts, todos, groups or a walk through a whole group, in several lanes side by side, for hours, unattended. Pause, reorder, read every answer, answer waiting questions and send follow-up prompts right there.

🔹 Processes with quality gates. Phases, steps, roles and reviews in the document itself. Includes the tom_specs process from tomspecs.dev for SOM-based specifications, with the review tooling in the "MD Browser".

🔹 One window per topic. A todo in one window can wait for a todo in another. When the blocker completes, the waiting walk goes on by itself.

🔹 Asked at the right moment. Questions wait as long as needed, across all windows, on the Q&A page or on your phone through Telegram.

The article walks through version 0.2.1 with screenshots, and gives an outlook on the next version: releases that coordinate themselves across projects.

<https://alexiskyaw.medium.com/tom-ai-a-cockpit-for-claude-in-vs-code-15581c2161a2>

Free on the Visual Studio Marketplace for macOS, Linux and Windows. Feedback and testers are very welcome.

Coming next: a tomspecs/SOM upgrade for full multi-version workflows and dependency tracking across internal and external providers of interfaces a project needs, plus tons of other additions...

#AI #ClaudeCode #VSCode #AIAgents #SpecDrivenDevelopment #DeveloperTools #OpenSource

---
