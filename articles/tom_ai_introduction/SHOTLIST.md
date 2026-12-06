# Screenshots for the Tom AI introduction

The article [tom_ai_introduction.md](tom_ai_introduction.md) names 14 screenshots, `images/shot_NN_<name>.png`. Thirteen are real captures (dark theme, taken on 2026-12-06 from the running windows; private data such as Telegram ids and home paths cropped out). `shot_03_setup.png` is still a labelled placeholder: *@T: Setup New Workspace Folder* shows its pick only in a folder that is not set up yet, so take it in an empty folder and save it under the same name. The six diagrams (`images/intro_*.svg`, each with its PNG) are finished. This list says what each screenshot shows and how to set it up.

## How to take them

- The captures use a dark theme; keep it for a replacement so the shots match. Use a window of about 1600 × 1000 points, and macOS's *Shift+Cmd+4, Space* on the window: Medium scales images to 700 px wide, so crop to what the caption names.
- Show real work, not empty panels. A quest with a few dozen todos, a walk running and one or two open questions looks best.
- Hide personal data: no Telegram chat ids, no API keys, no customer names. Private quest names are fine to blur.
- Save the PNG under the file name below; the article already links it.

## The shots

1. **`shot_01_overview.png`**: the whole window at work. @CHAT open at the bottom with an answer, the PROCESS view in the left side bar, the Prompt Queue editor in the middle with a walk running.
2. **`shot_02_provider_sdks.png`**: the Provider SDKs page (*@T: Provider SDKs*) with the Anthropic provider installed.
3. **`shot_03_setup.png`**: *@T: Setup New Workspace Folder*, the pick of the setup kind (a new root with a first workspace folder highlighted).
4. **`shot_04_favorites_menu.png`**: the favourites menu open after Ctrl+Shift+X, with a few commands in it.
5. **`shot_05_chat_panel.png`**: the @CHAT panel, ANTHROPIC/LLM subpanel: profile, session, run and role selected, an answer streaming in.
6. **`shot_06_todo_panel.png`**: the todo panel (@TOM TODO) on a group of todos with mixed statuses (completed, in progress, not started, decision-needed, blocked), one todo's detail form open, the queue-place switch and Fresh visible.
7. **`shot_07_prompt_queue.png`**: the Prompt Queue editor with a walk (`<prefix>*`) sending, the todo it is on visible, two or three items waiting behind it, and the run tabs.
8. **`shot_08_process_view.png`**: the PROCESS view during a review step: the position, Proceed, and the linked review documents.
9. **`shot_09_md_browser_review.png`**: the MD Browser on a review document: a question block with its options, the answer field, **Grill me** and **Explain in detail**, and the Finish review round button.
10. **`shot_10_process_editor.png`**: the Process editor on the *Idea → Todos* process: phases, steps, a gate, the roles.
11. **`shot_11_qa_editor.png`**: the Q&A editor, Questions tab, with open questions from two or three windows, one with choice buttons.
12. **`shot_12_runs_view.png`**: the RUNS view (@TOM INFO) with the runs of three or four windows: running, waiting for you, paused.
13. **`shot_13_status_page.png`**: the Extension Status Page (Ctrl+Shift+8), the top sections (providers, profiles, servers).
14. **`shot_14_configuration_editor.png`**: the Configuration Editor on a setting with values in several layers and its help.

## For Medium

- Medium takes PNG, not SVG: use the `images/intro_*.png` files (rendered at twice the size from the SVGs).
- Medium has no tables; the article uses lists only. Its two heading levels map to `##` and `###`.
- Put each image's caption (the italic line under it) into Medium's caption field.
