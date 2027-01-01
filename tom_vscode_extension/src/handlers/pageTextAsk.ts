/**
 * A text asked in the page itself (qmtextarea1): a webview page that can show a text area (media/shared/pageTextAsk.js)
 * asks a multi-line text there instead of VS Code's one-line input box — the quest master's instruction of a Send to
 * quest master above all.
 *
 * The host posts `pageTextAsk` {id, title, prompt, placeholder, value} to the page; the page answers `pageTextAnswer`
 * {id, value} (Send, Ctrl/Cmd+Enter) or {id, cancelled: true} (Cancel, Escape). {@link PageTextAsks.answer} takes the
 * answer from the page's messages; a page that goes away answers every open ask cancelled ({@link cancelAll}).
 *
 * vscode-free.
 */

import type { PageTextRequest } from '../utils/pageHost';

/** The message the page answers with. */
export interface PageTextAnswerMessage {
    type: 'pageTextAnswer';
    id: string;
    value?: string;
    cancelled?: boolean;
}

/** The open asks of one page. */
export class PageTextAsks {
    private seq = 0;
    private readonly open = new Map<string, (value: string | undefined) => void>();

    constructor(private readonly post: (message: unknown) => unknown) {}

    /** Ask `request` in the page: the text (possibly ''), or undefined when cancelled. */
    ask(request: PageTextRequest): Promise<string | undefined> {
        const id = `pta-${++this.seq}`;
        return new Promise((resolve) => {
            this.open.set(id, resolve);
            try {
                void Promise.resolve(this.post({
                    type: 'pageTextAsk', id, title: request.title,
                    ...(request.prompt !== undefined ? { prompt: request.prompt } : {}),
                    ...(request.placeholder !== undefined ? { placeholder: request.placeholder } : {}),
                    value: request.value ?? '',
                })).catch(() => this.settle(id, undefined));
            } catch { this.settle(id, undefined); }
        });
    }

    /** Take a page message; answers whether it was the answer of an open ask. */
    answer(message: unknown): boolean {
        const m = message as Partial<PageTextAnswerMessage> | undefined;
        if (m?.type !== 'pageTextAnswer' || typeof m.id !== 'string' || !this.open.has(m.id)) { return false; }
        this.settle(m.id, m.cancelled === true ? undefined : String(m.value ?? ''));
        return true;
    }

    /** The page went away: every open ask is cancelled. */
    cancelAll(): void {
        for (const id of [...this.open.keys()]) { this.settle(id, undefined); }
    }

    /** How many asks are open (tests). */
    get openCount(): number { return this.open.size; }

    private settle(id: string, value: string | undefined): void {
        const resolve = this.open.get(id);
        if (!resolve) { return; }
        this.open.delete(id);
        resolve(value);
    }
}
