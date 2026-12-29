"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { rehypeFigureColumns, rehypeReveal } from "@/utils/rehypeAnswer";

// Only http(s) links survive; javascript:/data: become inert.
const SAFE_URL = /^https?:\/\//i;

// Deliberately restrictive: no headings, images, or raw HTML. Tables are
// allowed for compact comparisons; raw HTML is never executed because
// rehype-raw is not used, and skipHtml drops it.
const ALLOWED_ELEMENTS = [
  "p",
  "strong",
  "em",
  "ul",
  "ol",
  "li",
  "br",
  "code",
  "pre",
  "a",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  // Added by rehypeReveal; raw HTML is still dropped.
  "span",
];

const PLUGINS = [rehypeFigureColumns];
const REVEAL_PLUGINS = [rehypeFigureColumns, rehypeReveal];

function MarkdownTable({
  node: _node,
  ...props
}: React.ComponentPropsWithoutRef<"table"> & { node?: unknown }) {
  return (
    <div className="typeset-scroll" data-drawer-no-drag="">
      <table {...props} />
    </div>
  );
}

const MARKDOWN_COMPONENTS = { table: MarkdownTable };

export default function MarkdownText({
  children,
  tone = "default",
  reveal = false,
  className,
}: {
  children: string;
  tone?: "default" | "destructive";
  /** Fade the words in one after another. */
  reveal?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "typeset typeset-chat",
        tone === "destructive" && "text-destructive",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={reveal ? REVEAL_PLUGINS : PLUGINS}
        components={MARKDOWN_COMPONENTS}
        allowedElements={ALLOWED_ELEMENTS}
        unwrapDisallowed
        skipHtml
        urlTransform={(url) => (SAFE_URL.test(url) ? url : "")}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
