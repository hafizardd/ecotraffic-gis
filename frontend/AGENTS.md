<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## UI

- Read `../docs/design-system.md` before changing a screen. It records past decisions, it does not outrank new ones: when a better choice conflicts with it, propose it and update the doc.
- Components are shadcn on the UI SDK base (`components.json`). UI SDK is a beta: keep both packages pinned to one exact version, and read `node_modules/@ui-sdk/react/docs/llms.txt` before using a part.

## Linting & Structure

- `bunfig.toml` enforces `@shadcn/lint` (no component restyling, no raw colors, no arbitrary Tailwind values, no inline styles, no unknown classes, static class strings), a 250-line cap on `.tsx` files (`max-lines`, excluding blanks/comments), and structural React/TypeScript rules (no nested ternaries, no `any`, no leaked JSX renders, `import type`, `max-depth` 4, no render-phase ref writes).
- When a UI primitive needs a new visual treatment, add a variant or semantic prop in `src/components/ui/` instead of overriding styles at call sites. For dynamic values (bar widths, swatch colors), pass CSS custom properties (`--*`) to semantic classes in `src/app/globals.css`.
- After making changes, run `bun lint`, `bun fmt --check`, `bun check`, `bun test`, and `bun run build` and fix all errors.
