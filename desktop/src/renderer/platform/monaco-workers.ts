// Vite gives Monaco a same-origin worker module URL in the standalone renderer.
globalThis.MonacoEnvironment ??= {
  async getWorker(_workerId, label) {
    if (label === 'json') {
      const { default: Worker } = await import('monaco-editor/language/json/json.worker.js?worker')
      return new Worker()
    }
    if (label === 'css' || label === 'scss' || label === 'less') {
      const { default: Worker } = await import('monaco-editor/language/css/css.worker.js?worker')
      return new Worker()
    }
    if (label === 'html' || label === 'handlebars' || label === 'razor') {
      const { default: Worker } = await import('monaco-editor/language/html/html.worker.js?worker')
      return new Worker()
    }
    if (label === 'typescript' || label === 'javascript') {
      const { default: Worker } = await import('monaco-editor/language/typescript/ts.worker.js?worker')
      return new Worker()
    }
    const { default: Worker } = await import('monaco-editor/editor/editor.worker.js?worker')
    return new Worker()
  },
}
