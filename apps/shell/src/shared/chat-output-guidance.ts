/** Response formats recognized by the two desktop shell chat panels. */
export const chatOutputGuidance =
  'When a visual helps, use a fenced mermaid diagram, a Markdown pipe table, or a fenced html block with embedded CSS or an immediately following css fence. HTML previews are static. ' +
  'Use [label](https://...) for web links, ![description](relative/path.png) for an available image, and [label](artifact:relative/path) for an existing or successfully created file. Percent-encode spaces in paths. Never invent a file or a URL. Each response can mix prose and several visuals.'
