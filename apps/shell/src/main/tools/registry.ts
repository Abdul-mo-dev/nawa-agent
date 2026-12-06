/** Tool identity belongs to the host, not to a particular agent transport. */
export class ToolRegistry<T extends { name: string }> {
  private readonly entries = new Map<string, T>()
  constructor(tools: readonly T[] = []) {
    for (const tool of tools) this.register(tool)
  }
  register(tool: T): void {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(tool.name) || this.entries.has(tool.name))
      throw new Error(`Invalid or duplicate tool: ${tool.name}`)
    this.entries.set(tool.name, tool)
  }
  list(): T[] { return [...this.entries.values()] }
  get(name: string): T {
    const tool = this.entries.get(name)
    if (!tool) throw new Error(`Unknown tool: ${name}`)
    return tool
  }
}
