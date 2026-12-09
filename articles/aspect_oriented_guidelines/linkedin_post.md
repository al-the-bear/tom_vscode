# LinkedIn post: Tom AI, token optimization with AOG and a guidelines tool

The post for LinkedIn, linking the Medium article at <https://alexiskyaw.medium.com/tom-ai-token-optimization-with-aog-aspect-oriented-guidelines-and-a-guidelines-tool-01f03cf66589>. The image `images/tom_ai_harness_logo.png` goes with it. 2,071 characters, under LinkedIn's 3,000. Posted at <https://www.linkedin.com/feed/update/urn:li:share:7536475645602856962/>.

---

685,000 tokens of guidelines. 13,000 per prompt. And the agent still follows all the rules. 🧠

Anyone who works with coding agents ends up writing rules for them, and the CLAUDE.md keeps growing. Then the second workspace arrives, the file gets copied, the copies drift, and every prompt pays for rules that don't apply to it.

In the Tom AI extension for VS Code we got this under control with two pillars of context optimization:

🔹 AOG, Aspect-oriented Guidelines. The rules are split into aspects (Dart, documentation, question style, night mode …), each with choices. The workspace, the quest, the run, the role and the single todo each choose, and the narrowest level wins. A TypeScript task gets no Dart rules at all, and a fix to a rule goes into the library once and reaches every workspace.

🔹 The guidelines tool. A rule in the prompt is one short heading that names its detail file and section:
## [quest_todos.md § 3] Every id comes from tomAi_generateIdPrefix
Most of the time the heading is all the agent needs. When it leaves something open, the agent reads just that section: about 600 tokens instead of the whole file's 8,000. The tool finds files by name across the root, workspace and project levels, and the map of all guidelines sits in its description.

Together they bring 685,000 tokens of guidelines down to about 13,000 in the cached system prompt. Everything else is one call away.

A side effect I like most: preferences become Markdown files too. Night mode, where the agent decides the reversible option instead of waiting for me and logs every decision for the morning, is one file with a condition, not a feature in the code.

The article explains both pillars with diagrams and screenshots:

<https://alexiskyaw.medium.com/tom-ai-token-optimization-with-aog-aspect-oriented-guidelines-and-a-guidelines-tool-01f03cf66589>

Tom AI is free on the Visual Studio Marketplace: search for @Tom in the Extensions view. Feedback and testers are very welcome.

#AI #ClaudeCode #ContextEngineering #AIAgents #VSCode #DeveloperTools #PromptEngineering

---

<!-- markdownlint-disable-file MD018 -- the post ends with LinkedIn hashtags -->
