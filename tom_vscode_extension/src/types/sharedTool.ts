/**
 * The provider-agnostic tool definition every tool of the extension is written as
 * (tools/shared-tool-registry.ts converts it for each transport), and the rich
 * answer a tool may give. A types module, so services hold tool definitions
 * (the external MCP tools, the payload dump) without importing tools/.
 */

// ============================================================================
// Core interfaces
// ============================================================================

/**
 * A single, provider-agnostic tool definition.
 *
 * TInput is the shape of the validated input (matches the JSON Schema).
 */
export interface SharedToolDefinition<TInput = Record<string, unknown>> {
    /** Unique tool identifier, e.g. 'tomAi_readFile'. */
    name: string;

    /** Human-readable name shown in UI. */
    displayName: string;

    /**
     * Description sent to the model so it knows *when* to call the tool,
     * shared between Ollama and VS Code LM.
     */
    description: string;

    /** JSON Schema (type: "object") describing the input parameters. */
    inputSchema: Record<string, unknown>;

    /** Tags for VS Code LM registration (e.g. ['files', 'tom-ai-chat']). */
    tags: string[];

    /** Whether the tool only reads data and never mutates state. */
    readOnly: boolean;

    /**
     * Whether a destructive or side-effecting tool needs explicit user
     * approval before the Anthropic handler will execute it. Chat variable
     * writes are exempt. Defaults to false.
     */
    requiresApproval?: boolean;

    /**
     * Whether users can reference the tool directly in VS Code's chat
     * via `#toolName`. Defaults to false.
     */
    canBeReferencedInPrompt?: boolean;

    /** The actual executor — receives validated input, returns a plain string. */
    execute: (input: TInput) => Promise<string>;

    /**
     * A richer answer for the transports that can show content blocks to the
     * model — the direct Anthropic API: text, image and document blocks (an
     * image or a PDF the model looks at). `undefined` means "no rich answer
     * for this input" and {@link execute} answers instead. Other transports
     * (Local LLM, VS Code LM, the Agent SDK's MCP server) never call
     * it and keep `execute`'s text.
     */
    executeRich?: (input: TInput) => Promise<RichToolResult | undefined>;

    /**
     * What the approval prompt shows for a call, when the raw input would not
     * let a person decide (a batch of edits, say). Defaults to the input as
     * truncated JSON; see {@link summarizeToolInput}.
     */
    approvalSummary?: (input: TInput) => string;
}

/* eslint-disable @typescript-eslint/naming-convention -- Messages API wire fields */
/** An image a tool shows the model (base64; the media types the API accepts). */
export interface ToolImageBlock {
    type: 'image';
    source: { type: 'base64'; media_type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string };
}
/** A PDF a tool shows the model. */
export interface ToolDocumentBlock {
    type: 'document';
    source: { type: 'base64'; media_type: 'application/pdf'; data: string };
    title?: string;
}
/* eslint-enable @typescript-eslint/naming-convention */
export interface ToolTextBlock { type: 'text'; text: string }

/**
 * A tool's answer as content blocks ({@link SharedToolDefinition.executeRich}).
 * `text` stands in for it wherever only text goes: the tool trail, the live
 * trail, the logs, a later stub.
 */
export interface RichToolResult {
    blocks: Array<ToolTextBlock | ToolImageBlock | ToolDocumentBlock>;
    text: string;
}
