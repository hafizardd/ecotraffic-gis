"use client";

import { cn } from "cn";
import ReactMarkdown from "react-markdown";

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
    <div
      className={cn(
        "leading-relaxed *:mb-2 *:last:mb-0 [&_a]:underline [&_a]:underline-offset-4 [&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-caption [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:font-semibold [&_table]:block [&_table]:overflow-x-auto [&_table]:text-caption [&_td]:border-b [&_td]:py-1.5 [&_td]:pr-4 [&_th]:border-b [&_th]:py-1.5 [&_th]:pr-4 [&_th]:text-left [&_th]:font-medium [&_ul]:list-disc [&_ul]:pl-5",
        className,
      )}
    >
      <ReactMarkdown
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
