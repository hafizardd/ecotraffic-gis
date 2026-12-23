"use client";

import { cn } from "cn";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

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
  "a",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
];

export default function MarkdownText({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <div className={cn("typeset typeset-chat", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          table: ({ node: _node, ...props }) => (
            <div className="typeset-scroll">
              <table {...props} />
            </div>
          ),
        }}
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
