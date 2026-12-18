interface ImportMeta {
  glob<T = unknown>(pattern: string, opts: { eager: true; query?: string; import?: string }): Record<string, T>
}
