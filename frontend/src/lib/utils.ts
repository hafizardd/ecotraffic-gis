import { createCn } from "cn/config";

// Without this the custom sizes in globals.css look like colours, so
// `text-caption` would drop the text colour set before it.
export const cn = createCn({
  extend: {
    classGroups: { "font-size": [{ text: ["caption", "title", "title-lg"] }] },
  },
});
